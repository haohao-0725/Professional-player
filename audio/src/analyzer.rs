use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::UNIX_EPOCH;

use ebur128::{EbuR128, Mode};
use pp_core::loudness::{linear_to_db, LoudnessAnalysis, SILENCE_FLOOR_DB};

use crate::decoder::StreamingDecoder;
use crate::waveform::{TrackAnalysisBundle, WaveformData};
use crate::AudioError;

/// Default high-resolution waveform column count (detailed even at 16x zoom).
pub const DEFAULT_WAVEFORM_BUCKETS: usize = 3600;

/// Compute a fast read-only file fingerprint (`<size>-<mtime>-<fnv1a-head-tail>`).
pub fn file_fingerprint(path: &Path) -> Result<String, AudioError> {
    let path_label = path.display().to_string();
    let meta = fs::metadata(path).map_err(|source| AudioError::Io {
        path: path_label.clone(),
        source,
    })?;
    let size = meta.len();
    let mtime_nanos = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let mut file = File::open(path).map_err(|source| AudioError::Io {
        path: path_label.clone(),
        source,
    })?;

    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut chunk = [0_u8; 8192];
    let head_read = file.read(&mut chunk).unwrap_or(0);
    fnv1a_update(&mut hash, &chunk[..head_read]);

    if size > 16384 {
        let mid_offset = (size / 2).saturating_sub(4096);
        if file.seek(SeekFrom::Start(mid_offset)).is_ok() {
            let mid_read = file.read(&mut chunk).unwrap_or(0);
            fnv1a_update(&mut hash, &chunk[..mid_read]);
        }
    }

    if size > 8192 {
        let tail_offset = size.saturating_sub(8192);
        if file.seek(SeekFrom::Start(tail_offset)).is_ok() {
            let tail_read = file.read(&mut chunk).unwrap_or(0);
            fnv1a_update(&mut hash, &chunk[..tail_read]);
        }
    }

    Ok(format!("{size:x}-{mtime_nanos:x}-{hash:016x}"))
}

