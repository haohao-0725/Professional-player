use serde::{Deserialize, Serialize};

use crate::loudness::{MeterMode, ProtectionMode};
use crate::CoreError;

/// Policy when the user triggers an offline audio render/bake of adjusted tracks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum RenderOutputMode {
    /// Create a new lossless WAV file (e.g. `Song [PP].wav`), leave original untouched on disk,
    /// and automatically hide/ignore the original file inside PP's playlist.
    #[default]
    NewFileHideOriginal,
    /// Atomically replace the original file (for supported lossless WAV; requires confirmation).
    OverwriteOriginal,
}

fn default_ui_scale_percent() -> u32 {
    100
}

/// Global application settings stored in `<app_config_dir>/settings.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub schema_version: u32,
    /// Custom directory for `.pp` project files (outside music folders by default).
    /// When `None`, the desktop app uses `<app_config_dir>/projects`.
    pub projects_dir: Option<String>,
    /// UI zoom/scale percentage (`90..=140`, default `100`).
    #[serde(default = "default_ui_scale_percent")]
    pub ui_scale_percent: u32,
    /// Default target loudness in LUFS (configurable `-30.0..=-6.0`, default `-14.0`).
    pub default_target_lufs: f64,
    /// True Peak protection ceiling in dBTP (configurable `-6.0..=0.0`, default `-1.0`).
    pub true_peak_ceiling_dbtp: f64,
    /// Peak protection mode (`truePeakLimiter` / `ceilingCapOnly` / `off`).
    pub protection_mode: ProtectionMode,
    /// Click-free micro-fade duration in milliseconds for play/pause/seek/mute.
    pub micro_fade_ms: u32,
    /// Smooth fade-out & pause duration (`Shift+Space`) in milliseconds.
    pub fade_out_pause_ms: u32,
    /// Standard arrow-key seek jump in seconds.
    pub seek_step_sec: f64,
    /// Fine arrow-key seek jump (`Shift+Left/Right`) in seconds.
    pub fine_seek_step_sec: f64,
    /// Analog VU 0 VU reference level in dBFS (commonly `-14.0`, `-18.0`, or `-20.0`).
    pub vu_calibration_dbfs: f64,
    /// Selected visual meter display mode.
    pub meter_mode: MeterMode,
    /// Policy for user-triggered audio rendering/baking.
    pub render_output_mode: RenderOutputMode,
    /// Filename suffix appended when `render_output_mode == NewFileHideOriginal`.
    pub render_file_suffix: String,
    /// Preferred audio output device name (`None` uses OS default device).
    pub preferred_device_name: Option<String>,
    /// Starting 0-based channel index for stereo output pair (`0` = Out 1-2, `2` = Out 3-4).
    pub channel_pair_start: usize,
    /// Attempt low-latency exclusive audio mode where supported (e.g. WASAPI Exclusive).
    pub prefer_exclusive_mode: bool,
    /// Optional requested buffer size in frames (`None` lets OS/driver choose stable default).
    pub buffer_size_frames: Option<u32>,
    /// Master output volume in dB (`-120.0..=+6.0`, default `0.0` Unity Gain).
    pub master_volume_db: f64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: Self::SCHEMA_VERSION,
            projects_dir: None,
            ui_scale_percent: default_ui_scale_percent(),
            default_target_lufs: -14.0,
            true_peak_ceiling_dbtp: -1.0,
            protection_mode: ProtectionMode::TruePeakLimiter,
            micro_fade_ms: 10,
            fade_out_pause_ms: 2000,
            seek_step_sec: 5.0,
            fine_seek_step_sec: 1.0,
            vu_calibration_dbfs: -14.0,
            meter_mode: MeterMode::All,
            render_output_mode: RenderOutputMode::NewFileHideOriginal,
            render_file_suffix: " [PP]".to_string(),
            preferred_device_name: None,
            channel_pair_start: 0,
            prefer_exclusive_mode: false,
            buffer_size_frames: None,
            master_volume_db: 0.0,
        }
    }
}

