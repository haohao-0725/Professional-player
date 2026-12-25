use std::path::PathBuf;

use clap::{Parser, Subcommand};
use pp_audio::analyzer::{analyze_audio_file, DEFAULT_WAVEFORM_BUCKETS};
use pp_audio::output::list_output_devices;
use pp_audio::renderer::{render_adjusted_wav, RenderRequest};
use pp_core::envelope::VolumeEnvelope;
use pp_core::loudness::{compute_lufs_trim_db, ProtectionMode};
use pp_core::settings::RenderOutputMode;

#[derive(Parser)]
#[command(
    name = "pp-cli",
    about = "Diagnostic CLI for Professional Player (PP) audio engine"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// List available audio output devices and channel pairs.
    Devices,
    /// Analyze an audio file's EBU R128 Integrated LUFS, True Peak, and waveform summary.
    Analyze {
        path: PathBuf,
        #[arg(long, default_value_t = -14.0)]
        target_lufs: f64,
    },
    /// Render a track to a lossless 24-bit WAV aligned to target LUFS.
    Render {
        path: PathBuf,
        #[arg(long, default_value_t = -14.0)]
        target_lufs: f64,
        #[arg(long, default_value_t = -1.0)]
        ceiling_dbtp: f64,
    },
}

fn main() {
    tracing_subscriber::fmt::init();
    let cli = Cli::parse();

    match cli.command {
        Commands::Devices => match list_output_devices() {
            Ok(devices) => {
                println!("{}", serde_json::to_string_pretty(&devices).unwrap());
            }
            Err(e) => {
                eprintln!("error: {e}");
                std::process::exit(1);
            }
        },
        Commands::Analyze { path, target_lufs } => {
            match analyze_audio_file(&path, DEFAULT_WAVEFORM_BUCKETS) {
                Ok(bundle) => {
                    let gain = compute_lufs_trim_db(
                        bundle.loudness.integrated_lufs,
                        bundle.loudness.true_peak_dbtp,
                        target_lufs,
                        -1.0,
                        ProtectionMode::TruePeakLimiter,
                    );
                    println!("File:            {}", path.display());
                    println!("Codec:           {}", bundle.loudness.codec);
                    println!("Sample Rate:     {} Hz", bundle.loudness.sample_rate_hz);
                    println!("Channels:        {}", bundle.loudness.channels);
                    println!("Duration:        {:.2} s", bundle.loudness.duration_ms as f64 / 1000.0);
                    println!("Integrated LUFS: {:.2} LUFS", bundle.loudness.integrated_lufs);
                    println!("True Peak:       {:.2} dBTP", bundle.loudness.true_peak_dbtp);
                    println!("Auto Trim (@{target_lufs:.1}): {:+.2} dB", gain.applied_trim_db);
                    println!("Waveform buckets: {}", bundle.waveform.bucket_count);
                }
                Err(e) => {
                    eprintln!("error: {e}");
                    std::process::exit(1);
                }
            }
        }
        Commands::Render {
            path,
            target_lufs,
            ceiling_dbtp,
        } => match analyze_audio_file(&path, 200) {
            Ok(bundle) => {
                let gain = compute_lufs_trim_db(
                    bundle.loudness.integrated_lufs,
                    bundle.loudness.true_peak_dbtp,
                    target_lufs,
                    ceiling_dbtp,
                    ProtectionMode::TruePeakLimiter,
                );
                match render_adjusted_wav(&RenderRequest {
                    source_path: path,
                    output_mode: RenderOutputMode::NewFileHideOriginal,
                    file_suffix: " [PP]".to_string(),
                    lufs_trim_db: gain.applied_trim_db,
                    track_trim_db: 0.0,
                    envelope: VolumeEnvelope::default(),
                    protection_mode: ProtectionMode::TruePeakLimiter,
                    true_peak_ceiling_dbtp: ceiling_dbtp,
                    in_point_ms: None,
                    out_point_ms: None,
                }) {
                    Ok(res) => {
                        println!(
                            "Rendered: {} ({:.2} s @ {} Hz)",
                            res.output_path.display(),
                            res.duration_ms as f64 / 1000.0,
                            res.sample_rate_hz
                        );
                    }
                    Err(e) => {
                        eprintln!("error: {e}");
                        std::process::exit(1);
                    }
                }
            }
            Err(e) => {
                eprintln!("error: {e}");
                std::process::exit(1);
            }
        },
    }
}
