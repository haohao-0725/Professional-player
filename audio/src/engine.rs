use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{BufferSize, SampleFormat, Stream, StreamConfig};
use pp_core::transport::PlaybackState;
use ringbuf::traits::{Consumer, Observer, Producer, Split};
use ringbuf::HeapRb;
use serde::{Deserialize, Serialize};
use tracing::{error, info, warn};

use crate::decoder::StreamingDecoder;
use crate::dsp::{DspParams, GainStageProcessor, TestToneGenerator, TestToneMode};
use crate::meter::{MeterSnapshot, RealtimeMeter};
use crate::output::{build_channel_pairs, host_display_name, resolve_output_device, ActiveStreamFormat};
use crate::resampler::StereoResampler;
use crate::AudioError;

/// Single decoded & resampled stereo audio frame pushed across the lock-free ring buffer.
#[derive(Debug, Clone, Copy)]
struct AudioFrame {
    left: f32,
    right: f32,
    time_ms: f64,
    generation: u64,
    eof: bool,
}

/// Lock-free copyable commands sent from control thread to real-time audio callback.
#[derive(Debug, Clone, Copy)]
enum CallbackCommand {
    Play { micro_fade_ms: u32 },
    Pause { micro_fade_ms: u32 },
    FadeOutPause { fade_out_ms: u32 },
    StopImmediate,
    SetTestTone(TestToneMode),
    SetVuCalibration(f64),
    ClearMeters,
}

/// Commands sent to the background streaming decoder thread.
enum DecoderCommand {
    Load {
        path: PathBuf,
        start_ms: u64,
        out_point_ms: Option<u64>,
        generation: u64,
    },
    Seek {
        target_ms: u64,
        generation: u64,
    },
    SetOutPoint(Option<u64>),
    Unload {
        generation: u64,
    },
    SetOutputSampleRate(u32),
    Shutdown,
}

/// Real-time telemetry snapshot polled by the UI (~30–60 Hz).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineTelemetry {
    pub playback_state: PlaybackState,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub fade_gain: f64,
    pub meter: MeterSnapshot,
    pub stream_format: ActiveStreamFormat,
    pub underrun_count: u64,
    pub track_finished: bool,
    pub test_tone: TestToneMode,
}

/// Shared lock-free atomics bridging audio callback, decoder thread, and UI control thread.
struct SharedAtomics {
    active_generation: AtomicU64,
    finished_generation: AtomicU64,
    load_failed_generation: AtomicU64,
    /// `0=Stopped, 1=Playing, 2=Paused, 3=FadingOut`
    playback_state: AtomicU32,
    position_ms: AtomicU64,
    duration_ms: AtomicU64,
    /// Active track out-point in ms (`0` = play to natural end).
    out_point_ms: AtomicU64,
    fade_gain_bits: AtomicU64,
    underrun_count: AtomicU64,
    stream_disconnected: AtomicBool,
    test_tone_mode: AtomicU32,
}

impl SharedAtomics {
    fn new() -> Self {
        Self {
            active_generation: AtomicU64::new(1),
            finished_generation: AtomicU64::new(0),
            load_failed_generation: AtomicU64::new(0),
            playback_state: AtomicU32::new(0),
            position_ms: AtomicU64::new(0),
            duration_ms: AtomicU64::new(0),
            out_point_ms: AtomicU64::new(0),
            fade_gain_bits: AtomicU64::new(0.0_f64.to_bits()),
            underrun_count: AtomicU64::new(0),
            stream_disconnected: AtomicBool::new(false),
            test_tone_mode: AtomicU32::new(0),
        }
    }

    fn load_playback_state(&self) -> PlaybackState {
        match self.playback_state.load(Ordering::Relaxed) {
            1 => PlaybackState::Playing,
            2 => PlaybackState::Paused,
            3 => PlaybackState::FadingOut,
            _ => PlaybackState::Stopped,
        }
    }

    fn store_playback_state(&self, state: PlaybackState) {
        let code = match state {
            PlaybackState::Stopped => 0,
            PlaybackState::Playing => 1,
            PlaybackState::Paused => 2,
            PlaybackState::FadingOut => 3,
        };
        self.playback_state.store(code, Ordering::Release);
    }

    fn load_test_tone(&self) -> TestToneMode {
        match self.test_tone_mode.load(Ordering::Relaxed) {
            1 => TestToneMode::Sine1kLeft,
            2 => TestToneMode::Sine1kRight,
            3 => TestToneMode::Sine1kStereo,
            _ => TestToneMode::Off,
        }
    }
}

/// Commands sent to the dedicated OS audio host thread that owns `!Send` `cpal::Stream` handles.
enum OutputHostCommand {
    Open {
        preferred_device: Option<String>,
        channel_pair_start: usize,
        prefer_exclusive: bool,
        requested_buffer_frames: Option<u32>,
        initial_dsp: DspParams,
        vu_calibration_dbfs: f64,
        shared: Arc<SharedAtomics>,
        reply: mpsc::Sender<Result<OpenedHostOutput, AudioError>>,
    },
    Close,
    Shutdown,
}

struct OpenedHostOutput {
    format: ActiveStreamFormat,
    frame_prod: ringbuf::HeapProd<AudioFrame>,
    cb_cmd_tx: ringbuf::HeapProd<CallbackCommand>,
    params_tx: ringbuf::HeapProd<DspParams>,
    params_recycle_rx: ringbuf::HeapCons<DspParams>,
    meter_rx: ringbuf::HeapCons<MeterSnapshot>,
    last_error_shared: Arc<Mutex<Option<String>>>,
}

/// Active output stream wrapper holding lock-free handles to the live callback.
struct ActiveOutput {
    format: ActiveStreamFormat,
    cb_cmd_tx: ringbuf::HeapProd<CallbackCommand>,
    params_tx: ringbuf::HeapProd<DspParams>,
    params_recycle_rx: ringbuf::HeapCons<DspParams>,
    meter_rx: ringbuf::HeapCons<MeterSnapshot>,
    last_error_shared: Arc<Mutex<Option<String>>>,
}

/// Native real-time audio playback engine for Professional Player (PP).
///
/// Safe to own behind a `Mutex` in Tauri application state: none of the real-time
/// audio callback paths ever acquire this lock, and the `!Send` `cpal::Stream` lives
/// exclusively on its dedicated `pp-audio-host` thread.
pub struct AudioEngine {
    shared: Arc<SharedAtomics>,
    frame_prod_slot: Arc<Mutex<Option<ringbuf::HeapProd<AudioFrame>>>>,
    decoder_tx: mpsc::Sender<DecoderCommand>,
    _decoder_thread: JoinHandle<()>,
    host_tx: Option<mpsc::Sender<OutputHostCommand>>,
    _host_thread: Option<JoinHandle<()>>,
    output: Option<ActiveOutput>,
    latest_dsp: DspParams,
    latest_meter: MeterSnapshot,
    vu_calibration_dbfs: f64,
    last_acknowledged_finished_gen: u64,
    loaded_path: Option<PathBuf>,
    loaded_out_point_ms: Option<u64>,
    last_open_error: Option<String>,
}

