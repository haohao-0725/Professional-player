use pp_core::envelope::VolumeEnvelope;
use pp_core::loudness::{db_to_linear, ProtectionMode};

/// Real-time DSP parameters applied atomically/snapshot-wise to the audio stream.
#[derive(Debug, Clone)]
pub struct DspParams {
    pub lufs_trim_db: f64,
    pub track_trim_db: f64,
    pub master_volume_db: f64,
    pub muted: bool,
    pub protection_mode: ProtectionMode,
    pub true_peak_ceiling_dbtp: f64,
    pub micro_fade_ms: u32,
    pub fade_out_pause_ms: u32,
    pub envelope: VolumeEnvelope,
}

impl Default for DspParams {
    fn default() -> Self {
        Self {
            lufs_trim_db: 0.0,
            track_trim_db: 0.0,
            master_volume_db: 0.0,
            muted: false,
            protection_mode: ProtectionMode::TruePeakLimiter,
            true_peak_ceiling_dbtp: -1.0,
            micro_fade_ms: 10,
            fade_out_pause_ms: 2000,
            envelope: VolumeEnvelope::default(),
        }
    }
}

/// Transparent lookahead-free zero-latency stereo True Peak safety limiter.
///
/// Prevents positive LUFS alignment or envelope boosts from clipping into the PA mixer,
/// with fast attack and smooth musical release to keep transients clean.
#[derive(Debug, Clone)]
pub struct SafetyLimiter {
    gain: f64,
    release_coeff: f64,
}

impl SafetyLimiter {
    pub fn new(sample_rate_hz: u32) -> Self {
        let sr = (sample_rate_hz.max(8_000)) as f64;
        // 80 ms smooth release prevents pumping while quickly catching overs.
        let release_coeff = (-1.0 / (sr * 0.08)).exp();
        Self {
            gain: 1.0,
            release_coeff,
        }
    }

    pub fn reset(&mut self) {
        self.gain = 1.0;
    }

    /// Process stereo pair in place and return gain reduction in dB (`<= 0.0`).
    #[inline]
    pub fn process(&mut self, left: &mut f32, right: &mut f32, ceiling_linear: f64) -> f32 {
        let peak = (*left as f64).abs().max((*right as f64).abs());
        let desired_gain = if peak > ceiling_linear && peak > 1e-9 {
            ceiling_linear / peak
        } else {
            1.0
        };

        if desired_gain < self.gain {
            // Instantaneous peak catch so output never exceeds ceiling.
            self.gain = desired_gain;
        } else {
            // Smooth release back toward 1.0.
            self.gain = self.release_coeff * self.gain + (1.0 - self.release_coeff) * desired_gain;
        }

        let g = self.gain as f32;
        *left *= g;
        *right *= g;

        if self.gain < 0.9999 {
            (20.0 * self.gain.log10()) as f32
        } else {
            0.0
        }
    }
}

/// Click-free gain ramp controller (handles play/pause micro-fades, seek ramps, mute, and Shift+Space fade-out).
#[derive(Debug, Clone)]
pub struct SmoothGainRamp {
    current: f64,
    target: f64,
    step_per_frame: f64,
    sample_rate_hz: f64,
    max_gain: f64,
}

impl SmoothGainRamp {
    pub fn new(sample_rate_hz: u32, initial: f64) -> Self {
        Self::new_with_max(sample_rate_hz, initial, 4.0)
    }

    pub fn new_with_max(sample_rate_hz: u32, initial: f64, max_gain: f64) -> Self {
        let safe_max = if max_gain.is_finite() && max_gain > 0.0 {
            max_gain
        } else {
            4.0
        };
        let safe_init = if initial.is_finite() {
            initial.clamp(0.0, safe_max)
        } else {
            0.0
        };
        Self {
            current: safe_init,
            target: safe_init,
            step_per_frame: 0.0,
            sample_rate_hz: (sample_rate_hz.max(8_000)) as f64,
            max_gain: safe_max,
        }
    }

