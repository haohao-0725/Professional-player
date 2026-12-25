import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  FileAudio,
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
  waveform: WaveformData | null;
  isAnalyzing: boolean;
  positionMs: number;
  durationMs: number;
  lufsTrimDb: number;
  trackTrimDb: number;
  envelope: VolumeEnvelope;
  canUndo: boolean;
  canRedo: boolean;
  isRendering: boolean;
  onSeekMs: (targetMs: number) => void;
  onChangeEnvelope: (next: VolumeEnvelope, recordUndo: boolean) => void;
  onUndoEnvelope: () => void;
  onRedoEnvelope: () => void;
  onChangeTrackTrimDb: (trimDb: number) => void;
  onExportPpfx: () => void;
  onImportPpfx: () => void;
  onRenderTrack: () => void;
}

const RULER_H = 22;
const AXIS_W = 42;
const ZOOM_LEVELS = [1, 2, 4, 8, 16];

/** Map gain in dB (`-60..+12`) into vertical canvas Y inside `[top, bottom]`. */
function dbToY(db: number, top: number, bottom: number): number {
  const clamped = Math.max(ENVELOPE_MIN_DB, Math.min(ENVELOPE_MAX_DB, db));
  // Non-linear vertical scale gives comfortable editing space between +12 dB and -24 dB.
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
  // Gentle magnetic snap to 0.0 dB unity line for accurate live adjustments.
  if (Math.abs(db) <= 0.45) return 0;
  if (db <= -59.0) return ENVELOPE_MIN_DB;
  return Math.round(db * 10) / 10;
}