impl AudioEngine {
    /// Create a new audio engine and attempt to open the OS default output device.
    ///
    /// If no audio device is present (e.g. headless CI), starts cleanly in disconnected state.
    pub fn new(initial_dsp: DspParams, vu_calibration_dbfs: f64) -> Self {
        Self::new_with_device(initial_dsp, vu_calibration_dbfs, None, 0, false, None)
    }

    /// Create a new audio engine directly targeting the user's preferred device & buffer config.
    pub fn new_with_device(
        initial_dsp: DspParams,
        vu_calibration_dbfs: f64,
        preferred_device: Option<&str>,
        channel_pair_start: usize,
        prefer_exclusive: bool,
        buffer_size_frames: Option<u32>,
    ) -> Self {
        let shared = Arc::new(SharedAtomics::new());
        let frame_prod_slot: Arc<Mutex<Option<ringbuf::HeapProd<AudioFrame>>>> =
            Arc::new(Mutex::new(None));
        let (decoder_tx, decoder_rx) = mpsc::channel::<DecoderCommand>();

        let dec_shared = Arc::clone(&shared);
        let dec_prod_slot = Arc::clone(&frame_prod_slot);
        let decoder_thread = thread::Builder::new()
            .name("pp-audio-decoder".to_string())
            .spawn(move || decoder_loop(decoder_rx, dec_shared, dec_prod_slot))
            .expect("spawn pp-audio-decoder thread");

        let (host_tx, host_rx) = mpsc::channel::<OutputHostCommand>();
        let host_thread = thread::Builder::new()
            .name("pp-audio-host".to_string())
            .spawn(move || output_host_loop(host_rx))
            .expect("spawn pp-audio-host thread");

        let mut engine = Self {
            shared,
            frame_prod_slot,
            decoder_tx,
            _decoder_thread: decoder_thread,
            host_tx: Some(host_tx),
            _host_thread: Some(host_thread),
            output: None,
            latest_dsp: initial_dsp,
            latest_meter: MeterSnapshot::default(),
            vu_calibration_dbfs,
            last_acknowledged_finished_gen: 0,
            loaded_path: None,
            loaded_out_point_ms: None,
            last_open_error: None,
        };

        if let Err(err) = engine.open_output(
            preferred_device,
            channel_pair_start,
            prefer_exclusive,
            buffer_size_frames,
        ) {
            warn!("initial audio output open deferred: {err}");
        }
        engine
    }

    /// Create an engine running on the Null/Offline backend (for automated CI testing without hardware).
    pub fn new_null_for_test(initial_dsp: DspParams, sample_rate_hz: u32) -> Self {
        let shared = Arc::new(SharedAtomics::new());
        let frame_prod_slot: Arc<Mutex<Option<ringbuf::HeapProd<AudioFrame>>>> =
            Arc::new(Mutex::new(None));
        let (decoder_tx, decoder_rx) = mpsc::channel::<DecoderCommand>();

        let dec_shared = Arc::clone(&shared);
        let dec_prod_slot = Arc::clone(&frame_prod_slot);
        let decoder_thread = thread::Builder::new()
            .name("pp-audio-decoder-null".to_string())
            .spawn(move || decoder_loop(decoder_rx, dec_shared, dec_prod_slot))
            .expect("spawn pp-audio-decoder-null thread");

        let (frame_prod, _frame_cons) = HeapRb::<AudioFrame>::new(65_536).split();
        *frame_prod_slot.lock().unwrap() = Some(frame_prod);
        let _ = decoder_tx.send(DecoderCommand::SetOutputSampleRate(sample_rate_hz));

        let (cb_cmd_tx, _cb_cmd_rx) = HeapRb::<CallbackCommand>::new(64).split();
        let (params_tx, _params_rx) = HeapRb::<DspParams>::new(32).split();
        let (_recycle_tx, params_recycle_rx) = HeapRb::<DspParams>::new(32).split();
        let (_meter_tx, meter_rx) = HeapRb::<MeterSnapshot>::new(16).split();

        Self {
            shared,
            frame_prod_slot,
            decoder_tx,
            _decoder_thread: decoder_thread,
            host_tx: None,
            _host_thread: None,
            output: Some(ActiveOutput {
                format: ActiveStreamFormat {
                    device_name: "Null Test Backend".to_string(),
                    host_name: "Null".to_string(),
                    exclusive_mode: false,
                    sample_rate_hz,
                    sample_format: "f32".to_string(),
                    channels: 2,
                    channel_pair_start: 0,
                    channel_pair_label: "Out 1-2".to_string(),
                    buffer_frames: 512,
                    latency_ms: 512.0 * 1000.0 / (sample_rate_hz as f64),
                    connected: true,
                    last_error: None,
                },
                cb_cmd_tx,
                params_tx,
                params_recycle_rx,
                meter_rx,
                last_error_shared: Arc::new(Mutex::new(None)),
            }),
            latest_dsp: initial_dsp,
            latest_meter: MeterSnapshot::default(),
            vu_calibration_dbfs: -18.0,
            last_acknowledged_finished_gen: 0,
            loaded_path: None,
            loaded_out_point_ms: None,
            last_open_error: None,
        }
    }