    pub fn snap_to(&mut self, value: f64) {
        let clamped = if value.is_finite() {
            value.clamp(0.0, self.max_gain)
        } else {
            0.0
        };
        self.current = clamped;
        self.target = clamped;
        self.step_per_frame = 0.0;
    }

    pub fn set_target(&mut self, target: f64, duration_ms: u32) {
        let safe_target = if target.is_finite() {
            target.clamp(0.0, self.max_gain)
        } else {
            0.0
        };
        self.target = safe_target;
        let frames = ((self.sample_rate_hz * (duration_ms.max(1) as f64)) / 1000.0).max(1.0);
        self.step_per_frame = (self.target - self.current).abs() / frames;
    }

    #[inline]
    pub fn next_value(&mut self) -> f64 {
        if (self.current - self.target).abs() <= self.step_per_frame + 1e-9 {
            self.current = self.target;
        } else if self.current < self.target {
            self.current += self.step_per_frame;
        } else {
            self.current -= self.step_per_frame;
        }
        self.current
    }

    #[inline]
    pub fn current(&self) -> f64 {
        self.current
    }

    #[inline]
    pub fn is_settled(&self) -> bool {
        (self.current - self.target).abs() <= 1e-6
    }
}

/// Complete real-time gain staging processor matching `docs/architecture.md`.
pub struct GainStageProcessor {
    sample_rate_hz: u32,
    limiter: SafetyLimiter,
    transport_ramp: SmoothGainRamp,
    master_ramp: SmoothGainRamp,
    static_trim_ramp: SmoothGainRamp,
    /// Active smooth fade-out-and-pause flag (`Shift+Space`).
    fading_out_to_pause: bool,
}

impl GainStageProcessor {
    pub fn new(sample_rate_hz: u32) -> Self {
        Self {
            sample_rate_hz,
            limiter: SafetyLimiter::new(sample_rate_hz),
            transport_ramp: SmoothGainRamp::new_with_max(sample_rate_hz, 0.0, 1.0),
            master_ramp: SmoothGainRamp::new_with_max(sample_rate_hz, 1.0, 4.0),
            // Support full +24 dB LUFS auto boost + +12 dB manual trim (+36 dB = 63.1x linear).
            static_trim_ramp: SmoothGainRamp::new_with_max(sample_rate_hz, 1.0, 64.0),
            fading_out_to_pause: false,
        }
    }

    pub fn snap_transport_silent(&mut self) {
        self.fading_out_to_pause = false;
        self.transport_ramp.snap_to(0.0);
    }

    pub fn master_gain(&self) -> f64 {
        self.master_ramp.current()
    }

    pub fn trigger_fade_in(&mut self, micro_fade_ms: u32) {
        self.fading_out_to_pause = false;
        self.transport_ramp.set_target(1.0, micro_fade_ms);
    }

    pub fn trigger_quick_pause(&mut self, micro_fade_ms: u32) {
        self.fading_out_to_pause = false;
        self.transport_ramp.set_target(0.0, micro_fade_ms);
    }

    pub fn trigger_fade_out_pause(&mut self, fade_out_ms: u32) {
        self.fading_out_to_pause = true;
        self.transport_ramp.set_target(0.0, fade_out_ms);
    }

    pub fn is_fading_out_to_pause(&self) -> bool {
        self.fading_out_to_pause
    }

    pub fn transport_gain(&self) -> f64 {
        self.transport_ramp.current()
    }

    pub fn transport_settled_silent(&self) -> bool {
        self.transport_ramp.current() <= 1e-5 && self.transport_ramp.is_settled()
    }

    pub fn update_targets(&mut self, params: &DspParams) {
        let master_target = if params.muted {
            0.0
        } else {
            db_to_linear(params.master_volume_db)
        };
        let static_trim = db_to_linear(params.lufs_trim_db + params.track_trim_db);
        // Smooth master and trim transitions over micro-fade duration (at least 8 ms) to avoid zipper noise.
        let smooth_ms = params.micro_fade_ms.max(8);
        self.master_ramp.set_target(master_target, smooth_ms);
        self.static_trim_ramp.set_target(static_trim, smooth_ms);
    }

