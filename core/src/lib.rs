//! Pure zero-IO domain core for Professional Player (PP).
//!
//! Strictly excludes audio hardware, filesystem, system clock, networking,
//! and UI framework dependencies so all logic is deterministic and 100% testable.

pub mod envelope;
pub mod loudness;
pub mod project;
pub mod settings;
pub mod transport;

use thiserror::Error;

/// Domain-level error returned by `pp-core` operations.
#[derive(Debug, Error, PartialEq)]
pub enum CoreError {
    #[error("invalid schema version {found}, expected {expected}")]
    UnsupportedSchemaVersion { found: u32, expected: u32 },

    #[error("unexpected file kind '{found}', expected '{expected}'")]
    UnexpectedKind { found: String, expected: String },

    #[error("track index out of bounds: {index} (len {len})")]
    IndexOutOfBounds { index: usize, len: usize },

    #[error("track not found: {0}")]
    TrackNotFound(String),

    #[error("envelope node not found: {0}")]
    NodeNotFound(String),

    #[error("serialization error: {0}")]
    Serialization(String),
}
