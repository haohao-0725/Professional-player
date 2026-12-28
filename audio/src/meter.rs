use serde::{Deserialize, Serialize};

use pp_core::loudness::{dbfs_to_vu, linear_to_db, SILENCE_FLOOR_DB};

/// Snapshot of all real-time audio meters sent to the UI at 30–60 Hz.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeterSnapshot {
    pub peak_left_db: f64,
    pub peak_right_db: f64,
    pub peak_hold_left_db: f64,
    pub peak_hold_right_db: f64,
    pub rms_left_db: f64,
    pub rms_right_db: f64,
    pub true_peak_dbtp: f64,
    pub momentary_lufs: f64,
    pub short_term_lufs: f64,
    pub vu_left: f64,
    pub vu_right: f64,
    pub limiter_gr_db: f64,
    pub clipped: bool,
}

impl Default for MeterSnapshot {
    fn default() -> Self {
        Self {
            peak_left_db: SILENCE_FLOOR_DB,
            peak_right_db: SILENCE_FLOOR_DB,
            peak_hold_left_db: SILENCE_FLOOR_DB,
            peak_hold_right_db: SILENCE_FLOOR_DB,
            rms_left_db: SILENCE_FLOOR_DB,
            rms_right_db: SILENCE_FLOOR_DB,
            true_peak_dbtp: SILENCE_FLOOR_DB,
            momentary_lufs: -70.0,
            short_term_lufs: -70.0,
            vu_left: -20.0,
            vu_right: -20.0,
            limiter_gr_db: 0.0,
            clipped: false,
        }
    }
}

