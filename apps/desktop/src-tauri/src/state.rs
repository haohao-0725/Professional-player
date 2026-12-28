use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use pp_audio::analyzer::load_or_analyze_cached;
use pp_audio::dsp::DspParams;
use pp_audio::engine::{AudioEngine, EngineTelemetry};
use pp_audio::output::{list_output_devices, AudioDeviceInfo};
use pp_audio::waveform::WaveformData;
use pp_core::envelope::EnvelopeHistory;
use pp_core::loudness::compute_lufs_trim_db;
use pp_core::project::{reconcile_folder, FolderDiff, ProjectFile};
use pp_core::settings::AppSettings;
use pp_core::transport::{PlaybackState, TrackFinishedOutcome, TransportState};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tracing::{info, warn};

use crate::storage::{
    list_projects, load_settings, now_unix_ms, resolve_projects_dir, resolve_track_abs_path,
    save_project_file, scan_music_folder, ProjectSummary,
};

/// Composite state snapshot pushed to the frontend whenever project/playlist/settings change.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStateSnapshot {
    pub settings: AppSettings,
    pub effective_projects_dir: String,
    pub projects: Vec<ProjectSummary>,
    pub active_project: Option<ProjectFile>,
    pub active_project_path: Option<String>,
    pub active_track_index: Option<usize>,
    pub folder_diff: Option<FolderDiff>,
    pub muted: bool,
    pub analyzing_track_ids: Vec<String>,
    pub active_envelope_can_undo: bool,
    pub active_envelope_can_redo: bool,
    pub envelope_can_undo_track_ids: Vec<String>,
    pub envelope_can_redo_track_ids: Vec<String>,
    pub devices: Vec<AudioDeviceInfo>,
    pub telemetry: EngineTelemetry,
}

/// Event emitted at ~30 Hz carrying live playhead, meters, and output health.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryEventPayload {
    pub active_track_index: Option<usize>,
    pub muted: bool,
    pub master_volume_db: f64,
    pub telemetry: EngineTelemetry,
}

/// Event emitted when background LUFS + waveform analysis finishes for a track.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisUpdatedPayload {
    pub project_id: String,
    pub track_id: String,
    pub waveform: WaveformData,
}

/// Event emitted when the currently playing track finishes and advances to the next prepared track.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAutoAdvancedPayload {
    pub next_track_index: usize,
}

/// Progress event emitted while batch-rendering all playlist tracks to lossless 24-bit WAV.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchRenderProgressPayload {
    pub running: bool,
    pub current: usize,
    pub total: usize,
    pub current_track_name: String,
    pub succeeded: usize,
    pub skipped: usize,
    pub failed: usize,
    pub last_error: Option<String>,
}

pub struct RuntimeState {
    pub config_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub settings: AppSettings,
    pub active_project: Option<ProjectFile>,
    pub active_project_path: Option<PathBuf>,
    pub active_track_index: Option<usize>,
    pub folder_diff: Option<FolderDiff>,
    pub muted: bool,
    pub engine: AudioEngine,
    pub envelope_histories: HashMap<String, EnvelopeHistory>,
    pub waveform_cache: HashMap<String, WaveformData>,
    pub analyzing_track_ids: HashSet<String>,
    /// Prevents overlapping background batch WAV render workers.
    pub batch_render_running: bool,
    /// Cached `.pp` project summaries so snapshots never rescan the projects directory on every edit.
    pub cached_projects: Vec<ProjectSummary>,
    /// Cached OS audio output devices so snapshots never re-enumerate WASAPI/CoreAudio hardware on every UI edit.
    pub cached_devices: Vec<AudioDeviceInfo>,
}

pub type SharedRuntime = Arc<Mutex<RuntimeState>>;

impl RuntimeState {
    pub fn initialize(config_dir: PathBuf, cache_dir: PathBuf) -> Self {
        let settings = load_settings(&config_dir);
        let initial_dsp = DspParams {
            master_volume_db: settings.master_volume_db,
            protection_mode: settings.protection_mode,
            true_peak_ceiling_dbtp: settings.true_peak_ceiling_dbtp,
            micro_fade_ms: settings.micro_fade_ms,
            fade_out_pause_ms: settings.fade_out_pause_ms,
            ..Default::default()
        };
        let engine = AudioEngine::new_with_device(
            initial_dsp,
            settings.vu_calibration_dbfs,
            settings.preferred_device_name.as_deref(),
            settings.channel_pair_start,
            settings.prefer_exclusive_mode,
            settings.buffer_size_frames,
        );

        let projects_dir = resolve_projects_dir(&config_dir, &settings);
        let cached_projects = list_projects(&projects_dir);
        let cached_devices = list_output_devices().unwrap_or_default();
        Self {
            config_dir,
            cache_dir,
            settings,
            active_project: None,
            active_project_path: None,
            active_track_index: None,
            folder_diff: None,
            muted: false,
            engine,
            envelope_histories: HashMap::new(),
            waveform_cache: HashMap::new(),
            analyzing_track_ids: HashSet::new(),
            batch_render_running: false,
            cached_projects,
            cached_devices,
        }
    }