    pub fn reset_limiter(&mut self) {
        self.limiter.reset();
    }

    /// Process a single stereo sample pair at `time_ms`, returning `(out_left, out_right, limiter_gr_db)`.
    #[inline]
    pub fn process_frame(
        &mut self,
        in_left: f32,
        in_right: f32,
        time_ms: f64,
        params: &DspParams,
    ) -> (f32, f32, f32) {
        // 1 + 2: LUFS auto-trim + manual track trim (de-zippered)
        let trim_lin = self.static_trim_ramp.next_value();
        // 3: Volume envelope curve at current timeline position
        let env_lin = params.envelope.evaluate_linear(time_ms);
        // 4: Transport click-free micro-fade / fade-out pause ramp
        let trans_lin = self.transport_ramp.next_value();
        if self.fading_out_to_pause && self.transport_settled_silent() {
            self.fading_out_to_pause = false;
        }

        let pre_lim_gain = (trim_lin * env_lin * trans_lin) as f32;
        let mut l = in_left * pre_lim_gain;
        let mut r = in_right * pre_lim_gain;

        // 5: True Peak safety limiter (when enabled)
        let gr_db = if params.protection_mode == ProtectionMode::TruePeakLimiter {
            let ceiling_lin = db_to_linear(params.true_peak_ceiling_dbtp).clamp(0.05, 1.0);
            self.limiter.process(&mut l, &mut r, ceiling_lin)
        } else {
            0.0
        };

        // 6: Master output volume & Mute (de-zippered)
        let master_lin = self.master_ramp.next_value() as f32;
        l *= master_lin;
        r *= master_lin;

        (l, r, gr_db)
    }

    pub fn sample_rate_hz(&self) -> u32 {
        self.sample_rate_hz
    }
}

/// Line-check test tone modes for PA pre-show speaker/channel verification.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TestToneMode {
    Off,
    Sine1kLeft,
    Sine1kRight,
    Sine1kStereo,
}

/// Zero-allocation `-20 dBFS` 1 kHz line-check oscillator with per-channel click-free ramps.
pub struct TestToneGenerator {
    sample_rate_hz: f64,
    phase: f64,
    mode: TestToneMode,
    ramp_left: SmoothGainRamp,
    ramp_right: SmoothGainRamp,
}

impl TestToneGenerator {
    pub fn new(sample_rate_hz: u32) -> Self {
        Self {
            sample_rate_hz: (sample_rate_hz.max(8_000)) as f64,
            phase: 0.0,
            mode: TestToneMode::Off,
            ramp_left: SmoothGainRamp::new_with_max(sample_rate_hz, 0.0, 1.0),
            ramp_right: SmoothGainRamp::new_with_max(sample_rate_hz, 0.0, 1.0),
        }
    }

    pub fn set_mode(&mut self, mode: TestToneMode) {
        self.mode = mode;
        let (target_l, target_r) = match mode {
            TestToneMode::Off => (0.0, 0.0),
            TestToneMode::Sine1kLeft => (1.0, 0.0),
            TestToneMode::Sine1kRight => (0.0, 1.0),
            TestToneMode::Sine1kStereo => (1.0, 1.0),
        };
        self.ramp_left.set_target(target_l, 15);
        self.ramp_right.set_target(target_r, 15);
    }

    pub fn mode(&self) -> TestToneMode {
        self.mode
    }

