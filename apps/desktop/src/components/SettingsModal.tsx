import { useEffect, useState } from 'react';
import { FolderOpen, RotateCcw, X } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  AppSettings,
  ProtectionMode,
  RenderOutputMode,
} from '../lib/types';

interface SettingsModalProps {
  settings: AppSettings;
  effectiveProjectsDir: string;
  onPreviewUiScale: (scalePercent: number) => void;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

const UI_SCALE_OPTIONS: { pct: number; label: string }[] = [
  { pct: 90, label: '緊湊' },
  { pct: 100, label: '標準' },
  { pct: 110, label: '舒適' },
  { pct: 125, label: '大字' },
  { pct: 135, label: '特大' },
];
const LUFS_PRESETS = [-14, -16, -18, -23];
const VU_PRESETS = [-12, -14, -18, -20];

export function SettingsModal({
  settings,
  effectiveProjectsDir,
  onPreviewUiScale,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [numInputs, setNumInputs] = useState({
    microFadeMs: String(settings.microFadeMs),
    fadeOutPauseMs: String(settings.fadeOutPauseMs),
    seekStepSec: String(settings.seekStepSec),
    fineSeekStepSec: String(settings.fineSeekStepSec),
  });

  const resolveNumericDraft = (): AppSettings => {
    const parseOr = (raw: string, fallback: number, min: number, max: number) => {
      const n = Number(raw);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    return {
      ...draft,
      microFadeMs: Math.round(parseOr(numInputs.microFadeMs, settings.microFadeMs, 2, 100)),
      fadeOutPauseMs: Math.round(
        parseOr(numInputs.fadeOutPauseMs, settings.fadeOutPauseMs, 200, 10000),
      ),
      seekStepSec: parseOr(numInputs.seekStepSec, settings.seekStepSec, 0.5, 60),
      fineSeekStepSec: parseOr(numInputs.fineSeekStepSec, settings.fineSeekStepSec, 0.1, 15),
    };
  };

  const handleCancel = () => {
    if (draft.uiScalePercent !== settings.uiScalePercent) {
      onPreviewUiScale(settings.uiScalePercent);
    }
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (draft.uiScalePercent !== settings.uiScalePercent) {
          onPreviewUiScale(settings.uiScalePercent);
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft.uiScalePercent, settings.uiScalePercent, onPreviewUiScale, onClose]);

  const pickProjectsDir = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: '選擇 .pp 專案檔儲存資料夾（建議位於音樂目錄之外）',
    });
    if (typeof selected === 'string' && selected.trim()) {
      setDraft((d) => ({ ...d, projectsDir: selected }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-2xl max-h-[92vh] rounded-[14px] bg-[#171A1F] border border-white/12 flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 shrink-0 border-b border-white/8 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-[#ECEFF4]">偏好設定</h2>
            <p className="text-[12px] text-[#8E97A4] mt-0.5">
              設定介面縮放比例、.pp 專案存檔位置、LUFS 響度與防破音保護、快捷鍵手感與算圖策略。
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="p-1.5 rounded-[8px] text-[#737C8A] hover:text-[#ECEFF4] hover:bg-white/6 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6 text-[14px]">
          {/* 0. UI Scaling */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-medium text-[#ECEFF4]">
                介面顯示縮放比例
              </h3>
              <span className="font-mono-num text-[12px] text-[#38BDF8]">
                {draft.uiScalePercent}%
              </span>
            </div>
            <p className="text-[12px] text-[#737C8A]">
              點擊比例可立即預覽整體介面放大效果；各面板與歌單欄位會自動適配不擠壓按鈕（取消將恢復原比例）。
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {UI_SCALE_OPTIONS.map((opt) => {
                const selected = draft.uiScalePercent === opt.pct;
                return (
                  <button
                    key={opt.pct}
                    type="button"
                    onClick={() => {
                      setDraft((d) => ({ ...d, uiScalePercent: opt.pct }));
                      onPreviewUiScale(opt.pct);
                    }}
                    className={`h-11 px-2 rounded-[8px] border flex flex-col items-center justify-center transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                      selected
                        ? 'bg-[#38BDF8]/18 border-[#38BDF8] text-[#ECEFF4]'
                        : 'bg-[#0D0F12] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4] hover:border-white/20'
                    }`}
                  >
                    <span className="font-mono-num text-[13px] font-medium leading-tight">
                      {opt.pct}%
                    </span>
                    <span className="text-[11px] text-[#8E97A4] leading-tight mt-0.5">
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 1. .pp Project Storage */}
          <section className="space-y-2.5 pt-4 border-t border-white/8">
            <h3 className="text-[13px] font-medium text-[#ECEFF4]">
              多專案（.pp）存檔位置
            </h3>
            <p className="text-[12px] text-[#737C8A]">
              所有專案皆以單一副檔名 <span className="font-mono-num text-[#ECEFF4]">.pp</span>{' '}
              儲存在音樂目錄之外，保持您的音檔資料夾乾淨唯讀。
            </p>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-9 px-3 rounded-[8px] bg-[#0D0F12] border border-white/10 font-mono-num text-[12px] text-[#A0A8B4] flex items-center truncate">
                {draft.projectsDir ?? effectiveProjectsDir}
              </div>
              <button
                type="button"
                onClick={pickProjectsDir}
                className="h-9 px-3 rounded-[8px] bg-[#20242B] border border-white/12 hover:bg-[#282D36] text-[#ECEFF4] text-[12px] flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.6} />
                <span>變更資料夾</span>
              </button>
              {draft.projectsDir && (
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, projectsDir: null }))}
                  title="恢復為預設系統設定目錄"
                  className="h-9 w-9 rounded-[8px] bg-[#20242B] border border-white/10 hover:text-[#ECEFF4] text-[#A0A8B4] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
              )}
            </div>
          </section>

          {/* 2. LUFS & True Peak Protection */}
          <section className="space-y-3 pt-4 border-t border-white/8">
            <h3 className="text-[13px] font-medium text-[#ECEFF4]">
              LUFS 響度對齊與防破音保護
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex justify-between text-[12px]">
                  <span className="text-[#A0A8B4]">預設目標響度（LUFS）</span>
                  <span className="font-mono-num text-[#38BDF8]">
                    {draft.defaultTargetLufs.toFixed(1)} LUFS
                  </span>
                </div>
                <input
                  type="range"
                  min={-30}
                  max={-6}
                  step={0.5}
                  value={draft.defaultTargetLufs}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, defaultTargetLufs: Number(e.target.value) }))
                  }
                  className="w-full accent-[#38BDF8]"
                />
                <div className="flex items-center gap-1.5">
                  {LUFS_PRESETS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, defaultTargetLufs: val }))}
                      className={`px-2 py-0.5 rounded-[5px] border font-mono-num text-[11px] cursor-pointer ${
                        Math.abs(draft.defaultTargetLufs - val) < 0.05
                          ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#ECEFF4]'
                          : 'bg-[#0D0F12] border-white/8 text-[#A0A8B4]'
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-[12px]">
                  <span className="text-[#A0A8B4]">True Peak 上限（dBTP）</span>
                  <span className="font-mono-num text-[#ECEFF4]">
                    {draft.truePeakCeilingDbtp.toFixed(1)} dBTP
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={0}
                  step={0.1}
                  value={draft.truePeakCeilingDbtp}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, truePeakCeilingDbtp: Number(e.target.value) }))
                  }
                  className="w-full accent-[#38BDF8]"
                />
                <div className="space-y-1 pt-1">
                  <label className="text-[11px] text-[#737C8A] block">防爆表保護模式</label>
                  <select
                    value={draft.protectionMode}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        protectionMode: e.target.value as ProtectionMode,
                      }))
                    }
                    className="w-full h-8 px-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 text-[12px] text-[#ECEFF4] outline-none"
                  >
                    <option value="truePeakLimiter">
                      True Peak 安全限幅器（推薦，完整對齊並透明攔截突波）
                    </option>
                    <option value="ceilingCapOnly">
                      僅封頂增益不壓縮動態（保留 100% 原始動態）
                    </option>
                    <option value="off">關閉自動保護</option>
                  </select>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Playback Transitions & Shortcuts */}
          <section className="space-y-3 pt-4 border-t border-white/8">
            <h3 className="text-[13px] font-medium text-[#ECEFF4]">
              零爆音淡變、快進秒數與表頭校準
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1 block">
                <span className="text-[12px] text-[#A0A8B4]">
                  播放／暫停／跳轉微淡變（ms）
                </span>
                <input
                  type="number"
                  min={2}
                  max={100}
                  value={numInputs.microFadeMs}
                  onChange={(e) =>
                    setNumInputs((n) => ({ ...n, microFadeMs: e.target.value }))
                  }
                  onBlur={() => {
                    const resolved = resolveNumericDraft();
                    setDraft(resolved);
                    setNumInputs((n) => ({ ...n, microFadeMs: String(resolved.microFadeMs) }));
                  }}
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[12px] text-[#A0A8B4]">
                  Shift+Space 平順淡出暫停時間（ms）
                </span>
                <input
                  type="number"
                  min={200}
                  max={10000}
                  step={100}
                  value={numInputs.fadeOutPauseMs}
                  onChange={(e) =>
                    setNumInputs((n) => ({ ...n, fadeOutPauseMs: e.target.value }))
                  }
                  onBlur={() => {
                    const resolved = resolveNumericDraft();
                    setDraft(resolved);
                    setNumInputs((n) => ({
                      ...n,
                      fadeOutPauseMs: String(resolved.fadeOutPauseMs),
                    }));
                  }}
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[12px] text-[#A0A8B4]">
                  方向鍵 ← / → 快進後退秒數
                </span>
                <input
                  type="number"
                  min={0.5}
                  max={60}
                  step={0.5}
                  value={numInputs.seekStepSec}
                  onChange={(e) =>
                    setNumInputs((n) => ({ ...n, seekStepSec: e.target.value }))
                  }
                  onBlur={() => {
                    const resolved = resolveNumericDraft();
                    setDraft(resolved);
                    setNumInputs((n) => ({ ...n, seekStepSec: String(resolved.seekStepSec) }));
                  }}
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[12px] text-[#A0A8B4]">
                  Shift + 方向鍵 細調秒數
                </span>
                <input
                  type="number"
                  min={0.1}
                  max={15}
                  step={0.5}
                  value={numInputs.fineSeekStepSec}
                  onChange={(e) =>
                    setNumInputs((n) => ({ ...n, fineSeekStepSec: e.target.value }))
                  }
                  onBlur={() => {
                    const resolved = resolveNumericDraft();
                    setDraft(resolved);
                    setNumInputs((n) => ({
                      ...n,
                      fineSeekStepSec: String(resolved.fineSeekStepSec),
                    }));
                  }}
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="space-y-1.5">
                <span className="text-[12px] text-[#A0A8B4] block">
                  類比 VU 表頭 0 VU 校準基準
                </span>
                <div className="flex items-center gap-1.5">
                  {VU_PRESETS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, vuCalibrationDbfs: v }))}
                      className={`px-2 h-8 rounded-[7px] border font-mono-num text-[11px] cursor-pointer ${
                        Math.abs(draft.vuCalibrationDbfs - v) < 0.05
                          ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#ECEFF4]'
                          : 'bg-[#0D0F12] border-white/8 text-[#A0A8B4]'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                  <span className="font-mono-num text-[11px] text-[#737C8A]">dBFS</span>
                </div>
                <p className="text-[11px] text-[#737C8A]">
                  -14 dBFS 適合一般串流／流行音樂；-18 dBFS 為傳統廣播錄音室標準。
                </p>
              </div>

              <label className="space-y-1 block">
                <span className="text-[12px] text-[#A0A8B4]">音訊輸出緩衝區大小</span>
                <select
                  value={draft.bufferSizeFrames ?? 0}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setDraft((d) => ({ ...d, bufferSizeFrames: n === 0 ? null : n }));
                  }}
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                >
                  <option value={0}>裝置預設（最穩定）</option>
                  <option value={256}>256 frames（超低延遲）</option>
                  <option value={512}>512 frames（平衡）</option>
                  <option value={1024}>1024 frames（高抗干擾）</option>
                </select>
              </label>
            </div>
          </section>