/// Sanitize a user-configured rendered-file suffix so it cannot inject path traversal or illegal filename characters.
pub fn sanitize_file_suffix(raw: &str) -> String {
    let cleaned: String = raw
        .replace("..", "")
        .chars()
        .filter(|&c| {
            !c.is_control()
                && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .collect();
    let trimmed_end = cleaned.trim_end_matches([' ', '.']);
    if trimmed_end.trim().is_empty() {
        " [PP]".to_string()
    } else {
        trimmed_end.to_string()
    }
}

impl AppSettings {
    pub const SCHEMA_VERSION: u32 = 1;

    /// Clamp all user-editable numerical parameters to safe operating bounds.
    pub fn sanitize(&mut self) {
        let def = Self::default();
        self.schema_version = Self::SCHEMA_VERSION;
        self.ui_scale_percent = self.ui_scale_percent.clamp(90, 140);
        self.default_target_lufs = if self.default_target_lufs.is_finite() {
            self.default_target_lufs.clamp(-30.0, -6.0)
        } else {
            def.default_target_lufs
        };
        self.true_peak_ceiling_dbtp = if self.true_peak_ceiling_dbtp.is_finite() {
            self.true_peak_ceiling_dbtp.clamp(-6.0, 0.0)
        } else {
            def.true_peak_ceiling_dbtp
        };
        self.micro_fade_ms = self.micro_fade_ms.clamp(2, 100);
        self.fade_out_pause_ms = self.fade_out_pause_ms.clamp(200, 10_000);
        self.seek_step_sec = if self.seek_step_sec.is_finite() {
            self.seek_step_sec.clamp(0.5, 60.0)
        } else {
            def.seek_step_sec
        };
        self.fine_seek_step_sec = if self.fine_seek_step_sec.is_finite() {
            self.fine_seek_step_sec.clamp(0.1, 15.0)
        } else {
            def.fine_seek_step_sec
        };
        self.vu_calibration_dbfs = if self.vu_calibration_dbfs.is_finite() {
            self.vu_calibration_dbfs.clamp(-24.0, -8.0)
        } else {
            def.vu_calibration_dbfs
        };
        self.master_volume_db = if self.master_volume_db.is_finite() {
            self.master_volume_db.clamp(-120.0, 6.0)
        } else {
            def.master_volume_db
        };
        self.render_file_suffix = sanitize_file_suffix(&self.render_file_suffix);
    }

    pub fn to_json_pretty(&self) -> Result<String, CoreError> {
        serde_json::to_string_pretty(self).map_err(|e| CoreError::Serialization(e.to_string()))
    }

    pub fn from_json(raw: &str) -> Result<Self, CoreError> {
        let mut parsed: Self =
            serde_json::from_str(raw).map_err(|e| CoreError::Serialization(e.to_string()))?;
        parsed.sanitize();
        Ok(parsed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_roundtrip_and_sanitize() {
        let mut s = AppSettings {
            ui_scale_percent: 250,
            default_target_lufs: 5.0,
            micro_fade_ms: 0,
            render_file_suffix: "   ".to_string(),
            ..Default::default()
        };
        s.sanitize();
        assert_eq!(s.ui_scale_percent, 140);
        assert_eq!(s.default_target_lufs, -6.0);
        assert_eq!(s.micro_fade_ms, 2);
        assert_eq!(s.render_file_suffix, " [PP]");

        let json = s.to_json_pretty().expect("serialize");
        let back = AppSettings::from_json(&json).expect("deserialize");
        assert_eq!(back, s);
    }

    #[test]
    fn settings_backwards_compatible_without_ui_scale() {
        let mut val = serde_json::to_value(AppSettings::default()).expect("to value");
        val.as_object_mut().unwrap().remove("uiScalePercent");
        let legacy_json = serde_json::to_string(&val).expect("to string");
        let parsed = AppSettings::from_json(&legacy_json).expect("deserialize legacy");
        assert_eq!(parsed.ui_scale_percent, 100);
    }

    #[test]
    fn settings_sanitize_blocks_nan_and_path_traversal_suffix() {
        let mut s = AppSettings {
            default_target_lufs: f64::NAN,
            master_volume_db: f64::INFINITY,
            render_file_suffix: "../evil:*?<>|/\\".to_string(),
            ..Default::default()
        };
        s.sanitize();
        assert_eq!(s.default_target_lufs, -14.0);
        assert_eq!(s.master_volume_db, 0.0);
        assert_eq!(s.render_file_suffix, "evil");
        assert_eq!(sanitize_file_suffix("../../.."), " [PP]");
    }
}
