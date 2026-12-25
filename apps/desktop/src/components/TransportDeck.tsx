import {
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  TrendingDown,
} from 'lucide-react';
import {
  computeTrackLufsTrim,
  formatSignedDb,
  formatTimeMs,
} from '../lib/audioMath';
import type {
  AppSettings,
  EndAction,
  PlaybackState,
  ProjectFile,
  TrackItem,
} from '../lib/types';

interface TransportDeckProps {
  project: ProjectFile | null;
  track: TrackItem | null;
  trackIndex: number | null;
  settings: AppSettings;
  playbackState: PlaybackState;
  positionMs: number;
  durationMs: number;
  fadeGain: number;
  onTogglePlayPause: () => void;
  onFadeOutPause: () => void;
  onRestartTrack: () => void;
  onToggleProjectLufs: () => void;
  onCycleTrackEndAction: () => void;
}

function endActionMeta(action: EndAction): { label: string; short: string } {
  switch (action) {
    case 'pauseAndCueNext':
      return { label: '播完跳下一首並暫停待命', short: '播完暫停' };
    case 'autoContinue':
      return { label: '播完跳下一首並自動播放', short: '自動續播' };
    case 'loop':
      return { label: '單曲循環播放', short: '單曲循環' };
  }
}

export function TransportDeck({
  project,
  track,
  trackIndex,
  settings,
  playbackState,
  positionMs,
  durationMs,
  fadeGain,
  onTogglePlayPause,
  onFadeOutPause,
  onRestartTrack,
  onToggleProjectLufs,
  onCycleTrackEndAction,
}: TransportDeckProps) {
  const fullDuration = Math.max(durationMs, track?.analysis?.durationMs ?? 0);
  const inPointMs = track?.inPointMs ?? 0;
  const effectiveEndMs =
    track?.outPointMs && track.outPointMs > inPointMs
      ? Math.min(track.outPointMs, fullDuration || track.outPointMs)
      : fullDuration;
  const remainingMs = Math.max(0, effectiveEndMs - positionMs);
  const isNearEnd =
    playbackState === 'playing' && effectiveEndMs > 5000 && remainingMs <= 15_000;
  const isPlaying = playbackState === 'playing';
  const isFadingOut = playbackState === 'fadingOut';

  const targetLufs = project?.targetLufs ?? settings.defaultTargetLufs;
  const lufsCalc = track
    ? computeTrackLufsTrim(
        track.analysis,
        project?.lufsEnabled ?? true,
        track.lufsEnabled,
        targetLufs,
        settings.truePeakCeilingDbtp,
        settings.protectionMode,
      )
    : { appliedDb: 0, capped: false, headroomWarning: false };

  const endMeta = track ? endActionMeta(track.endAction) : null;
  const hasTrim = !!(track && (track.inPointMs || track.outPointMs));

  return (
    <section className="shrink-0 bg-[#171A1F] border-b border-white/8 px-4 py-3 select-none">
      {/* Row 1: Active Playing Track Info + Precision Remaining Time Telemetry */}
      <div className="flex items-start justify-between gap-4 mb-3">
        <div className="min-w-0 flex-1">
          {track ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono-num text-[12px] px-1.5 py-0.5 rounded-[4px] bg-[#20242B] border border-white/10 text-[#38BDF8] shrink-0">
                  {String((trackIndex ?? 0) + 1).padStart(2, '0')}
                </span>
                <h1 className="text-[16px] font-semibold text-[#ECEFF4] truncate">
                  {track.displayName}
                </h1>
                {track.renderedFromRelPath && (
                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[#4CC38A]/15 border border-[#4CC38A]/35 text-[11px] text-[#4CC38A] shrink-0">
                    已算圖 WAV
                  </span>
                )}
                {hasTrim && (
                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[#38BDF8]/12 border border-[#38BDF8]/30 font-mono-num text-[10px] text-[#38BDF8] shrink-0">
                    段落 {formatTimeMs(inPointMs, true)} – {formatTimeMs(effectiveEndMs, true)}
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-center flex-wrap gap-x-3 gap-y-1 text-[12px] text-[#A0A8B4]">
                {track.memo && (
                  <span className="text-[#ECEFF4]/90 max-w-[340px] truncate">
                    {track.memo}
                  </span>
                )}
                {track.analysis ? (
                  <div className="flex items-center gap-2 font-mono-num text-[11px] text-[#737C8A]">
                    <span>{track.analysis.codec}</span>
                    <span>·</span>
                    <span>{(track.analysis.sampleRateHz / 1000).toFixed(1)} kHz</span>
                    <span>·</span>
                    <span>I {track.analysis.integratedLufs.toFixed(1)} LUFS</span>
                    <span>·</span>
                    <span>TP {track.analysis.truePeakDbtp.toFixed(1)} dBTP</span>
                    {project?.lufsEnabled && track.lufsEnabled && (
                      <>
                        <span>·</span>
                        <span
                          className={
                            lufsCalc.headroomWarning ? 'text-[#E5B53B]' : 'text-[#38BDF8]'
                          }
                        >
                          對齊 {formatSignedDb(lufsCalc.appliedDb)}
                          {lufsCalc.capped ? ' (封頂)' : ''}
                        </span>
                      </>
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] text-[#737C8A]">等待背景分析響度與波形…</span>
                )}
              </div>
            </>
          ) : (
            <div className="py-1">
              <div className="text-[15px] font-medium text-[#A0A8B4]">
                {project ? '專案內尚無音檔' : '尚未選擇演出專案'}
              </div>
              <div className="text-[12px] text-[#737C8A] mt-0.5">
                建立專案並綁定本地音樂資料夾後，即可使用空白鍵與方向鍵直覺控場。
              </div>
            </div>
          )}
        </div>

        {/* Signature Telemetry Window: Remaining Time + Elapsed / Total */}
        <div className="shrink-0 flex items-center gap-4 px-3.5 py-1.5 rounded-[10px] bg-[#0D0F12] border border-white/10">
          <div className="text-right">
            <div className="text-[10px] text-[#737C8A] leading-tight">剩餘時間</div>
            <div
              className={`font-mono-num text-[28px] leading-none font-medium tracking-tight mt-0.5 ${
                isNearEnd
                  ? 'text-[#E5B53B]'
                  : isFadingOut
                    ? 'text-[#38BDF8]'
                    : 'text-[#ECEFF4]'
              }`}
            >
              -{formatTimeMs(remainingMs, true)}
            </div>
          </div>

          <div className="h-9 w-px bg-white/8" />

          <div className="font-mono-num text-[11px] space-y-0.5 min-w-[76px]">
            <div className="flex justify-between gap-2">
              <span className="text-[#737C8A]">已播</span>
              <span className="text-[#ECEFF4]">{formatTimeMs(positionMs, true)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#737C8A]">{hasTrim ? '出點' : '總長'}</span>
              <span className="text-[#A0A8B4]">{formatTimeMs(effectiveEndMs, true)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Focused 3-Button Live Transport Bar (Play/Pause, Fade-Out Pause, Restart) */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          {/* Primary Play / Pause */}
          <button
            type="button"
            disabled={!track}
            onClick={onTogglePlayPause}
            title="即時播放／暫停（空白鍵 Space，方向鍵 ←/→ 可快退快進）"
            className={`h-9 px-4 rounded-[8px] font-medium text-[13px] flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-35 ${
              isPlaying
                ? 'bg-[#38BDF8] hover:bg-[#52C7FA] text-[#0B1116]'
                : 'bg-[#ECEFF4] hover:bg-white text-[#111316]'
            }`}
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" strokeWidth={1.8} />
            ) : (
              <Play className="w-4 h-4 fill-current" strokeWidth={1.8} />
            )}
            <span>{isPlaying ? '暫停' : '播放'}</span>
            <span className="px-1.5 py-0.5 rounded bg-black/15 font-mono-num text-[10px]">
              Space
            </span>
          </button>

          {/* Smooth Fade-Out & Pause */}
          <button
            type="button"
            disabled={!track || !isPlaying}
            onClick={onFadeOutPause}
            title={`平順淡出 ${(settings.fadeOutPauseMs / 1000).toFixed(1)} 秒後暫停（Shift+Space）`}
            className={`h-9 px-3 rounded-[8px] border text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 ${
              isFadingOut
                ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#ECEFF4]'
                : 'bg-[#20242B] border-white/10 hover:bg-[#282D36] text-[#ECEFF4]'
            }`}
          >
            <TrendingDown className="w-4 h-4 text-[#38BDF8]" strokeWidth={1.6} />
            <span>
              {isFadingOut ? `淡出中 ${Math.round(fadeGain * 100)}%` : '淡出暫停'}
            </span>
            <span className="pp-keycap">Shift+Space</span>
          </button>

          {/* Restart to In Point / 00:00 (Digit0 shortcut) */}
          <button
            type="button"
            disabled={!track}
            onClick={onRestartTrack}
            title="回到開頭或入點位置（主鍵盤上方數字鍵 0）"
            className="h-9 px-3 rounded-[8px] bg-[#20242B] border border-white/10 hover:bg-[#282D36] text-[#ECEFF4] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#A0A8B4]" strokeWidth={1.6} />
            <span>回到開頭</span>
            <span className="pp-keycap">0</span>
          </button>
        </div>

        {/* Right Quick Controls: Project LUFS Alignment & Current Track End Action */}
        <div className="flex items-center gap-2">
          {project && (
            <button
              type="button"
              onClick={onToggleProjectLufs}
              title={`切換專案 LUFS 自動響度對齊（目標 ${targetLufs.toFixed(1)} LUFS；可於設定自由調整）`}
              className={`h-8 px-2.5 rounded-[8px] border text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                project.lufsEnabled
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8]/45 text-[#ECEFF4]'
                  : 'bg-[#20242B] border-white/10 text-[#737C8A]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.6} />
              <span>LUFS 對齊</span>
              <span className="font-mono-num text-[11px] text-[#38BDF8]">
                {project.lufsEnabled ? `${targetLufs.toFixed(1)}` : '關'}
              </span>
            </button>
          )}

          {track && endMeta && (
            <button
              type="button"
              onClick={onCycleTrackEndAction}
              title={`目前曲目結束行為：${endMeta.label}（點擊切換）`}
              className={`h-8 px-2.5 rounded-[8px] border text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                track.endAction === 'autoContinue'
                  ? 'bg-[#4CC38A]/15 border-[#4CC38A]/45 text-[#ECEFF4]'
                  : track.endAction === 'loop'
                    ? 'bg-[#E5B53B]/15 border-[#E5B53B]/45 text-[#FDE047]'
                    : 'bg-[#20242B] border-white/12 text-[#ECEFF4]'
              }`}
            >
              {track.endAction === 'loop' ? (
                <Repeat className="w-3.5 h-3.5 text-[#E5B53B]" strokeWidth={1.6} />
              ) : track.endAction === 'autoContinue' ? (
                <SkipForward className="w-3.5 h-3.5 text-[#4CC38A]" strokeWidth={1.6} />
              ) : (
                <Pause className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.6} />
              )}
              <span>{endMeta.short}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
