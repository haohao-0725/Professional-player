use serde::{Deserialize, Serialize};

use pp_core::loudness::LoudnessAnalysis;

/// High-resolution dual-layer (Peak + RMS) stereo/mono waveform payload for Canvas rendering.
///
/// Each bucket covers an equal slice of track duration (`duration_ms / bucket_count`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveformData {
    pub schema_version: u32,
    pub duration_ms: u64,
    pub sample_rate_hz: u32,
    pub channels: u16,
    pub bucket_count: usize,
    /// Peak amplitude `[0.0, 1.0]` per bucket for left channel (or mono).
    pub peak_left: Vec<f32>,
    /// Peak amplitude `[0.0, 1.0]` per bucket for right channel (mirrors left for mono).
    pub peak_right: Vec<f32>,
    /// RMS amplitude `[0.0, 1.0]` per bucket (combined energy body).
    pub rms: Vec<f32>,
}

/// Complete cached offline track analysis (loudness + detailed waveform).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAnalysisBundle {
    pub schema_version: u32,
    pub fingerprint: String,
    pub loudness: LoudnessAnalysis,
    pub waveform: WaveformData,
}

impl TrackAnalysisBundle {
    pub const SCHEMA_VERSION: u32 = 1;
}

/// Downsample arbitrary stereo float buffers into a detailed `WaveformData` with `target_buckets` columns.
pub fn build_waveform_from_stereo(
    left: &[f32],
    right: &[f32],
    sample_rate_hz: u32,
    channels: u16,
    target_buckets: usize,
) -> WaveformData {
    let total_frames = left.len().min(right.len());
    let duration_ms = if sample_rate_hz > 0 {
        ((total_frames as u128) * 1000 / (sample_rate_hz as u128)) as u64
    } else {
        0
    };
    if total_frames == 0 || target_buckets == 0 {
        return WaveformData {
            schema_version: 1,
            duration_ms,
            sample_rate_hz,
            channels,
            bucket_count: 0,
            peak_left: Vec::new(),
            peak_right: Vec::new(),
            rms: Vec::new(),
        };
    }

    let bucket_count = target_buckets.min(total_frames).max(1);
    let mut peak_left = Vec::with_capacity(bucket_count);
    let mut peak_right = Vec::with_capacity(bucket_count);
    let mut rms = Vec::with_capacity(bucket_count);

    for b in 0..bucket_count {
        let start = (b as u128 * total_frames as u128 / bucket_count as u128) as usize;
        let end = (((b + 1) as u128 * total_frames as u128 / bucket_count as u128) as usize)
            .max(start + 1)
            .min(total_frames);

        let mut pl = 0.0_f32;
        let mut pr = 0.0_f32;
        let mut sq_sum = 0.0_f64;
        for i in start..end {
            let l = left[i];
            let r = right[i];
            let al = l.abs();
            let ar = r.abs();
            if al > pl {
                pl = al;
            }
            if ar > pr {
                pr = ar;
            }
            sq_sum += 0.5 * ((l as f64) * (l as f64) + (r as f64) * (r as f64));
        }
        let n = (end - start).max(1) as f64;
        peak_left.push(pl.min(1.0));
        peak_right.push(pr.min(1.0));
        rms.push((sq_sum / n).sqrt().min(1.0) as f32);
    }

    WaveformData {
        schema_version: 1,
        duration_ms,
        sample_rate_hz,
        channels,
        bucket_count,
        peak_left,
        peak_right,
        rms,
    }
}
