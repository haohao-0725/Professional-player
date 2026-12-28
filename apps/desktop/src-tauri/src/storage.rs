use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use pp_core::project::{is_supported_audio_ext, normalize_rel_path, project_file_slug, ProjectFile};
use pp_core::settings::AppSettings;
use serde::{Deserialize, Serialize};

/// Lightweight summary for a `.pp` project file shown in the project switcher sidebar.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub file_path: String,
    pub music_dir: String,
    pub track_count: usize,
    pub updated_at_ms: u64,
}

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn settings_file_path(config_dir: &Path) -> PathBuf {
    config_dir.join("settings.json")
}

pub fn default_projects_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("projects")
}

/// Resolve the active `.pp` projects directory (configurable in Settings; defaults outside music folders).
pub fn resolve_projects_dir(config_dir: &Path, settings: &AppSettings) -> PathBuf {
    match &settings.projects_dir {
        Some(custom) if !custom.trim().is_empty() => PathBuf::from(custom.trim()),
        _ => default_projects_dir(config_dir),
    }
}

pub fn load_settings(config_dir: &Path) -> AppSettings {
    let path = settings_file_path(config_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return AppSettings::default();
    };
    AppSettings::from_json(&raw).unwrap_or_default()
}

/// Write a UTF-8 file atomically via a sibling temp file + backup-safe swap so sudden power loss
/// or antivirus locks can never truncate `settings.json` or `.pp` project files.
fn write_file_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create directory '{}': {e}", parent.display()))?;
    }
    let nonce = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut tmp_os = path.as_os_str().to_os_string();
    tmp_os.push(format!(".{}.{nonce:x}.pp-tmp", std::process::id()));
    let tmp_path = PathBuf::from(tmp_os);

    fs::write(&tmp_path, content)
        .map_err(|e| format!("failed to write temp file '{}': {e}", tmp_path.display()))?;

    if path.exists() {
        let mut bak_os = path.as_os_str().to_os_string();
        bak_os.push(".pp-bak");
        let bak_path = PathBuf::from(bak_os);
        let _ = fs::remove_file(&bak_path);
        if fs::rename(path, &bak_path).is_ok() {
            if let Err(err) = fs::rename(&tmp_path, path) {
                let _ = fs::rename(&bak_path, path);
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("failed to replace '{}': {err}", path.display()));
            }
            let _ = fs::remove_file(&bak_path);
            return Ok(());
        }
        // Fallback if target couldn't be renamed (e.g. concurrent reader): direct write + cleanup tmp.
        let _ = fs::remove_file(&tmp_path);
        return fs::write(path, content)
            .map_err(|e| format!("failed to write '{}': {e}", path.display()));
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("failed to move temp file to '{}': {err}", path.display()));
    }
    Ok(())
}

pub fn save_settings(config_dir: &Path, settings: &AppSettings) -> Result<(), String> {
    let json = settings.to_json_pretty().map_err(|e| e.to_string())?;
    let path = settings_file_path(config_dir);
    write_file_atomic(&path, &json)
}

/// Enumerate all single-extension `.pp` project files in `projects_dir`.
pub fn list_projects(projects_dir: &Path) -> Vec<ProjectSummary> {
    let _ = fs::create_dir_all(projects_dir);
    let Ok(entries) = fs::read_dir(projects_dir) else {
        return Vec::new();
    };

    let mut summaries = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_pp = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("pp"))
            .unwrap_or(false);
        if !is_pp {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        if let Ok(proj) = ProjectFile::from_json(&raw) {
            summaries.push(ProjectSummary {
                id: proj.id,
                name: proj.name,
                file_path: path.display().to_string(),
                music_dir: proj.music_dir,
                track_count: proj.tracks.len(),
                updated_at_ms: proj.updated_at_ms,
            });
        }
    }

    summaries.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms).then(a.name.cmp(&b.name)));
    summaries
}

/// Allocate a non-colliding single-extension `.pp` path inside `projects_dir`.
pub fn allocate_project_path(projects_dir: &Path, name: &str) -> PathBuf {
    let slug = project_file_slug(name);
    let first = projects_dir.join(format!("{slug}.pp"));
    if !first.exists() {
        return first;
    }
    for n in 2..1000 {
        let candidate = projects_dir.join(format!("{slug}-{n}.pp"));
        if !candidate.exists() {
            return candidate;
        }
    }
    projects_dir.join(format!("{slug}-{}.pp", now_unix_ms()))
}

pub fn save_project_file(path: &Path, project: &ProjectFile) -> Result<(), String> {
    let json = project.to_json_pretty().map_err(|e| e.to_string())?;
    write_file_atomic(path, &json)
}

pub fn load_project_file(path: &Path) -> Result<ProjectFile, String> {
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("failed to read project '{}': {e}", path.display()))?;
    ProjectFile::from_json(&raw).map_err(|e| e.to_string())
}

/// Scan a local music directory (up to depth 3) for supported audio files, returning sorted POSIX relative paths.
pub fn scan_music_folder(music_dir: &Path) -> Result<Vec<String>, String> {
    if !music_dir.exists() || !music_dir.is_dir() {
        return Err(format!("音樂資料夾不存在或無法讀取：{}", music_dir.display()));
    }
    let mut found = Vec::new();
    collect_audio_files_recursive(music_dir, music_dir, 0, &mut found);
    found.sort_by_key(|a| a.to_lowercase());
    Ok(found)
}

fn collect_audio_files_recursive(root: &Path, current: &Path, depth: usize, out: &mut Vec<String>) {
    if depth > 3 {
        return;
    }
    let Ok(entries) = fs::read_dir(current) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_audio_files_recursive(root, &path, depth + 1, out);
        } else if path.is_file() {
            let supported = path
                .extension()
                .and_then(|e| e.to_str())
                .map(is_supported_audio_ext)
                .unwrap_or(false);
            if supported {
                if let Ok(rel) = path.strip_prefix(root) {
                    out.push(normalize_rel_path(&rel.to_string_lossy()));
                }
            }
        }
    }
}

/// Join `music_dir` and a POSIX relative track path cleanly on Windows and macOS.
pub fn resolve_track_abs_path(music_dir: &str, rel_path: &str) -> PathBuf {
    let mut path = PathBuf::from(music_dir);
    for seg in normalize_rel_path(rel_path).split('/') {
        if !seg.is_empty() && seg != "." && seg != ".." {
            path.push(seg);
        }
    }
    path
}