/// Direct Form II Transposed biquad filter (zero heap allocations).
#[derive(Debug, Clone, Copy, Default)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    #[inline]
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    /// ITU-R BS.1770-4 Stage 1 high-shelf pre-filter adapted to `sample_rate_hz`.
    fn k_weight_stage1(sample_rate_hz: f64) -> Self {
        // Analog prototype parameters from ITU-R BS.1770-4 / Brecht De Man (2018).
        let db = 3.999_843_853_973_347;
        let f0 = 1_681.974_450_955_533;
        let q = 0.707_175_236_955_419_6;
        let k = (std::f64::consts::PI * f0 / sample_rate_hz).tan();
        let vh = 10.0_f64.powf(db / 20.0);
        let vb = vh.powf(0.499_666_774_154_541_6);
        let a0 = 1.0 + k / q + k * k;
        Self {
            b0: (vh + vb * k / q + k * k) / a0,
            b1: 2.0 * (k * k - vh) / a0,
            b2: (vh - vb * k / q + k * k) / a0,
            a1: 2.0 * (k * k - 1.0) / a0,
            a2: (1.0 - k / q + k * k) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// ITU-R BS.1770-4 Stage 2 revised low-frequency B-weighting (RLB) high-pass filter.
    fn k_weight_stage2(sample_rate_hz: f64) -> Self {
        let f0 = 38.135_470_876_024_44;
        let q = 0.500_327_037_323_877_3;
        let k = (std::f64::consts::PI * f0 / sample_rate_hz).tan();
        let a0 = 1.0 + k / q + k * k;
        Self {
            b0: 1.0 / a0,
            b1: -2.0 / a0,
            b2: 1.0 / a0,
            a1: 2.0 * (k * k - 1.0) / a0,
            a2: (1.0 - k / q + k * k) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }
}

/// Zero-allocation real-time multi-mode stereo audio meter (dBFS, True Peak, LUFS, Analog VU).
///
/// Designed to run inside the real-time audio callback thread without ever allocating.
pub struct RealtimeMeter {
    sample_rate_hz: f64,
    vu_calibration_dbfs: f64,

    // dBFS peak & RMS state (exponential smoothing).
    peak_left: f64,
    peak_right: f64,
    peak_hold_left: f64,
    peak_hold_right: f64,
    peak_hold_frames_left: u32,
    peak_hold_frames_right: u32,
    rms_sq_left: f64,
    rms_sq_right: f64,
    true_peak_linear: f64,
    clipped: bool,
    limiter_gr_db: f64,

    // Cubic Hermite history per channel for 4x inter-sample True Peak estimation.
    tp_hist_l: [f64; 4],
    tp_hist_r: [f64; 4],

    // Analog VU ballistic filter state (IEC 60268-17 ~300 ms rise/fall + 2nd-order damping).
    vu_env_left: f64,
    vu_vel_left: f64,
    vu_env_right: f64,
    vu_vel_right: f64,

    // ITU-R BS.1770-4 K-weighting filters and fixed 100 ms ring buffer (30 blocks = 3.0 s).
    kw1_l: Biquad,
    kw2_l: Biquad,
    kw1_r: Biquad,
    kw2_r: Biquad,
    block_frames_target: usize,
    block_frame_count: usize,
    block_energy_sum: f64,
    blocks_100ms: [f64; 30],
    block_cursor: usize,
    blocks_filled: usize,

    // Cached coefficients.
    peak_decay_coeff: f64,
    rms_coeff: f64,
    hold_frames_limit: u32,
    vu_omega_dt: f64,
}

impl RealtimeMeter {
    pub fn new(sample_rate_hz: u32, vu_calibration_dbfs: f64) -> Self {
        let sr = (sample_rate_hz.max(8_000)) as f64;
        let block_frames_target = ((sr * 0.1).round() as usize).max(1);
        // Peak ballistics decay ~20 dB/sec, RMS window ~150 ms.
        let peak_decay_coeff = (-1.0 / (sr * 0.35)).exp();
        let rms_coeff = (-1.0 / (sr * 0.15)).exp();
        let hold_frames_limit = (sr * 1.4).round() as u32;
        // 2nd-order VU ballistic natural frequency (~10.5 rad/s -> ~300 ms rise to 99%, slight natural overshoot).
        let vu_omega_dt = 10.5 / sr;

        Self {
            sample_rate_hz: sr,
            vu_calibration_dbfs,
            peak_left: 0.0,
            peak_right: 0.0,
            peak_hold_left: 0.0,
            peak_hold_right: 0.0,
            peak_hold_frames_left: 0,
            peak_hold_frames_right: 0,
            rms_sq_left: 0.0,
            rms_sq_right: 0.0,
            true_peak_linear: 0.0,
            clipped: false,
            limiter_gr_db: 0.0,
            tp_hist_l: [0.0; 4],
            tp_hist_r: [0.0; 4],
            vu_env_left: 0.0,
            vu_vel_left: 0.0,
            vu_env_right: 0.0,
            vu_vel_right: 0.0,
            kw1_l: Biquad::k_weight_stage1(sr),
            kw2_l: Biquad::k_weight_stage2(sr),
            kw1_r: Biquad::k_weight_stage1(sr),
            kw2_r: Biquad::k_weight_stage2(sr),
            block_frames_target,
            block_frame_count: 0,
            block_energy_sum: 0.0,
            blocks_100ms: [0.0; 30],
            block_cursor: 0,
            blocks_filled: 0,
            peak_decay_coeff,
            rms_coeff,
            hold_frames_limit,
            vu_omega_dt,
        }
    }

    pub fn set_vu_calibration(&mut self, calibration_dbfs: f64) {
        self.vu_calibration_dbfs = calibration_dbfs.clamp(-24.0, -8.0);
    }

    pub fn clear_clip_and_holds(&mut self) {
        self.clipped = false;
        self.peak_hold_left = self.peak_left;
        self.peak_hold_right = self.peak_right;
        self.true_peak_linear = self.peak_left.max(self.peak_right);
    }

    pub fn reset(&mut self) {
        let sr = self.sample_rate_hz as u32;
        let cal = self.vu_calibration_dbfs;
        *self = Self::new(sr, cal);
        self.kw1_l.reset();
        self.kw2_l.reset();
        self.kw1_r.reset();
        self.kw2_r.reset();
    }

    /// Feed a single stereo output frame `(left, right)` and current limiter gain reduction (<= 0 dB).
    #[inline]
    pub fn process_frame(&mut self, left: f32, right: f32, limiter_gr_db: f32) {
        let l = if left.is_finite() { left as f64 } else { 0.0 };
        let r = if right.is_finite() { right as f64 } else { 0.0 };
        let abs_l = l.abs();
        let abs_r = r.abs();

        // 1) Stereo dBFS Peak + Peak Hold
        if abs_l >= self.peak_left {
            self.peak_left = abs_l;
        } else {
            self.peak_left *= self.peak_decay_coeff;
        }
        if abs_r >= self.peak_right {
            self.peak_right = abs_r;
        } else {
            self.peak_right *= self.peak_decay_coeff;
        }

        if abs_l >= self.peak_hold_left {
            self.peak_hold_left = abs_l;
            self.peak_hold_frames_left = self.hold_frames_limit;
        } else if self.peak_hold_frames_left > 0 {
            self.peak_hold_frames_left -= 1;
        } else {
            self.peak_hold_left *= self.peak_decay_coeff;
        }

        if abs_r >= self.peak_hold_right {
            self.peak_hold_right = abs_r;
            self.peak_hold_frames_right = self.hold_frames_limit;
        } else if self.peak_hold_frames_right > 0 {
            self.peak_hold_frames_right -= 1;
        } else {
            self.peak_hold_right *= self.peak_decay_coeff;
        }

        // 2) Stereo RMS
        self.rms_sq_left = self.rms_coeff * self.rms_sq_left + (1.0 - self.rms_coeff) * (l * l);
        self.rms_sq_right = self.rms_coeff * self.rms_sq_right + (1.0 - self.rms_coeff) * (r * r);

        // 3) 4x Catmull-Rom inter-sample True Peak estimation
        self.tp_hist_l.rotate_left(1);
        self.tp_hist_l[3] = l;
        self.tp_hist_r.rotate_left(1);
        self.tp_hist_r[3] = r;
        let tp = estimate_true_peak_4x(&self.tp_hist_l).max(estimate_true_peak_4x(&self.tp_hist_r));
        if tp >= self.true_peak_linear {
            self.true_peak_linear = tp;
        } else {
            self.true_peak_linear *= self.peak_decay_coeff;
        }
        if tp > 1.001 {
            self.clipped = true;
        }

        // Track maximum recent limiter gain reduction (negative dB) with smooth release.
        let gr = if limiter_gr_db.is_finite() {
            limiter_gr_db as f64
        } else {
            0.0
        };
        if gr < self.limiter_gr_db {
            self.limiter_gr_db = gr;
        } else {
            self.limiter_gr_db *= self.peak_decay_coeff;
        }

        // 4) Analog VU Ballistics (2nd-order critically damped with zeta = 0.85 for subtle authentic swing)
        // Full-wave average rectifier scaled by pi / (2 * sqrt(2)) = 1.11072 so 1 kHz sine reads exact RMS.
        const RECTIFIER_TO_RMS: f64 = 1.110_720_734_539_591_5;
        let target_vu_l = abs_l * RECTIFIER_TO_RMS;
        let target_vu_r = abs_r * RECTIFIER_TO_RMS;
        let w = self.vu_omega_dt;
        const TWO_ZETA: f64 = 1.72; // zeta = 0.86 -> ~1% natural analog overshoot
        let acc_l = w * w * (target_vu_l - self.vu_env_left) - TWO_ZETA * w * self.vu_vel_left;
        self.vu_vel_left += acc_l;
        self.vu_env_left = (self.vu_env_left + self.vu_vel_left).max(0.0);

        let acc_r = w * w * (target_vu_r - self.vu_env_right) - TWO_ZETA * w * self.vu_vel_right;
        self.vu_vel_right += acc_r;
        self.vu_env_right = (self.vu_env_right + self.vu_vel_right).max(0.0);

        // 5) Real-time ITU-R BS.1770-4 K-weighted energy into 100 ms sliding blocks
        let kl = self.kw2_l.process(self.kw1_l.process(l));
        let kr = self.kw2_r.process(self.kw1_r.process(r));
        self.block_energy_sum += kl * kl + kr * kr;
        self.block_frame_count += 1;
        if self.block_frame_count >= self.block_frames_target {
            let mean_sq = self.block_energy_sum / (self.block_frame_count as f64);
            self.blocks_100ms[self.block_cursor] = mean_sq;
            self.block_cursor = (self.block_cursor + 1) % 30;
            if self.blocks_filled < 30 {
                self.blocks_filled += 1;
            }
            self.block_energy_sum = 0.0;
            self.block_frame_count = 0;
        }
    }

    /// Capture current meter values for UI telemetry.
    pub fn snapshot(&self) -> MeterSnapshot {
        let rms_l_db = linear_to_db(self.rms_sq_left.sqrt());
        let rms_r_db = linear_to_db(self.rms_sq_right.sqrt());
        let vu_l_db = linear_to_db(self.vu_env_left);
        let vu_r_db = linear_to_db(self.vu_env_right);

        MeterSnapshot {
            peak_left_db: linear_to_db(self.peak_left),
            peak_right_db: linear_to_db(self.peak_right),
            peak_hold_left_db: linear_to_db(self.peak_hold_left),
            peak_hold_right_db: linear_to_db(self.peak_hold_right),
            rms_left_db: rms_l_db,
            rms_right_db: rms_r_db,
            true_peak_dbtp: linear_to_db(self.true_peak_linear),
            momentary_lufs: self.window_lufs(4),
            short_term_lufs: self.window_lufs(30),
            vu_left: dbfs_to_vu(vu_l_db, self.vu_calibration_dbfs),
            vu_right: dbfs_to_vu(vu_r_db, self.vu_calibration_dbfs),
            limiter_gr_db: self.limiter_gr_db,
            clipped: self.clipped,
        }
    }

    fn window_lufs(&self, max_blocks: usize) -> f64 {
        let count = self.blocks_filled.min(max_blocks);
        if count == 0 {
            return -70.0;
        }
        let mut sum = 0.0;
        for i in 0..count {
            let idx = (self.block_cursor + 30 - 1 - i) % 30;
            sum += self.blocks_100ms[idx];
        }
        let avg = sum / (count as f64);
        if avg <= 1e-10 {
            -70.0
        } else {
            (-0.691 + 10.0 * avg.log10()).clamp(-70.0, 6.0)
        }
    }
}

/// 4x oversampled Catmull-Rom inter-sample peak estimation over a 4-sample sliding window.
#[inline]
pub fn estimate_true_peak_4x(h: &[f64; 4]) -> f64 {
    let p0 = h[0];
    let p1 = h[1];
    let p2 = h[2];
    let p3 = h[3];
    let mut peak = p1.abs().max(p2.abs());
    for step in 1..4 {
        let t = (step as f64) * 0.25;
        let t2 = t * t;
        let t3 = t2 * t;
        let val = 0.5
            * ((2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3);
        let a = val.abs();
        if a > peak {
            peak = a;
        }
    }
    peak
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sine_wave_registers_accurate_dbfs_lufs_and_vu() {
        let sr = 48_000_u32;
        let mut meter = RealtimeMeter::new(sr, -18.0);
        // Stereo 1 kHz sine with RMS = -18 dBFS per channel (peak = -14.9897 dBFS).
        let rms_amp = 10.0_f64.powf(-18.0 / 20.0);
        let peak_amp = rms_amp * std::f64::consts::SQRT_2;

        for i in 0..(sr * 2) {
            let phase = 2.0 * std::f64::consts::PI * 1000.0 * (i as f64) / (sr as f64);
            let s = (peak_amp * phase.sin()) as f32;
            meter.process_frame(s, s, 0.0);
        }

        let snap = meter.snapshot();
        assert!((snap.rms_left_db - (-18.0)).abs() < 0.3, "rms={}", snap.rms_left_db);
        // Stereo sum of two -18 dBFS RMS channels is approximately -15.0 LUFS (-0.691 + 10*log10(2*rms^2) + ~0.7 dB K-weight).
        assert!(
            (snap.momentary_lufs - (-15.0)).abs() < 1.2,
            "momentary_lufs={}",
            snap.momentary_lufs
        );
        // At calibration -18 dBFS, -18 dBFS RMS sine should read near 0.0 VU.
        assert!(snap.vu_left.abs() < 0.5, "vu_left={}", snap.vu_left);
        assert!(!snap.clipped);
    }
}
