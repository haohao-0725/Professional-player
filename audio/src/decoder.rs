use std::fs::File;
use std::path::Path;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{CodecRegistry, Decoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::{Time, TimeBase};

use crate::AudioError;

/// Static technical metadata extracted from a decoded audio file (strictly read-only).
#[derive(Debug, Clone)]
pub struct TrackAudioInfo {
    pub sample_rate_hz: u32,
    pub channels: u16,
    pub duration_ms: u64,
    pub total_frames: Option<u64>,
    pub codec: String,
}

/// Streaming read-only multi-format audio decoder backed by pure-Rust `symphonia`.
pub struct StreamingDecoder {
    path_label: String,
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    time_base: Option<TimeBase>,
    info: TrackAudioInfo,
    sample_buf: Option<SampleBuffer<f32>>,
    leftover_l: Vec<f32>,
    leftover_r: Vec<f32>,
    leftover_offset: usize,
    current_frame: u64,
}

impl StreamingDecoder {
    /// Open an audio file in read-only mode and initialize its primary audio stream decoder.
    pub fn open(path: &Path) -> Result<Self, AudioError> {
        let path_label = path.display().to_string();
        let file = File::open(path).map_err(|source| AudioError::Io {
            path: path_label.clone(),
            source,
        })?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());

        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(&ext.to_ascii_lowercase());
        }

        let probed = symphonia::default::get_probe()
            .format(
                &hint,
                mss,
                &FormatOptions {
                    enable_gapless: true,
                    ..Default::default()
                },
                &MetadataOptions::default(),
            )
            .map_err(|e| AudioError::Decode {
                path: path_label.clone(),
                message: format!("unsupported or unreadable container: {e}"),
            })?;

        let format = probed.format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .ok_or_else(|| AudioError::Decode {
                path: path_label.clone(),
                message: "no playable audio track found".to_string(),
            })?;

        let track_id = track.id;
        let params = track.codec_params.clone();
        let time_base = params.time_base;
        let sample_rate_hz = params.sample_rate.unwrap_or(48_000);
        let channels = params
            .channels
            .map(|c| c.count() as u16)
            .unwrap_or(2)
            .max(1);
        let total_frames = params.n_frames;
        let duration_ms = total_frames
            .map(|f| ((f as u128) * 1000 / (sample_rate_hz.max(1) as u128)) as u64)
            .unwrap_or(0);

        let codec_registry: &CodecRegistry = symphonia::default::get_codecs();
        let decoder = codec_registry
            .make(&params, &DecoderOptions::default())
            .map_err(|e| AudioError::Decode {
                path: path_label.clone(),
                message: format!("failed to create codec decoder: {e}"),
            })?;

        let codec = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_uppercase())
            .unwrap_or_else(|| format!("{:?}", params.codec));

        Ok(Self {
            path_label,
            format,
            decoder,
            track_id,
            time_base,
            info: TrackAudioInfo {
                sample_rate_hz,
                channels,
                duration_ms,
                total_frames,
                codec,
            },
            sample_buf: None,
            leftover_l: Vec::new(),
            leftover_r: Vec::new(),
            leftover_offset: 0,
            current_frame: 0,
        })
    }

    pub fn info(&self) -> &TrackAudioInfo {
        &self.info
    }

    pub fn current_frame(&self) -> u64 {
        self.current_frame
    }

    /// Seek sample-accurately to `target_ms`, returning the exact landed input frame index.
    pub fn seek_ms(&mut self, target_ms: u64) -> Result<u64, AudioError> {
        let sr = self.info.sample_rate_hz.max(1);
        let target_frame = ((target_ms as u128) * (sr as u128) / 1000) as u64;
        let secs = target_ms / 1000;
        let frac = ((target_ms % 1000) as f64) / 1000.0;
        let seek_to = SeekTo::Time {
            time: Time::new(secs, frac),
            track_id: Some(self.track_id),
        };

        self.leftover_l.clear();
        self.leftover_r.clear();
        self.leftover_offset = 0;

        match self.format.seek(SeekMode::Accurate, seek_to) {
            Ok(seeked) => {
                self.decoder.reset();
                let landed_frame = match self.time_base {
                    Some(tb) => {
                        let t = tb.calc_time(seeked.actual_ts);
                        ((t.seconds as f64 + t.frac) * (sr as f64)).round().max(0.0) as u64
                    }
                    None => seeked.actual_ts,
                };
                self.current_frame = landed_frame;
                self.advance_to_exact_frame(target_frame)?;
                Ok(self.current_frame)
            }
            Err(_) => {
                // Fallback for containers without seek index: reopen at 0 and decode-skip accurately.
                let path = std::path::PathBuf::from(&self.path_label);
                let mut fresh = Self::open(&path)?;
                fresh.advance_to_exact_frame(target_frame)?;
                *self = fresh;
                Ok(self.current_frame)
            }
        }
    }

    /// Decode and discard residual pre-target frames after a coarse container packet seek,
    /// preserving the post-target tail of the crossing packet in `leftover_l`/`leftover_r`.
    fn advance_to_exact_frame(&mut self, target_frame: u64) -> Result<(), AudioError> {
        if self.current_frame >= target_frame {
            return Ok(());
        }
        let mut tmp_l = Vec::with_capacity(4096);
        let mut tmp_r = Vec::with_capacity(4096);
        while self.current_frame < target_frame {
            tmp_l.clear();
            tmp_r.clear();
            let pkt_start = self.current_frame;
            let n = self.decode_next_raw_packet(&mut tmp_l, &mut tmp_r)?;
            if n == 0 {
                break;
            }
            let pkt_end = pkt_start + n as u64;
            if pkt_end > target_frame {
                let keep_from = (target_frame - pkt_start) as usize;
                self.leftover_l.extend_from_slice(&tmp_l[keep_from..]);
                self.leftover_r.extend_from_slice(&tmp_r[keep_from..]);
                self.leftover_offset = 0;
                self.current_frame = target_frame;
                break;
            }
        }
        Ok(())
    }

    /// Decode the next audio packet into planar stereo `(out_l, out_r)` float buffers.
    ///
    /// Returns the number of stereo frames appended (`0` signals EOF).
    pub fn next_stereo_packet(
        &mut self,
        out_l: &mut Vec<f32>,
        out_r: &mut Vec<f32>,
    ) -> Result<usize, AudioError> {
        if self.leftover_offset < self.leftover_l.len() {
            let rem = self.leftover_l.len() - self.leftover_offset;
            out_l.extend_from_slice(&self.leftover_l[self.leftover_offset..]);
            out_r.extend_from_slice(&self.leftover_r[self.leftover_offset..]);
            self.leftover_l.clear();
            self.leftover_r.clear();
            self.leftover_offset = 0;
            self.current_frame += rem as u64;
            return Ok(rem);
        }
        self.decode_next_raw_packet(out_l, out_r)
    }

    fn decode_next_raw_packet(
        &mut self,
        out_l: &mut Vec<f32>,
        out_r: &mut Vec<f32>,
    ) -> Result<usize, AudioError> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(pkt) => pkt,
                Err(SymphoniaError::IoError(err))
                    if err.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    return Ok(0);
                }
                Err(SymphoniaError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(e) => {
                    return Err(AudioError::Decode {
                        path: self.path_label.clone(),
                        message: e.to_string(),
                    });
                }
            };

            if packet.track_id() != self.track_id {
                continue;
            }

            let decoded = match self.decoder.decode(&packet) {
                Ok(buf) => buf,
                Err(SymphoniaError::DecodeError(_)) => {
                    // Gracefully skip damaged packet frames instead of crashing live playback.
                    continue;
                }
                Err(SymphoniaError::IoError(err))
                    if err.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    return Ok(0);
                }
                Err(e) => {
                    return Err(AudioError::Decode {
                        path: self.path_label.clone(),
                        message: e.to_string(),
                    });
                }
            };

            let spec = *decoded.spec();
            let channels = spec.channels.count().max(1);
            let frames = decoded.frames();
            if frames == 0 {
                continue;
            }

            let need_realloc = match &self.sample_buf {
                Some(sb) => sb.capacity() < frames * channels,
                None => true,
            };
            if need_realloc {
                self.sample_buf = Some(SampleBuffer::<f32>::new(frames as u64, spec));
            }
            let sb = self.sample_buf.as_mut().expect("sample_buf allocated");
            sb.copy_interleaved_ref(decoded);
            let interleaved = sb.samples();

            out_l.reserve(frames);
            out_r.reserve(frames);
            if channels == 1 {
                for &s in interleaved.iter().take(frames) {
                    out_l.push(s);
                    out_r.push(s);
                }
            } else {
                for f in 0..frames {
                    let base = f * channels;
                    out_l.push(interleaved[base]);
                    out_r.push(interleaved[base + 1]);
                }
            }

            self.current_frame += frames as u64;
            return Ok(frames);
        }
    }
}
