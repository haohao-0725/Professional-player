import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  Eye,
  EyeOff,
  FileAudio,
  Play,
  PlusCircle,
  Redo2,
  RotateCcw,
  Scissors,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  dbToLinear,
  ENVELOPE_MAX_DB,
  ENVELOPE_MIN_DB,
  evaluateEnvelopeDb,
  evaluateEnvelopeLinear,
  formatSignedDb,
  formatTimeMs,
} from '../lib/audioMath';
import type { EnvelopeNode, VolumeEnvelope, WaveformData } from '../lib/types';

interface WaveformEnvelopeCanvasProps {
  trackId: string | null;
  trackLabel: string | null;
  isPreviewingOther: boolean;
  playingTrackLabel: string | null;
  waveform: WaveformData | null;
  isAnalyzing: boolean;
  positionMs: number;
  durationMs: number;
  inPointMs: number | null;
  outPointMs: number | null;
  lufsTrimDb: number;
  trackTrimDb: number;
  envelope: VolumeEnvelope;
  canUndo: boolean;
  canRedo: boolean;
  isRendering: boolean;
  onSeekMs: (targetMs: number) => void;
  onPreviewEnvelope: (next: VolumeEnvelope) => void;
  onCommitEnvelope: (next: VolumeEnvelope, recordUndo: boolean) => void;
  onUndoEnvelope: () => void;
  onRedoEnvelope: () => void;
  onChangeTrackTrimDb: (trimDb: number) => void;
  onSetTrimPoints: (inPointMs: number | null, outPointMs: number | null) => void;
  onExportPpfx: () => void;
  onImportPpfx: () => void;
  onRenderTrack: () => void;
  onReturnToPlaying: () => void;
  onSwitchPlayToViewed: () => void;
}

const RULER_H = 26;
const AXIS_W = 46;
const ZOOM_LEVELS = [1, 2, 4, 8, 16];

function dbToY(db: number, top: number, bottom: number): number {
  const clamped = Math.max(ENVELOPE_MIN_DB, Math.min(ENVELOPE_MAX_DB, db));
  const norm =
    clamped >= -24
      ? ((ENVELOPE_MAX_DB - clamped) / (ENVELOPE_MAX_DB - -24)) * 0.72
      : 0.72 + ((-24 - clamped) / (-24 - ENVELOPE_MIN_DB)) * 0.28;
  return top + norm * (bottom - top);
}

function yToDb(y: number, top: number, bottom: number): number {
  const norm = Math.max(0, Math.min(1, (y - top) / Math.max(1, bottom - top)));
  let db: number;
  if (norm <= 0.72) {
    db = ENVELOPE_MAX_DB - (norm / 0.72) * (ENVELOPE_MAX_DB - -24);
  } else {
    db = -24 - ((norm - 0.72) / 0.28) * (-24 - ENVELOPE_MIN_DB);
  }
  if (Math.abs(db) <= 0.45) return 0;
  if (db <= -59.0) return ENVELOPE_MIN_DB;
  return Math.round(db * 10) / 10;
}

type ParsedTimeResult = { ok: true; ms: number | null } | { ok: false };

function parseTimeSecInput(raw: string): ParsedTimeResult {
  const s = raw.trim();
  if (!s) return { ok: true, ms: null };
  if (s.includes(':')) {
    const parts = s.split(':');
    if (parts.length === 2) {
      const mins = Number(parts[0]);
      const secs = Number(parts[1]);
      if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0 || secs >= 60) {
        return { ok: false };
      }
      return { ok: true, ms: Math.round((mins * 60 + secs) * 1000) };
    }
    if (parts.length === 3) {
      const hrs = Number(parts[0]);
      const mins = Number(parts[1]);
      const secs = Number(parts[2]);
      if (
        !Number.isFinite(hrs) ||
        !Number.isFinite(mins) ||
        !Number.isFinite(secs) ||
        hrs < 0 ||
        mins < 0 ||
        mins >= 60 ||
        secs < 0 ||
        secs >= 60
      ) {
        return { ok: false };
      }
      return { ok: true, ms: Math.round((hrs * 3600 + mins * 60 + secs) * 1000) };
    }
    return { ok: false };
  }
  const secs = Number(s);
  if (!Number.isFinite(secs) || secs < 0) return { ok: false };
  return { ok: true, ms: Math.round(secs * 1000) };
}