    /// Open or switch the physical audio output device & stereo channel pair.
    pub fn open_output(
        &mut self,
        preferred_device: Option<&str>,
        channel_pair_start: usize,
        prefer_exclusive: bool,
        requested_buffer_frames: Option<u32>,
    ) -> Result<ActiveStreamFormat, AudioError> {
        let Some(host_tx) = self.host_tx.clone() else {
            return Err(AudioError::Device("null backend has no physical output host".to_string()));
        };

        // Pause smoothly and allow micro-fade tail to settle before closing physical hardware.
        let was_active_audio = self.output.is_some()
            && matches!(
                self.shared.load_playback_state(),
                PlaybackState::Playing | PlaybackState::FadingOut
            );
        self.pause();
        if was_active_audio {
            let wait_ms = (self.latest_dsp.micro_fade_ms.min(50) + 8) as u64;
            thread::sleep(Duration::from_millis(wait_ms));
        }
        self.output = None;
        *self.frame_prod_slot.lock().unwrap() = None;
        let _ = host_tx.send(OutputHostCommand::Close);

        let (reply_tx, reply_rx) = mpsc::channel();
        host_tx
            .send(OutputHostCommand::Open {
                preferred_device: preferred_device.map(|s| s.to_string()),
                channel_pair_start,
                prefer_exclusive,
                requested_buffer_frames,
                initial_dsp: self.latest_dsp.clone(),
                vu_calibration_dbfs: self.vu_calibration_dbfs,
                shared: Arc::clone(&self.shared),
                reply: reply_tx,
            })
            .map_err(|_| AudioError::Device("audio host thread terminated".to_string()))?;

        let opened = match reply_rx
            .recv()
            .map_err(|_| AudioError::Device("audio host thread failed to respond".to_string()))?
        {
            Ok(o) => {
                self.last_open_error = None;
                o
            }
            Err(err) => {
                self.last_open_error = Some(err.to_string());
                self.shared.stream_disconnected.store(true, Ordering::Release);
                return Err(err);
            }
        };

        let sample_rate_hz = opened.format.sample_rate_hz;
        let format = opened.format.clone();

        *self.frame_prod_slot.lock().unwrap() = Some(opened.frame_prod);
        let _ = self
            .decoder_tx
            .send(DecoderCommand::SetOutputSampleRate(sample_rate_hz));

        self.output = Some(ActiveOutput {
            format: opened.format,
            cb_cmd_tx: opened.cb_cmd_tx,
            params_tx: opened.params_tx,
            params_recycle_rx: opened.params_recycle_rx,
            meter_rx: opened.meter_rx,
            last_error_shared: opened.last_error_shared,
        });

        // Re-cue previously loaded track at current position under the new sample rate.
        if let Some(path) = self.loaded_path.clone() {
            let pos = self.shared.position_ms.load(Ordering::Relaxed);
            let out_p = self.loaded_out_point_ms;
            let _ = self.load_track(&path, pos, out_p, false);
        }

        Ok(format)
    }

    /// Load a track into the streaming decoder starting at `start_ms` (optionally stopping at `out_point_ms`).
    pub fn load_track(
        &mut self,
        path: &Path,
        start_ms: u64,
        out_point_ms: Option<u64>,
        autoplay: bool,
    ) -> Result<(), AudioError> {
        let gen = self.shared.active_generation.fetch_add(1, Ordering::AcqRel) + 1;
        self.shared.position_ms.store(start_ms, Ordering::Release);
        self.shared
            .out_point_ms
            .store(out_point_ms.unwrap_or(0), Ordering::Release);
        self.loaded_path = Some(path.to_path_buf());
        self.loaded_out_point_ms = out_point_ms;

        let _ = self.decoder_tx.send(DecoderCommand::Load {
            path: path.to_path_buf(),
            start_ms,
            out_point_ms,
            generation: gen,
        });

        if autoplay {
            self.shared.store_playback_state(PlaybackState::Playing);
            self.send_cb_cmd(CallbackCommand::Play {
                micro_fade_ms: self.latest_dsp.micro_fade_ms,
            });
        } else {
            self.shared.store_playback_state(PlaybackState::Paused);
            self.send_cb_cmd(CallbackCommand::Pause {
                micro_fade_ms: self.latest_dsp.micro_fade_ms,
            });
        }
        Ok(())
    }

    /// Update the active track's non-destructive playback Out Point without interrupting playback.
    pub fn set_out_point_ms(&mut self, out_point_ms: Option<u64>) {
        self.loaded_out_point_ms = out_point_ms;
        self.shared
            .out_point_ms
            .store(out_point_ms.unwrap_or(0), Ordering::Release);
        let _ = self.decoder_tx.send(DecoderCommand::SetOutPoint(out_point_ms));
    }

    pub fn unload_track(&mut self) {
        let gen = self.shared.active_generation.fetch_add(1, Ordering::AcqRel) + 1;
        self.loaded_path = None;
        self.loaded_out_point_ms = None;
        self.shared.position_ms.store(0, Ordering::Release);
        self.shared.duration_ms.store(0, Ordering::Release);
        self.shared.out_point_ms.store(0, Ordering::Release);
        self.shared.store_playback_state(PlaybackState::Stopped);
        let _ = self.decoder_tx.send(DecoderCommand::Unload { generation: gen });
        self.send_cb_cmd(CallbackCommand::StopImmediate);
    }

    pub fn play(&mut self) {
        if self.loaded_path.is_none() || self.shared.stream_disconnected.load(Ordering::Acquire) {
            return;
        }
        self.shared.store_playback_state(PlaybackState::Playing);
        self.send_cb_cmd(CallbackCommand::Play {
            micro_fade_ms: self.latest_dsp.micro_fade_ms,
        });
    }

    pub fn pause(&mut self) {
        if self.loaded_path.is_some() {
            self.shared.store_playback_state(PlaybackState::Paused);
        }
        self.send_cb_cmd(CallbackCommand::Pause {
            micro_fade_ms: self.latest_dsp.micro_fade_ms,
        });
    }

    /// Trigger smooth configurable fade-out and pause (`Shift + Space`).
    pub fn fade_out_pause(&mut self, duration_ms: Option<u32>) {
        if self.shared.load_playback_state() != PlaybackState::Playing {
            return;
        }
        let ms = duration_ms.unwrap_or(self.latest_dsp.fade_out_pause_ms);
        self.shared.store_playback_state(PlaybackState::FadingOut);
        self.send_cb_cmd(CallbackCommand::FadeOutPause { fade_out_ms: ms });
    }

    /// Seek cleanly to `target_ms` with click-free micro-fade re-entry.
    pub fn seek_ms(&mut self, target_ms: u64) {
        if self.loaded_path.is_none() {
            return;
        }
        let dur = self.shared.duration_ms.load(Ordering::Relaxed);
        let clamped = if dur > 0 { target_ms.min(dur) } else { target_ms };
        let gen = self.shared.active_generation.fetch_add(1, Ordering::AcqRel) + 1;
        self.shared.position_ms.store(clamped, Ordering::Release);
        let _ = self.decoder_tx.send(DecoderCommand::Seek {
            target_ms: clamped,
            generation: gen,
        });
        if self.shared.load_playback_state() == PlaybackState::Playing {
            // Brief click-free fade-in as new generation frames enter the callback.
            self.send_cb_cmd(CallbackCommand::Play {
                micro_fade_ms: self.latest_dsp.micro_fade_ms.min(12),
            });
        }
    }

    /// Push updated DSP parameters (LUFS trim, track trim, master volume, mute, envelope, limiter)
    /// into the real-time callback without ever blocking.
    pub fn update_dsp_params(&mut self, params: DspParams) {
        self.latest_dsp = params.clone();
        if let Some(out) = self.output.as_mut() {
            // Drain recycled old params on the non-real-time control thread.
            while out.params_recycle_rx.try_pop().is_some() {}
            let _ = out.params_tx.try_push(params);
        }
    }