    pub fn refresh_projects_cache(&mut self) {
        let projects_dir = self.effective_projects_dir();
        self.cached_projects = list_projects(&projects_dir);
    }

    pub fn refresh_devices(&mut self) {
        if let Ok(devs) = list_output_devices() {
            self.cached_devices = devs;
        }
    }

    pub fn effective_projects_dir(&self) -> PathBuf {
        resolve_projects_dir(&self.config_dir, &self.settings)
    }

    pub fn effective_target_lufs(&self) -> f64 {
        self.active_project
            .as_ref()
            .and_then(|p| p.target_lufs)
            .unwrap_or(self.settings.default_target_lufs)
    }

    /// Recompute DSP parameters for the active track and push them lock-free to the real-time audio callback.
    pub fn sync_dsp_params(&mut self) {
        let target_lufs = self.effective_target_lufs();
        let project_lufs_on = self
            .active_project
            .as_ref()
            .map(|p| p.lufs_enabled)
            .unwrap_or(true);

        let (lufs_trim_db, track_trim_db, envelope) = match (
            self.active_project.as_ref(),
            self.active_track_index,
        ) {
            (Some(proj), Some(idx)) if idx < proj.tracks.len() => {
                let track = &proj.tracks[idx];
                let lufs_db = if project_lufs_on && track.lufs_enabled {
                    if let Some(a) = &track.analysis {
                        compute_lufs_trim_db(
                            a.integrated_lufs,
                            a.true_peak_dbtp,
                            target_lufs,
                            self.settings.true_peak_ceiling_dbtp,
                            self.settings.protection_mode,
                        )
                        .applied_trim_db
                    } else {
                        0.0
                    }
                } else {
                    0.0
                };
                (lufs_db, track.trim_db, track.envelope.clone())
            }
            _ => (0.0, 0.0, Default::default()),
        };

        self.engine.update_dsp_params(DspParams {
            lufs_trim_db,
            track_trim_db,
            master_volume_db: self.settings.master_volume_db,
            muted: self.muted,
            protection_mode: self.settings.protection_mode,
            true_peak_ceiling_dbtp: self.settings.true_peak_ceiling_dbtp,
            micro_fade_ms: self.settings.micro_fade_ms,
            fade_out_pause_ms: self.settings.fade_out_pause_ms,
            envelope,
        });
    }

