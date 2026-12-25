mod commands;
mod state;
mod storage;

use std::sync::{Arc, Mutex};

use tauri::Manager;

use crate::state::{spawn_telemetry_loop, RuntimeState, SharedRuntime};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,symphonia=warn".into()),
        )
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("professional-player-config"));
            let cache_dir = app
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("professional-player-cache"));

            let runtime: SharedRuntime = Arc::new(Mutex::new(RuntimeState::initialize(
                config_dir, cache_dir,
            )));
            let initial_scale_percent = runtime
                .lock()
                .map(|rt| rt.settings.ui_scale_percent)
                .unwrap_or(100);
            app.manage(Arc::clone(&runtime));
            // Explicitly set native window/taskbar icon and persisted UI zoom on Windows/macOS.
            if let Some(win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(icon);
                }
                let zoom = (initial_scale_percent.clamp(90, 140) as f64) / 100.0;
                if (zoom - 1.0).abs() > 1e-4 {
                    let _ = win.set_zoom(zoom);
                }
            }
            spawn_telemetry_loop(app.handle().clone(), runtime);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap_state,
            commands::list_audio_devices,
            commands::refresh_audio_devices,
            commands::select_audio_device,
            commands::update_settings,
            commands::set_ui_scale_preview,
            commands::create_project,
            commands::open_project,
            commands::import_project_file,
            commands::export_project_file,
            commands::rename_project,
            commands::delete_project,
            commands::rescan_active_folder,
            commands::add_new_folder_tracks,
            commands::remove_track,
            commands::relocate_missing_track,
            commands::reorder_track,
            commands::select_track,
            commands::get_track_waveform,
            commands::transport_play,
            commands::transport_pause,
            commands::transport_toggle_play_pause,
            commands::transport_fade_out_pause,
            commands::transport_restart,
            commands::transport_seek_ms,
            commands::transport_seek_relative,
            commands::transport_next,
            commands::transport_prev,
            commands::set_master_volume_db,
            commands::toggle_mute,
            commands::set_test_tone,
            commands::clear_meter_holds,
            commands::set_project_lufs,
            commands::set_all_tracks_end_action,
            commands::update_track_meta,
            commands::set_track_trim_points,
            commands::preview_track_envelope,
            commands::update_track_envelope,
            commands::undo_track_envelope,
            commands::redo_track_envelope,
            commands::export_track_ppfx,
            commands::import_track_ppfx,
            commands::render_track_audio,
            commands::render_all_project_tracks,
            commands::restore_rendered_track_original,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Professional Player (PP)");
}