    pub fn set_test_tone(&mut self, mode: TestToneMode) {
        let code = match mode {
            TestToneMode::Off => 0,
            TestToneMode::Sine1kLeft => 1,
            TestToneMode::Sine1kRight => 2,
            TestToneMode::Sine1kStereo => 3,
        };
        self.shared.test_tone_mode.store(code, Ordering::Release);
        self.send_cb_cmd(CallbackCommand::SetTestTone(mode));
    }

    pub fn set_vu_calibration(&mut self, calibration_dbfs: f64) {
        self.vu_calibration_dbfs = calibration_dbfs.clamp(-24.0, -8.0);
        self.send_cb_cmd(CallbackCommand::SetVuCalibration(self.vu_calibration_dbfs));
    }

    pub fn clear_clip_and_holds(&mut self) {
        self.send_cb_cmd(CallbackCommand::ClearMeters);
    }

    /// Poll latest real-time telemetry (non-destructive: does NOT consume `track_finished`).
    pub fn poll_telemetry(&mut self) -> EngineTelemetry {
        let mut stream_format = ActiveStreamFormat::default();
        if let Some(out) = self.output.as_mut() {
            while out.params_recycle_rx.try_pop().is_some() {}
            while let Some(snap) = out.meter_rx.try_pop() {
                self.latest_meter = snap;
            }
            stream_format = out.format.clone();
            if self.shared.stream_disconnected.load(Ordering::Acquire) {
                stream_format.connected = false;
                if let Ok(guard) = out.last_error_shared.lock() {
                    stream_format.last_error = guard.clone();
                }
            }
        } else if let Some(err) = &self.last_open_error {
            stream_format.connected = false;
            stream_format.last_error = Some(err.clone());
        }

        let fin_gen = self.shared.finished_generation.load(Ordering::Acquire);
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        let track_finished = fin_gen == active_gen && fin_gen > self.last_acknowledged_finished_gen;

        EngineTelemetry {
            playback_state: self.shared.load_playback_state(),
            position_ms: self.shared.position_ms.load(Ordering::Relaxed),
            duration_ms: self.shared.duration_ms.load(Ordering::Relaxed),
            fade_gain: f64::from_bits(self.shared.fade_gain_bits.load(Ordering::Relaxed)),
            meter: self.latest_meter,
            stream_format,
            underrun_count: self.shared.underrun_count.load(Ordering::Relaxed),
            track_finished,
            test_tone: self.shared.load_test_tone(),
        }
    }

    /// Atomically consume a pending track-finished signal exactly once (dedicated to the telemetry/transport loop).
    pub fn take_track_finished(&mut self) -> bool {
        let fin_gen = self.shared.finished_generation.load(Ordering::Acquire);
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        if fin_gen == active_gen && fin_gen > self.last_acknowledged_finished_gen {
            self.last_acknowledged_finished_gen = fin_gen;
            true
        } else {
            false
        }
    }

    fn send_cb_cmd(&mut self, cmd: CallbackCommand) {
        if let Some(out) = self.output.as_mut() {
            let _ = out.cb_cmd_tx.try_push(cmd);
        }
    }
}

impl Drop for AudioEngine {
    fn drop(&mut self) {
        let _ = self.decoder_tx.send(DecoderCommand::Shutdown);
        if let Some(tx) = self.host_tx.as_ref() {
            let _ = tx.send(OutputHostCommand::Shutdown);
        }
        self.output = None;
    }
}

/// Dedicated OS audio host thread that creates and owns the `!Send` `cpal::Stream`.
fn output_host_loop(rx: mpsc::Receiver<OutputHostCommand>) {
    let mut active_stream: Option<Stream> = None;
    while let Ok(cmd) = rx.recv() {
        match cmd {
            OutputHostCommand::Shutdown => {
                drop(active_stream.take());
                return;
            }
            OutputHostCommand::Close => {
                drop(active_stream.take());
            }
            OutputHostCommand::Open {
                preferred_device,
                channel_pair_start,
                prefer_exclusive,
                requested_buffer_frames,
                initial_dsp,
                vu_calibration_dbfs,
                shared,
                reply,
            } => {
                drop(active_stream.take());
                let res = build_cpal_stream(
                    preferred_device.as_deref(),
                    channel_pair_start,
                    prefer_exclusive,
                    requested_buffer_frames,
                    initial_dsp,
                    vu_calibration_dbfs,
                    shared,
                );
                match res {
                    Ok((stream, opened)) => {
                        active_stream = Some(stream);
                        let _ = reply.send(Ok(opened));
                    }
                    Err(e) => {
                        let _ = reply.send(Err(e));
                    }
                }
            }
        }
    }
    drop(active_stream);
}

fn build_cpal_stream(
    preferred_device: Option<&str>,
    channel_pair_start: usize,
    prefer_exclusive: bool,
    requested_buffer_frames: Option<u32>,
    initial_dsp: DspParams,
    vu_calibration_dbfs: f64,
    shared: Arc<SharedAtomics>,
) -> Result<(Stream, OpenedHostOutput), AudioError> {
    let device = resolve_output_device(preferred_device)?;
    let device_name = device.name().unwrap_or_else(|_| "Audio Device".to_string());
    let default_cfg = device.default_output_config().map_err(|e| {
        AudioError::Device(format!(
            "no supported output config on '{device_name}': {e}"
        ))
    })?;

    let sample_format = default_cfg.sample_format();
    let channels = default_cfg.channels();
    let sample_rate_hz = default_cfg.sample_rate().0;

    let effective_pair_start = if (channels as usize) >= 2 {
        channel_pair_start.min((channels as usize).saturating_sub(2))
    } else {
        0
    };
    let pairs = build_channel_pairs(channels);
    let pair_label = pairs
        .iter()
        .find(|p| p.start_index == effective_pair_start)
        .map(|p| p.label.clone())
        .unwrap_or_else(|| {
            format!(
                "Out {}-{}",
                effective_pair_start + 1,
                effective_pair_start + 2
            )
        });

    let requested_fixed = requested_buffer_frames.filter(|&f| f >= 64);
    let (stream, opened) = match requested_fixed {
        Some(frames) => {
            match try_open_cpal_stream(
                &device,
                &device_name,
                sample_format,
                channels,
                sample_rate_hz,
                BufferSize::Fixed(frames),
                frames,
                effective_pair_start,
                &pair_label,
                prefer_exclusive,
                &initial_dsp,
                vu_calibration_dbfs,
                &shared,
            ) {
                Ok(ok) => ok,
                Err(fixed_err) => {
                    warn!(
                        "fixed buffer size ({frames} frames) rejected on '{device_name}', falling back to OS default buffer: {fixed_err}"
                    );
                    try_open_cpal_stream(
                        &device,
                        &device_name,
                        sample_format,
                        channels,
                        sample_rate_hz,
                        BufferSize::Default,
                        512,
                        effective_pair_start,
                        &pair_label,
                        prefer_exclusive,
                        &initial_dsp,
                        vu_calibration_dbfs,
                        &shared,
                    )?
                }
            }
        }
        None => try_open_cpal_stream(
            &device,
            &device_name,
            sample_format,
            channels,
            sample_rate_hz,
            BufferSize::Default,
            512,
            effective_pair_start,
            &pair_label,
            prefer_exclusive,
            &initial_dsp,
            vu_calibration_dbfs,
            &shared,
        )?,
    };

    info!(
        device = %opened.format.device_name,
        rate = opened.format.sample_rate_hz,
        channels = opened.format.channels,
        pair = %opened.format.channel_pair_label,
        format = %opened.format.sample_format,
        "audio output opened"
    );

    Ok((stream, opened))
}