export function WaveformEnvelopeCanvas({
  trackId,
  waveform,
  isAnalyzing,
  positionMs,
  durationMs,
  lufsTrimDb,
  trackTrimDb,
  envelope,
  canUndo,
  canRedo,
  isRendering,
  onSeekMs,
  onChangeEnvelope,
  onUndoEnvelope,
  onRedoEnvelope,
  onChangeTrackTrimDb,
  onExportPpfx,
  onImportPpfx,
  onRenderTrack,
}: WaveformEnvelopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [scrollNorm, setScrollNorm] = useState(0); // 0..(1 - 1/zoom)
  const [addNodeMode, setAddNodeMode] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{
    timeMs: number;
    gainDb: number;
    nodeId: string | null;
  } | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [scrubbingRuler, setScrubbingRuler] = useState(false);
  const [draftEnvelope, setDraftEnvelope] = useState<VolumeEnvelope | null>(null);

  const effectiveDuration = Math.max(durationMs, waveform?.durationMs ?? 0, 1);
  const activeEnvelope = draftEnvelope ?? envelope;

  // Reset zoom and scroll when switching tracks.
  useEffect(() => {
    setZoom(1);
    setScrollNorm(0);
    setDraftEnvelope(null);
    setDraggingNodeId(null);
  }, [trackId]);

  const maxScroll = Math.max(0, 1 - 1 / zoom);
  const clampedScroll = Math.min(scrollNorm, maxScroll);
  const viewStartMs = clampedScroll * effectiveDuration;
  const viewSpanMs = effectiveDuration / zoom;
  const viewEndMs = viewStartMs + viewSpanMs;

  const staticGainLinear = useMemo(
    () => dbToLinear(lufsTrimDb + trackTrimDb),
    [lufsTrimDb, trackTrimDb],
  );

  // Render high-detail dual-layer waveform + envelope curve on HiDPI Canvas.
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

    // Base well background
    ctx.fillStyle = '#0E1014';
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
    ctx.fillStyle = '#13161B';
    ctx.fillRect(0, 0, cssW, RULER_H);
    ctx.strokeStyle = 'rgba(236, 239, 244, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + 0.5);
    ctx.lineTo(cssW, RULER_H + 0.5);
    ctx.stroke();

    if (effectiveDuration > 100) {
      const approxTickCount = Math.max(4, Math.floor(plotW / 110));
      const rawStepSec = viewSpanMs / 1000 / approxTickCount;
      const niceSteps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
      const stepSec = niceSteps.find((s) => s >= rawStepSec) ?? 600;
      const firstTickSec = Math.ceil(viewStartMs / 1000 / stepSec) * stepSec;

      ctx.font = '400 10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = '#737C8A';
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

        ctx.fillText(formatTimeMs(s * 1000, false), x + 4, RULER_H / 2);
      }
    }

    // 2. Horizontal dB envelope reference grid
    const dbGrid = [12, 6, 0, -6, -12, -24, -60];
    ctx.font = '400 9px "JetBrains Mono", Consolas, monospace';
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

      ctx.fillStyle = db === 0 ? '#38BDF8' : '#5E6673';
      const label = db === -60 ? '-∞' : db > 0 ? `+${db}` : `${db}`;
      ctx.fillText(label, plotLeft - 6, y);
    }

    // Center zero-crossing axis for waveform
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
        const isPlayed = colTimeMs <= positionMs;

        // Ghost original waveform silhouette (subtle so user can compare before/after trim)
        const origTopH = pl * halfH;
        const origBotH = pr * halfH;
        ctx.fillStyle = 'rgba(160, 168, 180, 0.14)';
        ctx.fillRect(x, midY - origTopH, 1, origTopH + origBotH);

        // Effective amplitude after LUFS trim + manual trim + volume envelope
        const envLin = evaluateEnvelopeLinear(activeEnvelope, colTimeMs);
        const effGain = staticGainLinear * envLin;
        const effL = Math.min(1, pl * effGain);
        const effR = Math.min(1, pr * effGain);
        const effRms = Math.min(1, rms * effGain);
        const overdriven = pl * effGain > 0.99 || pr * effGain > 0.99;

        // Outer Peak body (Upper = Left ch, Lower = Right ch for stereo detail)
        ctx.fillStyle = overdriven
          ? 'rgba(229, 72, 77, 0.62)'
          : isPlayed
            ? 'rgba(56, 189, 248, 0.45)'
            : 'rgba(160, 174, 192, 0.38)';
        ctx.fillRect(x, midY - effL * halfH, 1, Math.max(1, (effL + effR) * halfH));

        // Inner RMS energy body
        ctx.fillStyle = overdriven
          ? 'rgba(229, 72, 77, 0.92)'
          : isPlayed
            ? 'rgba(56, 189, 248, 0.85)'
            : 'rgba(210, 218, 228, 0.72)';
        const rmsH = effRms * halfH;
        ctx.fillRect(x, midY - rmsH, 1, Math.max(1, rmsH * 2));
      }
    }

    // 4. Volume Automation Envelope Line & Nodes
    const envActive = activeEnvelope.enabled;
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop - 4, plotW, plotH + 8);
    ctx.clip();

    const sortedNodes = [...activeEnvelope.nodes].sort((a, b) => a.timeMs - b.timeMs);

    // Draw continuous curve across viewport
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

    // Draw draggable circular node handles
    for (const node of sortedNodes) {
      const nx = timeToX(node.timeMs);
      if (nx < plotLeft - 10 || nx > plotRight + 10) continue;
      const ny = dbToY(node.gainDb, plotTop, plotBottom);
      const isHovered = hoverInfo?.nodeId === node.id;
      const isDragged = draggingNodeId === node.id;

      ctx.beginPath();
      ctx.arc(nx, ny, isDragged || isHovered ? 6.5 : 5, 0, Math.PI * 2);
      ctx.fillStyle = isDragged
        ? '#ECEFF4'
        : envActive
          ? '#38BDF8'
          : '#737C8A';
      ctx.fill();
      ctx.strokeStyle = '#0E1014';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();

    // 5. Playhead needle
    if (positionMs >= viewStartMs && positionMs <= viewEndMs) {
      const px = Math.round(timeToX(positionMs)) + 0.5;
      ctx.strokeStyle = '#ECEFF4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, RULER_H);
      ctx.lineTo(px, plotBottom);
      ctx.stroke();

      // Top playhead marker triangle
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(px - 5, RULER_H - 9);
      ctx.lineTo(px + 5, RULER_H - 9);
      ctx.lineTo(px, RULER_H + 1);
      ctx.closePath();
      ctx.fill();
    }

    // Left dB axis vertical divider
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
    viewStartMs,
    viewEndMs,
    viewSpanMs,
    activeEnvelope,
    staticGainLinear,
    hoverInfo,
    draggingNodeId,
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

    // Hit-test existing envelope nodes (11 px radius for easy grabbing)
    let hitNode: EnvelopeNode | null = null;
    let bestDist = 12;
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
    onChangeEnvelope(next, true);
  };

  const handleAddQuickDip = () => {
    if (!trackId) return;
    const center = positionMs > 1000 ? positionMs : Math.round(effectiveDuration * 0.4);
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
    onChangeEnvelope(next, true);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!trackId) return;
    const info = coordsFromPointer(e.clientX, e.clientY);
    if (!info) return;

    // Right-click on node deletes it cleanly
    if (e.button === 2) {
      if (info.hitNode) {
        e.preventDefault();
        const next: VolumeEnvelope = {
          ...activeEnvelope,
          nodes: activeEnvelope.nodes.filter((n) => n.id !== info.hitNode!.id),
        };
        onChangeEnvelope(next, true);
      }
      return;
    }

    if (e.button !== 0) return;

    if (info.inRuler) {
      setScrubbingRuler(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      onSeekMs(info.timeMs);
      return;
    }

    if (info.hitNode) {
      setDraggingNodeId(info.hitNode.id);
      setDraftEnvelope(activeEnvelope);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (addNodeMode) {
      addNodeAt(info.timeMs, info.gainDb);
      return;
    }

    // Standard single-click on empty waveform seeks immediately (safe for live PA).
    onSeekMs(info.timeMs);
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
      onSeekMs(info.timeMs);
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
      // Push live DSP update smoothly while dragging without polluting undo history.
      onChangeEnvelope(updated, false);
    }
  };

  const handlePointerUp = () => {
    if (scrubbingRuler) {
      setScrubbingRuler(false);
      return;
    }
    if (draggingNodeId && draftEnvelope) {
      onChangeEnvelope(draftEnvelope, true);
    }
    setDraggingNodeId(null);
    setDraftEnvelope(null);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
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

  return (
    <section className="shrink-0 bg-[#171A1F] border-b border-white/8 flex flex-col select-none">
      {/* Waveform & Envelope Toolbar */}
      <div className="px-4 py-2 border-b border-white/6 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={!trackId}
            onClick={() => setAddNodeMode((v) => !v)}
            title="切換單擊新增節點模式（未啟用時雙擊波形也可直接新增節點）"
            className={`h-7 px-2.5 rounded-[6px] border flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
              addNodeMode
                ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#ECEFF4]'
                : 'bg-[#20242B] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4]'
            }`}
          >
            <PlusCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>{addNodeMode ? '新增節點中' : '新增節點'}</span>
          </button>

          <button
            type="button"
            disabled={!trackId}
            onClick={handleAddQuickDip}
            title="在目前播放頭前後快速插入 4 點 -4.5 dB 壓低包絡線"
            className="h-7 px-2.5 rounded-[6px] bg-[#20242B] border border-white/10 hover:bg-[#282D36] text-[#ECEFF4] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
          >
            <Scissors className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.6} />
            <span>4點壓低</span>
          </button>

          <span className="h-4 w-px bg-white/10 mx-0.5" />

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndoEnvelope}
            title="復原包絡線（Ctrl+Z）"
            className="h-7 w-7 rounded-[6px] bg-[#20242B] border border-white/8 hover:text-[#ECEFF4] text-[#A0A8B4] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedoEnvelope}
            title="重做包絡線（Ctrl+Shift+Z）"
            className="h-7 w-7 rounded-[6px] bg-[#20242B] border border-white/8 hover:text-[#ECEFF4] text-[#A0A8B4] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Redo2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>

          <button
            type="button"
            disabled={!trackId}
            onClick={() =>
              onChangeEnvelope({ ...activeEnvelope, enabled: !activeEnvelope.enabled }, true)
            }
            title="暫時繞過音量包絡線以進行 A/B 比較"
            className={`h-7 px-2 rounded-[6px] border flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
              !activeEnvelope.enabled
                ? 'bg-[#E5B53B]/15 border-[#E5B53B]/45 text-[#FDE047]'
                : 'bg-[#20242B] border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4]'
            }`}
          >
            {activeEnvelope.enabled ? (
              <Eye className="w-3.5 h-3.5" strokeWidth={1.6} />
            ) : (
              <EyeOff className="w-3.5 h-3.5" strokeWidth={1.6} />
            )}
            <span>{activeEnvelope.enabled ? '包絡線啟用' : '已繞過 A/B'}</span>
          </button>

          <button
            type="button"
            disabled={!trackId || activeEnvelope.nodes.length === 0}
            onClick={() => onChangeEnvelope({ enabled: true, nodes: [] }, true)}
            title="清除本曲所有音量節點"
            className="h-7 px-2 rounded-[6px] bg-[#20242B] border border-white/8 text-[#A0A8B4] hover:text-[#E5484D] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-35"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>歸零</span>
          </button>

          <span className="h-4 w-px bg-white/10 mx-0.5" />

          {/* Manual Track Trim */}
          <div
            className="flex items-center gap-1.5 px-2 h-7 rounded-[6px] bg-[#0E1014] border border-white/8"
            title="單曲手動 Trim（與 LUFS 自動補償及包絡線疊加生效）"
          >
            <span className="text-[11px] text-[#737C8A]">微調</span>
            <input
              type="range"
              min={-18}
              max={12}
              step={0.5}
              disabled={!trackId}
              value={trackTrimDb}
              onChange={(e) => onChangeTrackTrimDb(Number(e.target.value))}
              onDoubleClick={() => onChangeTrackTrimDb(0)}
              className="w-16 accent-[#38BDF8] h-1 cursor-pointer"
            />
            <span className="font-mono-num text-[11px] text-[#ECEFF4] w-14 text-right">
              {formatSignedDb(trackTrimDb)}
            </span>
          </div>
        </div>

        {/* Right side: .ppfx sidecar, Bake WAV, Zoom */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!trackId}
            onClick={onExportPpfx}
            title="將本曲 LUFS / 微調 / 節點包絡線另存為單一 .ppfx 調音側檔"
            className="h-7 px-2 rounded-[6px] bg-[#20242B] border border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center gap-1 cursor-pointer disabled:opacity-35"
          >
            <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span className="font-mono-num text-[11px]">.ppfx</span>
          </button>
          <button
            type="button"
            disabled={!trackId}
            onClick={onImportPpfx}
            title="載入 .ppfx 單曲調音側檔"
            className="h-7 w-7 rounded-[6px] bg-[#20242B] border border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Upload className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>

          <button
            type="button"
            disabled={!trackId || isRendering}
            onClick={onRenderTrack}
            title="將目前的 LUFS 與節點音量算圖為無損 24-bit WAV（依設定另建新檔並自動隱藏原檔，或覆蓋原 WAV）"
            className="h-7 px-2.5 rounded-[6px] bg-[#20242B] border border-white/12 hover:bg-[#2A303A] text-[#ECEFF4] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
          >
            <FileAudio className="w-3.5 h-3.5 text-[#4CC38A]" strokeWidth={1.6} />
            <span>{isRendering ? '算圖中…' : '算圖 WAV'}</span>
          </button>

          <span className="h-4 w-px bg-white/10 mx-0.5" />

          {/* Zoom controls */}
          <div className="flex items-center gap-0.5 bg-[#0E1014] border border-white/8 rounded-[6px] p-0.5">
            <button
              type="button"
              disabled={zoom <= 1}
              onClick={() => {
                const i = ZOOM_LEVELS.indexOf(zoom);
                if (i > 0) setZoom(ZOOM_LEVELS[i - 1]);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#A0A8B4] hover:text-[#ECEFF4] disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
            <span className="font-mono-num text-[11px] text-[#ECEFF4] px-1.5 min-w-[32px] text-center">
              {zoom}x
            </span>
            <button
              type="button"
              disabled={zoom >= 16}
              onClick={() => {
                const i = ZOOM_LEVELS.indexOf(zoom);
                if (i < ZOOM_LEVELS.length - 1) setZoom(ZOOM_LEVELS[i + 1]);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#A0A8B4] hover:text-[#ECEFF4] disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive HiDPI Waveform & Volume Envelope Canvas */}
      <div className="relative h-[228px] w-full">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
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
                  : 'cursor-pointer'
          }`}
        />

        {/* Quiet status / interaction HUD */}
        <div className="pointer-events-none absolute top-[26px] right-3 flex items-center gap-2 text-[11px] font-mono-num">
          {hoverInfo && trackId && (
            <div className="px-2 py-0.5 rounded bg-[#0D0F12]/90 border border-white/10 text-[#ECEFF4]">
              {formatTimeMs(hoverInfo.timeMs, true)} · {formatSignedDb(hoverInfo.gainDb)}
            </div>
          )}
          {!hoverInfo && trackId && (
            <div className="px-2 py-0.5 rounded bg-[#0D0F12]/80 border border-white/8 text-[#737C8A]">
              單擊跳轉 · 雙擊新增節點 · 拖曳調整 · 右鍵刪除
            </div>
          )}
        </div>

        {/* Empty / analyzing overlay */}
        {!trackId && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#737C8A]">
            建立或選擇左側專案中的音檔以檢視詳細波形與音量包絡線
          </div>
        )}
        {trackId && !waveform && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] text-[#A0A8B4]">
            {isAnalyzing ? '正在背景分析高解析波形與 EBU R128 LUFS…' : '載入波形快取中…'}
          </div>
        )}
      </div>

      {/* Horizontal scroll minimap bar when zoomed > 1x */}
      {zoom > 1 && (
        <div className="px-4 py-1.5 bg-[#121418] border-t border-white/6 flex items-center gap-3">
          <span className="font-mono-num text-[10px] text-[#737C8A] shrink-0">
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
            className="flex-1 accent-[#38BDF8] h-1 cursor-pointer"
          />
        </div>
      )}
    </section>
  );
}