    #[inline]
    pub fn next_frame(&mut self) -> (f32, f32) {
        let gl = self.ramp_left.next_value();
        let gr = self.ramp_right.next_value();
        if gl <= 1e-6 && gr <= 1e-6 {
            return (0.0, 0.0);
        }
        // -20 dBFS amplitude (0.1 linear) -> safe for PA line check without startling the room.
        const AMP_MINUS_20_DBFS: f64 = 0.1;
        let osc = self.phase.sin() * AMP_MINUS_20_DBFS;
        self.phase += 2.0 * std::f64::consts::PI * 1000.0 / self.sample_rate_hz;
        if self.phase > std::f64::consts::TAU {
            self.phase -= std::f64::consts::TAU;
        }
        ((osc * gl) as f32, (osc * gr) as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn micro_fade_eliminates_dc_step_pop() {
        let sr = 48_000;
        let mut dsp = GainStageProcessor::new(sr);
        let params = DspParams {
            micro_fade_ms: 10,
            ..Default::default()
        };
        dsp.update_targets(&params);
        dsp.trigger_fade_in(10);

        let mut prev = 0.0_f32;
        let mut max_step = 0.0_f32;
        for i in 0..600 {
            let (l, _, _) = dsp.process_frame(0.5, 0.5, (i as f64) * 1000.0 / (sr as f64), &params);
            let step = (l - prev).abs();
            if step > max_step {
                max_step = step;
            }
            prev = l;
        }
        // 10 ms at 48 kHz = 480 samples -> step per sample should be ~0.5/480 (~0.001), far below a pop!
        assert!(max_step < 0.005, "max step too large (click risk): {max_step}");
        assert!((prev - 0.5).abs() < 0.01, "final amplitude={prev}");
    }

    #[test]
    fn safety_limiter_caps_overdriven_signal_below_ceiling() {
        let sr = 48_000;
        let mut dsp = GainStageProcessor::new(sr);
        let params = DspParams {
            lufs_trim_db: 12.0,
            protection_mode: ProtectionMode::TruePeakLimiter,
            true_peak_ceiling_dbtp: -1.0,
            micro_fade_ms: 2,
            ..Default::default()
        };
        dsp.update_targets(&params);
        dsp.trigger_fade_in(2);

        let ceiling_lin = db_to_linear(-1.0) as f32;
        let mut max_out = 0.0_f32;
        let mut min_gr = 0.0_f32;
        for i in 0..2000 {
            let s = (2.0 * std::f32::consts::PI * 440.0 * (i as f32) / (sr as f32)).sin() * 0.9;
            let (l, _, gr) = dsp.process_frame(s, s, 0.0, &params);
            max_out = max_out.max(l.abs());
            min_gr = min_gr.min(gr);
        }
        assert!(max_out <= ceiling_lin + 1e-4, "exceeded ceiling: {max_out} > {ceiling_lin}");
        assert!(min_gr < -3.0, "expected limiter gain reduction, got {min_gr}");
    }

    #[test]
    fn static_trim_supports_above_12db_lufs_boost() {
        let sr = 48_000;
        let mut dsp = GainStageProcessor::new(sr);
        let params = DspParams {
            lufs_trim_db: 18.0,
            protection_mode: ProtectionMode::Off,
            micro_fade_ms: 2,
            ..Default::default()
        };
        dsp.update_targets(&params);
        dsp.trigger_fade_in(2);

        let mut last = 0.0_f32;
        for _ in 0..2000 {
            let (l, _, _) = dsp.process_frame(0.05, 0.05, 0.0, &params);
            last = l;
        }
        let expected = (0.05 * db_to_linear(18.0)) as f32; // ~0.397
        assert!((last - expected).abs() < 0.01, "expected {expected}, got {last}");
    }

    #[test]
    fn test_tone_fades_out_smoothly_without_hard_cut() {
        let sr = 48_000;
        let mut tone = TestToneGenerator::new(sr);
        tone.set_mode(TestToneMode::Sine1kStereo);
        let mut prev_l = 0.0_f32;
        for _ in 0..1000 {
            let (l, _) = tone.next_frame();
            prev_l = l;
        }
        tone.set_mode(TestToneMode::Off);
        let (after_first_l, _) = tone.next_frame();
        assert!(
            (after_first_l - prev_l).abs() < 0.02,
            "hard click on tone off: prev={prev_l}, next={after_first_l}"
        );
        for _ in 0..1200 {
            let _ = tone.next_frame();
        }
        assert_eq!(tone.next_frame(), (0.0, 0.0));
    }
}