#[allow(clippy::too_many_arguments)]
fn try_open_cpal_stream(
    device: &cpal::Device,
    device_name: &str,
    sample_format: SampleFormat,
    channels: u16,
    sample_rate_hz: u32,
    buffer_size: BufferSize,
    reported_buffer_frames: u32,
    effective_pair_start: usize,
    pair_label: &str,
    prefer_exclusive: bool,
    initial_dsp: &DspParams,
    vu_calibration_dbfs: f64,
    shared: &Arc<SharedAtomics>,
) -> Result<(Stream, OpenedHostOutput), AudioError> {
    let stream_config = StreamConfig {
        channels,
        sample_rate: cpal::SampleRate(sample_rate_hz),
        buffer_size,
    };

    let (frame_prod, frame_cons) = HeapRb::<AudioFrame>::new(65_536).split();
    let (cb_cmd_tx, cb_cmd_rx) = HeapRb::<CallbackCommand>::new(64).split();
    let (params_tx, params_rx) = HeapRb::<DspParams>::new(32).split();
    let (params_recycle_tx, params_recycle_rx) = HeapRb::<DspParams>::new(32).split();
    let (meter_tx, meter_rx) = HeapRb::<MeterSnapshot>::new(32).split();

    let last_error_shared = Arc::new(Mutex::new(None::<String>));
    shared.stream_disconnected.store(false, Ordering::Release);

    let initial_gen = shared.active_generation.load(Ordering::Acquire);
    let mut rt_state = CallbackState {
        shared: Arc::clone(shared),
        frame_cons,
        cb_cmd_rx,
        params_rx,
        params_recycle_tx,
        meter_tx,
        dsp_params: initial_dsp.clone(),
        dsp: GainStageProcessor::new(sample_rate_hz),
        meter: RealtimeMeter::new(sample_rate_hz, vu_calibration_dbfs),
        tone: TestToneGenerator::new(sample_rate_hz),
        want_audio: false,
        last_seen_gen: initial_gen,
        waiting_for_gen_audio: false,
        pause_fade_gen: initial_gen,
        meter_frame_accum: 0,
        channel_pair_start: effective_pair_start,
        out_channels: channels as usize,
    };
    rt_state.dsp.update_targets(&rt_state.dsp_params);

    let err_shared_flag = Arc::clone(shared);
    let err_msg_slot = Arc::clone(&last_error_shared);
    let err_cb = move |err: cpal::StreamError| {
        error!("audio output stream error: {err}");
        err_shared_flag
            .stream_disconnected
            .store(true, Ordering::Release);
        err_shared_flag.store_playback_state(PlaybackState::Paused);
        if let Ok(mut guard) = err_msg_slot.lock() {
            *guard = Some(format!("輸出介面異常中斷：{err}"));
        }
    };

    let format_label = match sample_format {
        SampleFormat::F32 => "32-bit float",
        SampleFormat::F64 => "64-bit float",
        SampleFormat::I16 => "16-bit PCM",
        SampleFormat::U16 => "16-bit uint",
        SampleFormat::I32 => "32-bit PCM",
        _ => "PCM",
    }
    .to_string();

    let stream = match sample_format {
        SampleFormat::F32 => device.build_output_stream(
            &stream_config,
            move |data: &mut [f32], _| rt_state.render_f32(data),
            err_cb,
            None,
        ),
        SampleFormat::F64 => device.build_output_stream(
            &stream_config,
            move |data: &mut [f64], _| rt_state.render_f64(data),
            err_cb,
            None,
        ),
        SampleFormat::I32 => device.build_output_stream(
            &stream_config,
            move |data: &mut [i32], _| rt_state.render_i32(data),
            err_cb,
            None,
        ),
        SampleFormat::I16 => device.build_output_stream(
            &stream_config,
            move |data: &mut [i16], _| rt_state.render_i16(data),
            err_cb,
            None,
        ),
        SampleFormat::U16 => device.build_output_stream(
            &stream_config,
            move |data: &mut [u16], _| rt_state.render_u16(data),
            err_cb,
            None,
        ),
        other => {
            return Err(AudioError::Device(format!(
                "unsupported output sample format '{other:?}' on '{device_name}'"
            )));
        }
    }
    .map_err(|e| AudioError::Device(format!("failed to open stream on '{device_name}': {e}")))?;

    stream
        .play()
        .map_err(|e| AudioError::Device(format!("failed to start audio stream: {e}")))?;

    let format = ActiveStreamFormat {
        device_name: device_name.to_string(),
        host_name: host_display_name(),
        exclusive_mode: prefer_exclusive && false,
        sample_rate_hz,
        sample_format: format_label,
        channels,
        channel_pair_start: effective_pair_start,
        channel_pair_label: pair_label.to_string(),
        buffer_frames: reported_buffer_frames,
        latency_ms: ((reported_buffer_frames as f64) * 1000.0 / (sample_rate_hz as f64) * 10.0)
            .round()
            / 10.0,
        connected: true,
        last_error: None,
    };

    Ok((
        stream,
        OpenedHostOutput {
            format,
            frame_prod,
            cb_cmd_tx,
            params_tx,
            params_recycle_rx,
            meter_rx,
            last_error_shared,
        },
    ))
}

/// Real-time audio callback state: ZERO heap allocations, ZERO mutex locks, ZERO file I/O.
struct CallbackState {
    shared: Arc<SharedAtomics>,
    frame_cons: ringbuf::HeapCons<AudioFrame>,
    cb_cmd_rx: ringbuf::HeapCons<CallbackCommand>,
    params_rx: ringbuf::HeapCons<DspParams>,
    params_recycle_tx: ringbuf::HeapProd<DspParams>,
    meter_tx: ringbuf::HeapProd<MeterSnapshot>,
    dsp_params: DspParams,
    dsp: GainStageProcessor,
    meter: RealtimeMeter,
    tone: TestToneGenerator,
    want_audio: bool,
    last_seen_gen: u64,
    waiting_for_gen_audio: bool,
    pause_fade_gen: u64,
    meter_frame_accum: u32,
    channel_pair_start: usize,
    out_channels: usize,
}

