use std::fs;
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use pp_audio::analyzer::load_or_analyze_cached;
use pp_audio::dsp::TestToneMode;
use pp_audio::output::{list_output_devices, AudioDeviceInfo};
use pp_audio::renderer::{render_adjusted_wav, resolve_render_output_path, RenderRequest};
use pp_audio::waveform::WaveformData;
use pp_core::envelope::{EnvelopeHistory, TrackFxSidecar, VolumeEnvelope};
use pp_core::loudness::compute_lufs_trim_db;
use pp_core::project::{
    default_display_name, normalize_rel_path, project_file_slug, EndAction, ProjectFile, TrackItem,
};
use pp_core::settings::{AppSettings, RenderOutputMode};
use pp_core::transport::PlaybackState;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::state::{
    spawn_background_analysis, AppStateSnapshot, BatchRenderProgressPayload, SharedRuntime,
};
use crate::storage::{
    allocate_project_path, load_project_file, now_unix_ms, resolve_track_abs_path,
    save_project_file, save_settings, scan_music_folder,
};

fn emit_state(app: &AppHandle, snap: &AppStateSnapshot) {
    let _ = app.emit("pp://state-updated", snap);
}

#[tauri::command]
pub fn get_bootstrap_state(runtime: State<'_, SharedRuntime>) -> Result<AppStateSnapshot, String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    Ok(rt.snapshot())
}

#[tauri::command]
pub fn list_audio_devices(runtime: State<'_, SharedRuntime>) -> Result<Vec<AudioDeviceInfo>, String> {
    let devices = list_output_devices().map_err(|e| e.to_string())?;
    if let Ok(mut rt) = runtime.lock() {
        rt.cached_devices = devices.clone();
    }
    Ok(devices)
}

#[tauri::command]
pub fn refresh_audio_devices(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        rt.refresh_devices();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn select_audio_device(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    device_name: Option<String>,
    channel_pair_start: usize,
    prefer_exclusive: bool,
    buffer_size_frames: Option<u32>,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        rt.engine
            .open_output(
                device_name.as_deref(),
                channel_pair_start,
                prefer_exclusive,
                buffer_size_frames,
            )
            .map_err(|e| e.to_string())?;

        rt.settings.preferred_device_name = device_name;
        rt.settings.channel_pair_start = channel_pair_start;
        rt.settings.prefer_exclusive_mode = prefer_exclusive;
        rt.settings.buffer_size_frames = buffer_size_frames;
        save_settings(&rt.config_dir, &rt.settings)?;
        rt.refresh_devices();
        rt.sync_dsp_params();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    mut settings: AppSettings,
) -> Result<AppStateSnapshot, String> {
    settings.sanitize();
    let zoom_factor = (settings.ui_scale_percent as f64) / 100.0;
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let vu_changed = (rt.settings.vu_calibration_dbfs - settings.vu_calibration_dbfs).abs() > 1e-6;
        let projects_dir_changed = rt.settings.projects_dir != settings.projects_dir;
        let device_changed = rt.settings.preferred_device_name != settings.preferred_device_name
            || rt.settings.channel_pair_start != settings.channel_pair_start
            || rt.settings.prefer_exclusive_mode != settings.prefer_exclusive_mode
            || rt.settings.buffer_size_frames != settings.buffer_size_frames;

        if device_changed {
            rt.engine
                .open_output(
                    settings.preferred_device_name.as_deref(),
                    settings.channel_pair_start,
                    settings.prefer_exclusive_mode,
                    settings.buffer_size_frames,
                )
                .map_err(|e| format!("切換音訊輸出設定失敗：{e}"))?;
        }

        rt.settings = settings;
        save_settings(&rt.config_dir, &rt.settings)?;
        let vu_cal = rt.settings.vu_calibration_dbfs;
        if vu_changed {
            rt.engine.set_vu_calibration(vu_cal);
        }
        if projects_dir_changed {
            rt.refresh_projects_cache();
        }
        rt.sync_dsp_params();
        rt.snapshot()
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_zoom(zoom_factor);
    }
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn set_ui_scale_preview(app: AppHandle, scale_percent: u32) -> Result<(), String> {
    let clamped = scale_percent.clamp(90, 140);
    if let Some(win) = app.get_webview_window("main") {
        win.set_zoom((clamped as f64) / 100.0)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn create_project(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    name: String,
    music_dir: String,
) -> Result<AppStateSnapshot, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("請輸入專案名稱".to_string());
    }
    let scanned = scan_music_folder(&PathBuf::from(&music_dir))?;
    let now = now_unix_ms();

    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let projects_dir = rt.effective_projects_dir();
        let file_path = allocate_project_path(&projects_dir, trimmed);

        let mut project = ProjectFile::new(
            format!("proj-{now}"),
            trimmed.to_string(),
            music_dir,
            now,
        );
        for (i, rel) in scanned.into_iter().enumerate() {
            project.tracks.push(TrackItem {
                id: format!("trk-{now}-{i}"),
                display_name: default_display_name(&rel),
                rel_path: rel,
                memo: String::new(),
                end_action: project.default_end_action,
                lufs_enabled: true,
                trim_db: 0.0,
                envelope: VolumeEnvelope::default(),
                analysis: None,
                rendered_from_rel_path: None,
                in_point_ms: None,
                out_point_ms: None,
            });
        }

        save_project_file(&file_path, &project)?;
        rt.engine.unload_track();
        rt.active_project = Some(project);
        rt.active_project_path = Some(file_path);
        rt.active_track_index = None;
        rt.waveform_cache.clear();
        rt.envelope_histories.clear();
        rt.refresh_projects_cache();
        rt.refresh_folder_diff();

        if rt
            .active_project
            .as_ref()
            .map(|p| !p.tracks.is_empty())
            .unwrap_or(false)
        {
            let _ = rt.load_track_index(0, 0, false);
        }
        rt.snapshot()
    };

    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}

