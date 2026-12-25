//! Native Rust audio engine for Professional Player (PP).
//!
//! Guarantees read-only handling of original audio files during playback and analysis,
//! zero-allocation real-time audio callbacks, click-free transitions, EBU R128 LUFS
//! loudness measurement, detailed Peak/RMS waveform extraction, and cross-platform
//! WASAPI / CoreAudio output with a Null/Offline test backend.

pub mod analyzer;
pub mod decoder;
pub mod dsp;
pub mod engine;
pub mod meter;
pub mod output;
pub mod renderer;
pub mod resampler;
pub mod waveform;

use thiserror::Error;

/// Error type returned by `pp-audio` operations.
#[derive(Debug, Error)]
pub enum AudioError {
    #[error("I/O error on '{path}': {source}")]
    Io {
        path: String,
        #[source]
        source: std::io::Error,
    },

    #[error("decode error on '{path}': {message}")]
    Decode { path: String, message: String },

    #[error("audio device error: {0}")]
    Device(String),

    #[error("loudness analysis error: {0}")]
    Loudness(String),

    #[error("render error: {0}")]
    Render(String),
}