impl CallbackState {
    fn drain_control_inputs(&mut self) {
        while let Some(new_params) = self.params_rx.try_pop() {
            let old = std::mem::replace(&mut self.dsp_params, new_params);
            // Send old DspParams back to control thread for off-thread deallocation.
            let _ = self.params_recycle_tx.try_push(old);
            self.dsp.update_targets(&self.dsp_params);
        }

        while let Some(cmd) = self.cb_cmd_rx.try_pop() {
            match cmd {
                CallbackCommand::Play { micro_fade_ms } => {
                    self.want_audio = true;
                    if !self.waiting_for_gen_audio {
                        self.dsp.trigger_fade_in(micro_fade_ms);
                    }
                }
                CallbackCommand::Pause { micro_fade_ms } => {
                    self.want_audio = false;
                    self.waiting_for_gen_audio = false;
                    self.pause_fade_gen = self.last_seen_gen;
                    self.dsp.trigger_quick_pause(micro_fade_ms);
                }
                CallbackCommand::FadeOutPause { fade_out_ms } => {
                    self.want_audio = false;
                    self.waiting_for_gen_audio = false;
                    self.pause_fade_gen = self.last_seen_gen;
                    self.dsp.trigger_fade_out_pause(fade_out_ms);
                }
                CallbackCommand::StopImmediate => {
                    self.want_audio = false;
                    self.waiting_for_gen_audio = false;
                    self.pause_fade_gen = self.last_seen_gen;
                    self.dsp.trigger_quick_pause(5);
                    self.dsp.reset_limiter();
                }
                CallbackCommand::SetTestTone(mode) => {
                    self.tone.set_mode(mode);
                }
                CallbackCommand::SetVuCalibration(cal) => {
                    self.meter.set_vu_calibration(cal);
                }
                CallbackCommand::ClearMeters => {
                    self.meter.clear_clip_and_holds();
                }
            }
        }
    }

    #[inline]
    fn next_stereo_output(&mut self, active_gen: u64) -> (f32, f32) {
        // Detect track switch / seek generation bump so incoming audio always fades in smoothly from 0.0
        // and disk seek latency never triggers false underruns.
        if active_gen != self.last_seen_gen {
            self.last_seen_gen = active_gen;
            self.dsp.snap_transport_silent();
            self.waiting_for_gen_audio = self.want_audio;
        }

        // If background decoder failed to open this generation's file, halt cleanly without underrun storm.
        if self.shared.load_failed_generation.load(Ordering::Acquire) == active_gen {
            self.want_audio = false;
            self.waiting_for_gen_audio = false;
            self.dsp.snap_transport_silent();
        }

        let mut in_l = 0.0_f32;
        let mut in_r = 0.0_f32;
        let mut time_ms = self.shared.position_ms.load(Ordering::Relaxed) as f64;
        let out_limit_ms = self.shared.out_point_ms.load(Ordering::Acquire);

        let should_consume = if self.want_audio {
            true
        } else {
            // During quick pause / Shift+Space fade-out tail, ONLY consume frames from the paused generation;
            // never steal opening frames belonging to a newly cued next track.
            !self.dsp.transport_settled_silent() && self.pause_fade_gen == active_gen
        };

        if should_consume {
            loop {
                match self.frame_cons.try_pop() {
                    Some(frame) if frame.generation < active_gen => {
                        // Discard stale pre-seek/previous-track frames cleanly.
                        continue;
                    }
                    Some(frame) if frame.eof => {
                        self.want_audio = false;
                        self.waiting_for_gen_audio = false;
                        self.pause_fade_gen = active_gen;
                        self.dsp.trigger_quick_pause(4);
                        self.shared
                            .finished_generation
                            .store(frame.generation, Ordering::Release);
                        break;
                    }
                    Some(frame) => {
                        if self.want_audio && out_limit_ms > 0 && frame.time_ms >= out_limit_ms as f64 {
                            // Dynamic out-point reached even for already-buffered frames.
                            self.want_audio = false;
                            self.waiting_for_gen_audio = false;
                            self.pause_fade_gen = active_gen;
                            self.dsp.trigger_quick_pause(5);
                            self.shared
                                .finished_generation
                                .store(frame.generation, Ordering::Release);
                            in_l = frame.left;
                            in_r = frame.right;
                            time_ms = frame.time_ms;
                            break;
                        }
                        if self.want_audio && self.waiting_for_gen_audio {
                            self.waiting_for_gen_audio = false;
                            self.dsp.trigger_fade_in(self.dsp_params.micro_fade_ms.min(12));
                        }
                        in_l = frame.left;
                        in_r = frame.right;
                        time_ms = frame.time_ms;
                        self.shared
                            .position_ms
                            .store(time_ms.max(0.0) as u64, Ordering::Relaxed);
                        break;
                    }
                    None => {
                        if self.want_audio
                            && !self.waiting_for_gen_audio
                            && self.dsp.transport_gain() > 0.05
                        {
                            self.shared.underrun_count.fetch_add(1, Ordering::Relaxed);
                        }
                        break;
                    }
                }
            }
        }

        // Complete FadeOutPause state transition once gain hits silence.
        if !self.want_audio
            && self.dsp.transport_settled_silent()
            && self.shared.load_playback_state() == PlaybackState::FadingOut
        {
            self.shared.store_playback_state(PlaybackState::Paused);
        }

        let (out_l, out_r, gr_db) =
            self.dsp.process_frame(in_l, in_r, time_ms, &self.dsp_params);

        // Mix line-check test tone gated by Master Volume & Emergency Mute so pressing M always silences PA.
        let master_lin = self.dsp.master_gain() as f32;
        let (tl, tr) = self.tone.next_frame();
        let raw_l = out_l + tl * master_lin;
        let raw_r = out_r + tr * master_lin;

        // Meter sees the true pre-DAC unclamped signal so True Peak & CLIP never under-report overload.
        self.meter.process_frame(raw_l, raw_r, gr_db);
        self.meter_frame_accum += 1;
        if self.meter_frame_accum >= 512 {
            self.meter_frame_accum = 0;
            self.shared
                .fade_gain_bits
                .store(self.dsp.transport_gain().to_bits(), Ordering::Relaxed);
            let _ = self.meter_tx.try_push(self.meter.snapshot());
        }

        (raw_l.clamp(-1.0, 1.0), raw_r.clamp(-1.0, 1.0))
    }

