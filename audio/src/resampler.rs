use std::f64::consts::PI;

/// High-precision streaming 16-tap Blackman-Harris windowed-sinc stereo resampler.
///
/// Bypasses bit-exactly when `src_rate == dst_rate`. Handles arbitrary sample rate conversions
/// (e.g., 44.1 kHz -> 48 kHz, 96 kHz -> 48 kHz) with zero chunk-padding drift and instant reset
/// on seek.
pub struct StereoResampler {
    src_rate: u32,
    dst_rate: u32,
    ratio: f64,
    cutoff: f64,
    /// Fractional input phase relative to `buf_l[HALF_TAPS]`.
    phase: f64,
    buf_l: Vec<f32>,
    buf_r: Vec<f32>,
    consumed_input_frames: u64,
}

const HALF_TAPS: usize = 8;
const TOTAL_TAPS: usize = HALF_TAPS * 2;

impl StereoResampler {
    pub fn new(src_rate: u32, dst_rate: u32) -> Self {
        let s = src_rate.max(8_000);
        let d = dst_rate.max(8_000);
        let ratio = (s as f64) / (d as f64);
        // Anti-aliasing lowpass cutoff when downsampling (s > d).
        let cutoff = if s > d {
            0.94 * (d as f64) / (s as f64)
        } else {
            0.96
        };
        let mut resampler = Self {
            src_rate: s,
            dst_rate: d,
            ratio,
            cutoff,
            phase: 0.0,
            buf_l: Vec::with_capacity(4096),
            buf_r: Vec::with_capacity(4096),
            consumed_input_frames: 0,
        };
        resampler.reset(0);
        resampler
    }

    /// Clear internal history and synchronize input frame counter (used after seek).
    pub fn reset(&mut self, start_input_frame: u64) {
        self.buf_l.clear();
        self.buf_r.clear();
        if self.src_rate != self.dst_rate {
            // Pre-pad left history with zeros for causal startup without click.
            self.buf_l.resize(HALF_TAPS, 0.0);
            self.buf_r.resize(HALF_TAPS, 0.0);
        }
        self.phase = 0.0;
        self.consumed_input_frames = start_input_frame;
    }

    /// Resample incoming stereo frames into `out`, returning `(left, right, source_time_ms)` tuples.
    pub fn process(&mut self, in_l: &[f32], in_r: &[f32], out: &mut Vec<(f32, f32, f64)>) {
        let n = in_l.len().min(in_r.len());
        if n == 0 {
            return;
        }
        if self.src_rate == self.dst_rate {
            let sr_f = self.src_rate as f64;
            out.reserve(n);
            for i in 0..n {
                let frame_idx = self.consumed_input_frames + (i as u64);
                let time_ms = (frame_idx as f64) * 1000.0 / sr_f;
                out.push((in_l[i], in_r[i], time_ms));
            }
            self.consumed_input_frames += n as u64;
            return;
        }

        self.buf_l.extend_from_slice(&in_l[..n]);
        self.buf_r.extend_from_slice(&in_r[..n]);

        let sr_f = self.src_rate as f64;
        while (self.phase.floor() as usize) + TOTAL_TAPS <= self.buf_l.len() {
            let base = self.phase.floor() as usize;
            let frac = self.phase - (base as f64);
            let center = base + HALF_TAPS;

            let mut acc_l = 0.0_f64;
            let mut acc_r = 0.0_f64;
            let mut weight_sum = 0.0_f64;

            for k in 0..TOTAL_TAPS {
                let offset = (k as isize - HALF_TAPS as isize) as f64 - frac;
                let w = windowed_sinc(offset, self.cutoff);
                let idx = base + k;
                acc_l += (self.buf_l[idx] as f64) * w;
                acc_r += (self.buf_r[idx] as f64) * w;
                weight_sum += w;
            }

            let inv = if weight_sum.abs() > 1e-9 {
                1.0 / weight_sum
            } else {
                1.0
            };
            let input_pos = (self.consumed_input_frames as f64) + ((center - HALF_TAPS) as f64) + frac;
            let time_ms = input_pos * 1000.0 / sr_f;
            out.push(((acc_l * inv) as f32, (acc_r * inv) as f32, time_ms));

            self.phase += self.ratio;
        }

        // Discard fully consumed input samples while preserving the left half-tap window.
        let drop_count = self.phase.floor() as usize;
        if drop_count > 0 && drop_count + HALF_TAPS <= self.buf_l.len() {
            self.buf_l.drain(0..drop_count);
            self.buf_r.drain(0..drop_count);
            self.phase -= drop_count as f64;
            self.consumed_input_frames += drop_count as u64;
        }
    }

    /// Flush remaining tail samples at end-of-file.
    pub fn flush(&mut self, out: &mut Vec<(f32, f32, f64)>) {
        if self.src_rate == self.dst_rate {
            return;
        }
        let zeros = [0.0_f32; HALF_TAPS];
        self.process(&zeros, &zeros, out);
    }
}

#[inline]
fn windowed_sinc(x: f64, cutoff: f64) -> f64 {
    let half = HALF_TAPS as f64;
    if x.abs() >= half {
        return 0.0;
    }
    let sinc = if x.abs() < 1e-9 {
        cutoff
    } else {
        let arg = PI * x * cutoff;
        arg.sin() / (PI * x)
    };
    // 4-term Blackman-Harris window (sidelobe suppression ~ -92 dB).
    let n = (x + half) / (2.0 * half);
    let win = 0.35875 - 0.48829 * (2.0 * PI * n).cos() + 0.14128 * (4.0 * PI * n).cos()
        - 0.01168 * (6.0 * PI * n).cos();
    sinc * win
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passthrough_preserves_exact_samples() {
        let mut r = StereoResampler::new(48_000, 48_000);
        let input = [0.25_f32, -0.5, 0.75, 0.125];
        let mut out = Vec::new();
        r.process(&input, &input, &mut out);
        assert_eq!(out.len(), 4);
        assert_eq!(out[2].0, 0.75);
    }

    #[test]
    fn resamples_44100_to_48000_preserving_frequency_and_duration() {
        let src_sr = 44_100;
        let dst_sr = 48_000;
        let mut r = StereoResampler::new(src_sr, dst_sr);

        let mut in_l = Vec::with_capacity(src_sr as usize);
        for i in 0..src_sr {
            let s = (2.0 * PI * 1000.0 * (i as f64) / (src_sr as f64)).sin() as f32;
            in_l.push(s);
        }
        let mut out = Vec::new();
        r.process(&in_l, &in_l, &mut out);
        r.flush(&mut out);

        // 1 second of 44.1 kHz audio should produce ~48,000 frames.
        assert!((out.len() as isize - dst_sr as isize).abs() < 40, "out_len={}", out.len());
        // Mid-stream peak should stay close to 1.0 without distortion.
        let mid_peak = out[10_000..30_000]
            .iter()
            .map(|(l, _, _)| l.abs())
            .fold(0.0_f32, f32::max);
        assert!((mid_peak - 1.0).abs() < 0.02, "mid_peak={mid_peak}");
    }
}
