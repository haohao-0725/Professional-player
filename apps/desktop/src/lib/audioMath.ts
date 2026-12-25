import type { LoudnessAnalysis, ProtectionMode, VolumeEnvelope } from './types';

export const SILENCE_FLOOR_DB = -120;
export const ENVELOPE_MIN_DB = -60;
export const ENVELOPE_MAX_DB = 12;

export function dbToLinear(db: number): number {
  if (!Number.isFinite(db) || db <= SILENCE_FLOOR_DB) return 0;
  return Math.pow(10, db / 20);
}

/** Studio console logarithmic fader curve matching `pp-core`: 0.0 -> -inf, 0.78 -> 0 dB, 1.0 -> +6 dB. */
export function faderNormToDb(norm: number): number {
  const x = Math.max(0, Math.min(1, norm));
  if (x <= 0.001) return SILENCE_FLOOR_DB;
  const UNITY_POS = 0.78;
  if (x >= UNITY_POS) {
    return ((x - UNITY_POS) / (1 - UNITY_POS)) * 6.0;
  }
  const shaped = Math.pow(x / UNITY_POS, 0.42);
  return -60.0 * (1 - shaped);
}

export function dbToFaderNorm(gainDb: number): number {
  if (!Number.isFinite(gainDb) || gainDb <= -60.0) return 0;
  const UNITY_POS = 0.78;
  const db = Math.max(-60.0, Math.min(6.0, gainDb));
  if (db >= 0) {
    return UNITY_POS + (db / 6.0) * (1 - UNITY_POS);
  }
  const shaped = Math.max(0, Math.min(1, 1 + db / 60.0));
  return UNITY_POS * Math.pow(shaped, 1 / 0.42);
}

export function evaluateEnvelopeDb(env: VolumeEnvelope, timeMs: number): number {
  if (!env.enabled || env.nodes.length === 0) return 0;
  if (env.nodes.length === 1) return env.nodes[0].gainDb;
  const first = env.nodes[0];
  if (timeMs <= first.timeMs) return first.gainDb;
  const last = env.nodes[env.nodes.length - 1];
  if (timeMs >= last.timeMs) return last.gainDb;

  let lo = 0;
  let hi = env.nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (env.nodes[mid].timeMs < timeMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const right = env.nodes[lo];
  const left = env.nodes[Math.max(0, lo - 1)];
  const span = right.timeMs - left.timeMs;
  if (span <= 0.001) return right.gainDb;
  const t = Math.max(0, Math.min(1, (timeMs - left.timeMs) / span));
  return left.gainDb + t * (right.gainDb - left.gainDb);
}

export function evaluateEnvelopeLinear(env: VolumeEnvelope, timeMs: number): number {
  const db = evaluateEnvelopeDb(env, timeMs);
  if (db <= ENVELOPE_MIN_DB + 0.01) return 0;
  return dbToLinear(db);
}

export function computeTrackLufsTrim(
  analysis: LoudnessAnalysis | null,
  projectLufsEnabled: boolean,
  trackLufsEnabled: boolean,
  targetLufs: number,
  ceilingDbtp: number,
  mode: ProtectionMode,
): { appliedDb: number; capped: boolean; headroomWarning: boolean } {
  if (!projectLufsEnabled || !trackLufsEnabled || !analysis) {
    return { appliedDb: 0, capped: false, headroomWarning: false };
  }
  if (!Number.isFinite(analysis.integratedLufs) || analysis.integratedLufs <= -70) {
    return { appliedDb: 0, capped: false, headroomWarning: false };
  }
  const raw = Math.max(-36, Math.min(24, targetLufs - analysis.integratedLufs));
  if (mode === 'ceilingCapOnly') {
    const maxAllowed = ceilingDbtp - analysis.truePeakDbtp;
    const applied = Math.max(-36, Math.min(raw, maxAllowed));
    const capped = applied < raw - 0.01;
    return { appliedDb: applied, capped, headroomWarning: capped };
  }
  const predicted = analysis.truePeakDbtp + raw;
  return {
    appliedDb: raw,
    capped: false,
    headroomWarning: predicted > ceilingDbtp + 0.01,
  };
}

export function formatTimeMs(ms: number, withTenths = false): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!withTenths) return base;
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${base}.${tenths}`;
}

export function formatSignedDb(db: number): string {
  if (!Number.isFinite(db) || db <= -90) return '-∞ dB';
  const sign = db > 0.04 ? '+' : '';
  return `${sign}${db.toFixed(1)} dB`;
}

export function formatLufs(lufs: number): string {
  if (!Number.isFinite(lufs) || lufs <= -69.5) return '-∞';
  return lufs.toFixed(1);
}