          {/* 4. Non-Destructive & Render/Bake Policy */}
          <section className="space-y-2.5 pt-4 border-t border-white/8">
            <h3 className="text-[13px] font-medium text-[#ECEFF4]">
              調音後音檔算圖（Bake WAV）處理策略
            </h3>
            <p className="text-[12px] text-[#737C8A]">
              日常在 PP 內調整 LUFS 與節點音量皆為 100% 非破壞性即時運算（儲存於{' '}
              <span className="font-mono-num text-[#ECEFF4]">.pp</span> 或{' '}
              <span className="font-mono-num text-[#ECEFF4]">.ppfx</span>
              ，完全不改動原檔）。當您主動按下「算圖 WAV」輸出實體檔案時，依此策略處理：
            </p>

            <div className="space-y-2">
              <label className="flex items-start gap-2.5 p-3 rounded-[9px] bg-[#0D0F12] border border-white/10 cursor-pointer">
                <input
                  type="radio"
                  name="renderMode"
                  checked={draft.renderOutputMode === 'newFileHideOriginal'}
                  onChange={() =>
                    setDraft((d) => ({ ...d, renderOutputMode: 'newFileHideOriginal' as RenderOutputMode }))
                  }
                  className="mt-1 accent-[#38BDF8]"
                />
                <div className="space-y-1.5 flex-1">
                  <div className="text-[13px] font-medium text-[#ECEFF4]">
                    另建無損 WAV 新檔，並於歌單自動隱藏原始檔（推薦）
                  </div>
                  <div className="text-[12px] text-[#737C8A]">
                    原始音檔路徑與內容完全不變，PP 播放清單會自動切換為新檔並忽略原檔（隨時可一鍵還原）。
                  </div>
                  {draft.renderOutputMode === 'newFileHideOriginal' && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] text-[#A0A8B4]">新檔後綴：</span>
                      <input
                        type="text"
                        value={draft.renderFileSuffix}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, renderFileSuffix: e.target.value }))
                        }
                        className="h-7 w-28 px-2 rounded bg-[#171A1F] border border-white/12 font-mono-num text-[12px] text-[#ECEFF4] outline-none"
                      />
                    </div>
                  )}
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-[9px] bg-[#0D0F12] border border-white/10 cursor-pointer">
                <input
                  type="radio"
                  name="renderMode"
                  checked={draft.renderOutputMode === 'overwriteOriginal'}
                  onChange={() =>
                    setDraft((d) => ({ ...d, renderOutputMode: 'overwriteOriginal' as RenderOutputMode }))
                  }
                  className="mt-1 accent-[#E5B53B]"
                />
                <div>
                  <div className="text-[13px] font-medium text-[#ECEFF4]">
                    覆蓋原始 WAV 檔案（進階）
                  </div>
                  <div className="text-[12px] text-[#737C8A]">
                    直接以 24-bit 無損 WAV 安全原子覆蓋原檔（僅允許原檔為 WAV；MP3/AAC 等有損格式將拒絕覆蓋以避免破壞音質）。
                  </div>
                </div>
              </label>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 shrink-0 border-t border-white/8 bg-[#13161B] flex justify-end gap-2">
          <button
            type="button"
            onClick={handleCancel}
            className="h-9 px-4 rounded-[8px] bg-[#20242B] border border-white/10 hover:bg-[#282D36] text-[#A0A8B4] hover:text-[#ECEFF4] text-[13px] shrink-0 whitespace-nowrap cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onSave(resolveNumericDraft())}
            className="h-9 px-5 rounded-[8px] bg-[#ECEFF4] hover:bg-white text-[#111316] font-medium text-[13px] shrink-0 whitespace-nowrap cursor-pointer"
          >
            儲存設定
          </button>
        </div>
      </div>
    </div>
  );
}