    /// Load a track by index into the audio engine at `start_ms` (honoring In/Out trim points) and sync DSP.
    pub fn load_track_index(&mut self, idx: usize, start_ms: u64, autoplay: bool) -> Result<(), String> {
        let Some(proj) = self.active_project.as_ref() else {
            return Err("尚未開啟任何專案".to_string());
        };
        let Some(track) = proj.tracks.get(idx) else {
            return Err(format!("曲目索引 {idx} 超出範圍"));
        };
        let abs_path = resolve_track_abs_path(&proj.music_dir, &track.rel_path);
        if !abs_path.exists() {
            return Err(format!("找不到音檔：{}", abs_path.display()));
        }

        let effective_start = if start_ms == 0 {
            track.in_point_ms.unwrap_or(0)
        } else {
            start_ms
        };
        let out_point = track.out_point_ms.filter(|&o| o > effective_start);

        self.active_track_index = Some(idx);
        self.sync_dsp_params();
        self.engine
            .load_track(&abs_path, effective_start, out_point, autoplay)
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn persist_active_project(&mut self) -> Result<(), String> {
        let (Some(proj), Some(path)) = (
            self.active_project.as_mut(),
            self.active_project_path.as_ref(),
        ) else {
            return Ok(());
        };
        proj.updated_at_ms = now_unix_ms();
        let res = save_project_file(path, proj);
        if res.is_ok() {
            let path_str = path.display().to_string();
            let track_count = proj.tracks.len();
            let updated_at_ms = proj.updated_at_ms;
            let name = proj.name.clone();
            if let Some(entry) = self
                .cached_projects
                .iter_mut()
                .find(|p| p.file_path == path_str)
            {
                entry.name = name;
                entry.track_count = track_count;
                entry.updated_at_ms = updated_at_ms;
            }
        }
        res
    }

    pub fn refresh_folder_diff(&mut self) {
        let Some(proj) = self.active_project.as_ref() else {
            self.folder_diff = None;
            return;
        };
        match scan_music_folder(&PathBuf::from(&proj.music_dir)) {
            Ok(files) => {
                self.folder_diff = Some(reconcile_folder(proj, &files));
            }
            Err(_) => {
                self.folder_diff = Some(reconcile_folder(proj, &[]));
            }
        }
    }

    pub fn snapshot(&mut self) -> AppStateSnapshot {
        let projects_dir = self.effective_projects_dir();
        let projects = self.cached_projects.clone();
        let devices = self.cached_devices.clone();
        let telemetry = self.engine.poll_telemetry();

        let (can_undo, can_redo) = match (self.active_project.as_ref(), self.active_track_index) {
            (Some(proj), Some(idx)) if idx < proj.tracks.len() => {
                let tid = &proj.tracks[idx].id;
                self.envelope_histories
                    .get(tid)
                    .map(|h| (h.can_undo(), h.can_redo()))
                    .unwrap_or((false, false))
            }
            _ => (false, false),
        };

        let mut undo_ids: Vec<String> = self
            .envelope_histories
            .iter()
            .filter(|(_, h)| h.can_undo())
            .map(|(id, _)| id.clone())
            .collect();
        undo_ids.sort();
        let mut redo_ids: Vec<String> = self
            .envelope_histories
            .iter()
            .filter(|(_, h)| h.can_redo())
            .map(|(id, _)| id.clone())
            .collect();
        redo_ids.sort();

        let mut analyzing: Vec<String> = self.analyzing_track_ids.iter().cloned().collect();
        analyzing.sort();

        AppStateSnapshot {
            settings: self.settings.clone(),
            effective_projects_dir: projects_dir.display().to_string(),
            projects,
            active_project: self.active_project.clone(),
            active_project_path: self
                .active_project_path
                .as_ref()
                .map(|p| p.display().to_string()),
            active_track_index: self.active_track_index,
            folder_diff: self.folder_diff.clone(),
            muted: self.muted,
            analyzing_track_ids: analyzing,
            active_envelope_can_undo: can_undo,
            active_envelope_can_redo: can_redo,
            envelope_can_undo_track_ids: undo_ids,
            envelope_can_redo_track_ids: redo_ids,
            devices,
            telemetry,
        }
    }
}

/// Spawn the background ~30 Hz telemetry loop that also drives deterministic track-end transitions.
pub fn spawn_telemetry_loop(app: AppHandle, runtime: SharedRuntime) {
    thread::Builder::new()
        .name("pp-telemetry-loop".to_string())
        .spawn(move || loop {
            thread::sleep(Duration::from_millis(33));

            let mut state_changed = false;
            let mut auto_advanced_idx: Option<usize> = None;
            let (payload, maybe_snapshot) = {
                let Ok(mut rt) = runtime.lock() else {
                    continue;
                };
                let mut telemetry = rt.engine.poll_telemetry();

                if rt.engine.take_track_finished() {
                    if let Some(proj) = rt.active_project.clone() {
                        let mut ts = TransportState {
                            active_track_index: rt.active_track_index,
                            playback: PlaybackState::Playing,
                            position_ms: telemetry.duration_ms,
                            duration_ms: telemetry.duration_ms,
                        };
                        match ts.on_track_finished(&proj.tracks) {
                            TrackFinishedOutcome::LoopCurrent(idx) => {
                                info!("track finished -> looping track index {idx}");
                                if rt.load_track_index(idx, 0, true).is_err() {
                                    rt.engine.unload_track();
                                }
                                state_changed = true;
                            }
                            TrackFinishedOutcome::AdvanceAndPause(next_idx) => {
                                info!("track finished -> advancing UI to track {next_idx} and pausing");
                                if rt.load_track_index(next_idx, 0, false).is_ok() {
                                    auto_advanced_idx = Some(next_idx);
                                } else {
                                    warn!("next track {next_idx} missing/unreadable; stopping playback");
                                    rt.engine.unload_track();
                                }
                                state_changed = true;
                            }
                            TrackFinishedOutcome::AdvanceAndPlay(next_idx) => {
                                info!("track finished -> auto-continuing to track {next_idx}");
                                if rt.load_track_index(next_idx, 0, true).is_ok() {
                                    auto_advanced_idx = Some(next_idx);
                                } else {
                                    warn!("next track {next_idx} missing/unreadable; stopping playback");
                                    rt.engine.unload_track();
                                }
                                state_changed = true;
                            }
                            TrackFinishedOutcome::FinishedPlaylist => {
                                info!("playlist finished -> rewinding current track and pausing");
                                if let Some(idx) = rt.active_track_index {
                                    let _ = rt.load_track_index(idx, 0, false);
                                } else {
                                    rt.engine.pause();
                                }
                                state_changed = true;
                            }
                        }
                        telemetry = rt.engine.poll_telemetry();
                    }
                }

                let tel_payload = TelemetryEventPayload {
                    active_track_index: rt.active_track_index,
                    muted: rt.muted,
                    master_volume_db: rt.settings.master_volume_db,
                    telemetry,
                };
                let snap = if state_changed {
                    Some(rt.snapshot())
                } else {
                    None
                };
                (tel_payload, snap)
            };

            let _ = app.emit("pp://telemetry", &payload);
            if let Some(snap) = maybe_snapshot {
                let _ = app.emit("pp://state-updated", &snap);
            }
            if let Some(next_idx) = auto_advanced_idx {
                let _ = app.emit(
                    "pp://track-auto-advanced",
                    &TrackAutoAdvancedPayload {
                        next_track_index: next_idx,
                    },
                );
            }
        })
        .expect("spawn pp-telemetry-loop");
}

/// Spawn background analysis for any tracks in the active project missing LUFS/waveform cache.
pub fn spawn_background_analysis(app: AppHandle, runtime: SharedRuntime) {
    let jobs: Vec<(String, String, PathBuf, PathBuf)> = {
        let Ok(mut rt) = runtime.lock() else {
            return;
        };
        let Some(proj) = rt.active_project.as_ref() else {
            return;
        };
        let cache_dir = rt.cache_dir.join("analysis");
        let proj_id = proj.id.clone();
        let music_dir = proj.music_dir.clone();
        let mut pending = Vec::new();
        for t in &proj.tracks {
            let needs = t.analysis.is_none() || !rt.waveform_cache.contains_key(&t.id);
            if needs && !rt.analyzing_track_ids.contains(&t.id) {
                let abs = resolve_track_abs_path(&music_dir, &t.rel_path);
                if abs.exists() {
                    pending.push((proj_id.clone(), t.id.clone(), abs, cache_dir.clone()));
                }
            }
        }
        for (_, tid, _, _) in &pending {
            rt.analyzing_track_ids.insert(tid.clone());
        }
        pending
    };

    if jobs.is_empty() {
        return;
    }

    let _ = thread::Builder::new()
        .name("pp-bg-analyzer".to_string())
        .spawn(move || {
            for (proj_id, track_id, abs_path, cache_dir) in jobs {
                let result = load_or_analyze_cached(&abs_path, &cache_dir);
                let (maybe_analysis_event, maybe_state) = {
                    let Ok(mut rt) = runtime.lock() else {
                        continue;
                    };
                    rt.analyzing_track_ids.remove(&track_id);

                    match result {
                        Ok(bundle) => {
                            let still_same_proj = rt
                                .active_project
                                .as_ref()
                                .map(|p| p.id == proj_id)
                                .unwrap_or(false);
                            if still_same_proj {
                                rt.waveform_cache
                                    .insert(track_id.clone(), bundle.waveform.clone());
                                let mut updated_active = false;
                                if let Some(proj) = rt.active_project.as_mut() {
                                    if let Some((idx, track)) = proj
                                        .tracks
                                        .iter_mut()
                                        .enumerate()
                                        .find(|(_, t)| t.id == track_id)
                                    {
                                        track.analysis = Some(bundle.loudness.clone());
                                        if rt.active_track_index == Some(idx) {
                                            updated_active = true;
                                        }
                                    }
                                }
                                if updated_active {
                                    rt.sync_dsp_params();
                                }
                                let _ = rt.persist_active_project();
                                (
                                    Some(AnalysisUpdatedPayload {
                                        project_id: proj_id.clone(),
                                        track_id: track_id.clone(),
                                        waveform: bundle.waveform,
                                    }),
                                    Some(rt.snapshot()),
                                )
                            } else {
                                (None, None)
                            }
                        }
                        Err(err) => {
                            warn!("background analysis skipped for '{}': {err}", abs_path.display());
                            (None, Some(rt.snapshot()))
                        }
                    }
                };

                if let Some(ev) = maybe_analysis_event {
                    let _ = app.emit("pp://analysis-updated", &ev);
                }
                if let Some(snap) = maybe_state {
                    let _ = app.emit("pp://state-updated", &snap);
                }
            }
        });
}