#[tauri::command]
pub fn open_project(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    file_path: String,
) -> Result<AppStateSnapshot, String> {
    let path = PathBuf::from(&file_path);
    let project = load_project_file(&path)?;

    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        rt.engine.unload_track();
        rt.active_project = Some(project);
        rt.active_project_path = Some(path);
        rt.active_track_index = None;
        rt.waveform_cache.clear();
        rt.envelope_histories.clear();
        rt.refresh_folder_diff();

        if rt
            .active_project
            .as_ref()
            .map(|p| !p.tracks.is_empty())
            .unwrap_or(false)
        {
            let _ = rt.load_track_index(0, 0, false);
        }
        rt.snapshot()
    };

    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}

#[tauri::command]
pub fn import_project_file(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    source_path: String,
) -> Result<AppStateSnapshot, String> {
    let src = PathBuf::from(&source_path);
    let mut project = load_project_file(&src)?;
    let now = now_unix_ms();
    project.updated_at_ms = now;

    let dest_path = {
        let rt = runtime.lock().map_err(|e| e.to_string())?;
        let projects_dir = rt.effective_projects_dir();
        allocate_project_path(&projects_dir, &project.name)
    };
    save_project_file(&dest_path, &project)?;
    if let Ok(mut rt) = runtime.lock() {
        rt.refresh_projects_cache();
    }
    open_project(app, runtime, dest_path.display().to_string())
}

#[tauri::command]
pub fn export_project_file(
    runtime: State<'_, SharedRuntime>,
    dest_path: String,
) -> Result<(), String> {
    let rt = runtime.lock().map_err(|e| e.to_string())?;
    let Some(proj) = rt.active_project.as_ref() else {
        return Err("目前沒有開啟中的專案".to_string());
    };
    let final_str = if dest_path.to_ascii_lowercase().ends_with(".pp") {
        dest_path
    } else {
        format!("{dest_path}.pp")
    };
    save_project_file(&PathBuf::from(&final_str), proj)
}

#[tauri::command]
pub fn rename_project(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    file_path: String,
    new_name: String,
) -> Result<AppStateSnapshot, String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() {
        return Err("專案名稱不可為空".to_string());
    }
    let old_path = PathBuf::from(&file_path);
    let mut project = load_project_file(&old_path)?;
    project.name = trimmed.to_string();
    project.updated_at_ms = now_unix_ms();

    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let parent = old_path
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| rt.effective_projects_dir());
        let target_slug = project_file_slug(trimmed);
        let same_stem = old_path
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.eq_ignore_ascii_case(&target_slug))
            .unwrap_or(false);
        let new_path = if same_stem {
            old_path.clone()
        } else {
            allocate_project_path(&parent, trimmed)
        };
        save_project_file(&new_path, &project)?;
        if new_path != old_path {
            let _ = fs::remove_file(&old_path);
        }

        if rt.active_project_path.as_ref() == Some(&old_path) {
            rt.active_project_path = Some(new_path);
            if let Some(active) = rt.active_project.as_mut() {
                active.name = trimmed.to_string();
            }
        }
        rt.refresh_projects_cache();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn delete_project(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    file_path: String,
) -> Result<AppStateSnapshot, String> {
    let path = PathBuf::from(&file_path);
    let is_pp = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pp"))
        .unwrap_or(false);
    if !is_pp {
        return Err("僅允許刪除 .pp 專案檔".to_string());
    }
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("無法刪除專案檔：{e}"))?;
    }
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        if rt.active_project_path.as_ref() == Some(&path) {
            rt.engine.unload_track();
            rt.active_project = None;
            rt.active_project_path = None;
            rt.active_track_index = None;
            rt.folder_diff = None;
            rt.waveform_cache.clear();
            rt.envelope_histories.clear();
        }
        rt.refresh_projects_cache();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn rescan_active_folder(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        rt.refresh_folder_diff();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}