export function WaveformEnvelopeCanvas({
  trackId,
  trackLabel,
  isPreviewingOther,
  playingTrackLabel,
  waveform,
  isAnalyzing,
  positionMs,
  durationMs,
  inPointMs,
  outPointMs,
  lufsTrimDb,
  trackTrimDb,
  envelope,
  canUndo,
  canRedo,
  isRendering,
  onSeekMs,
  onPreviewEnvelope,
  onCommitEnvelope,
  onUndoEnvelope,
  onRedoEnvelope,
  onChangeTrackTrimDb,
  onSetTrimPoints,
  onExportPpfx,
  onImportPpfx,
  onRenderTrack,
  onReturnToPlaying,
  onSwitchPlayToViewed,
}: WaveformEnvelopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastPreviewIpcRef = useRef<number>(0);
  const pendingSeekTimerRef = useRef<number | null>(null);

  const [zoom, setZoom] = useState(1);
  const [scrollNorm, setScrollNorm] = useState(0);
  const [addNodeMode, setAddNodeMode] = useState(false);
  const [showTrimPopover, setShowTrimPopover] = useState(false);
  const [inDraft, setInDraft] = useState('');
  const [outDraft, setOutDraft] = useState('');
  const [trimError, setTrimError] = useState<string | null>(null);
  const [trimSliderDraft, setTrimSliderDraft] = useState<number | null>(null);

  const cancelPendingSeek = () => {
    if (pendingSeekTimerRef.current !== null) {
      window.clearTimeout(pendingSeekTimerRef.current);
      pendingSeekTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => cancelPendingSeek();
  }, []);

  const [hoverInfo, setHoverInfo] = useState<{
    timeMs: number;
    gainDb: number;
    nodeId: string | null;
  } | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [scrubbingRuler, setScrubbingRuler] = useState(false);
  const [draftEnvelope, setDraftEnvelope] = useState<VolumeEnvelope | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  const effectiveDuration = Math.max(durationMs, waveform?.durationMs ?? 0, 1);
  const activeEnvelope = draftEnvelope ?? envelope;
  const hasTrim = !!(inPointMs || outPointMs);

  useEffect(() => {
    cancelPendingSeek();
    setZoom(1);
    setScrollNorm(0);
    setDraftEnvelope(null);
    setDraggingNodeId(null);
    setScrubbingRuler(false);
    setShowTrimPopover(false);
    setTrimError(null);
    setTrimSliderDraft(null);
  }, [trackId]);

  useEffect(() => {
    setInDraft(inPointMs ? formatTimeMs(inPointMs, true) : '');
    setOutDraft(outPointMs ? formatTimeMs(outPointMs, true) : '');
    setTrimError(null);
  }, [inPointMs, outPointMs, trackId]);

  const displayedTrackTrimDb = trimSliderDraft ?? trackTrimDb;
  const maxScroll = Math.max(0, 1 - 1 / zoom);
  const clampedScroll = Math.min(scrollNorm, maxScroll);
  const viewStartMs = clampedScroll * effectiveDuration;
  const viewSpanMs = effectiveDuration / zoom;
  const viewEndMs = viewStartMs + viewSpanMs;

  const staticGainLinear = useMemo(
    () => dbToLinear(lufsTrimDb + displayedTrackTrimDb),
    [lufsTrimDb, displayedTrackTrimDb],
  );

  // Render high-detail dual-layer waveform + In/Out trim brackets + envelope curve on HiDPI Canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;

    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Subtle distinct tint when previewing a track other than the currently playing one (zero height shift).
    ctx.fillStyle = isPreviewingOther ? '#181510' : '#0E1014';
    ctx.fillRect(0, 0, cssW, cssH);

    const plotLeft = AXIS_W;
    const plotRight = cssW - 8;
    const plotW = Math.max(10, plotRight - plotLeft);
    const plotTop = RULER_H + 6;
    const plotBottom = cssH - 8;
    const plotH = Math.max(20, plotBottom - plotTop);
    const midY = plotTop + plotH / 2;

    const timeToX = (tMs: number) =>
      plotLeft + ((tMs - viewStartMs) / Math.max(1, viewSpanMs)) * plotW;

    // 1. Time ruler background & ticks
    ctx.fillStyle = isPreviewingOther ? '#201C15' : '#13161B';
    ctx.fillRect(0, 0, cssW, RULER_H);
    ctx.strokeStyle = isPreviewingOther
      ? 'rgba(229, 181, 59, 0.28)'
      : 'rgba(236, 239, 244, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + 0.5);
    ctx.lineTo(cssW, RULER_H + 0.5);
    ctx.stroke();

    if (effectiveDuration > 100) {
      const approxTickCount = Math.max(4, Math.floor(plotW / 115));
      const rawStepSec = viewSpanMs / 1000 / approxTickCount;
      const niceSteps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
      const stepSec = niceSteps.find((s) => s >= rawStepSec) ?? 600;
      const firstTickSec = Math.ceil(viewStartMs / 1000 / stepSec) * stepSec;

      ctx.font = '500 11px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = '#8E97A4';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (let s = firstTickSec; s * 1000 <= viewEndMs; s += stepSec) {
        const x = timeToX(s * 1000);
        if (x < plotLeft || x > plotRight) continue;
        ctx.strokeStyle = 'rgba(236, 239, 244, 0.05)';
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, RULER_H);
        ctx.lineTo(Math.round(x) + 0.5, plotBottom);
        ctx.stroke();

        ctx.fillText(formatTimeMs(s * 1000, false), x + 5, RULER_H / 2);
      }
    }

    // 2. Horizontal dB envelope reference grid
    const dbGrid = [12, 6, 0, -6, -12, -24, -60];
    ctx.font = '500 10px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const db of dbGrid) {
      const y = Math.round(dbToY(db, plotTop, plotBottom)) + 0.5;
      ctx.strokeStyle =
        db === 0 ? 'rgba(56, 189, 248, 0.24)' : 'rgba(236, 239, 244, 0.05)';
      ctx.setLineDash(db === 0 ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotRight, y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = db === 0 ? '#38BDF8' : '#737C8A';
      const label = db === -60 ? '-∞' : db > 0 ? `+${db}` : `${db}`;
      ctx.fillText(label, plotLeft - 7, y);
    }

    ctx.strokeStyle = 'rgba(236, 239, 244, 0.08)';
    ctx.beginPath();
    ctx.moveTo(plotLeft, Math.round(midY) + 0.5);
    ctx.lineTo(plotRight, Math.round(midY) + 0.5);
    ctx.stroke();

    // 3. Detailed Dual-Layer Waveform (Ghost Original + Effective Post-LUFS/Envelope Output)
    if (waveform && waveform.bucketCount > 0) {
      const n = waveform.bucketCount;
      const halfH = plotH * 0.44;
      const startFrac = viewStartMs / effectiveDuration;
      const endFrac = viewEndMs / effectiveDuration;

      const cols = Math.floor(plotW);
      for (let px = 0; px < cols; px++) {
        const f0 = startFrac + (px / cols) * (endFrac - startFrac);
        const f1 = startFrac + ((px + 1) / cols) * (endFrac - startFrac);
        const b0 = Math.max(0, Math.min(n - 1, Math.floor(f0 * n)));
        const b1 = Math.max(b0 + 1, Math.min(n, Math.ceil(f1 * n)));

        let pl = 0;
        let pr = 0;
        let rms = 0;
        for (let b = b0; b < b1; b++) {
          if (waveform.peakLeft[b] > pl) pl = waveform.peakLeft[b];
          if (waveform.peakRight[b] > pr) pr = waveform.peakRight[b];
          if (waveform.rms[b] > rms) rms = waveform.rms[b];
        }

        const x = plotLeft + px;
        const colTimeMs = ((f0 + f1) * 0.5) * effectiveDuration;
        const isPlayed = !isPreviewingOther && colTimeMs <= positionMs;

        const origTopH = pl * halfH;
        const origBotH = pr * halfH;
        ctx.fillStyle = 'rgba(160, 168, 180, 0.14)';
        ctx.fillRect(x, midY - origTopH, 1, origTopH + origBotH);

        const envLin = evaluateEnvelopeLinear(activeEnvelope, colTimeMs);
        const effGain = staticGainLinear * envLin;
        const effL = Math.min(1, pl * effGain);
        const effR = Math.min(1, pr * effGain);
        const effRms = Math.min(1, rms * effGain);
        const overdriven = pl * effGain > 0.99 || pr * effGain > 0.99;

        ctx.fillStyle = overdriven
          ? 'rgba(229, 72, 77, 0.62)'
          : isPlayed
            ? 'rgba(56, 189, 248, 0.45)'
            : isPreviewingOther
              ? 'rgba(229, 181, 59, 0.30)'
              : 'rgba(160, 174, 192, 0.38)';
        ctx.fillRect(x, midY - effL * halfH, 1, Math.max(1, (effL + effR) * halfH));

        ctx.fillStyle = overdriven
          ? 'rgba(229, 72, 77, 0.92)'
          : isPlayed
            ? 'rgba(56, 189, 248, 0.85)'
            : isPreviewingOther
              ? 'rgba(229, 181, 59, 0.62)'
              : 'rgba(210, 218, 228, 0.72)';
        const rmsH = effRms * halfH;
        ctx.fillRect(x, midY - rmsH, 1, Math.max(1, rmsH * 2));
      }
    }

    // 3.5 Non-destructive In / Out trim regions
    if (inPointMs && inPointMs > 0) {
      const ix = Math.max(plotLeft, Math.min(plotRight, timeToX(inPointMs)));
      if (ix > plotLeft) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
        ctx.fillRect(plotLeft, RULER_H + 1, ix - plotLeft, cssH - RULER_H - 1);
      }
      if (inPointMs >= viewStartMs && inPointMs <= viewEndMs) {
        ctx.strokeStyle = 'rgba(76, 195, 138, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(ix) + 0.5, RULER_H);
        ctx.lineTo(Math.round(ix) + 0.5, plotBottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#4CC38A';
        ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('IN', ix + 4, plotBottom - 8);
      }
    }

    if (outPointMs && outPointMs > 0 && outPointMs < effectiveDuration) {
      const ox = Math.max(plotLeft, Math.min(plotRight, timeToX(outPointMs)));
      if (ox < plotRight) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
        ctx.fillRect(ox, RULER_H + 1, plotRight - ox, cssH - RULER_H - 1);
      }
      if (outPointMs >= viewStartMs && outPointMs <= viewEndMs) {
        ctx.strokeStyle = 'rgba(229, 181, 59, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(ox) + 0.5, RULER_H);
        ctx.lineTo(Math.round(ox) + 0.5, plotBottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#E5B53B';
        ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'right';
        ctx.fillText('OUT', ox - 4, plotBottom - 8);
      }
    }

    // 4. Volume Automation Envelope Line & Nodes
    const envActive = activeEnvelope.enabled;
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop - 4, plotW, plotH + 8);
    ctx.clip();

    const sortedNodes = [...activeEnvelope.nodes].sort((a, b) => a.timeMs - b.timeMs);

    ctx.beginPath();
    if (sortedNodes.length === 0) {
      const y0 = dbToY(0, plotTop, plotBottom);
      ctx.moveTo(plotLeft, y0);
      ctx.lineTo(plotRight, y0);
    } else {
      const startDb = evaluateEnvelopeDb(
        { enabled: true, nodes: sortedNodes },
        viewStartMs,
      );
      ctx.moveTo(plotLeft, dbToY(startDb, plotTop, plotBottom));
      for (const node of sortedNodes) {
        if (node.timeMs <= viewStartMs || node.timeMs >= viewEndMs) continue;
        ctx.lineTo(timeToX(node.timeMs), dbToY(node.gainDb, plotTop, plotBottom));
      }
      const endDb = evaluateEnvelopeDb(
        { enabled: true, nodes: sortedNodes },
        viewEndMs,
      );
      ctx.lineTo(plotRight, dbToY(endDb, plotTop, plotBottom));
    }

    ctx.strokeStyle = envActive
      ? sortedNodes.length > 0
        ? '#38BDF8'
        : 'rgba(56, 189, 248, 0.45)'
      : 'rgba(160, 168, 180, 0.35)';
    ctx.lineWidth = sortedNodes.length > 0 ? 2 : 1.2;
    ctx.setLineDash(envActive ? [] : [5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const node of sortedNodes) {
      const nx = timeToX(node.timeMs);
      if (nx < plotLeft - 10 || nx > plotRight + 10) continue;
      const ny = dbToY(node.gainDb, plotTop, plotBottom);
      const isHovered = hoverInfo?.nodeId === node.id;
      const isDragged = draggingNodeId === node.id;

      ctx.beginPath();
      ctx.arc(nx, ny, isDragged || isHovered ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = isDragged
        ? '#ECEFF4'
        : envActive
          ? '#38BDF8'
          : '#737C8A';
      ctx.fill();
      ctx.strokeStyle = isPreviewingOther ? '#181510' : '#0E1014';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();

    // 5. Playhead needle (shown only for active playing track)
    if (!isPreviewingOther && positionMs >= viewStartMs && positionMs <= viewEndMs) {
      const px = Math.round(timeToX(positionMs)) + 0.5;
      ctx.strokeStyle = '#ECEFF4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, RULER_H);
      ctx.lineTo(px, plotBottom);
      ctx.stroke();

      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(px - 6, RULER_H - 10);
      ctx.lineTo(px + 6, RULER_H - 10);
      ctx.lineTo(px, RULER_H + 1);
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(236, 239, 244, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft + 0.5, RULER_H);
    ctx.lineTo(plotLeft + 0.5, cssH);
    ctx.stroke();

    ctx.restore();
  }, [
    waveform,
    effectiveDuration,
    positionMs,
    inPointMs,
    outPointMs,
    viewStartMs,
    viewEndMs,
    viewSpanMs,
    activeEnvelope,
    staticGainLinear,
    hoverInfo,
    draggingNodeId,
    isPreviewingOther,
    canvasSize,
  ]);

  const coordsFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const plotLeft = AXIS_W;
    const plotRight = rect.width - 8;
    const plotW = Math.max(10, plotRight - plotLeft);
    const plotTop = RULER_H + 6;
    const plotBottom = rect.height - 8;

    const frac = Math.max(0, Math.min(1, (x - plotLeft) / plotW));
    const timeMs = Math.round(viewStartMs + frac * viewSpanMs);
    const gainDb = yToDb(y, plotTop, plotBottom);

    let hitNode: EnvelopeNode | null = null;
    let bestDist = 13;
    for (const node of activeEnvelope.nodes) {
      const nx = plotLeft + ((node.timeMs - viewStartMs) / Math.max(1, viewSpanMs)) * plotW;
      const ny = dbToY(node.gainDb, plotTop, plotBottom);
      const dist = Math.hypot(x - nx, y - ny);
      if (dist < bestDist) {
        bestDist = dist;
        hitNode = node;
      }
    }

    return { x, y, inRuler: y <= RULER_H, timeMs, gainDb, hitNode };
  };

  const addNodeAt = (timeMs: number, gainDb: number) => {
    const id = `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const next: VolumeEnvelope = {
      enabled: true,
      nodes: [...activeEnvelope.nodes, { id, timeMs, gainDb }].sort(
        (a, b) => a.timeMs - b.timeMs,
      ),
    };
    onCommitEnvelope(next, true);
  };

  const handleAddQuickDip = () => {
    if (!trackId) return;
    const center =
      !isPreviewingOther && positionMs > 1000
        ? positionMs
        : Math.round(effectiveDuration * 0.4);
    const t0 = Math.max(0, center - 5000);
    const t1 = Math.max(0, center - 3500);
    const t2 = Math.min(effectiveDuration, center + 3500);
    const t3 = Math.min(effectiveDuration, center + 5000);
    const base = Date.now();
    const added: EnvelopeNode[] = [
      { id: `dip-${base}-0`, timeMs: t0, gainDb: 0 },
      { id: `dip-${base}-1`, timeMs: t1, gainDb: -4.5 },
      { id: `dip-${base}-2`, timeMs: t2, gainDb: -4.5 },
      { id: `dip-${base}-3`, timeMs: t3, gainDb: 0 },
    ];
    const next: VolumeEnvelope = {
      enabled: true,
      nodes: [...activeEnvelope.nodes, ...added].sort((a, b) => a.timeMs - b.timeMs),
    };
    onCommitEnvelope(next, true);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!trackId) return;
    const info = coordsFromPointer(e.clientX, e.clientY);
    if (!info) return;

    if (e.button === 2) {
      if (info.hitNode) {
        e.preventDefault();
        const next: VolumeEnvelope = {
          ...activeEnvelope,
          nodes: activeEnvelope.nodes.filter((n) => n.id !== info.hitNode!.id),
        };
        onCommitEnvelope(next, true);
      }
      return;
    }

    if (e.button !== 0) return;

    if (info.inRuler) {
      cancelPendingSeek();
      if (!isPreviewingOther) {
        setScrubbingRuler(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        onSeekMs(info.timeMs);
      }
      return;
    }

    if (info.hitNode) {
      cancelPendingSeek();
      setDraggingNodeId(info.hitNode.id);
      setDraftEnvelope(activeEnvelope);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (addNodeMode) {
      cancelPendingSeek();
      addNodeAt(info.timeMs, info.gainDb);
      return;
    }

    // Defer body single-click seek slightly so double-clicking the waveform to add an envelope node
    // NEVER jumps the live playing audio! (Top time ruler always seeks immediately with 0ms delay.)
    if (!isPreviewingOther) {
      cancelPendingSeek();
      if (e.detail >= 2) {
        return;
      }
      const targetTimeMs = info.timeMs;
      pendingSeekTimerRef.current = window.setTimeout(() => {
        pendingSeekTimerRef.current = null;
        onSeekMs(targetTimeMs);
      }, 220);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = coordsFromPointer(e.clientX, e.clientY);
    if (!info) return;
    setHoverInfo({
      timeMs: info.timeMs,
      gainDb: info.hitNode ? info.hitNode.gainDb : info.gainDb,
      nodeId: info.hitNode?.id ?? null,
    });

    if (scrubbingRuler) {
      if (!isPreviewingOther) onSeekMs(info.timeMs);
      return;
    }

    if (draggingNodeId && draftEnvelope) {
      const updated: VolumeEnvelope = {
        ...draftEnvelope,
        nodes: draftEnvelope.nodes
          .map((n) =>
            n.id === draggingNodeId
              ? { ...n, timeMs: info.timeMs, gainDb: info.gainDb }
              : n,
          )
          .sort((a, b) => a.timeMs - b.timeMs),
      };
      setDraftEnvelope(updated);
      const now = performance.now();
      if (now - lastPreviewIpcRef.current >= 32) {
        lastPreviewIpcRef.current = now;
        onPreviewEnvelope(updated);
      }
    }
  };

  const handlePointerUp = () => {
    if (scrubbingRuler) {
      setScrubbingRuler(false);
      return;
    }
    if (draggingNodeId && draftEnvelope) {
      onCommitEnvelope(draftEnvelope, true);
    }
    setDraggingNodeId(null);
    setDraftEnvelope(null);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    cancelPendingSeek();
    if (!trackId) return;
    const info = coordsFromPointer(e.clientX, e.clientY);
    if (!info || info.inRuler || info.hitNode) return;
    addNodeAt(info.timeMs, info.gainDb);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!trackId) return;
    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      const idx = ZOOM_LEVELS.indexOf(zoom);
      if (e.deltaY < 0 && idx < ZOOM_LEVELS.length - 1) {
        setZoom(ZOOM_LEVELS[idx + 1]);
      } else if (e.deltaY > 0 && idx > 0) {
        setZoom(ZOOM_LEVELS[idx - 1]);
      }
    } else if (zoom > 1) {
      const delta = (e.deltaX / 600) * (1 / zoom);
      setScrollNorm((s) => Math.max(0, Math.min(1 - 1 / zoom, s + delta)));
    }
  };

  const applyTrimDrafts = (): boolean => {
    const parsedIn = parseTimeSecInput(inDraft);
    const parsedOut = parseTimeSecInput(outDraft);
    if (!parsedIn.ok || !parsedOut.ok) {
      setTrimError('時間格式錯誤，請輸入如 00:04.5、01:12:30 或純秒數');
      return false;
    }
    if (
      parsedIn.ms !== null &&
      parsedOut.ms !== null &&
      parsedOut.ms <= parsedIn.ms + 100
    ) {
      setTrimError('出點時間必須大於入點時間');
      return false;
    }
    setTrimError(null);
    onSetTrimPoints(parsedIn.ms, parsedOut.ms);
    return true;
  };

  return (
    <section
      className={`shrink-0 border-b border-white/8 flex flex-col select-none relative ${
        isPreviewingOther ? 'bg-[#1A1712]' : 'bg-[#171A1F]'
      }`}
    >
      {/* Waveform & Envelope Toolbar (fixed single layout height whether playing or previewing!) */}
      <div className="px-4 py-2 border-b border-white/6 flex flex-wrap items-center justify-between gap-2 text-[12px] xl:text-[13px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={!trackId}
            onClick={() => setAddNodeMode((v) => !v)}
            title="切換單擊新增節點模式（未啟用時雙擊波形也可直接新增節點）"
            className={`h-8 px-2.5 rounded-[7px] border flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-40 ${
              addNodeMode
                ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#ECEFF4]'
                : 'bg-[#20242B] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4]'
            }`}
          >
            <PlusCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            <span>{addNodeMode ? '新增節點中' : '新增節點'}</span>
          </button>

          <button
            type="button"
            disabled={!trackId}
            onClick={handleAddQuickDip}
            title="快速插入 4 點 -4.5 dB 壓低包絡線"
            className="h-8 px-2.5 rounded-[7px] bg-[#20242B] border border-white/10 hover:bg-[#282D36] text-[#ECEFF4] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-40"
          >
            <Scissors className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" strokeWidth={1.7} />
            <span>4點壓低</span>
          </button>

          <span className="h-4 w-px bg-white/10 mx-0.5 shrink-0" />

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndoEnvelope}
            title="復原包絡線（Ctrl+Z）"
            className="h-8 w-8 shrink-0 rounded-[7px] bg-[#20242B] border border-white/8 hover:text-[#ECEFF4] text-[#A0A8B4] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedoEnvelope}
            title="重做包絡線（Ctrl+Shift+Z）"
            className="h-8 w-8 shrink-0 rounded-[7px] bg-[#20242B] border border-white/8 hover:text-[#ECEFF4] text-[#A0A8B4] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Redo2 className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            disabled={!trackId}
            onClick={() =>
              onCommitEnvelope({ ...activeEnvelope, enabled: !activeEnvelope.enabled }, true)
            }
            title="啟用或暫時關閉本曲的音量包絡線調整"
            className={`h-8 px-2.5 rounded-[7px] border flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-40 ${
              !activeEnvelope.enabled
                ? 'bg-[#E5B53B]/15 border-[#E5B53B]/45 text-[#FDE047]'
                : 'bg-[#20242B] border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4]'
            }`}
          >
            {activeEnvelope.enabled ? (
              <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            ) : (
              <EyeOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            )}
            <span>{activeEnvelope.enabled ? '包絡調整啟用' : '關閉包絡調整'}</span>
          </button>

          <button
            type="button"
            disabled={!trackId || activeEnvelope.nodes.length === 0}
            onClick={() => onCommitEnvelope({ enabled: true, nodes: [] }, true)}
            title="清除本曲所有音量節點"
            className="h-8 px-2.5 rounded-[7px] bg-[#20242B] border border-white/8 text-[#A0A8B4] hover:text-[#E5484D] flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-35"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            <span>歸零</span>
          </button>

          <span className="h-4 w-px bg-white/10 mx-0.5 shrink-0" />

          {/* Manual Track Trim */}
          <div
            className="flex items-center gap-1.5 px-2.5 h-8 rounded-[7px] bg-[#0E1014] border border-white/8 shrink-0"
            title="單曲手動 Trim（與 LUFS 自動補償及包絡線疊加生效；雙擊歸零）"
          >
            <span className="text-[12px] text-[#8E97A4] whitespace-nowrap">微調</span>
            <input
              type="range"
              min={-18}
              max={12}
              step={0.5}
              disabled={!trackId}
              value={displayedTrackTrimDb}
              onChange={(e) => setTrimSliderDraft(Number(e.target.value))}
              onPointerUp={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                setTrimSliderDraft(null);
                onChangeTrackTrimDb(v);
              }}
              onKeyUp={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                setTrimSliderDraft(null);
                onChangeTrackTrimDb(v);
              }}
              onBlur={() => {
                if (trimSliderDraft !== null) {
                  const v = trimSliderDraft;
                  setTrimSliderDraft(null);
                  onChangeTrackTrimDb(v);
                }
              }}
              onDoubleClick={() => {
                setTrimSliderDraft(null);
                onChangeTrackTrimDb(0);
              }}
              className="w-16 accent-[#38BDF8] h-1 cursor-pointer"
            />
            <span className="font-mono-num text-[12px] text-[#ECEFF4] w-14 text-right whitespace-nowrap">
              {formatSignedDb(displayedTrackTrimDb)}
            </span>
          </div>
        </div>

        {/* Right side: Low-profile In/Out Trim Popover, .ppfx, Bake WAV, Zoom */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="relative shrink-0">
            <button
              type="button"
              disabled={!trackId}
              onClick={() => setShowTrimPopover((v) => !v)}
              title="設定非破壞性播放入點（開始）與出點（結束），跳過音檔前後空白"
              className={`h-8 px-2.5 rounded-[7px] border flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-35 ${
                hasTrim
                  ? 'bg-[#38BDF8]/12 border-[#38BDF8]/40 text-[#ECEFF4]'
                  : 'bg-[#20242B] border-white/8 text-[#8E97A4] hover:text-[#ECEFF4]'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.7} />
              <span className="text-[12px]">出入點</span>
            </button>

            {showTrimPopover && trackId && (
              <div className="absolute right-0 mt-1.5 w-80 rounded-[10px] bg-[#171A1F] border border-white/14 p-3.5 shadow-2xl z-40 space-y-3 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#ECEFF4]">段落出入點（非破壞性）</span>
                  {hasTrim && (
                    <button
                      type="button"
                      onClick={() => onSetTrimPoints(null, null)}
                      className="text-[12px] text-[#8E97A4] hover:text-[#E5484D] cursor-pointer"
                    >
                      清除全部
                    </button>
                  )}
                </div>
                <p className="text-[12px] text-[#8E97A4] leading-relaxed">
                  可略過音檔開頭或結尾空白，播至出點即自動觸發下一首或循環。格式如{' '}
                  <span className="font-mono-num text-[#ECEFF4]">00:04.5</span> 或秒數。
                </p>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#4CC38A]">入點（開始播放）</span>
                    {!isPreviewingOther && (
                      <button
                        type="button"
                        onClick={() => onSetTrimPoints(Math.round(positionMs), outPointMs)}
                        className="text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        設為目前位置 ({formatTimeMs(positionMs, true)})
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={inDraft}
                      onChange={(e) => setInDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') applyTrimDrafts();
                      }}
                      placeholder="00:00.0（從頭）"
                      className="flex-1 h-8 px-2.5 rounded-[6px] bg-[#0D0F12] border border-white/10 focus:border-[#38BDF8] font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                    />
                    {inPointMs && (
                      <button
                        type="button"
                        onClick={() => onSetTrimPoints(null, outPointMs)}
                        className="h-8 px-2.5 rounded-[6px] bg-[#20242B] text-[#8E97A4] hover:text-[#ECEFF4] text-[12px] cursor-pointer"
                      >
                        重設
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#E5B53B]">出點（結束播放）</span>
                    {!isPreviewingOther && (
                      <button
                        type="button"
                        onClick={() => onSetTrimPoints(inPointMs, Math.round(positionMs))}
                        className="text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        設為目前位置 ({formatTimeMs(positionMs, true)})
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={outDraft}
                      onChange={(e) => setOutDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') applyTrimDrafts();
                      }}
                      placeholder={`${formatTimeMs(effectiveDuration, true)}（播至結尾）`}
                      className="flex-1 h-8 px-2.5 rounded-[6px] bg-[#0D0F12] border border-white/10 focus:border-[#38BDF8] font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                    />
                    {outPointMs && (
                      <button
                        type="button"
                        onClick={() => onSetTrimPoints(inPointMs, null)}
                        className="h-8 px-2.5 rounded-[6px] bg-[#20242B] text-[#8E97A4] hover:text-[#ECEFF4] text-[12px] cursor-pointer"
                      >
                        重設
                      </button>
                    )}
                  </div>
                </div>

                {trimError && (
                  <div className="text-[12px] text-[#FCA5A5] bg-[#E5484D]/12 border border-[#E5484D]/35 rounded-[6px] px-2.5 py-1.5">
                    {trimError}
                  </div>
                )}

                <div className="flex justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTrimError(null);
                      setShowTrimPopover(false);
                    }}
                    className="h-8 px-3 rounded-[6px] bg-[#20242B] text-[#A0A8B4] text-[12px] cursor-pointer"
                  >
                    關閉
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (applyTrimDrafts()) {
                        setShowTrimPopover(false);
                      }
                    }}
                    className="h-8 px-3.5 rounded-[6px] bg-[#ECEFF4] text-[#111316] font-medium text-[12px] cursor-pointer"
                  >
                    套用
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={!trackId}
            onClick={onExportPpfx}
            title="將本曲 LUFS / 微調 / 節點包絡線另存為單一 .ppfx 調音側檔"
            className="h-8 px-2.5 rounded-[7px] bg-[#20242B] border border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-35"
          >
            <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            <span className="font-mono-num text-[12px]">.ppfx</span>
          </button>
          <button
            type="button"
            disabled={!trackId}
            onClick={onImportPpfx}
            title="載入 .ppfx 單曲調音側檔"
            className="h-8 w-8 shrink-0 rounded-[7px] bg-[#20242B] border border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Upload className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            disabled={!trackId || isRendering}
            onClick={onRenderTrack}
            title="將本曲目前的 LUFS、段落裁切與節點音量算圖為無損 24-bit WAV"
            className="h-8 px-2.5 rounded-[7px] bg-[#20242B] border border-white/12 hover:bg-[#2A303A] text-[#ECEFF4] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-40"
          >
            <FileAudio className="w-3.5 h-3.5 text-[#4CC38A] shrink-0" strokeWidth={1.7} />
            <span>{isRendering ? '算圖中…' : '算圖 WAV'}</span>
          </button>

          <span className="h-4 w-px bg-white/10 mx-0.5 shrink-0" />

          {/* Zoom controls */}
          <div className="flex items-center gap-0.5 bg-[#0E1014] border border-white/8 rounded-[7px] p-0.5 shrink-0">
            <button
              type="button"
              disabled={zoom <= 1}
              onClick={() => {
                const i = ZOOM_LEVELS.indexOf(zoom);
                if (i > 0) setZoom(ZOOM_LEVELS[i - 1]);
              }}
              className="h-7 w-7 rounded flex items-center justify-center text-[#A0A8B4] hover:text-[#ECEFF4] disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.7} />
            </button>
            <span className="font-mono-num text-[12px] text-[#ECEFF4] px-1.5 min-w-[34px] text-center">
              {zoom}x
            </span>
            <button
              type="button"
              disabled={zoom >= 16}
              onClick={() => {
                const i = ZOOM_LEVELS.indexOf(zoom);
                if (i < ZOOM_LEVELS.length - 1) setZoom(ZOOM_LEVELS[i + 1]);
              }}
              className="h-7 w-7 rounded flex items-center justify-center text-[#A0A8B4] hover:text-[#ECEFF4] disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.7} />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive HiDPI Waveform & Volume Envelope Canvas (responsive clamp height -> zero layout shift!) */}
      <div
        className={`relative h-[clamp(156px,25vh,236px)] w-full ${
          isPreviewingOther ? 'ring-1 ring-inset ring-[#E5B53B]/30' : ''
        }`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => setHoverInfo(null)}
          onDoubleClick={handleDoubleClick}
          onContextMenu={(e) => e.preventDefault()}
          onWheel={handleWheel}
          className={`w-full h-full block ${
            draggingNodeId
              ? 'cursor-grabbing'
              : hoverInfo?.nodeId
                ? 'cursor-grab'
                : addNodeMode
                  ? 'cursor-crosshair'
                  : isPreviewingOther
                    ? 'cursor-default'
                    : 'cursor-pointer'
          }`}
        />

        {/* Zero-layout-shift floating Preview Overlay Pill inside top-left of canvas */}
        {isPreviewingOther && trackLabel && (
          <div className="absolute top-[32px] left-[54px] z-10 flex items-center gap-2 px-2.5 py-1 rounded-[7px] bg-[#1E1A12]/92 border border-[#E5B53B]/45 text-[12px] shadow-lg max-w-[calc(100%-68px)]">
            <span className="w-2 h-2 rounded-full bg-[#E5B53B] shrink-0" />
            <span className="text-[#FDE047] font-medium shrink-0 whitespace-nowrap">預覽中</span>
            <span className="text-[#ECEFF4] truncate" title={playingTrackLabel ? `目前背景播放：${playingTrackLabel}` : undefined}>
              {trackLabel}
            </span>
            <button
              type="button"
              onClick={onReturnToPlaying}
              className="h-6 px-2 rounded-[5px] bg-[#14171C] border border-white/12 hover:bg-[#20242B] text-[#A0A8B4] hover:text-[#ECEFF4] text-[11px] shrink-0 whitespace-nowrap cursor-pointer"
            >
              回播放中
            </button>
            <button
              type="button"
              onClick={onSwitchPlayToViewed}
              className="h-6 px-2 rounded-[5px] bg-[#38BDF8]/20 border border-[#38BDF8]/50 hover:bg-[#38BDF8]/30 text-[#ECEFF4] text-[11px] flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current text-[#38BDF8] shrink-0" />
              <span>切換播放</span>
            </button>
          </div>
        )}

        {/* Quiet status / interaction HUD top-right */}
        <div className="pointer-events-none absolute top-[32px] right-3 flex items-center gap-2 text-[12px] font-mono-num">
          {hoverInfo && trackId && (
            <div className="px-2.5 py-0.5 rounded bg-[#0D0F12]/92 border border-white/10 text-[#ECEFF4]">
              {formatTimeMs(hoverInfo.timeMs, true)} · {formatSignedDb(hoverInfo.gainDb)}
            </div>
          )}
          {!hoverInfo && trackId && !isPreviewingOther && (
            <div className="px-2.5 py-0.5 rounded bg-[#0D0F12]/80 border border-white/8 text-[#8E97A4] text-[11px]">
              單擊跳轉 · 雙擊新增節點 · 拖曳調整 · 右鍵刪除
            </div>
          )}
        </div>

        {!trackId && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[14px] text-[#737C8A]">
            建立或選擇左側專案中的音檔以檢視詳細波形與音量包絡線
          </div>
        )}
        {trackId && !waveform && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#A0A8B4]">
            {isAnalyzing ? '正在背景分析高解析波形與 EBU R128 LUFS…' : '載入波形快取中…'}
          </div>
        )}
      </div>

      {/* Horizontal scroll minimap bar when zoomed > 1x */}
      {zoom > 1 && (
        <div className="px-4 py-1.5 bg-[#121418] border-t border-white/6 flex items-center gap-3">
          <span className="font-mono-num text-[11px] text-[#8E97A4] shrink-0">
            檢視範圍 {formatTimeMs(viewStartMs)} – {formatTimeMs(viewEndMs)}
          </span>
          <input
            type="range"
            aria-label="波形水平捲軸"
            min={0}
            max={maxScroll}
            step={0.002}
            value={clampedScroll}
            onChange={(e) => setScrollNorm(Number(e.target.value))}
            className="flex-1 accent-[#38BDF8] h-1.5 cursor-pointer"
          />
        </div>
      )}
    </section>
  );
}
