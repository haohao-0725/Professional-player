use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::envelope::VolumeEnvelope;
use crate::loudness::LoudnessAnalysis;
use crate::CoreError;

/// Supported audio file extensions (lowercase, without leading dot).
pub const SUPPORTED_AUDIO_EXTENSIONS: &[&str] = &[
    "wav", "flac", "mp3", "m4a", "aac", "ogg", "aif", "aiff", "alac", "opus",
];

/// Behavior when a track reaches its end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum EndAction {
    /// Advance UI & engine to the next track at 00:00 and stay PAUSED, waiting for Space.
    #[default]
    PauseAndCueNext,
    /// Advance UI & engine to the next track and immediately begin playing.
    AutoContinue,
    /// Seamlessly loop the current track from 00:00.
    Loop,
}

/// Single ordered cue/track item inside a `.pp` project.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackItem {
    pub id: String,
    /// POSIX-normalized relative path inside `ProjectFile.music_dir`.
    pub rel_path: String,
    /// Display title shown in the cue list (editable without renaming disk files).
    pub display_name: String,
    /// Optional live-show operator note (e.g. "fade out when host speaks").
    #[serde(default)]
    pub memo: String,
    #[serde(default)]
    pub end_action: EndAction,
    #[serde(default = "default_true")]
    pub lufs_enabled: bool,
    /// Manual per-track trim in dB (`-24.0..=+12.0`).
    #[serde(default)]
    pub trim_db: f64,
    #[serde(default)]
    pub envelope: VolumeEnvelope,
    #[serde(default)]
    pub analysis: Option<LoudnessAnalysis>,
    /// Set when this track is a rendered replacement for an untouched original file.
    #[serde(default)]
    pub rendered_from_rel_path: Option<String>,
    /// Optional non-destructive playback start point (In point) in milliseconds.
    #[serde(default)]
    pub in_point_ms: Option<u64>,
    /// Optional non-destructive playback end point (Out point) in milliseconds.
    #[serde(default)]
    pub out_point_ms: Option<u64>,
}

fn default_true() -> bool {
    true
}

/// Single-extension `.pp` project file (`schemaVersion: 1`, JSON payload).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub schema_version: u32,
    pub kind: String,
    pub id: String,
    pub name: String,
    /// Linked local folder path containing the show's audio files.
    pub music_dir: String,
    /// Project-wide LUFS normalization toggle.
    #[serde(default = "default_true")]
    pub lufs_enabled: bool,
    /// Optional per-project target LUFS override (`None` inherits `AppSettings.default_target_lufs`).
    #[serde(default)]
    pub target_lufs: Option<f64>,
    #[serde(default)]
    pub default_end_action: EndAction,
    #[serde(default)]
    pub tracks: Vec<TrackItem>,
    /// Original relative paths superseded by rendered new files (`NewFileHideOriginal`).
    /// Files listed here stay untouched on disk but are automatically hidden from PP's playlist.
    #[serde(default)]
    pub ignored_originals: Vec<String>,
    #[serde(default)]
    pub created_at_ms: u64,
    #[serde(default)]
    pub updated_at_ms: u64,
}

/// Pure comparison result between a `.pp` project and a scanned list of audio files on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderDiff {
    pub present_track_ids: Vec<String>,
    pub missing_track_ids: Vec<String>,
    pub new_rel_paths: Vec<String>,
    pub ignored_original_paths: Vec<String>,
}

impl ProjectFile {
    pub const SCHEMA_VERSION: u32 = 1;
    pub const KIND: &'static str = "pp-project";

    pub fn new(id: String, name: String, music_dir: String, now_ms: u64) -> Self {
        Self {
            schema_version: Self::SCHEMA_VERSION,
            kind: Self::KIND.to_string(),
            id,
            name,
            music_dir,
            lufs_enabled: true,
            target_lufs: None,
            default_end_action: EndAction::PauseAndCueNext,
            tracks: Vec::new(),
            ignored_originals: Vec::new(),
            created_at_ms: now_ms,
            updated_at_ms: now_ms,
        }
    }

    pub fn to_json_pretty(&self) -> Result<String, CoreError> {
        serde_json::to_string_pretty(self).map_err(|e| CoreError::Serialization(e.to_string()))
    }

    pub fn from_json(raw: &str) -> Result<Self, CoreError> {
        let mut parsed: Self =
            serde_json::from_str(raw).map_err(|e| CoreError::Serialization(e.to_string()))?;
        if parsed.schema_version != Self::SCHEMA_VERSION {
            return Err(CoreError::UnsupportedSchemaVersion {
                found: parsed.schema_version,
                expected: Self::SCHEMA_VERSION,
            });
        }
        if parsed.kind != Self::KIND {
            return Err(CoreError::UnexpectedKind {
                found: parsed.kind,
                expected: Self::KIND.to_string(),
            });
        }
        for track in &mut parsed.tracks {
            track.rel_path = normalize_rel_path(&track.rel_path);
            track.trim_db = track.trim_db.clamp(-24.0, 12.0);
            track.envelope.normalize();
            if let (Some(inp), Some(outp)) = (track.in_point_ms, track.out_point_ms) {
                if outp <= inp {
                    track.out_point_ms = None;
                }
            }
        }
        for orig in &mut parsed.ignored_originals {
            *orig = normalize_rel_path(orig);
        }
        Ok(parsed)
    }