fn fnv1a_update(hash: &mut u64, bytes: &[u8]) {
    for &b in bytes {
        *hash ^= b as u64;
        *hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
}

/// Analyze an audio file in a single streaming read-only pass:
/// computes EBU R128 Integrated LUFS, True Peak (dBTP), and a detailed dual-layer Peak/RMS waveform.
pub fn analyze_audio_file(
    path: &Path,
    target_buckets: usize,
) -> Result<TrackAnalysisBundle, AudioError> {
    let fingerprint = file_fingerprint(path)?;
    let mut decoder = StreamingDecoder::open(path)?;
    let info = decoder.info().clone();

    let mut r128 = EbuR128::new(2, info.sample_rate_hz, Mode::I | Mode::TRUE_PEAK)
        .map_err(|e| AudioError::Loudness(format!("ebur128 init failed: {e}")))?;

    // Collect compact per-chunk mini-summaries (~100 ms / 1024-frame blocks) so memory stays tiny
    // even for multi-hour lossless files, then fold cleanly into `target_buckets`.
    const MINI_BLOCK: usize = 512;
    let mut mini_pl: Vec<f32> = Vec::with_capacity(8192);
    let mut mini_pr: Vec<f32> = Vec::with_capacity(8192);
    let mut mini_sq: Vec<f64> = Vec::with_capacity(8192);
    let mut mini_n: Vec<u32> = Vec::with_capacity(8192);

    let mut cur_pl = 0.0_f32;
    let mut cur_pr = 0.0_f32;
    let mut cur_sq = 0.0_f64;
    let mut cur_n = 0_u32;

    let mut pkt_l = Vec::with_capacity(4096);
    let mut pkt_r = Vec::with_capacity(4096);
    let mut interleaved = Vec::with_capacity(8192);
    let mut total_frames: u64 = 0;

    loop {
        pkt_l.clear();
        pkt_r.clear();
        let n = decoder.next_stereo_packet(&mut pkt_l, &mut pkt_r)?;
        if n == 0 {
            break;
        }
        total_frames += n as u64;

        interleaved.clear();
        interleaved.reserve(n * 2);
        for i in 0..n {
            let l = pkt_l[i];
            let r = pkt_r[i];
            interleaved.push(l);
            interleaved.push(r);

            cur_pl = cur_pl.max(l.abs());
            cur_pr = cur_pr.max(r.abs());
            cur_sq += 0.5 * ((l as f64) * (l as f64) + (r as f64) * (r as f64));
            cur_n += 1;
            if cur_n as usize >= MINI_BLOCK {
                mini_pl.push(cur_pl.min(1.0));
                mini_pr.push(cur_pr.min(1.0));
                mini_sq.push(cur_sq);
                mini_n.push(cur_n);
                cur_pl = 0.0;
                cur_pr = 0.0;
                cur_sq = 0.0;
                cur_n = 0;
            }
        }

        r128.add_frames_f32(&interleaved)
            .map_err(|e| AudioError::Loudness(format!("ebur128 add_frames failed: {e}")))?;
    }

    if cur_n > 0 {
        mini_pl.push(cur_pl.min(1.0));
        mini_pr.push(cur_pr.min(1.0));
        mini_sq.push(cur_sq);
        mini_n.push(cur_n);
    }

    let duration_ms = if info.sample_rate_hz > 0 {
        ((total_frames as u128) * 1000 / (info.sample_rate_hz as u128)) as u64
    } else {
        info.duration_ms
    };

    let integrated_lufs = match r128.loudness_global() {
        Ok(v) if v.is_finite() => v,
        _ => -70.0,
    };

    let tp_l = r128.true_peak(0).unwrap_or(0.0);
    let tp_r = r128.true_peak(1).unwrap_or(0.0);
    let true_peak_lin = tp_l.max(tp_r);
    let true_peak_dbtp = if true_peak_lin > 1e-6 {
        linear_to_db(true_peak_lin)
    } else {
        SILENCE_FLOOR_DB
    };

    // Fold mini blocks into target waveform buckets.
    let total_mini = mini_pl.len();
    let bucket_count = if total_mini == 0 {
        0
    } else {
        target_buckets.clamp(1, total_mini)
    };
    let mut peak_left = Vec::with_capacity(bucket_count);
    let mut peak_right = Vec::with_capacity(bucket_count);
    let mut rms = Vec::with_capacity(bucket_count);

    for b in 0..bucket_count {
        let start = (b as u128 * total_mini as u128 / bucket_count as u128) as usize;
        let end = (((b + 1) as u128 * total_mini as u128 / bucket_count as u128) as usize)
            .max(start + 1)
            .min(total_mini);
        let mut pl = 0.0_f32;
        let mut pr = 0.0_f32;
        let mut sq = 0.0_f64;
        let mut cnt = 0_u64;
        for i in start..end {
            pl = pl.max(mini_pl[i]);
            pr = pr.max(mini_pr[i]);
            sq += mini_sq[i];
            cnt += mini_n[i] as u64;
        }
        peak_left.push(pl);
        peak_right.push(pr);
        let rms_val = if cnt > 0 {
            (sq / (cnt as f64)).sqrt().min(1.0) as f32
        } else {
            0.0
        };
        rms.push(rms_val);
    }

    let loudness = LoudnessAnalysis {
        integrated_lufs,
        true_peak_dbtp,
        duration_ms,
        sample_rate_hz: info.sample_rate_hz,
        channels: info.channels,
        codec: info.codec,
    };

    let waveform = WaveformData {
        schema_version: 1,
        duration_ms,
        sample_rate_hz: info.sample_rate_hz,
        channels: info.channels,
        bucket_count,
        peak_left,
        peak_right,
        rms,
    };

    Ok(TrackAnalysisBundle {
        schema_version: TrackAnalysisBundle::SCHEMA_VERSION,
        fingerprint,
        loudness,
        waveform,
    })
}

/// Load a cached analysis bundle by file fingerprint, or compute and store it in `cache_dir`.
pub fn load_or_analyze_cached(
    path: &Path,
    cache_dir: &Path,
) -> Result<TrackAnalysisBundle, AudioError> {
    let fp = file_fingerprint(path)?;
    let cache_path = cache_dir.join(format!("{fp}.json"));
    if let Ok(raw) = fs::read_to_string(&cache_path) {
        if let Ok(bundle) = serde_json::from_str::<TrackAnalysisBundle>(&raw) {
            if bundle.schema_version == TrackAnalysisBundle::SCHEMA_VERSION
                && bundle.fingerprint == fp
            {
                return Ok(bundle);
            }
        }
    }

    let bundle = analyze_audio_file(path, DEFAULT_WAVEFORM_BUCKETS)?;
    let _ = fs::create_dir_all(cache_dir);
    if let Ok(serialized) = serde_json::to_string(&bundle) {
        let nonce = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp_cache = cache_dir.join(format!("{fp}.{}.{nonce:x}.tmp", std::process::id()));
        if fs::write(&tmp_cache, serialized).is_ok()
            && fs::rename(&tmp_cache, &cache_path).is_err()
        {
            let _ = fs::remove_file(&tmp_cache);
        }
    }
    Ok(bundle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;

    #[test]
    fn analyzes_synthetic_sine_wav_lufs_and_waveform() {
        let tmp = std::env::temp_dir().join("pp_test_sine_1khz.wav");
        let sr = 48_000_u32;
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: sr,
            bits_per_sample: 24,
            sample_format: hound::SampleFormat::Int,
        };
        // -18 dBFS RMS per channel -> peak = 10^(-18/20) * sqrt(2)
        let peak_amp = 10.0_f64.powf(-18.0 / 20.0) * std::f64::consts::SQRT_2;
        let scale = 8_388_607.0_f64;
        {
            let mut w = hound::WavWriter::create(&tmp, spec).expect("create wav");
            for i in 0..(sr * 2) {
                let s = (peak_amp * (2.0 * PI * 1000.0 * (i as f64) / (sr as f64)).sin() * scale)
                    .round() as i32;
                w.write_sample(s).unwrap();
                w.write_sample(s).unwrap();
            }
            w.finalize().unwrap();
        }

        let bundle = analyze_audio_file(&tmp, 200).expect("analyze");
        let _ = fs::remove_file(&tmp);

        assert_eq!(bundle.loudness.sample_rate_hz, sr);
        assert_eq!(bundle.loudness.channels, 2);
        assert!((bundle.loudness.duration_ms as i64 - 2000).abs() <= 5);
        // Stereo 1 kHz sine at -18 dBFS RMS/ch -> integrated loudness ~ -15.0 LUFS.
        assert!(
            (bundle.loudness.integrated_lufs - (-15.0)).abs() < 0.4,
            "lufs={}",
            bundle.loudness.integrated_lufs
        );
        // True peak should match ~ -14.99 dBTP.
        assert!(
            (bundle.loudness.true_peak_dbtp - (-14.99)).abs() < 0.25,
            "dbtp={}",
            bundle.loudness.true_peak_dbtp
        );
        assert!(!bundle.waveform.peak_left.is_empty());
        assert!(bundle.waveform.peak_left[10] > 0.15);
    }
}
