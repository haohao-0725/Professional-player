import { useEffect, useRef } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import {
  dbToFaderNorm,
  faderNormToDb,
  formatLufs,
  formatSignedDb,
} from '../lib/audioMath';
import type { MeterMode, MeterSnapshot } from '../lib/types';

interface MeterRackProps {
  meter: MeterSnapshot;
  meterMode: MeterMode;
  vuCalibrationDbfs: number;
  targetLufs: number;
  trackIntegratedLufs: number | null;
  masterVolumeDb: number;
  muted: boolean;
  onChangeMeterMode: (mode: MeterMode) => void;
  onChangeMasterVolumeDb: (db: number, persist: boolean) => void;
  onToggleMute: () => void;
  onClearClip: () => void;
}

const MODE_TABS: { mode: MeterMode; label: string }[] = [
  { mode: 'all', label: '全覽' },
  { mode: 'dbfs', label: 'dBFS' },
  { mode: 'lufs', label: 'LUFS' },
  { mode: 'vu', label: 'VU' },
];

/** Authentic stereo analog VU needle meter rendered on HiDPI Canvas with smooth ballistic interpolation. */
function AnalogVuCanvas({
  vuLeft,
  vuRight,
  calibrationDbfs,
  compact,
}: {
  vuLeft: number;
  vuRight: number;
  calibrationDbfs: number;
  compact: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetRef = useRef({ l: vuLeft, r: vuRight });
  const displayRef = useRef({ l: vuLeft, r: vuRight });
  targetRef.current = { l: vuLeft, r: vuRight };

  useEffect(() => {
    let rafId = 0;
    let lastDrawnL = Number.NaN;
    let lastDrawnR = Number.NaN;
    let lastW = 0;
    let lastH = 0;

    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = canvas.clientWidth;
        const cssH = canvas.clientHeight;
        if (cssW > 0 && cssH > 0) {
          const pw = Math.round(cssW * dpr);
          const ph = Math.round(cssH * dpr);
          const sizeChanged = pw !== lastW || ph !== lastH;
          if (canvas.width !== pw || canvas.height !== ph) {
            canvas.width = pw;
            canvas.height = ph;
          }
          // Smooth 60fps needle interpolation between 30Hz telemetry updates.
          displayRef.current.l += (targetRef.current.l - displayRef.current.l) * 0.35;
          displayRef.current.r += (targetRef.current.r - displayRef.current.r) * 0.35;

          const moved =
            Math.abs(displayRef.current.l - lastDrawnL) > 0.004 ||
            Math.abs(displayRef.current.r - lastDrawnR) > 0.004;

          if (sizeChanged || moved) {
            lastW = pw;
            lastH = ph;
            lastDrawnL = displayRef.current.l;
            lastDrawnR = displayRef.current.r;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.save();
              ctx.scale(dpr, dpr);
              ctx.clearRect(0, 0, cssW, cssH);

              const gap = compact ? 8 : 10;
              const dialH = (cssH - gap) / 2;
              drawSingleVuDial(ctx, 0, 0, cssW, dialH, displayRef.current.l, 'L', calibrationDbfs);
              drawSingleVuDial(
                ctx,
                0,
                dialH + gap,
                cssW,
                dialH,
                displayRef.current.r,
                'R',
                calibrationDbfs,
              );
              ctx.restore();
            }
          }
        }
      }
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [calibrationDbfs, compact]);

  return (
    <canvas
      ref={canvasRef}
      className={compact ? 'w-full h-[176px] xl:h-[196px] block' : 'w-full h-[268px] xl:h-[296px] block'}
    />
  );
}

function vuToAngle(vu: number): number {
  // Map -20..+3 VU onto authentic physical meter sweep (-48 deg to +48 deg around vertical up).
  const clamped = Math.max(-20, Math.min(3, vu));
  const norm =
    clamped <= -7
      ? ((clamped + 20) / 13) * 0.34
      : 0.34 + ((clamped + 7) / 10) * 0.66;
  const startRad = (-138 * Math.PI) / 180;
  const endRad = (-42 * Math.PI) / 180;
  return startRad + norm * (endRad - startRad);
}