    /// Reorder a track from `from_index` to `to_index`.
    pub fn reorder_track(&mut self, from_index: usize, to_index: usize) -> Result<(), CoreError> {
        let len = self.tracks.len();
        if from_index >= len {
            return Err(CoreError::IndexOutOfBounds {
                index: from_index,
                len,
            });
        }
        if to_index >= len {
            return Err(CoreError::IndexOutOfBounds {
                index: to_index,
                len,
            });
        }
        if from_index != to_index {
            let item = self.tracks.remove(from_index);
            self.tracks.insert(to_index, item);
        }
        Ok(())
    }

    /// Batch-apply an end action to every track and update the project default.
    pub fn apply_end_action_all(&mut self, action: EndAction) {
        self.default_end_action = action;
        for track in &mut self.tracks {
            track.end_action = action;
        }
    }

    /// Switch an existing track to a newly rendered lossless audio file, auto-ignoring its original.
    ///
    /// Resets live trim, volume envelope, and LUFS auto-trim on the rendered track so the baked
    /// adjustments are never double-applied during playback.
    pub fn register_rendered_replacement(
        &mut self,
        track_id: &str,
        new_rel_path: &str,
    ) -> Result<String, CoreError> {
        let normalized_new = normalize_rel_path(new_rel_path);
        let Some(track) = self.tracks.iter_mut().find(|t| t.id == track_id) else {
            return Err(CoreError::TrackNotFound(track_id.to_string()));
        };

        let current_rel = normalize_rel_path(&track.rel_path);
        let original_rel = track
            .rendered_from_rel_path
            .clone()
            .unwrap_or_else(|| current_rel.clone());
        let normalized_orig = normalize_rel_path(&original_rel);

        if normalized_orig != normalized_new
            && !self.ignored_originals.iter().any(|p| p == &normalized_orig)
        {
            self.ignored_originals.push(normalized_orig.clone());
        }
        // If re-rendering an already-rendered track under a new suffix, also hide the previous intermediate file.
        if current_rel != normalized_new
            && current_rel != normalized_orig
            && !self.ignored_originals.iter().any(|p| p == &current_rel)
        {
            self.ignored_originals.push(current_rel);
        }

        track.rel_path = normalized_new;
        track.rendered_from_rel_path = Some(normalized_orig.clone());
        track.trim_db = 0.0;
        track.lufs_enabled = false;
        track.envelope.clear();
        track.in_point_ms = None;
        track.out_point_ms = None;
        track.analysis = None;
        Ok(normalized_orig)
    }

    /// Restore a rendered track back to its untouched original file and un-ignore the original.
    pub fn restore_original_for_track(&mut self, track_id: &str) -> Result<String, CoreError> {
        let Some(track) = self.tracks.iter_mut().find(|t| t.id == track_id) else {
            return Err(CoreError::TrackNotFound(track_id.to_string()));
        };
        let Some(orig) = track.rendered_from_rel_path.take() else {
            return Ok(track.rel_path.clone());
        };
        self.ignored_originals.retain(|p| p != &orig);
        track.rel_path = orig.clone();
        track.lufs_enabled = true;
        track.analysis = None;
        Ok(orig)
    }
}

/// Normalize any relative path to POSIX `/` separators without leading `./`.
pub fn normalize_rel_path(path: &str) -> String {
    let mut s = path.trim().replace('\\', "/");
    while let Some(stripped) = s.strip_prefix("./") {
        s = stripped.to_string();
    }
    while let Some(stripped) = s.strip_prefix('/') {
        s = stripped.to_string();
    }
    s
}

/// Check whether a file extension (without dot) is a supported audio format.
pub fn is_supported_audio_ext(ext: &str) -> bool {
    let lower = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    SUPPORTED_AUDIO_EXTENSIONS.contains(&lower.as_str())
}

/// Derive a clean default display name from a relative audio file path.
pub fn default_display_name(rel_path: &str) -> String {
    let norm = normalize_rel_path(rel_path);
    let file_name = norm.rsplit('/').next().unwrap_or(&norm);
    match file_name.rfind('.') {
        Some(dot) if dot > 0 => file_name[..dot].to_string(),
        _ => file_name.to_string(),
    }
}

