import { invoke } from '@tauri-apps/api/core';
import type {
  AppSettings,
  AppStateSnapshot,
  AudioDeviceInfo,
  EndAction,
  PlaybackState,
  RenderOutputMode,
  TestToneMode,
  VolumeEnvelope,
  WaveformData,
} from './types';

export const api = {
  getBootstrapState: () => invoke<AppStateSnapshot>('get_bootstrap_state'),
  listAudioDevices: () => invoke<AudioDeviceInfo[]>('list_audio_devices'),
  refreshAudioDevices: () => invoke<AppStateSnapshot>('refresh_audio_devices'),
  selectAudioDevice: (params: {
    deviceName: string | null;
    channelPairStart: number;
    preferExclusive: boolean;
    bufferSizeFrames: number | null;
  }) => invoke<AppStateSnapshot>('select_audio_device', params),
  updateSettings: (settings: AppSettings) =>
    invoke<AppStateSnapshot>('update_settings', { settings }),
  setUiScalePreview: (scalePercent: number) =>
    invoke<void>('set_ui_scale_preview', { scalePercent }),

  createProject: (name: string, musicDir: string) =>
    invoke<AppStateSnapshot>('create_project', { name, musicDir }),
  openProject: (filePath: string) => invoke<AppStateSnapshot>('open_project', { filePath }),
  importProjectFile: (sourcePath: string) =>
    invoke<AppStateSnapshot>('import_project_file', { sourcePath }),
  exportProjectFile: (destPath: string) => invoke<void>('export_project_file', { destPath }),
  renameProject: (filePath: string, newName: string) =>
    invoke<AppStateSnapshot>('rename_project', { filePath, newName }),
  deleteProject: (filePath: string) => invoke<AppStateSnapshot>('delete_project', { filePath }),

  rescanActiveFolder: () => invoke<AppStateSnapshot>('rescan_active_folder'),
  addNewFolderTracks: (relPaths: string[]) =>
    invoke<AppStateSnapshot>('add_new_folder_tracks', { relPaths }),
  removeTrack: (trackId: string) => invoke<AppStateSnapshot>('remove_track', { trackId }),
  relocateMissingTrack: (trackId: string, selectedAbsPath: string) =>
    invoke<AppStateSnapshot>('relocate_missing_track', { trackId, selectedAbsPath }),
  reorderTrack: (fromIndex: number, toIndex: number) =>
    invoke<AppStateSnapshot>('reorder_track', { fromIndex, toIndex }),
  selectTrack: (index: number, autoplay: boolean) =>
    invoke<AppStateSnapshot>('select_track', { index, autoplay }),
  getTrackWaveform: (trackId: string) =>
    invoke<WaveformData>('get_track_waveform', { trackId }),

  play: () => invoke<void>('transport_play'),
  pause: () => invoke<void>('transport_pause'),
  togglePlayPause: () => invoke<PlaybackState>('transport_toggle_play_pause'),
  fadeOutPause: () => invoke<void>('transport_fade_out_pause'),
  restartTrack: () => invoke<void>('transport_restart'),
  seekMs: (targetMs: number) => invoke<void>('transport_seek_ms', { targetMs: Math.max(0, Math.round(targetMs)) }),
  seekRelative: (deltaMs: number) =>
    invoke<void>('transport_seek_relative', { deltaMs: Math.round(deltaMs) }),
  nextTrack: (autoplay: boolean) => invoke<AppStateSnapshot>('transport_next', { autoplay }),
  prevTrack: (autoplay: boolean) => invoke<AppStateSnapshot>('transport_prev', { autoplay }),

  setMasterVolumeDb: (gainDb: number, persist = true) =>
    invoke<void>('set_master_volume_db', { gainDb, persist }),
  toggleMute: () => invoke<boolean>('toggle_mute'),
  setTestTone: (mode: TestToneMode) => invoke<void>('set_test_tone', { mode }),
  clearMeterHolds: () => invoke<void>('clear_meter_holds'),

  setProjectLufs: (enabled: boolean, targetLufs: number | null) =>
    invoke<AppStateSnapshot>('set_project_lufs', { enabled, targetLufs }),
  setAllTracksEndAction: (action: EndAction) =>
    invoke<AppStateSnapshot>('set_all_tracks_end_action', { action }),
  updateTrackMeta: (params: {
    trackId: string;
    displayName?: string | null;
    memo?: string | null;
    endAction?: EndAction | null;
    lufsEnabled?: boolean | null;
    trimDb?: number | null;
  }) => invoke<AppStateSnapshot>('update_track_meta', params),

  setTrackTrimPoints: (
    trackId: string,
    inPointMs: number | null,
    outPointMs: number | null,
  ) => invoke<AppStateSnapshot>('set_track_trim_points', { trackId, inPointMs, outPointMs }),
  previewTrackEnvelope: (trackId: string, envelope: VolumeEnvelope) =>
    invoke<void>('preview_track_envelope', { trackId, envelope }),
  updateTrackEnvelope: (trackId: string, envelope: VolumeEnvelope, recordUndo: boolean) =>
    invoke<AppStateSnapshot>('update_track_envelope', { trackId, envelope, recordUndo }),
  undoTrackEnvelope: (trackId: string) =>
    invoke<AppStateSnapshot>('undo_track_envelope', { trackId }),
  redoTrackEnvelope: (trackId: string) =>
    invoke<AppStateSnapshot>('redo_track_envelope', { trackId }),
  exportTrackPpfx: (trackId: string, destPath: string) =>
    invoke<void>('export_track_ppfx', { trackId, destPath }),
  importTrackPpfx: (trackId: string, sourcePath: string) =>
    invoke<AppStateSnapshot>('import_track_ppfx', { trackId, sourcePath }),

  renderTrackAudio: (trackId: string, modeOverride: RenderOutputMode | null) =>
    invoke<AppStateSnapshot>('render_track_audio', { trackId, modeOverride }),
  renderAllProjectTracks: (modeOverride: RenderOutputMode | null) =>
    invoke<number>('render_all_project_tracks', { modeOverride }),
  restoreRenderedTrackOriginal: (trackId: string) =>
    invoke<AppStateSnapshot>('restore_rendered_track_original', { trackId }),
};