    fn render_f32(&mut self, data: &mut [f32]) {
        self.drain_control_inputs();
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        let ch = self.out_channels.max(1);
        let pair_l = self.channel_pair_start.min(ch - 1);
        let pair_r = (pair_l + 1).min(ch - 1);

        for frame in data.chunks_mut(ch) {
            for s in frame.iter_mut() {
                *s = 0.0;
            }
            let (l, r) = self.next_stereo_output(active_gen);
            if ch == 1 {
                frame[0] = 0.5 * (l + r);
            } else {
                frame[pair_l] = l;
                frame[pair_r] = r;
            }
        }
    }

    fn render_f64(&mut self, data: &mut [f64]) {
        self.drain_control_inputs();
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        let ch = self.out_channels.max(1);
        let pair_l = self.channel_pair_start.min(ch - 1);
        let pair_r = (pair_l + 1).min(ch - 1);

        for frame in data.chunks_mut(ch) {
            for s in frame.iter_mut() {
                *s = 0.0;
            }
            let (l, r) = self.next_stereo_output(active_gen);
            if ch == 1 {
                frame[0] = 0.5 * (l as f64 + r as f64);
            } else {
                frame[pair_l] = l as f64;
                frame[pair_r] = r as f64;
            }
        }
    }

    fn render_i32(&mut self, data: &mut [i32]) {
        self.drain_control_inputs();
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        let ch = self.out_channels.max(1);
        let pair_l = self.channel_pair_start.min(ch - 1);
        let pair_r = (pair_l + 1).min(ch - 1);
        const I32_SCALE: f64 = 2_147_483_647.0;

        for frame in data.chunks_mut(ch) {
            for s in frame.iter_mut() {
                *s = 0;
            }
            let (l, r) = self.next_stereo_output(active_gen);
            if ch == 1 {
                frame[0] = ((0.5 * (l as f64 + r as f64)).clamp(-1.0, 1.0) * I32_SCALE) as i32;
            } else {
                frame[pair_l] = ((l as f64).clamp(-1.0, 1.0) * I32_SCALE) as i32;
                frame[pair_r] = ((r as f64).clamp(-1.0, 1.0) * I32_SCALE) as i32;
            }
        }
    }

    fn render_i16(&mut self, data: &mut [i16]) {
        self.drain_control_inputs();
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        let ch = self.out_channels.max(1);
        let pair_l = self.channel_pair_start.min(ch - 1);
        let pair_r = (pair_l + 1).min(ch - 1);

        for frame in data.chunks_mut(ch) {
            for s in frame.iter_mut() {
                *s = 0;
            }
            let (l, r) = self.next_stereo_output(active_gen);
            if ch == 1 {
                frame[0] = ((0.5 * (l + r)).clamp(-1.0, 1.0) * 32767.0) as i16;
            } else {
                frame[pair_l] = (l.clamp(-1.0, 1.0) * 32767.0) as i16;
                frame[pair_r] = (r.clamp(-1.0, 1.0) * 32767.0) as i16;
            }
        }
    }

    fn render_u16(&mut self, data: &mut [u16]) {
        self.drain_control_inputs();
        let active_gen = self.shared.active_generation.load(Ordering::Acquire);
        let ch = self.out_channels.max(1);
        let pair_l = self.channel_pair_start.min(ch - 1);
        let pair_r = (pair_l + 1).min(ch - 1);

        for frame in data.chunks_mut(ch) {
            for s in frame.iter_mut() {
                *s = 32768;
            }
            let (l, r) = self.next_stereo_output(active_gen);
            if ch == 1 {
                frame[0] = (((0.5 * (l + r)).clamp(-1.0, 1.0) * 0.5 + 0.5) * 65535.0) as u16;
            } else {
                frame[pair_l] = ((l.clamp(-1.0, 1.0) * 0.5 + 0.5) * 65535.0) as u16;
                frame[pair_r] = ((r.clamp(-1.0, 1.0) * 0.5 + 0.5) * 65535.0) as u16;
            }
        }
    }
}