/// Build a safe `.pp` filename slug from a human-readable project name.
pub fn project_file_slug(name: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in name.trim().chars() {
        if ch.is_alphanumeric() || ch == '_' || ch == '-' || ('\u{4E00}'..='\u{9FFF}').contains(&ch)
        {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        return "untitled-show".to_string();
    }
    let upper = trimmed.to_ascii_uppercase();
    let is_windows_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_windows_reserved {
        format!("pp-{trimmed}")
    } else {
        trimmed
    }
}

/// Compare project tracks against a scanned list of audio relative paths on disk.
///
/// Paths listed in `project.ignored_originals` are excluded from `new_rel_paths` and reported
/// separately in `ignored_original_paths`, keeping the original file on disk untouched while
/// hiding duplicates from the active playlist.
pub fn reconcile_folder(project: &ProjectFile, disk_rel_paths: &[String]) -> FolderDiff {
    let mut disk_set: HashSet<String> = HashSet::with_capacity(disk_rel_paths.len());
    let mut sorted_disk: Vec<String> = disk_rel_paths
        .iter()
        .map(|p| normalize_rel_path(p))
        .filter(|p| !p.is_empty())
        .collect();
    sorted_disk.sort();
    sorted_disk.dedup();
    for p in &sorted_disk {
        disk_set.insert(p.clone());
    }

    let tracked_paths: HashSet<String> = project
        .tracks
        .iter()
        .map(|t| normalize_rel_path(&t.rel_path))
        .collect();
    let ignored_set: HashSet<String> = project
        .ignored_originals
        .iter()
        .map(|p| normalize_rel_path(p))
        .collect();

    let mut present_track_ids = Vec::new();
    let mut missing_track_ids = Vec::new();
    for track in &project.tracks {
        let norm = normalize_rel_path(&track.rel_path);
        if disk_set.contains(&norm) {
            present_track_ids.push(track.id.clone());
        } else {
            missing_track_ids.push(track.id.clone());
        }
    }

    let mut new_rel_paths = Vec::new();
    let mut ignored_original_paths = Vec::new();
    for path in sorted_disk {
        if tracked_paths.contains(&path) {
            continue;
        }
        if ignored_set.contains(&path) {
            ignored_original_paths.push(path);
        } else {
            new_rel_paths.push(path);
        }
    }

    FolderDiff {
        present_track_ids,
        missing_track_ids,
        new_rel_paths,
        ignored_original_paths,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_track(id: &str, rel_path: &str) -> TrackItem {
        TrackItem {
            id: id.to_string(),
            rel_path: rel_path.to_string(),
            display_name: default_display_name(rel_path),
            memo: String::new(),
            end_action: EndAction::PauseAndCueNext,
            lufs_enabled: true,
            trim_db: 0.0,
            envelope: VolumeEnvelope::default(),
            analysis: None,
            rendered_from_rel_path: None,
            in_point_ms: None,
            out_point_ms: None,
        }
    }

    #[test]
    fn pp_project_roundtrip_and_reorder() {
        let mut p = ProjectFile::new(
            "p1".to_string(),
            "2026 校慶晚會".to_string(),
            "D:/Shows/2026".to_string(),
            1000,
        );
        p.tracks.push(sample_track("t1", "01_Opening.wav"));
        p.tracks.push(sample_track("t2", "02_Awards.flac"));
        p.tracks.push(sample_track("t3", "03_Finale.mp3"));

        p.reorder_track(2, 0).expect("reorder");
        assert_eq!(p.tracks[0].id, "t3");
        assert_eq!(p.tracks[1].id, "t1");

        let json = p.to_json_pretty().expect("serialize");
        let parsed = ProjectFile::from_json(&json).expect("deserialize");
        assert_eq!(parsed, p);
    }

    #[test]
    fn rendered_replacement_auto_ignores_original_in_reconcile() {
        let mut p = ProjectFile::new(
            "p1".to_string(),
            "Gala".to_string(),
            "C:/Music".to_string(),
            1000,
        );
        let mut t1 = sample_track("t1", "Opening.mp3");
        t1.trim_db = -3.0;
        p.tracks.push(t1);
        p.tracks.push(sample_track("t2", "Missing.wav"));

        p.register_rendered_replacement("t1", "Opening [PP].wav")
            .expect("replace");
        assert_eq!(p.tracks[0].rel_path, "Opening [PP].wav");
        assert_eq!(p.tracks[0].trim_db, 0.0);
        assert!(!p.tracks[0].lufs_enabled);
        assert_eq!(p.ignored_originals, vec!["Opening.mp3"]);

        let disk = vec![
            "Opening.mp3".to_string(),
            "Opening [PP].wav".to_string(),
            "BrandNew.flac".to_string(),
        ];
        let diff = reconcile_folder(&p, &disk);
        assert_eq!(diff.present_track_ids, vec!["t1"]);
        assert_eq!(diff.missing_track_ids, vec!["t2"]);
        assert_eq!(diff.new_rel_paths, vec!["BrandNew.flac"]);
        assert_eq!(diff.ignored_original_paths, vec!["Opening.mp3"]);
    }
}