#[tauri::command]
pub fn add_new_folder_tracks(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    rel_paths: Vec<String>,
) -> Result<AppStateSnapshot, String> {
    let now = now_unix_ms();
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        let default_action = proj.default_end_action;
        for (i, rel) in rel_paths.into_iter().enumerate() {
            let norm = normalize_rel_path(&rel);
            if proj.tracks.iter().any(|t| t.rel_path == norm) {
                continue;
            }
            proj.tracks.push(TrackItem {
                id: format!("trk-{now}-{i}"),
                display_name: default_display_name(&norm),
                rel_path: norm,
                memo: String::new(),
                end_action: default_action,
                lufs_enabled: true,
                trim_db: 0.0,
                envelope: VolumeEnvelope::default(),
                analysis: None,
                rendered_from_rel_path: None,
                in_point_ms: None,
                out_point_ms: None,
            });
        }
        rt.persist_active_project()?;
        rt.refresh_folder_diff();
        if rt.active_track_index.is_none()
            && rt
                .active_project
                .as_ref()
                .map(|p| !p.tracks.is_empty())
                .unwrap_or(false)
        {
            let _ = rt.load_track_index(0, 0, false);
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}

#[tauri::command]
pub fn remove_track(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let active_id = rt
            .active_project
            .as_ref()
            .and_then(|p| rt.active_track_index.and_then(|i| p.tracks.get(i)))
            .map(|t| t.id.clone());

        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        proj.tracks.retain(|t| t.id != track_id);
        let new_len = proj.tracks.len();
        let next_idx = if active_id.as_deref() == Some(track_id.as_str()) {
            rt.engine.unload_track();
            if new_len > 0 { Some(0) } else { None }
        } else {
            active_id
                .as_ref()
                .and_then(|aid| proj.tracks.iter().position(|t| &t.id == aid))
        };

        rt.active_track_index = next_idx;
        if active_id.as_deref() == Some(track_id.as_str()) {
            if let Some(i) = next_idx {
                let _ = rt.load_track_index(i, 0, false);
            }
        }
        rt.persist_active_project()?;
        rt.refresh_folder_diff();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

/// Compute a normalized relative path of `chosen` inside `music_root`, safely handling
/// Windows drive-letter/folder case differences and canonical paths.
fn strip_music_root_rel(music_root: &std::path::Path, chosen: &std::path::Path) -> Option<String> {
    if let Ok(rel) = chosen.strip_prefix(music_root) {
        return Some(normalize_rel_path(&rel.to_string_lossy()));
    }
    if let (Ok(canon_root), Ok(canon_chosen)) = (fs::canonicalize(music_root), fs::canonicalize(chosen)) {
        if let Ok(rel) = canon_chosen.strip_prefix(&canon_root) {
            return Some(normalize_rel_path(&rel.to_string_lossy()));
        }
    }
    // Case-insensitive POSIX-normalized fallback for Windows drive/folder casing variations.
    let norm_root = music_root
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string();
    let norm_chosen = chosen.to_string_lossy().replace('\\', "/");
    let root_lower = norm_root.to_ascii_lowercase();
    let chosen_lower = norm_chosen.to_ascii_lowercase();
    if chosen_lower.starts_with(&root_lower) {
        let rest = &norm_chosen[norm_root.len()..];
        if let Some(stripped) = rest.strip_prefix('/') {
            return Some(normalize_rel_path(stripped));
        }
    }
    None
}

#[tauri::command]
pub fn relocate_missing_track(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    selected_abs_path: String,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let mut reload_idx: Option<usize> = None;
        {
            let Some(proj) = rt.active_project.as_mut() else {
                return Err("尚未開啟任何專案".to_string());
            };
            let music_root = PathBuf::from(&proj.music_dir);
            let chosen = PathBuf::from(&selected_abs_path);
            let norm_rel = strip_music_root_rel(&music_root, &chosen)
                .ok_or_else(|| "所選音檔必須位於此專案綁定的音樂資料夾內".to_string())?;

            let Some((idx, track)) = proj
                .tracks
                .iter_mut()
                .enumerate()
                .find(|(_, t)| t.id == track_id)
            else {
                return Err("找不到指定曲目".to_string());
            };
            track.rel_path = norm_rel;
            track.analysis = None;
            if rt.active_track_index == Some(idx) {
                reload_idx = Some(idx);
            }
        }
        rt.waveform_cache.remove(&track_id);
        rt.persist_active_project()?;
        rt.refresh_folder_diff();
        if let Some(idx) = reload_idx {
            let _ = rt.load_track_index(idx, 0, false);
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}

#[tauri::command]
pub fn reorder_track(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    from_index: usize,
    to_index: usize,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let active_id = rt
            .active_project
            .as_ref()
            .and_then(|p| rt.active_track_index.and_then(|i| p.tracks.get(i)))
            .map(|t| t.id.clone());

        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        proj.reorder_track(from_index, to_index)
            .map_err(|e| e.to_string())?;
        if let Some(aid) = active_id {
            rt.active_track_index = proj.tracks.iter().position(|t| t.id == aid);
        }
        rt.persist_active_project()?;
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn select_track(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    index: usize,
    autoplay: bool,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        rt.load_track_index(index, 0, autoplay)?;
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn get_track_waveform(
    runtime: State<'_, SharedRuntime>,
    track_id: String,
) -> Result<WaveformData, String> {
    let (cached, path_and_cache) = {
        let rt = runtime.lock().map_err(|e| e.to_string())?;
        if let Some(wf) = rt.waveform_cache.get(&track_id) {
            (Some(wf.clone()), None)
        } else {
            let proj = rt
                .active_project
                .as_ref()
                .ok_or_else(|| "尚未開啟任何專案".to_string())?;
            let track = proj
                .tracks
                .iter()
                .find(|t| t.id == track_id)
                .ok_or_else(|| "找不到指定曲目".to_string())?;
            let abs = resolve_track_abs_path(&proj.music_dir, &track.rel_path);
            let cache_dir = rt.cache_dir.join("analysis");
            (None, Some((abs, cache_dir)))
        }
    };

    if let Some(wf) = cached {
        return Ok(wf);
    }

    let (abs, cache_dir) = path_and_cache.unwrap();
    let bundle = load_or_analyze_cached(&abs, &cache_dir).map_err(|e| e.to_string())?;

    if let Ok(mut rt) = runtime.lock() {
        rt.waveform_cache
            .insert(track_id.clone(), bundle.waveform.clone());
        let mut is_active = false;
        if let Some(proj) = rt.active_project.as_mut() {
            if let Some((idx, t)) = proj
                .tracks
                .iter_mut()
                .enumerate()
                .find(|(_, t)| t.id == track_id)
            {
                t.analysis = Some(bundle.loudness.clone());
                if rt.active_track_index == Some(idx) {
                    is_active = true;
                }
            }
        }
        if is_active {
            rt.sync_dsp_params();
        }
        let _ = rt.persist_active_project();
    }

    Ok(bundle.waveform)
}

#[tauri::command]
pub fn transport_play(runtime: State<'_, SharedRuntime>) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    if rt.active_track_index.is_none() {
        if rt
            .active_project
            .as_ref()
            .map(|p| !p.tracks.is_empty())
            .unwrap_or(false)
        {
            rt.load_track_index(0, 0, true)?;
            return Ok(());
        }
        return Ok(());
    }
    rt.engine.play();
    Ok(())
}

#[tauri::command]
pub fn transport_pause(runtime: State<'_, SharedRuntime>) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    rt.engine.pause();
    Ok(())
}

#[tauri::command]
pub fn transport_toggle_play_pause(runtime: State<'_, SharedRuntime>) -> Result<PlaybackState, String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    let tel = rt.engine.poll_telemetry();
    match tel.playback_state {
        PlaybackState::Playing | PlaybackState::FadingOut => {
            rt.engine.pause();
            Ok(PlaybackState::Paused)
        }
        PlaybackState::Paused => {
            rt.engine.play();
            Ok(PlaybackState::Playing)
        }
        PlaybackState::Stopped => {
            if let Some(idx) = rt.active_track_index {
                rt.load_track_index(idx, 0, true)?;
                Ok(PlaybackState::Playing)
            } else if rt
                .active_project
                .as_ref()
                .map(|p| !p.tracks.is_empty())
                .unwrap_or(false)
            {
                rt.load_track_index(0, 0, true)?;
                Ok(PlaybackState::Playing)
            } else {
                Ok(PlaybackState::Stopped)
            }
        }
    }
}

#[tauri::command]
pub fn transport_fade_out_pause(runtime: State<'_, SharedRuntime>) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    let fade_ms = rt.settings.fade_out_pause_ms;
    rt.engine.fade_out_pause(Some(fade_ms));
    Ok(())
}

#[tauri::command]
pub fn transport_restart(runtime: State<'_, SharedRuntime>) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    let start_ms = rt
        .active_project
        .as_ref()
        .and_then(|p| rt.active_track_index.and_then(|i| p.tracks.get(i)))
        .and_then(|t| t.in_point_ms)
        .unwrap_or(0);
    rt.engine.seek_ms(start_ms);
    Ok(())
}

#[tauri::command]
pub fn transport_seek_ms(runtime: State<'_, SharedRuntime>, target_ms: u64) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    rt.engine.seek_ms(target_ms);
    Ok(())
}

#[tauri::command]
pub fn transport_seek_relative(
    runtime: State<'_, SharedRuntime>,
    delta_ms: i64,
) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    let tel = rt.engine.poll_telemetry();
    let (in_bound, out_bound) = rt
        .active_project
        .as_ref()
        .and_then(|p| rt.active_track_index.and_then(|i| p.tracks.get(i)))
        .map(|t| (t.in_point_ms.unwrap_or(0), t.out_point_ms))
        .unwrap_or((0, None));
    let upper = match (out_bound, tel.duration_ms) {
        (Some(op), dur) if dur > 0 => op.min(dur),
        (Some(op), _) => op,
        (None, dur) => dur,
    };
    let target = (tel.position_ms as i64)
        .saturating_add(delta_ms)
        .max(in_bound as i64) as u64;
    let clamped = if upper > in_bound {
        target.min(upper.saturating_sub(150).max(in_bound))
    } else if upper > 0 {
        target.min(upper)
    } else {
        target
    };
    rt.engine.seek_ms(clamped);
    Ok(())
}

#[tauri::command]
pub fn transport_next(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    autoplay: bool,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let len = rt
            .active_project
            .as_ref()
            .map(|p| p.tracks.len())
            .unwrap_or(0);
        if len > 0 {
            let next = match rt.active_track_index {
                Some(i) if i + 1 < len => i + 1,
                Some(_) => len - 1,
                None => 0,
            };
            let _ = rt.load_track_index(next, 0, autoplay);
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn transport_prev(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    autoplay: bool,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let len = rt
            .active_project
            .as_ref()
            .map(|p| p.tracks.len())
            .unwrap_or(0);
        if len > 0 {
            let prev = match rt.active_track_index {
                Some(i) if i > 0 => i - 1,
                _ => 0,
            };
            let _ = rt.load_track_index(prev, 0, autoplay);
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn set_master_volume_db(
    runtime: State<'_, SharedRuntime>,
    gain_db: f64,
    persist: Option<bool>,
) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    let safe_db = if gain_db.is_finite() {
        gain_db.clamp(-120.0, 6.0)
    } else {
        0.0
    };
    rt.settings.master_volume_db = safe_db;
    rt.sync_dsp_params();
    if persist.unwrap_or(true) {
        let _ = save_settings(&rt.config_dir, &rt.settings);
    }
    Ok(())
}

#[tauri::command]
pub fn toggle_mute(runtime: State<'_, SharedRuntime>) -> Result<bool, String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    rt.muted = !rt.muted;
    rt.sync_dsp_params();
    Ok(rt.muted)
}

#[tauri::command]
pub fn set_test_tone(
    runtime: State<'_, SharedRuntime>,
    mode: TestToneMode,
) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    rt.engine.set_test_tone(mode);
    Ok(())
}

#[tauri::command]
pub fn clear_meter_holds(runtime: State<'_, SharedRuntime>) -> Result<(), String> {
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    rt.engine.clear_clip_and_holds();
    Ok(())
}

#[tauri::command]
pub fn set_project_lufs(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    enabled: bool,
    target_lufs: Option<f64>,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        proj.lufs_enabled = enabled;
        proj.target_lufs = target_lufs.map(|v| v.clamp(-30.0, -6.0));
        rt.persist_active_project()?;
        rt.sync_dsp_params();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn set_all_tracks_end_action(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    action: EndAction,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        proj.apply_end_action_all(action);
        rt.persist_active_project()?;
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn update_track_meta(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    display_name: Option<String>,
    memo: Option<String>,
    end_action: Option<EndAction>,
    lufs_enabled: Option<bool>,
    trim_db: Option<f64>,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        let Some(track) = proj.tracks.iter_mut().find(|t| t.id == track_id) else {
            return Err("找不到指定曲目".to_string());
        };
        if let Some(name) = display_name {
            if !name.trim().is_empty() {
                track.display_name = name.trim().to_string();
            }
        }
        if let Some(m) = memo {
            track.memo = m;
        }
        if let Some(ea) = end_action {
            track.end_action = ea;
        }
        if let Some(le) = lufs_enabled {
            track.lufs_enabled = le;
        }
        if let Some(td) = trim_db {
            track.trim_db = td.clamp(-24.0, 12.0);
        }
        rt.persist_active_project()?;
        rt.sync_dsp_params();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

/// Zero-disk, zero-snapshot real-time envelope preview while dragging nodes at 60fps.
///
/// Streams the preview envelope directly to the active audio DSP without mutating the committed
/// `ProjectFile` track envelope so Undo snapshots on pointer-up remain 100% exact.
#[tauri::command]
pub fn preview_track_envelope(
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    mut envelope: VolumeEnvelope,
) -> Result<(), String> {
    envelope.normalize();
    let mut rt = runtime.lock().map_err(|e| e.to_string())?;
    let target_lufs = rt.effective_target_lufs();
    let Some(proj) = rt.active_project.as_ref() else {
        return Ok(());
    };
    let Some(active_idx) = rt.active_track_index else {
        return Ok(());
    };
    let Some(track) = proj.tracks.get(active_idx) else {
        return Ok(());
    };
    if track.id != track_id {
        return Ok(());
    }

    let lufs_trim_db = if proj.lufs_enabled && track.lufs_enabled {
        track
            .analysis
            .as_ref()
            .map(|a| {
                compute_lufs_trim_db(
                    a.integrated_lufs,
                    a.true_peak_dbtp,
                    target_lufs,
                    rt.settings.true_peak_ceiling_dbtp,
                    rt.settings.protection_mode,
                )
                .applied_trim_db
            })
            .unwrap_or(0.0)
    } else {
        0.0
    };

    let params = pp_audio::dsp::DspParams {
        lufs_trim_db,
        track_trim_db: track.trim_db,
        master_volume_db: rt.settings.master_volume_db,
        muted: rt.muted,
        protection_mode: rt.settings.protection_mode,
        true_peak_ceiling_dbtp: rt.settings.true_peak_ceiling_dbtp,
        micro_fade_ms: rt.settings.micro_fade_ms,
        fade_out_pause_ms: rt.settings.fade_out_pause_ms,
        envelope,
    };
    rt.engine.update_dsp_params(params);
    Ok(())
}

#[tauri::command]
pub fn set_track_trim_points(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    in_point_ms: Option<u64>,
    out_point_ms: Option<u64>,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let wf_dur_ms = rt
            .waveform_cache
            .get(&track_id)
            .map(|w| w.duration_ms)
            .filter(|&d| d > 0);
        let current_active_idx = rt.active_track_index;
        let mut active_out_update: Option<Option<u64>> = None;
        let mut active_in_check: Option<u64> = None;
        {
            let Some(proj) = rt.active_project.as_mut() else {
                return Err("尚未開啟任何專案".to_string());
            };
            let Some((idx, track)) = proj
                .tracks
                .iter_mut()
                .enumerate()
                .find(|(_, t)| t.id == track_id)
            else {
                return Err("找不到指定曲目".to_string());
            };

            let known_dur_ms = track
                .analysis
                .as_ref()
                .map(|a| a.duration_ms)
                .filter(|&d| d > 0)
                .or(wf_dur_ms);
            let sanitized_in = in_point_ms.filter(|&v| v > 0).and_then(|v| {
                if let Some(dur) = known_dur_ms {
                    if v + 200 >= dur {
                        None
                    } else {
                        Some(v)
                    }
                } else {
                    Some(v)
                }
            });
            let clamped_out = out_point_ms.map(|v| {
                if let Some(dur) = known_dur_ms {
                    v.min(dur)
                } else {
                    v
                }
            });
            let sanitized_out = match (sanitized_in, clamped_out) {
                (Some(inp), Some(outp)) if outp <= inp + 100 => None,
                (_, Some(outp)) if outp <= 100 => None,
                (_, other) => other,
            };
            track.in_point_ms = sanitized_in;
            track.out_point_ms = sanitized_out;

            if current_active_idx == Some(idx) {
                active_out_update = Some(sanitized_out);
                active_in_check = sanitized_in;
            }
        }
        if let Some(out_opt) = active_out_update {
            rt.engine.set_out_point_ms(out_opt);
            if let Some(inp) = active_in_check {
                let tel = rt.engine.poll_telemetry();
                if tel.playback_state != PlaybackState::Playing && tel.position_ms < inp {
                    rt.engine.seek_ms(inp);
                }
            }
        }
        rt.persist_active_project()?;
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn update_track_envelope(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    mut envelope: VolumeEnvelope,
    record_undo: bool,
) -> Result<AppStateSnapshot, String> {
    envelope.normalize();
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let previous = {
            let Some(proj) = rt.active_project.as_ref() else {
                return Err("尚未開啟任何專案".to_string());
            };
            let Some(track) = proj.tracks.iter().find(|t| t.id == track_id) else {
                return Err("找不到指定曲目".to_string());
            };
            track.envelope.clone()
        };

        if record_undo && previous != envelope {
            rt.envelope_histories
                .entry(track_id.clone())
                .or_insert_with(EnvelopeHistory::default)
                .push_snapshot(previous);
        }

        if let Some(proj) = rt.active_project.as_mut() {
            if let Some(track) = proj.tracks.iter_mut().find(|t| t.id == track_id) {
                track.envelope = envelope;
            }
        }
        rt.persist_active_project()?;
        rt.sync_dsp_params();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn undo_track_envelope(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let current = rt
            .active_project
            .as_ref()
            .and_then(|p| p.tracks.iter().find(|t| t.id == track_id))
            .map(|t| t.envelope.clone())
            .ok_or_else(|| "找不到指定曲目".to_string())?;

        if let Some(restored) = rt
            .envelope_histories
            .get_mut(&track_id)
            .and_then(|h| h.undo(current))
        {
            if let Some(proj) = rt.active_project.as_mut() {
                if let Some(track) = proj.tracks.iter_mut().find(|t| t.id == track_id) {
                    track.envelope = restored;
                }
            }
            rt.persist_active_project()?;
            rt.sync_dsp_params();
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn redo_track_envelope(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let current = rt
            .active_project
            .as_ref()
            .and_then(|p| p.tracks.iter().find(|t| t.id == track_id))
            .map(|t| t.envelope.clone())
            .ok_or_else(|| "找不到指定曲目".to_string())?;

        if let Some(restored) = rt
            .envelope_histories
            .get_mut(&track_id)
            .and_then(|h| h.redo(current))
        {
            if let Some(proj) = rt.active_project.as_mut() {
                if let Some(track) = proj.tracks.iter_mut().find(|t| t.id == track_id) {
                    track.envelope = restored;
                }
            }
            rt.persist_active_project()?;
            rt.sync_dsp_params();
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn export_track_ppfx(
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    dest_path: String,
) -> Result<(), String> {
    let rt = runtime.lock().map_err(|e| e.to_string())?;
    let proj = rt
        .active_project
        .as_ref()
        .ok_or_else(|| "尚未開啟任何專案".to_string())?;
    let track = proj
        .tracks
        .iter()
        .find(|t| t.id == track_id)
        .ok_or_else(|| "找不到指定曲目".to_string())?;

    let mut sidecar = TrackFxSidecar::new(
        track.rel_path.clone(),
        track.lufs_enabled,
        track.trim_db,
        track.memo.clone(),
        track.envelope.clone(),
    );
    sidecar.in_point_ms = track.in_point_ms;
    sidecar.out_point_ms = track.out_point_ms;
    let final_str = if dest_path.to_ascii_lowercase().ends_with(".ppfx") {
        dest_path
    } else {
        format!("{dest_path}.ppfx")
    };
    let json = sidecar.to_json_pretty().map_err(|e| e.to_string())?;
    fs::write(&final_str, json).map_err(|e| format!("無法匯出 .ppfx 檔案：{e}"))
}

#[tauri::command]
pub fn import_track_ppfx(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    source_path: String,
) -> Result<AppStateSnapshot, String> {
    let raw = fs::read_to_string(&source_path).map_err(|e| format!("無法讀取 .ppfx 檔案：{e}"))?;
    let sidecar = TrackFxSidecar::from_json(&raw).map_err(|e| e.to_string())?;

    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let current_active_idx = rt.active_track_index;
        let (previous_env, active_out_update) = {
            let Some(proj) = rt.active_project.as_mut() else {
                return Err("尚未開啟任何專案".to_string());
            };
            let Some((idx, track)) = proj
                .tracks
                .iter_mut()
                .enumerate()
                .find(|(_, t)| t.id == track_id)
            else {
                return Err("找不到指定曲目".to_string());
            };
            let prev = track.envelope.clone();
            track.lufs_enabled = sidecar.lufs_enabled;
            track.trim_db = sidecar.trim_db;
            if !sidecar.memo.is_empty() {
                track.memo = sidecar.memo;
            }
            track.envelope = sidecar.envelope;
            track.in_point_ms = sidecar.in_point_ms;
            track.out_point_ms = sidecar.out_point_ms;
            let out_upd = if current_active_idx == Some(idx) {
                Some(track.out_point_ms)
            } else {
                None
            };
            (prev, out_upd)
        };
        rt.envelope_histories
            .entry(track_id)
            .or_insert_with(EnvelopeHistory::default)
            .push_snapshot(previous_env);
        if let Some(out_opt) = active_out_update {
            rt.engine.set_out_point_ms(out_opt);
        }
        rt.persist_active_project()?;
        rt.sync_dsp_params();
        rt.snapshot()
    };
    emit_state(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn render_track_audio(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
    mode_override: Option<RenderOutputMode>,
) -> Result<AppStateSnapshot, String> {
    let (
        original_project_id,
        music_dir,
        cache_dir,
        abs_source,
        mode,
        file_suffix,
        proj_lufs_enabled,
        track_lufs_enabled,
        existing_analysis,
        target_lufs,
        protection_mode,
        ceiling_dbtp,
        track_trim_db,
        envelope,
        in_point_ms,
        out_point_ms,
        unloaded_active,
    ) = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let mode = mode_override.unwrap_or(rt.settings.render_output_mode);
        let target_lufs = rt.effective_target_lufs();
        let file_suffix = rt.settings.render_file_suffix.clone();
        let protection_mode = rt.settings.protection_mode;
        let ceiling_dbtp = rt.settings.true_peak_ceiling_dbtp;
        let cache_dir = rt.cache_dir.join("analysis");

        let proj = rt
            .active_project
            .as_ref()
            .ok_or_else(|| "尚未開啟任何專案".to_string())?;
        let (idx, track) = proj
            .tracks
            .iter()
            .enumerate()
            .find(|(_, t)| t.id == track_id)
            .ok_or_else(|| "找不到指定曲目".to_string())?;

        let orig_proj_id = proj.id.clone();
        let music_dir = proj.music_dir.clone();
        let abs = resolve_track_abs_path(&music_dir, &track.rel_path);
        let proj_lufs_on = proj.lufs_enabled;
        let trk_lufs_on = track.lufs_enabled;
        let analysis = track.analysis.clone();
        let track_trim = track.trim_db;
        let env = track.envelope.clone();
        let in_pt = track.in_point_ms;
        let out_pt = track.out_point_ms;
        let is_active = rt.active_track_index == Some(idx);

        // Release Windows file lock whenever the render output path replaces the currently open source file
        // (covers both OverwriteOriginal and re-rendering an already-suffixed WAV in NewFileHideOriginal).
        let (target_path, _) = resolve_render_output_path(&abs, mode, &file_suffix);
        let overwrites_source = mode == RenderOutputMode::OverwriteOriginal || target_path == abs;
        let mut unloaded = false;
        if is_active && overwrites_source {
            rt.engine.unload_track();
            unloaded = true;
            thread::sleep(Duration::from_millis(50));
        }

        (
            orig_proj_id,
            music_dir,
            cache_dir,
            abs,
            mode,
            file_suffix,
            proj_lufs_on,
            trk_lufs_on,
            analysis,
            target_lufs,
            protection_mode,
            ceiling_dbtp,
            track_trim,
            env,
            in_pt,
            out_pt,
            unloaded,
        )
    };

    // Ensure LUFS measurement exists before baking when LUFS alignment is active.
    let resolved_analysis = match existing_analysis {
        Some(a) => Some(a),
        None if proj_lufs_enabled && track_lufs_enabled => {
            Some(load_or_analyze_cached(&abs_source, &cache_dir).map_err(|e| e.to_string())?.loudness)
        }
        None => None,
    };

    let lufs_db = if proj_lufs_enabled && track_lufs_enabled {
        resolved_analysis
            .as_ref()
            .map(|a| {
                compute_lufs_trim_db(
                    a.integrated_lufs,
                    a.true_peak_dbtp,
                    target_lufs,
                    ceiling_dbtp,
                    protection_mode,
                )
                .applied_trim_db
            })
            .unwrap_or(0.0)
    } else {
        0.0
    };

    let req = RenderRequest {
        source_path: abs_source,
        output_mode: mode,
        file_suffix,
        lufs_trim_db: lufs_db,
        track_trim_db,
        envelope,
        protection_mode,
        true_peak_ceiling_dbtp: ceiling_dbtp,
        in_point_ms,
        out_point_ms,
    };

    let result = render_adjusted_wav(&req).map_err(|e| e.to_string())?;

    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let still_same_proj = rt
            .active_project
            .as_ref()
            .map(|p| p.id == original_project_id)
            .unwrap_or(false);
        if still_same_proj {
            if let Some(proj) = rt.active_project.as_mut() {
                if !result.replaced_original {
                    let rel = strip_music_root_rel(PathBuf::from(&music_dir).as_path(), &result.output_path)
                        .unwrap_or_else(|| {
                            result
                                .output_path
                                .file_name()
                                .map(|f| f.to_string_lossy().to_string())
                                .unwrap_or_default()
                        });
                    proj.register_rendered_replacement(&track_id, &rel)
                        .map_err(|e| e.to_string())?;
                } else if let Some(track) = proj.tracks.iter_mut().find(|t| t.id == track_id) {
                    track.trim_db = 0.0;
                    track.lufs_enabled = false;
                    track.envelope.clear();
                    track.in_point_ms = None;
                    track.out_point_ms = None;
                    track.analysis = None;
                }
            }
            rt.waveform_cache.remove(&track_id);
            rt.envelope_histories.remove(&track_id);
            rt.persist_active_project()?;
            rt.refresh_folder_diff();

            // Dynamically re-locate track index (safe even if user reordered playlist during render).
            let current_idx = rt
                .active_project
                .as_ref()
                .and_then(|p| p.tracks.iter().position(|t| t.id == track_id));
            if let Some(idx) = current_idx {
                if rt.active_track_index == Some(idx) || unloaded_active {
                    let _ = rt.load_track_index(idx, 0, false);
                }
            }
        }
        rt.snapshot()
    };

    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}

#[tauri::command]
pub fn render_all_project_tracks(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    mode_override: Option<RenderOutputMode>,
) -> Result<usize, String> {
    let (project_id, music_dir, cache_dir, mode, file_suffix, target_lufs, proj_lufs_enabled, protection_mode, ceiling_dbtp, candidates, initial_skipped) = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        if rt.batch_render_running {
            return Err("目前正在批次算圖中，請稍候完成".to_string());
        }
        let mode = mode_override.unwrap_or(rt.settings.render_output_mode);
        let target_lufs = rt.effective_target_lufs();
        let file_suffix = rt.settings.render_file_suffix.clone();
        let protection_mode = rt.settings.protection_mode;
        let ceiling_dbtp = rt.settings.true_peak_ceiling_dbtp;
        let cache_dir = rt.cache_dir.join("analysis");

        let proj = rt
            .active_project
            .as_ref()
            .ok_or_else(|| "尚未開啟任何專案".to_string())?;

        let mut list = Vec::new();
        let mut skipped = 0_usize;
        for track in &proj.tracks {
            let abs = resolve_track_abs_path(&proj.music_dir, &track.rel_path);
            if !abs.exists() {
                skipped += 1;
                continue;
            }
            let already_clean_baked = track.rendered_from_rel_path.is_some()
                && !track.lufs_enabled
                && track.trim_db.abs() < 0.01
                && track.envelope.nodes.is_empty()
                && track.in_point_ms.is_none()
                && track.out_point_ms.is_none();
            if already_clean_baked {
                skipped += 1;
                continue;
            }
            list.push(track.clone());
        }

        if list.is_empty() {
            return Ok(0);
        }

        let proj_id = proj.id.clone();
        let music_dir = proj.music_dir.clone();
        let proj_lufs_enabled = proj.lufs_enabled;

        rt.batch_render_running = true;
        (
            proj_id,
            music_dir,
            cache_dir,
            mode,
            file_suffix,
            target_lufs,
            proj_lufs_enabled,
            protection_mode,
            ceiling_dbtp,
            list,
            skipped,
        )
    };

    let total = candidates.len();
    let rt_arc = runtime.inner().clone();
    let _ = thread::Builder::new()
        .name("pp-batch-renderer".to_string())
        .spawn(move || {
            let mut succeeded = 0_usize;
            let mut skipped = initial_skipped;
            let mut failed = 0_usize;
            let mut last_error: Option<String> = None;

            for (i, track) in candidates.into_iter().enumerate() {
                // Stop batch rendering cleanly if the user switched or deleted the active project.
                let project_still_active = rt_arc
                    .lock()
                    .map(|rt| {
                        rt.active_project
                            .as_ref()
                            .map(|p| p.id == project_id)
                            .unwrap_or(false)
                    })
                    .unwrap_or(false);
                if !project_still_active {
                    break;
                }

                let _ = app.emit(
                    "pp://batch-render-progress",
                    &BatchRenderProgressPayload {
                        running: true,
                        current: i + 1,
                        total,
                        current_track_name: track.display_name.clone(),
                        succeeded,
                        skipped,
                        failed,
                        last_error: last_error.clone(),
                    },
                );

                let abs = resolve_track_abs_path(&music_dir, &track.rel_path);
                if !abs.exists() {
                    skipped += 1;
                    continue;
                }

                // Ensure LUFS measurement exists before baking if LUFS alignment is active.
                let analysis = match track.analysis {
                    Some(a) => Some(a),
                    None if proj_lufs_enabled && track.lufs_enabled => {
                        load_or_analyze_cached(&abs, &cache_dir).ok().map(|b| b.loudness)
                    }
                    None => None,
                };

                let lufs_db = if proj_lufs_enabled && track.lufs_enabled {
                    analysis
                        .as_ref()
                        .map(|a| {
                            compute_lufs_trim_db(
                                a.integrated_lufs,
                                a.true_peak_dbtp,
                                target_lufs,
                                ceiling_dbtp,
                                protection_mode,
                            )
                            .applied_trim_db
                        })
                        .unwrap_or(0.0)
                } else {
                    0.0
                };

                let (target_path, _) = resolve_render_output_path(&abs, mode, &file_suffix);
                let overwrites_source =
                    mode == RenderOutputMode::OverwriteOriginal || target_path == abs;
                let mut forced_unload = false;
                if overwrites_source {
                    if let Ok(mut rt) = rt_arc.lock() {
                        let is_loaded = rt
                            .active_project
                            .as_ref()
                            .and_then(|p| {
                                rt.active_track_index
                                    .and_then(|idx| p.tracks.get(idx).map(|t| t.id == track.id))
                            })
                            .unwrap_or(false);
                        if is_loaded {
                            rt.engine.unload_track();
                            forced_unload = true;
                            drop(rt);
                            thread::sleep(Duration::from_millis(50));
                        }
                    }
                }

                let req = RenderRequest {
                    source_path: abs,
                    output_mode: mode,
                    file_suffix: file_suffix.clone(),
                    lufs_trim_db: lufs_db,
                    track_trim_db: track.trim_db,
                    envelope: track.envelope.clone(),
                    protection_mode,
                    true_peak_ceiling_dbtp: ceiling_dbtp,
                    in_point_ms: track.in_point_ms,
                    out_point_ms: track.out_point_ms,
                };

                match render_adjusted_wav(&req) {
                    Ok(res) => {
                        succeeded += 1;
                        let maybe_snap = if let Ok(mut rt) = rt_arc.lock() {
                            let same_proj = rt
                                .active_project
                                .as_ref()
                                .map(|p| p.id == project_id)
                                .unwrap_or(false);
                            if same_proj {
                                if let Some(proj) = rt.active_project.as_mut() {
                                    if !res.replaced_original {
                                        let rel = strip_music_root_rel(
                                            PathBuf::from(&music_dir).as_path(),
                                            &res.output_path,
                                        )
                                        .unwrap_or_else(|| {
                                            res.output_path
                                                .file_name()
                                                .map(|f| f.to_string_lossy().to_string())
                                                .unwrap_or_default()
                                        });
                                        let _ = proj.register_rendered_replacement(&track.id, &rel);
                                    } else if let Some(t) =
                                        proj.tracks.iter_mut().find(|t| t.id == track.id)
                                    {
                                        t.trim_db = 0.0;
                                        t.lufs_enabled = false;
                                        t.envelope.clear();
                                        t.in_point_ms = None;
                                        t.out_point_ms = None;
                                        t.analysis = None;
                                    }
                                }
                                rt.waveform_cache.remove(&track.id);
                                rt.envelope_histories.remove(&track.id);
                                let _ = rt.persist_active_project();
                                rt.refresh_folder_diff();

                                // Reload active track into engine so NewFileHideOriginal & OverwriteOriginal
                                // both play the newly rendered WAV cleanly (unless live playback is active).
                                let active_match_idx = rt
                                    .active_project
                                    .as_ref()
                                    .and_then(|p| p.tracks.iter().position(|t| t.id == track.id))
                                    .filter(|&idx| rt.active_track_index == Some(idx));
                                if let Some(idx) = active_match_idx {
                                    let is_live = matches!(
                                        rt.engine.poll_telemetry().playback_state,
                                        PlaybackState::Playing | PlaybackState::FadingOut
                                    );
                                    if forced_unload || !is_live {
                                        let _ = rt.load_track_index(idx, 0, false);
                                    }
                                }
                                Some(rt.snapshot())
                            } else {
                                None
                            }
                        } else {
                            None
                        };
                        if let Some(snap) = maybe_snap {
                            let _ = app.emit("pp://state-updated", &snap);
                        }
                    }
                    Err(err) => {
                        failed += 1;
                        last_error = Some(format!("{}：{}", track.display_name, err));
                    }
                }
            }

            if let Ok(mut rt) = rt_arc.lock() {
                rt.batch_render_running = false;
            }
            let _ = app.emit(
                "pp://batch-render-progress",
                &BatchRenderProgressPayload {
                    running: false,
                    current: total,
                    total,
                    current_track_name: String::new(),
                    succeeded,
                    skipped,
                    failed,
                    last_error,
                },
            );
            spawn_background_analysis(app, rt_arc);
        });

    Ok(total)
}

#[tauri::command]
pub fn restore_rendered_track_original(
    app: AppHandle,
    runtime: State<'_, SharedRuntime>,
    track_id: String,
) -> Result<AppStateSnapshot, String> {
    let snap = {
        let mut rt = runtime.lock().map_err(|e| e.to_string())?;
        let active_match = rt
            .active_project
            .as_ref()
            .and_then(|p| {
                rt.active_track_index
                    .and_then(|i| p.tracks.get(i).map(|t| (i, t.id == track_id)))
            })
            .and_then(|(i, m)| if m { Some(i) } else { None });

        let Some(proj) = rt.active_project.as_mut() else {
            return Err("尚未開啟任何專案".to_string());
        };
        proj.restore_original_for_track(&track_id)
            .map_err(|e| e.to_string())?;
        rt.waveform_cache.remove(&track_id);
        rt.persist_active_project()?;
        rt.refresh_folder_diff();
        if let Some(idx) = active_match {
            let _ = rt.load_track_index(idx, 0, false);
        }
        rt.snapshot()
    };
    emit_state(&app, &snap);
    spawn_background_analysis(app, runtime.inner().clone());
    Ok(snap)
}
