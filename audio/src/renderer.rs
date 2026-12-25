use std::fs;
use std::path::{Path, PathBuf};

use hound::{SampleFormat, WavSpec, WavWriter};
use pp_core::envelope::VolumeEnvelope;
use pp_core::loudness::{db_to_linear, ProtectionMode};
use pp_core::settings::RenderOutputMode;

use crate::decoder::StreamingDecoder;
use crate::dsp::SafetyLimiter;
use crate::AudioError;

/// Parameters for offline lossless 24-bit WAV rendering/baking of a single track.
#[derive(Debug, Clone)]
pub struct RenderRequest {
    pub source_path: PathBuf,
    pub output_mode: RenderOutputMode,
    pub file_suffix: String,
    pub lufs_trim_db: f64,
    pub track_trim_db: f64,
    pub envelope: VolumeEnvelope,
    pub protection_mode: ProtectionMode,
    pub true_peak_ceiling_dbtp: f64,
    pub in_point_ms: Option<u64>,
    pub out_point_ms: Option<u64>,
}

/// Result of an offline track render operation.
#[derive(Debug, Clone)]
pub struct RenderResult {
    pub output_path: PathBuf,
    pub replaced_original: bool,
    pub duration_ms: u64,
    pub sample_rate_hz: u32,
}