function drawSingleVuDial(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  vuVal: number,
  chLabel: string,
  calibrationDbfs: number,
) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 8);
  ctx.fillStyle = '#14161A';
  ctx.fill();
  ctx.strokeStyle = 'rgba(236, 239, 244, 0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  // Exact shared pivot center for BOTH the arc scale, the needle, and the circular bottom hub cap.
  const cx = x + w / 2;
  const pivotY = y + h - 2;
  const radius = Math.min(w * 0.45, h * 0.78);

  const aMin = vuToAngle(-20);
  const aZero = vuToAngle(0);
  const aMax = vuToAngle(3);

  // Neutral scale arc (-20 to 0 VU)
  ctx.beginPath();
  ctx.arc(cx, pivotY, radius, aMin, aZero);
  ctx.strokeStyle = 'rgba(236, 239, 244, 0.32)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Overload red zone arc (0 to +3 VU)
  ctx.beginPath();
  ctx.arc(cx, pivotY, radius, aZero, aMax);
  ctx.strokeStyle = '#E5484D';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Scale ticks and non-overlapping labels
  const ticks = [-20, -10, -7, -5, -3, -1, 0, 1, 2, 3];
  const labeled = new Set([-20, -10, -5, 0, 3]);
  ctx.font = '500 10px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const t of ticks) {
    const a = vuToAngle(t);
    const isMajor = labeled.has(t) || t === -3;
    const inner = radius - (isMajor ? 7 : 4);
    const outer = radius + 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, pivotY + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * outer, pivotY + Math.sin(a) * outer);
    ctx.strokeStyle = t > 0 ? '#E5484D' : 'rgba(236, 239, 244, 0.48)';
    ctx.lineWidth = t === 0 ? 1.8 : 1;
    ctx.stroke();

    if (labeled.has(t)) {
      const labelR = radius - 17;
      ctx.fillStyle = t > 0 ? '#F87171' : '#A0A8B4';
      const txt = t > 0 ? `+${t}` : `${t}`;
      ctx.fillText(txt, cx + Math.cos(a) * labelR, pivotY + Math.sin(a) * labelR);
    }
  }

  // Channel & calibration header
  ctx.fillStyle = '#8E97A4';
  ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`VU ${chLabel}`, x + 10, y + 14);

  ctx.textAlign = 'right';
  ctx.font = '400 10px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`0=${calibrationDbfs.toFixed(0)}`, x + w - 10, y + 14);

  // Numeric readout bottom-right
  ctx.fillStyle = vuVal > 0 ? '#F87171' : '#ECEFF4';
  ctx.font = '500 11px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(
    vuVal <= -19.8 ? '-20.0' : `${vuVal > 0 ? '+' : ''}${vuVal.toFixed(1)}`,
    x + w - 10,
    y + h - 10,
  );

  // Precision needle rotating strictly around the exact hub center (cx, pivotY)
  const angle = vuToAngle(vuVal);
  const tipR = radius + 2;
  const tipX = cx + Math.cos(angle) * tipR;
  const tipY = pivotY + Math.sin(angle) * tipR;

  ctx.beginPath();
  ctx.moveTo(cx, pivotY);
  ctx.lineTo(tipX, tipY);
  ctx.strokeStyle = vuVal > 0 ? '#E5484D' : '#ECEFF4';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Bottom pivot hub cap centered at the exact needle pivot (cx, pivotY)
  ctx.beginPath();
  ctx.arc(cx, pivotY, 11, Math.PI, 0);
  ctx.fillStyle = '#20242B';
  ctx.fill();
  ctx.strokeStyle = 'rgba(236, 239, 244, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Inner pivot screw dot
  ctx.beginPath();
  ctx.arc(cx, pivotY - 2, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(236, 239, 244, 0.35)';
  ctx.fill();

  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function dbToPercent(db: number): number {
  const clamped = Math.max(-60, Math.min(0, db));
  return ((clamped + 60) / 60) * 100;
}

/** Custom studio console fader whose thumb center aligns pixel-exact with scale ticks and 0 dB Unity notch. */
function MasterConsoleFader({
  norm,
  onChangeNorm,
  onCommitNorm,
  onResetUnity,
}: {
  norm: number;
  onChangeNorm: (n: number) => void;
  onCommitNorm: (n: number) => void;
  onResetUnity: () => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastNormRef = useRef(norm);
  lastNormRef.current = norm;

  const normFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return lastNormRef.current;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  const pct = Math.max(0, Math.min(100, norm * 100));
  const unityPct = dbToFaderNorm(0) * 100;
  const minus6Pct = dbToFaderNorm(-6) * 100;
  const minus18Pct = dbToFaderNorm(-18) * 100;

  return (
    <div className="space-y-1.5 px-[7px]">
      <div
        ref={trackRef}
        role="slider"
        aria-label="主輸出音量推桿"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const n = normFromClientX(e.clientX);
          lastNormRef.current = n;
          onChangeNorm(n);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          const n = normFromClientX(e.clientX);
          lastNormRef.current = n;
          onChangeNorm(n);
        }}
        onPointerUp={() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          onCommitNorm(lastNormRef.current);
        }}
        onPointerCancel={() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          onCommitNorm(lastNormRef.current);
        }}
        onDoubleClick={onResetUnity}
        className="relative h-6 flex items-center cursor-pointer touch-none"
      >
        {/* Rail background */}
        <div className="w-full h-1.5 rounded-full bg-[#20242B] border border-white/8 overflow-hidden">
          <div
            className="h-full bg-[#38BDF8]"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Exact Unity 0 dB hairline notch */}
        <div
          className="absolute top-0 bottom-0 w-px bg-[#38BDF8]/75 pointer-events-none"
          style={{ left: `${unityPct}%` }}
        />

        {/* Console rectangular fader cap with dead-center alignment hairline */}
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[20px] rounded-[4px] bg-[#ECEFF4] border border-[#0D0F12] shadow-sm flex items-center justify-center pointer-events-none"
          style={{ left: `${pct}%` }}
        >
          <span className="w-[1.5px] h-3 bg-[#121418] rounded-full" />
        </div>
      </div>

      {/* Pixel-matched scale legend */}
      <div className="relative h-3.5 font-mono-num text-[10px] text-[#8E97A4]">
        <span className="absolute left-0 -translate-x-1/2">-∞</span>
        <span
          className="absolute -translate-x-1/2"
          style={{ left: `${minus18Pct}%` }}
        >
          -18
        </span>
        <span
          className="absolute -translate-x-1/2"
          style={{ left: `${minus6Pct}%` }}
        >
          -6
        </span>
        <span
          className="absolute -translate-x-1/2 text-[#38BDF8] font-medium"
          style={{ left: `${unityPct}%` }}
        >
          0
        </span>
        <span className="absolute left-full -translate-x-1/2">+6</span>
      </div>
    </div>
  );
}