/// Background streaming decoder + resampler worker populating the lock-free ring buffer.
fn decoder_loop(
    rx: mpsc::Receiver<DecoderCommand>,
    shared: Arc<SharedAtomics>,
    prod_slot: Arc<Mutex<Option<ringbuf::HeapProd<AudioFrame>>>>,
) {
    const OUT_POINT_FADE_MS: f64 = 5.0;

    let mut output_sr: u32 = 48_000;
    let mut decoder: Option<StreamingDecoder> = None;
    let mut resampler: Option<StereoResampler> = None;
    let mut generation: u64 = 0;
    let mut out_point_ms: Option<u64> = None;
    let mut reached_eof = true;
    let mut pending_eof = false;
    let mut pending_eof_time_ms: f64 = 0.0;

    let mut pkt_l = Vec::with_capacity(4096);
    let mut pkt_r = Vec::with_capacity(4096);
    let mut resampled: Vec<(f32, f32, f64)> = Vec::with_capacity(8192);
    let mut pending_cursor: usize = 0;

    loop {
        // Process any queued commands immediately without stalling seek/load responsiveness.
        let idle = decoder.is_none() || (reached_eof && !pending_eof && pending_cursor >= resampled.len());
        let cmd_opt = if idle {
            match rx.recv_timeout(Duration::from_millis(20)) {
                Ok(c) => Some(c),
                Err(mpsc::RecvTimeoutError::Timeout) => None,
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        } else {
            rx.try_recv().ok()
        };

        if let Some(cmd) = cmd_opt {
            match cmd {
                DecoderCommand::Shutdown => return,
                DecoderCommand::SetOutputSampleRate(sr) => {
                    output_sr = sr.max(8_000);
                    if let Some(dec) = decoder.as_ref() {
                        let mut r = StereoResampler::new(dec.info().sample_rate_hz, output_sr);
                        r.reset(dec.current_frame());
                        resampler = Some(r);
                    }
                }
                DecoderCommand::Unload { generation: g } => {
                    decoder = None;
                    resampler = None;
                    generation = g;
                    out_point_ms = None;
                    reached_eof = true;
                    pending_eof = false;
                    resampled.clear();
                    pending_cursor = 0;
                }
                DecoderCommand::SetOutPoint(op) => {
                    let prev = out_point_ms;
                    out_point_ms = op;
                    // If decoder had already stopped early at an older out-point that was just cleared or extended,
                    // resume cleanly from the current position.
                    let extended = match (prev, op) {
                        (Some(_), None) => true,
                        (Some(old), Some(new)) if new > old => true,
                        _ => false,
                    };
                    if extended && (reached_eof || pending_eof) {
                        if let Some(dec) = decoder.as_mut() {
                            let resume_ms = shared.position_ms.load(Ordering::Relaxed);
                            let landed = dec.seek_ms(resume_ms).unwrap_or(0);
                            let mut r = StereoResampler::new(dec.info().sample_rate_hz, output_sr);
                            r.reset(landed);
                            resampler = Some(r);
                            resampled.clear();
                            pending_cursor = 0;
                            reached_eof = false;
                            pending_eof = false;
                        }
                    }
                }
                DecoderCommand::Load {
                    path,
                    start_ms,
                    out_point_ms: op,
                    generation: g,
                } => {
                    generation = g;
                    out_point_ms = op;
                    resampled.clear();
                    pending_cursor = 0;
                    pending_eof = false;
                    match StreamingDecoder::open(&path) {
                        Ok(mut dec) => {
                            let dur_ms = dec.info().duration_ms;
                            shared.duration_ms.store(dur_ms, Ordering::Release);
                            let start_frame = if start_ms > 0 {
                                dec.seek_ms(start_ms).unwrap_or(0)
                            } else {
                                0
                            };
                            let mut r = StereoResampler::new(dec.info().sample_rate_hz, output_sr);
                            r.reset(start_frame);
                            decoder = Some(dec);
                            resampler = Some(r);
                            reached_eof = false;
                        }
                        Err(err) => {
                            error!("failed to open track '{}': {err}", path.display());
                            decoder = None;
                            resampler = None;
                            reached_eof = true;
                            shared.load_failed_generation.store(g, Ordering::Release);
                            shared.store_playback_state(PlaybackState::Stopped);
                        }
                    }
                }
                DecoderCommand::Seek {
                    target_ms,
                    generation: g,
                } => {
                    generation = g;
                    resampled.clear();
                    pending_cursor = 0;
                    pending_eof = false;
                    if let Some(dec) = decoder.as_mut() {
                        let landed = dec.seek_ms(target_ms).unwrap_or(0);
                        let mut r = StereoResampler::new(dec.info().sample_rate_hz, output_sr);
                        r.reset(landed);
                        resampler = Some(r);
                        reached_eof = false;
                    }
                }
            }
            continue;
        }

        if decoder.is_none() || (reached_eof && !pending_eof && pending_cursor >= resampled.len()) {
            continue;
        }

        // Push pending resampled frames (and deferred EOF sentinel) without dropping EOF when paused.
        let mut pushed_any = false;
        let mut hit_out_point = false;
        if let Ok(mut guard) = prod_slot.lock() {
            if let Some(prod) = guard.as_mut() {
                while pending_cursor < resampled.len() && prod.vacant_len() > 2 {
                    let (mut l, mut r, t_ms) = resampled[pending_cursor];
                    if let Some(limit_ms) = out_point_ms {
                        let limit_f = limit_ms as f64;
                        if t_ms >= limit_f {
                            hit_out_point = true;
                            pending_cursor = resampled.len();
                            pending_eof = true;
                            pending_eof_time_ms = limit_f;
                            break;
                        }
                        let rem = limit_f - t_ms;
                        if rem < OUT_POINT_FADE_MS {
                            let fade = (rem / OUT_POINT_FADE_MS).clamp(0.0, 1.0) as f32;
                            l *= fade;
                            r *= fade;
                        }
                    }
                    if prod
                        .try_push(AudioFrame {
                            left: l,
                            right: r,
                            time_ms: t_ms,
                            generation,
                            eof: false,
                        })
                        .is_ok()
                    {
                        pending_cursor += 1;
                        pushed_any = true;
                    } else {
                        break;
                    }
                }

                // Once all buffered tail frames are pushed, emit the EOF sentinel as soon as 1 slot is free.
                if pending_cursor >= resampled.len()
                    && pending_eof
                    && prod.vacant_len() >= 1
                    && prod
                        .try_push(AudioFrame {
                            left: 0.0,
                            right: 0.0,
                            time_ms: pending_eof_time_ms,
                            generation,
                            eof: true,
                        })
                        .is_ok()
                {
                    pending_eof = false;
                    reached_eof = true;
                    pushed_any = true;
                }
            }
        }

        if hit_out_point && pending_eof {
            // Loop immediately to either push the EOF sentinel or wait briefly for ringbuf space.
            if !pushed_any {
                thread::sleep(Duration::from_millis(5));
            }
            continue;
        }

        if pending_cursor < resampled.len() || pending_eof {
            // Ring buffer is full (>1 second buffered ahead); wait briefly while staying interruptible.
            if !pushed_any {
                thread::sleep(Duration::from_millis(5));
            }
            continue;
        }

        if reached_eof {
            continue;
        }

        // Decode next packet from disk and resample it.
        resampled.clear();
        pending_cursor = 0;
        pkt_l.clear();
        pkt_r.clear();

        let dec = decoder.as_mut().unwrap();
        let resamp = resampler.as_mut().unwrap();
        match dec.next_stereo_packet(&mut pkt_l, &mut pkt_r) {
            Ok(0) => {
                resamp.flush(&mut resampled);
                pending_eof = true;
                pending_eof_time_ms = shared.duration_ms.load(Ordering::Relaxed) as f64;
            }
            Ok(_) => {
                resamp.process(&pkt_l, &pkt_r, &mut resampled);
            }
            Err(err) => {
                warn!("decode error mid-stream: {err}");
                pending_eof = true;
                pending_eof_time_ms = shared.position_ms.load(Ordering::Relaxed) as f64;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn null_engine_controls_work_without_audio_hardware() {
        let mut engine = AudioEngine::new_null_for_test(DspParams::default(), 48_000);
        let tel = engine.poll_telemetry();
        assert!(tel.stream_format.connected);
        assert_eq!(tel.stream_format.sample_rate_hz, 48_000);
        assert_eq!(tel.playback_state, PlaybackState::Stopped);

        engine.set_test_tone(TestToneMode::Sine1kLeft);
        assert_eq!(engine.poll_telemetry().test_tone, TestToneMode::Sine1kLeft);
        engine.set_test_tone(TestToneMode::Off);
        assert_eq!(engine.poll_telemetry().test_tone, TestToneMode::Off);
    }

    #[test]
    fn poll_telemetry_is_non_destructive_and_take_track_finished_consumes_once() {
        let mut engine = AudioEngine::new_null_for_test(DspParams::default(), 48_000);
        let active_gen = engine.shared.active_generation.load(Ordering::Acquire);
        engine
            .shared
            .finished_generation
            .store(active_gen, Ordering::Release);

        // Multiple poll_telemetry() calls must NOT consume track_finished.
        assert!(engine.poll_telemetry().track_finished);
        assert!(engine.poll_telemetry().track_finished);

        // Dedicated take_track_finished() consumes it exactly once.
        assert!(engine.take_track_finished());
        assert!(!engine.take_track_finished());
        assert!(!engine.poll_telemetry().track_finished);
    }
}