/// Render a track's LUFS trim, manual trim, volume envelope, and safety limiter into lossless 24-bit WAV.
///
/// - `NewFileHideOriginal`: writes `<stem><suffix>.wav` next to the source file; original stays untouched.
/// - `OverwriteOriginal`: only permitted for `.wav` originals; writes to a sibling temp file first and
///   atomically replaces the original after flush so partial writes can never corrupt audio.
pub fn render_adjusted_wav(req: &RenderRequest) -> Result<RenderResult, AudioError> {
    let ext_lower = req
        .source_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    let (final_path, replaced_original) = match req.output_mode {
        RenderOutputMode::OverwriteOriginal => {
            if ext_lower != "wav" {
                return Err(AudioError::Render(
                    "overwrite mode only supports WAV files to avoid destructive lossy re-encoding; please switch to 'New File (Hide Original)' in Settings".to_string(),
                ));
            }
            (req.source_path.clone(), true)
        }
        RenderOutputMode::NewFileHideOriginal => {
            let parent = req
                .source_path
                .parent()
                .unwrap_or_else(|| Path::new("."));
            let stem = req
                .source_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("track");
            let suffix = if req.file_suffix.trim().is_empty() {
                " [PP]"
            } else {
                req.file_suffix.as_str()
            };
            let candidate = if stem.ends_with(suffix) {
                parent.join(format!("{stem}.wav"))
            } else {
                parent.join(format!("{stem}{suffix}.wav"))
            };
            (candidate, false)
        }
    };

    let tmp_path = final_path.with_extension("pp-render-tmp.wav");

    let mut decoder = StreamingDecoder::open(&req.source_path)?;
    let info = decoder.info().clone();
    let sr = info.sample_rate_hz;
    let start_ms = req.in_point_ms.unwrap_or(0);
    let mut frame_index: u64 = if start_ms > 0 {
        decoder.seek_ms(start_ms).unwrap_or(0)
    } else {
        0
    };
    let end_ms = req.out_point_ms.filter(|&e| e > start_ms);
    let spec = WavSpec {
        channels: 2,
        sample_rate: sr,
        bits_per_sample: 24,
        sample_format: SampleFormat::Int,
    };

    let mut writer = WavWriter::create(&tmp_path, spec).map_err(|e| {
        AudioError::Render(format!("failed to create render file '{}': {e}", tmp_path.display()))
    })?;

    let static_trim_lin = db_to_linear(req.lufs_trim_db + req.track_trim_db);
    let ceiling_lin = db_to_linear(req.true_peak_ceiling_dbtp).clamp(0.05, 1.0);
    let mut limiter = SafetyLimiter::new(sr);

    let mut pkt_l = Vec::with_capacity(4096);
    let mut pkt_r = Vec::with_capacity(4096);
    let mut written_frames: u64 = 0;
    const I24_MAX: f64 = 8_388_607.0;

    'render_loop: loop {
        pkt_l.clear();
        pkt_r.clear();
        let n = decoder.next_stereo_packet(&mut pkt_l, &mut pkt_r)?;
        if n == 0 {
            break;
        }
        for i in 0..n {
            let time_ms = (frame_index as f64) * 1000.0 / (sr.max(1) as f64);
            if let Some(limit_ms) = end_ms {
                if time_ms >= limit_ms as f64 {
                    break 'render_loop;
                }
            }
            let env_lin = req.envelope.evaluate_linear(time_ms);
            let gain = (static_trim_lin * env_lin) as f32;
            let mut l = pkt_l[i] * gain;
            let mut r = pkt_r[i] * gain;

            if req.protection_mode == ProtectionMode::TruePeakLimiter {
                let _ = limiter.process(&mut l, &mut r, ceiling_lin);
            }

            let sl = ((l as f64).clamp(-1.0, 1.0) * I24_MAX).round() as i32;
            let sr_val = ((r as f64).clamp(-1.0, 1.0) * I24_MAX).round() as i32;
            writer
                .write_sample(sl)
                .and_then(|_| writer.write_sample(sr_val))
                .map_err(|e| AudioError::Render(format!("failed writing WAV sample: {e}")))?;
            frame_index += 1;
            written_frames += 1;
        }
    }

    writer
        .finalize()
        .map_err(|e| AudioError::Render(format!("failed finalizing WAV file: {e}")))?;

    if final_path.exists() {
        fs::remove_file(&final_path).map_err(|source| AudioError::Io {
            path: final_path.display().to_string(),
            source,
        })?;
    }
    fs::rename(&tmp_path, &final_path).map_err(|source| AudioError::Io {
        path: final_path.display().to_string(),
        source,
    })?;

    let duration_ms = ((written_frames as u128) * 1000 / (sr.max(1) as u128)) as u64;
    Ok(RenderResult {
        output_path: final_path,
        replaced_original,
        duration_ms,
        sample_rate_hz: sr,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyzer::analyze_audio_file;
    use pp_core::envelope::EnvelopeNode;
    use std::f64::consts::PI;

    #[test]
    fn renders_new_wav_with_envelope_without_touching_original() {
        let dir = std::env::temp_dir().join("pp_render_test");
        let _ = fs::create_dir_all(&dir);
        let src = dir.join("song.wav");
        let sr = 48_000_u32;
        let spec = WavSpec {
            channels: 2,
            sample_rate: sr,
            bits_per_sample: 24,
            sample_format: SampleFormat::Int,
        };
        {
            let mut w = WavWriter::create(&src, spec).unwrap();
            for i in 0..sr {
                let s = ((2.0 * PI * 440.0 * (i as f64) / (sr as f64)).sin() * 0.5 * 8_388_607.0)
                    .round() as i32;
                w.write_sample(s).unwrap();
                w.write_sample(s).unwrap();
            }
            w.finalize().unwrap();
        }
        let orig_bytes = fs::read(&src).unwrap();

        let mut env = VolumeEnvelope::default();
        env.upsert_node(EnvelopeNode {
            id: "dip".to_string(),
            time_ms: 0,
            gain_db: -6.0,
        });

        let res = render_adjusted_wav(&RenderRequest {
            source_path: src.clone(),
            output_mode: RenderOutputMode::NewFileHideOriginal,
            file_suffix: " [PP]".to_string(),
            lufs_trim_db: 0.0,
            track_trim_db: 0.0,
            envelope: env,
            protection_mode: ProtectionMode::TruePeakLimiter,
            true_peak_ceiling_dbtp: -1.0,
            in_point_ms: None,
            out_point_ms: None,
        })
        .expect("render");

        assert!(!res.replaced_original);
        assert!(res.output_path.ends_with("song [PP].wav"));
        // Original bytes must be 100% untouched.
        assert_eq!(fs::read(&src).unwrap(), orig_bytes);

        let before = analyze_audio_file(&src, 50).unwrap();
        let after = analyze_audio_file(&res.output_path, 50).unwrap();
        let diff = after.loudness.integrated_lufs - before.loudness.integrated_lufs;
        assert!((diff - (-6.0)).abs() < 0.3, "expected -6 dB render diff, got {diff}");

        let _ = fs::remove_dir_all(&dir);
    }
}