function DbfsBarColumn({
  label,
  peakDb,
  holdDb,
  rmsDb,
  tall,
}: {
  label: string;
  peakDb: number;
  holdDb: number;
  rmsDb: number;
  tall: boolean;
}) {
  const peakPct = dbToPercent(peakDb);
  const holdPct = dbToPercent(holdDb);
  const rmsPct = dbToPercent(rmsDb);

  const colorForPeak =
    peakDb > -3 ? '#E5484D' : peakDb > -12 ? '#E5B53B' : '#4CC38A';

  return (
    <div className="flex flex-col items-center gap-1 flex-1">
      <div
        className={`relative w-full max-w-[26px] ${
          tall ? 'h-[210px]' : 'h-[118px]'
        } rounded-[4px] bg-[#0D0F12] border border-white/8 overflow-hidden`}
      >
        {/* Subtle danger & caution zone guide hairlines */}
        <div
          className="absolute inset-x-0 border-t border-[#E5484D]/35"
          style={{ bottom: `${dbToPercent(-3)}%` }}
        />
        <div
          className="absolute inset-x-0 border-t border-[#E5B53B]/25"
          style={{ bottom: `${dbToPercent(-12)}%` }}
        />
        <div
          className="absolute inset-x-0 border-t border-white/10"
          style={{ bottom: `${dbToPercent(-24)}%` }}
        />

        {/* Peak envelope bar */}
        <div
          className="absolute inset-x-0 bottom-0"
          style={{
            height: `${peakPct}%`,
            backgroundColor: colorForPeak,
            opacity: 0.42,
          }}
        />
        {/* RMS body bar */}
        <div
          className="absolute inset-x-0 bottom-0"
          style={{
            height: `${rmsPct}%`,
            backgroundColor: colorForPeak,
          }}
        />
        {/* Peak hold hairline */}
        {holdDb > -59.5 && (
          <div
            className="absolute inset-x-0 h-[2px]"
            style={{
              bottom: `calc(${holdPct}% - 1px)`,
              backgroundColor: holdDb > -1 ? '#E5484D' : '#ECEFF4',
            }}
          />
        )}
      </div>
      <span className="font-mono-num text-[10px] text-[#737C8A]">{label}</span>
    </div>
  );
}

