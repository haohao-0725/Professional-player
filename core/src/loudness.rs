use serde::{Deserialize, Serialize};

/// Floor value representing practical digital silence in dB.
pub const SILENCE_FLOOR_DB: f64 = -120.0;
/// Minimum gain considered audible on envelope nodes before snapping to linear 0.
pub const ENVELOPE_MUTE_DB: f64 = -60.0;
/// Maximum automatic LUFS upward boost allowed for safety.
pub const MAX_AUTO_LUFS_BOOST_DB: f64 = 24.0;
/// Maximum automatic LUFS attenuation allowed.
pub const MIN_AUTO_LUFS_TRIM_DB: f64 = -36.0;
/// Tracks quieter than this integrated LUFS are treated as silence (0 dB auto trim).
pub const SILENT_TRACK_LUFS_THRESHOLD: f64 = -70.0;

/// Peak protection strategy when LUFS normalization or envelope pushes signal above ceiling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ProtectionMode {
    /// Allow full LUFS target gain and engage real-time lookahead/envelope True Peak limiter.
    #[default]
    TruePeakLimiter,
    /// Never compress dynamics; cap LUFS auto-gain so True Peak stays at or below ceiling.
    CeilingCapOnly,
    /// Disable automatic peak capping and safety limiter.
    Off,
}

/// Switchable visual meter mode in the UI meter rack.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum MeterMode {
    Dbfs,
    Lufs,
    Vu,
    #[default]
    All,
}

/// Offline audio analysis summary stored alongside tracks and in the fingerprint cache.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessAnalysis {
    pub integrated_lufs: f64,
    pub true_peak_dbtp: f64,
    pub duration_ms: u64,
    pub sample_rate_hz: u32,
    pub channels: u16,
    pub codec: String,
}

/// Calculated LUFS alignment gain with peak headroom metadata.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LufsGainResult {
    /// Uncapped `target_lufs - measured_lufs` (clamped to safe bounds).
    pub raw_trim_db: f64,
    /// Actual dB gain to apply prior to limiter / envelope.
    pub applied_trim_db: f64,
    /// True if `CeilingCapOnly` reduced the gain to avoid exceeding ceiling.
    pub capped_by_ceiling: bool,
    /// True if predicted peak exceeds `ceiling_dbtp` (limiter will catch peaks if enabled).
    pub headroom_warning: bool,
}

/// Convert decibels to linear amplitude multiplier.
#[inline]
pub fn db_to_linear(gain_db: f64) -> f64 {
    if !gain_db.is_finite() || gain_db <= SILENCE_FLOOR_DB {
        return 0.0;
    }
    10.0_f64.powf(gain_db / 20.0)
}

/// Convert linear amplitude multiplier to decibels (clamped at `SILENCE_FLOOR_DB`).
#[inline]
pub fn linear_to_db(gain_linear: f64) -> f64 {
    if !gain_linear.is_finite() || gain_linear <= 1e-6 {
        return SILENCE_FLOOR_DB;
    }
    (20.0 * gain_linear.log10()).max(SILENCE_FLOOR_DB)
}

/// Compute automatic LUFS alignment trim gain for a track.
pub fn compute_lufs_trim_db(
    measured_lufs: f64,
    true_peak_dbtp: f64,
    target_lufs: f64,
    ceiling_dbtp: f64,
    mode: ProtectionMode,
) -> LufsGainResult {
    if !measured_lufs.is_finite() || measured_lufs <= SILENT_TRACK_LUFS_THRESHOLD {
        return LufsGainResult {
            raw_trim_db: 0.0,
            applied_trim_db: 0.0,
            capped_by_ceiling: false,
            headroom_warning: false,
        };
    }

    let safe_target = if target_lufs.is_finite() {
        target_lufs.clamp(-30.0, -6.0)
    } else {
        -14.0
    };
    let safe_ceiling = if ceiling_dbtp.is_finite() {
        ceiling_dbtp.clamp(-6.0, 0.0)
    } else {
        -1.0
    };
    let raw_trim_db = (safe_target - measured_lufs).clamp(MIN_AUTO_LUFS_TRIM_DB, MAX_AUTO_LUFS_BOOST_DB);
    let safe_peak = if true_peak_dbtp.is_finite() {
        true_peak_dbtp
    } else {
        SILENCE_FLOOR_DB
    };

    match mode {
        ProtectionMode::CeilingCapOnly => {
            let max_allowed_gain = safe_ceiling - safe_peak;
            let applied_trim_db = raw_trim_db.min(max_allowed_gain).max(MIN_AUTO_LUFS_TRIM_DB);
            let capped_by_ceiling = applied_trim_db < raw_trim_db - 1e-4;
            LufsGainResult {
                raw_trim_db,
                applied_trim_db,
                capped_by_ceiling,
                headroom_warning: capped_by_ceiling,
            }
        }
        ProtectionMode::TruePeakLimiter | ProtectionMode::Off => {
            let predicted_peak = safe_peak + raw_trim_db;
            LufsGainResult {
                raw_trim_db,
                applied_trim_db: raw_trim_db,
                capped_by_ceiling: false,
                headroom_warning: predicted_peak > safe_ceiling + 1e-4,
            }
        }
    }
}

