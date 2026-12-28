export type ProtectionMode = 'truePeakLimiter' | 'ceilingCapOnly' | 'off';
export type MeterMode = 'dbfs' | 'lufs' | 'vu' | 'all';
export type RenderOutputMode = 'newFileHideOriginal' | 'overwriteOriginal';
export type EndAction = 'pauseAndCueNext' | 'autoContinue' | 'loop';
export type PlaybackState = 'stopped' | 'playing' | 'paused' | 'fadingOut';
export type TestToneMode = 'off' | 'sine1kLeft' | 'sine1kRight' | 'sine1kStereo';

export interface LoudnessAnalysis {
  integratedLufs: number;
  truePeakDbtp: number;
  durationMs: number;
  sampleRateHz: number;
  channels: number;
  codec: string;
}

export interface EnvelopeNode {
  id: string;
  timeMs: number;
  gainDb: number;
}

export interface VolumeEnvelope {
  enabled: boolean;
  nodes: EnvelopeNode[];
}

export interface TrackItem {
  id: string;
  relPath: string;
  displayName: string;
  memo: string;
  endAction: EndAction;
  lufsEnabled: boolean;
  trimDb: number;
  envelope: VolumeEnvelope;
  analysis: LoudnessAnalysis | null;
  renderedFromRelPath: string | null;
  inPointMs: number | null;
  outPointMs: number | null;
}

export interface ProjectFile {
  schemaVersion: number;
  kind: string;
  id: string;
  name: string;
  musicDir: string;
  lufsEnabled: boolean;
  targetLufs: number | null;
  defaultEndAction: EndAction;
  tracks: TrackItem[];
  ignoredOriginals: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  filePath: string;
  musicDir: string;
  trackCount: number;
  updatedAtMs: number;
}

export interface FolderDiff {
  presentTrackIds: string[];
  missingTrackIds: string[];
  newRelPaths: string[];
  ignoredOriginalPaths: string[];
}

export interface AppSettings {
  schemaVersion: number;
  projectsDir: string | null;
  uiScalePercent: number;
  defaultTargetLufs: number;
  truePeakCeilingDbtp: number;
  protectionMode: ProtectionMode;
  microFadeMs: number;
  fadeOutPauseMs: number;
  seekStepSec: number;
  fineSeekStepSec: number;
  vuCalibrationDbfs: number;
  meterMode: MeterMode;
  renderOutputMode: RenderOutputMode;
  renderFileSuffix: string;
  preferredDeviceName: string | null;
  channelPairStart: number;
  preferExclusiveMode: boolean;
  bufferSizeFrames: number | null;
  masterVolumeDb: number;
}

export interface ChannelPairOption {
  startIndex: number;
  label: string;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  hostName: string;
  isDefault: boolean;
  maxChannels: number;
  defaultSampleRateHz: number;
  channelPairs: ChannelPairOption[];
}

export interface ActiveStreamFormat {
  deviceName: string;
  hostName: string;
  exclusiveMode: boolean;
  sampleRateHz: number;
  sampleFormat: string;
  channels: number;
  channelPairStart: number;
  channelPairLabel: string;
  bufferFrames: number;
  latencyMs: number;
  connected: boolean;
  lastError: string | null;
}

export interface MeterSnapshot {
  peakLeftDb: number;
  peakRightDb: number;
  peakHoldLeftDb: number;
  peakHoldRightDb: number;
  rmsLeftDb: number;
  rmsRightDb: number;
  truePeakDbtp: number;
  momentaryLufs: number;
  shortTermLufs: number;
  vuLeft: number;
  vuRight: number;
  limiterGrDb: number;
  clipped: boolean;
}

export interface EngineTelemetry {
  playbackState: PlaybackState;
  positionMs: number;
  durationMs: number;
  fadeGain: number;
  meter: MeterSnapshot;
  streamFormat: ActiveStreamFormat;
  underrunCount: number;
  trackFinished: boolean;
  testTone: TestToneMode;
}

export interface AppStateSnapshot {
  settings: AppSettings;
  effectiveProjectsDir: string;
  projects: ProjectSummary[];
  activeProject: ProjectFile | null;
  activeProjectPath: string | null;
  activeTrackIndex: number | null;
  folderDiff: FolderDiff | null;
  muted: boolean;
  analyzingTrackIds: string[];
  activeEnvelopeCanUndo: boolean;
  activeEnvelopeCanRedo: boolean;
  envelopeCanUndoTrackIds: string[];
  envelopeCanRedoTrackIds: string[];
  devices: AudioDeviceInfo[];
  telemetry: EngineTelemetry;
}

export interface TelemetryEventPayload {
  activeTrackIndex: number | null;
  muted: boolean;
  masterVolumeDb: number;
  telemetry: EngineTelemetry;
}

export interface WaveformData {
  schemaVersion: number;
  durationMs: number;
  sampleRateHz: number;
  channels: number;
  bucketCount: number;
  peakLeft: number[];
  peakRight: number[];
  rms: number[];
}

export interface AnalysisUpdatedPayload {
  projectId: string;
  trackId: string;
  waveform: WaveformData;
}

export interface TrackAutoAdvancedPayload {
  nextTrackIndex: number;
}

export interface BatchRenderProgressPayload {
  running: boolean;
  current: number;
  total: number;
  currentTrackName: string;
  succeeded: number;
  skipped: number;
  failed: number;
  lastError: string | null;
}