export function MeterRack({
  meter,
  meterMode,
  vuCalibrationDbfs,
  targetLufs,
  trackIntegratedLufs,
  masterVolumeDb,
  muted,
  onChangeMeterMode,
  onChangeMasterVolumeDb,
  onToggleMute,
  onClearClip,
}: MeterRackProps) {
  const faderNorm = dbToFaderNorm(masterVolumeDb);

  const lufsToPct = (v: number) => {
    const c = Math.max(-42, Math.min(0, v));
    return ((c + 42) / 42) * 100;
  };

  return (
    <aside className="w-[236px] xl:w-[272px] shrink-0 bg-[#14171C] border-l border-white/8 flex flex-col min-h-0 select-none">
      {/* Meter Mode Switcher */}
      <div className="p-3 border-b border-white/8">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[13px] font-medium text-[#ECEFF4] whitespace-nowrap">
            即時表頭監看
          </span>
          <button
            type="button"
            onClick={onClearClip}
            title="重設峰值保持與削波警示"
            className={`px-2 py-0.5 rounded text-[11px] font-mono-num border cursor-pointer shrink-0 whitespace-nowrap transition-colors ${
              meter.clipped
                ? 'bg-[#E5484D]/25 border-[#E5484D] text-[#FCA5A5]'
                : 'bg-[#171A1F] border-white/10 text-[#8E97A4] hover:text-[#ECEFF4]'
            }`}
          >
            {meter.clipped ? 'CLIP 清除' : 'HOLD 歸零'}
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-[8px] bg-[#0D0F12] border border-white/8">
          {MODE_TABS.map((tab) => (
            <button
              key={tab.mode}
              type="button"
              onClick={() => onChangeMeterMode(tab.mode)}
              className={`h-7 rounded-[6px] text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                meterMode === tab.mode
                  ? 'bg-[#20242B] text-[#38BDF8] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-[#8E97A4] hover:text-[#ECEFF4]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Meter Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-0">
        {/* dBFS Section */}
        {(meterMode === 'dbfs' || meterMode === 'all') && (
          <div className="rounded-[10px] bg-[#171A1F] border border-white/8 p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12px] text-[#A0A8B4]">輸出電平（dBFS）</span>
              <span
                className={`font-mono-num text-[12px] ${
                  meter.truePeakDbtp > -1.0 ? 'text-[#E5484D]' : 'text-[#ECEFF4]'
                }`}
              >
                TP {meter.truePeakDbtp <= -90 ? '-∞' : `${meter.truePeakDbtp.toFixed(1)}`} dBTP
              </span>
            </div>

            <div className="flex items-stretch gap-2">
              <div
                className={`flex flex-col justify-between text-right font-mono-num text-[10px] text-[#8E97A4] pr-0.5 ${
                  meterMode === 'dbfs' ? 'h-[210px]' : 'h-[118px]'
                }`}
              >
                <span>0</span>
                <span>-12</span>
                <span>-24</span>
                <span>-48</span>
                <span>-60</span>
              </div>

              <DbfsBarColumn
                label="L"
                peakDb={meter.peakLeftDb}
                holdDb={meter.peakHoldLeftDb}
                rmsDb={meter.rmsLeftDb}
                tall={meterMode === 'dbfs'}
              />
              <DbfsBarColumn
                label="R"
                peakDb={meter.peakRightDb}
                holdDb={meter.peakHoldRightDb}
                rmsDb={meter.rmsRightDb}
                tall={meterMode === 'dbfs'}
              />

              <div className="flex flex-col items-center gap-1 w-7">
                <div
                  className={`relative w-3 ${
                    meterMode === 'dbfs' ? 'h-[210px]' : 'h-[118px]'
                  } rounded-[3px] bg-[#0D0F12] border border-white/8 overflow-hidden`}
                  title="True Peak 安全限幅器即時衰減量（GR）"
                >
                  <div
                    className="absolute inset-x-0 top-0 bg-[#E5B53B]"
                    style={{
                      height: `${Math.min(100, (Math.abs(meter.limiterGrDb) / 12) * 100)}%`,
                    }}
                  />
                </div>
                <span className="font-mono-num text-[11px] text-[#8E97A4]">GR</span>
              </div>
            </div>

            {meter.limiterGrDb < -0.1 && (
              <div className="mt-1.5 text-right font-mono-num text-[11px] text-[#E5B53B]">
                限幅作用中 {meter.limiterGrDb.toFixed(1)} dB
              </div>
            )}
          </div>
        )}

        {/* LUFS Section */}
        {(meterMode === 'lufs' || meterMode === 'all') && (
          <div className="rounded-[10px] bg-[#171A1F] border border-white/8 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[#A0A8B4]">響度監測（LUFS）</span>
              <span className="font-mono-num text-[12px] text-[#38BDF8]">
                目標 {targetLufs.toFixed(1)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <div className="rounded-[6px] bg-[#0D0F12] border border-white/6 px-2 py-1.5">
                <div className="text-[11px] text-[#8E97A4]">瞬時 M</div>
                <div className="font-mono-num text-[14px] font-medium text-[#ECEFF4]">
                  {formatLufs(meter.momentaryLufs)}
                </div>
              </div>
              <div className="rounded-[6px] bg-[#0D0F12] border border-white/6 px-2 py-1.5">
                <div className="text-[11px] text-[#8E97A4]">短期 S</div>
                <div className="font-mono-num text-[14px] font-medium text-[#ECEFF4]">
                  {formatLufs(meter.shortTermLufs)}
                </div>
              </div>
              <div className="rounded-[6px] bg-[#0D0F12] border border-white/6 px-2 py-1.5">
                <div className="text-[11px] text-[#8E97A4]">原曲 I</div>
                <div className="font-mono-num text-[14px] font-medium text-[#A0A8B4]">
                  {trackIntegratedLufs !== null ? formatLufs(trackIntegratedLufs) : '--'}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="relative h-2.5 rounded-[4px] bg-[#0D0F12] border border-white/8 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-[#38BDF8]/75"
                  style={{ width: `${lufsToPct(meter.shortTermLufs)}%` }}
                />
                <div
                  className="absolute inset-y-0 w-[2px] bg-[#ECEFF4]"
                  style={{ left: `${lufsToPct(targetLufs)}%` }}
                  title={`目標響度 ${targetLufs.toFixed(1)} LUFS`}
                />
              </div>
              <div className="flex justify-between font-mono-num text-[10px] text-[#8E97A4]">
                <span>-42</span>
                <span>-24</span>
                <span>-14</span>
                <span>0</span>
              </div>
            </div>
          </div>
        )}

        {/* Analog VU Needle Section */}
        {(meterMode === 'vu' || meterMode === 'all') && (
          <div className="rounded-[10px] bg-[#171A1F] border border-white/8 p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12px] text-[#A0A8B4]">類比指針表頭（VU）</span>
              <span className="font-mono-num text-[11px] text-[#8E97A4]">
                0 VU = {vuCalibrationDbfs.toFixed(0)} dBFS
              </span>
            </div>
            <AnalogVuCanvas
              vuLeft={meter.vuLeft}
              vuRight={meter.vuRight}
              calibrationDbfs={vuCalibrationDbfs}
              compact={meterMode === 'all'}
            />
          </div>
        )}
      </div>

      {/* Master Output Volume Console Control (Always Visible) */}
      <div className="p-3 border-t border-white/10 bg-[#111317] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[#ECEFF4] whitespace-nowrap">
            主輸出音量
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`font-mono-num text-[14px] font-medium whitespace-nowrap ${
                muted
                  ? 'text-[#E5484D]'
                  : Math.abs(masterVolumeDb) < 0.08
                    ? 'text-[#38BDF8]'
                    : 'text-[#ECEFF4]'
              }`}
            >
              {muted ? 'MUTE' : formatSignedDb(masterVolumeDb)}
            </span>
            <button
              type="button"
              onClick={() => onChangeMasterVolumeDb(0, true)}
              title="一鍵復位至 0.0 dB（Unity Gain）"
              className="px-2 py-0.5 rounded-[5px] bg-[#171A1F] border border-white/10 hover:bg-[#20242B] font-mono-num text-[11px] text-[#A0A8B4] hover:text-[#ECEFF4] shrink-0 whitespace-nowrap cursor-pointer"
            >
              0 dB
            </button>
          </div>
        </div>

        {/* Precision custom console fader: thumb center aligns pixel-exact with 0 dB Unity notch at 78% */}
        <MasterConsoleFader
          norm={faderNorm}
          onChangeNorm={(n) => {
            const db = faderNormToDb(n);
            onChangeMasterVolumeDb(Math.abs(db) < 0.25 ? 0 : db, false);
          }}
          onCommitNorm={(n) => {
            const db = faderNormToDb(n);
            onChangeMasterVolumeDb(Math.abs(db) < 0.25 ? 0 : db, true);
          }}
          onResetUnity={() => onChangeMasterVolumeDb(0, true)}
        />

        {/* Mute Button */}
        <button
          type="button"
          onClick={onToggleMute}
          className={`w-full h-10 rounded-[8px] border text-[13px] xl:text-[14px] font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
            muted
              ? 'bg-[#E5484D] border-[#E5484D] text-white'
              : 'bg-[#171A1F] border-white/12 hover:bg-[#20242B] text-[#ECEFF4]'
          }`}
        >
          {muted ? (
            <VolumeX className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          ) : (
            <Volume2 className="w-4 h-4 text-[#A0A8B4] shrink-0" strokeWidth={1.7} />
          )}
          <span>{muted ? '已靜音（點擊解除）' : '靜音輸出'}</span>
          <span className="pp-keycap">M</span>
        </button>
      </div>
    </aside>
  );
}