/// Studio console fader taper: normalized `[0.0, 1.0]` -> gain in dB (`-inf` to `+6.0 dB`).
///
/// Unity gain (`0.0 dB`) sits at `norm = 0.78`, giving fine resolution across `-18..+6 dB`
/// and smooth attenuation down to silence at `0.0`.
pub fn fader_norm_to_db(norm: f64) -> f64 {
    if !norm.is_finite() {
        return SILENCE_FLOOR_DB;
    }
    let x = norm.clamp(0.0, 1.0);
    if x <= 0.001 {
        return SILENCE_FLOOR_DB;
    }
    const UNITY_POS: f64 = 0.78;
    if x >= UNITY_POS {
        // Linear 0.0 dB -> +6.0 dB across the top 22% of travel.
        let t = (x - UNITY_POS) / (1.0 - UNITY_POS);
        return t * 6.0;
    }
    // Smooth power-law curve from -60 dB (near bottom) up to 0.0 dB at UNITY_POS.
    let t = x / UNITY_POS;
    let shaped = t.powf(0.42);
    -60.0 * (1.0 - shaped)
}

/// Inverse of [`fader_norm_to_db`]: gain in dB -> normalized fader position `[0.0, 1.0]`.
pub fn db_to_fader_norm(gain_db: f64) -> f64 {
    if !gain_db.is_finite() || gain_db <= -60.0 {
        return 0.0;
    }
    const UNITY_POS: f64 = 0.78;
    let db = gain_db.clamp(-60.0, 6.0);
    if db >= 0.0 {
        return UNITY_POS + (db / 6.0) * (1.0 - UNITY_POS);
    }
    let shaped = 1.0 + db / 60.0;
    UNITY_POS * shaped.clamp(0.0, 1.0).powf(1.0 / 0.42)
}

/// Convert RMS dBFS level into Analog VU scale (`-20.0` to `+3.0 VU`) relative to calibration.
#[inline]
pub fn dbfs_to_vu(rms_dbfs: f64, calibration_dbfs: f64) -> f64 {
    if !rms_dbfs.is_finite() {
        return -20.0;
    }
    let cal = if calibration_dbfs.is_finite() {
        calibration_dbfs
    } else {
        -14.0
    };
    (rms_dbfs - cal).clamp(-20.0, 3.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn db_linear_roundtrip() {
        assert!((db_to_linear(0.0) - 1.0).abs() < 1e-9);
        assert!((db_to_linear(-6.0206) - 0.5).abs() < 1e-4);
        assert!((linear_to_db(1.0) - 0.0).abs() < 1e-9);
        assert_eq!(db_to_linear(SILENCE_FLOOR_DB), 0.0);
        assert_eq!(linear_to_db(0.0), SILENCE_FLOOR_DB);
    }

    #[test]
    fn lufs_trim_limiter_vs_ceiling_cap() {
        // Quiet track at -20 LUFS with high peak at -2 dBTP targeting -14 LUFS (+6 dB raw).
        let limiter_res = compute_lufs_trim_db(-20.0, -2.0, -14.0, -1.0, ProtectionMode::TruePeakLimiter);
        assert!((limiter_res.applied_trim_db - 6.0).abs() < 1e-6);
        assert!(!limiter_res.capped_by_ceiling);
        assert!(limiter_res.headroom_warning);

        // Under CeilingCapOnly, max gain is -1.0 - (-2.0) = +1.0 dB.
        let cap_res = compute_lufs_trim_db(-20.0, -2.0, -14.0, -1.0, ProtectionMode::CeilingCapOnly);
        assert!((cap_res.applied_trim_db - 1.0).abs() < 1e-6);
        assert!(cap_res.capped_by_ceiling);
        assert!(cap_res.headroom_warning);
    }

    #[test]
    fn silent_track_does_not_boost_noise() {
        let res = compute_lufs_trim_db(-85.0, -80.0, -14.0, -1.0, ProtectionMode::TruePeakLimiter);
        assert_eq!(res.applied_trim_db, 0.0);
    }

    #[test]
    fn fader_curve_unity_and_roundtrip() {
        assert!((fader_norm_to_db(0.78) - 0.0).abs() < 1e-6);
        assert!((fader_norm_to_db(1.0) - 6.0).abs() < 1e-6);
        assert_eq!(fader_norm_to_db(0.0), SILENCE_FLOOR_DB);

        for db in [-48.0, -24.0, -12.0, -6.0, 0.0, 3.0, 6.0] {
            let norm = db_to_fader_norm(db);
            let back = fader_norm_to_db(norm);
            assert!((back - db).abs() < 1e-3, "roundtrip failed for {db}: {back}");
        }
    }

    #[test]
    fn vu_calibration_math() {
        assert!((dbfs_to_vu(-18.0, -18.0) - 0.0).abs() < 1e-9);
        assert!((dbfs_to_vu(-15.0, -18.0) - 3.0).abs() < 1e-9);
        assert!((dbfs_to_vu(-5.0, -18.0) - 3.0).abs() < 1e-9);
        assert!((dbfs_to_vu(-60.0, -18.0) - (-20.0)).abs() < 1e-9);
    }
}
