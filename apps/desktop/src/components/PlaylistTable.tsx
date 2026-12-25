import { useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  FileAudio,
  FolderSearch,
  GripVertical,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Search,
  SkipForward,
  Trash2,
} from 'lucide-react';
import {
  computeTrackLufsTrim,
  formatSignedDb,
  formatTimeMs,
} from '../lib/audioMath';
import type {
  AppSettings,
  BatchRenderProgressPayload,
  EndAction,
  FolderDiff,
  PlaybackState,
  ProjectFile,
  TrackItem,
} from '../lib/types';

interface PlaylistTableProps {
  project: ProjectFile | null;
  playingTrackIndex: number | null;
  viewedTrackIndex: number | null;
  playbackState: PlaybackState;
  folderDiff: FolderDiff | null;
  analyzingTrackIds: string[];
  batchRenderProgress: BatchRenderProgressPayload | null;
  settings: AppSettings;
  onPreviewTrack: (index: number) => void;
  onPlayTrack: (index: number) => void;
  onReorderTrack: (fromIndex: number, toIndex: number) => void;
  onCycleEndAction: (track: TrackItem) => void;
  onApplyEndActionAll: (action: EndAction) => void;
  onBatchRenderAll: () => void;
  onToggleTrackLufs: (track: TrackItem) => void;
  onUpdateTrackMemo: (trackId: string, memo: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onRelocateMissingTrack: (trackId: string) => void;
  onRestoreOriginalTrack: (trackId: string) => void;
}

export function PlaylistTable({
  project,
  playingTrackIndex,
  viewedTrackIndex,
  playbackState,
  folderDiff,
  analyzingTrackIds,
  batchRenderProgress,
  settings,
  onPreviewTrack,
  onPlayTrack,
  onReorderTrack,
  onCycleEndAction,
  onApplyEndActionAll,
  onBatchRenderAll,
  onToggleTrackLufs,
  onUpdateTrackMemo,
  onRemoveTrack,
  onRelocateMissingTrack,
  onRestoreOriginalTrack,
}: PlaylistTableProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [editingMemoId, setEditingMemoId] = useState<string | null>(null);
  const [memoDraft, setMemoDraft] = useState('');

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#121418] text-[14px] text-[#737C8A]">
        請從左側建立或開啟一個演出專案（.pp）
      </div>
    );
  }

  const missingSet = new Set(folderDiff?.missingTrackIds ?? []);
  const analyzingSet = new Set(analyzingTrackIds);
  const targetLufs = project.targetLufs ?? settings.defaultTargetLufs;
  const q = filterQuery.trim().toLowerCase();
  const isBatchRunning = !!batchRenderProgress?.running;

  const indexedTracks = project.tracks
    .map((track, idx) => ({ track, idx }))
    .filter(
      ({ track }) =>
        !q ||
        track.displayName.toLowerCase().includes(q) ||
        track.memo.toLowerCase().includes(q) ||
        track.relPath.toLowerCase().includes(q),
    );

  const commitMemo = (trackId: string) => {
    onUpdateTrackMemo(trackId, memoDraft.trim());
    setEditingMemoId(null);
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#121418] select-none">
      {/* Playlist Header & Batch Controls */}
      <div className="px-4 py-2.5 border-b border-white/8 bg-[#14171C] flex items-center justify-between gap-2.5 flex-wrap">
        <div className="flex items-center gap-2.5">
          <span className="text-[14px] font-medium text-[#ECEFF4]">播放歌單</span>
          <span className="font-mono-num text-[12px] text-[#8E97A4]">
            {project.tracks.length} 曲 · 單擊預覽 · 雙擊播放 · 拖曳排序
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* One-click Batch Render All Tracks to WAV */}
          <button
            type="button"
            disabled={project.tracks.length === 0 || isBatchRunning}
            onClick={onBatchRenderAll}
            title="將清單內所有尚未算圖或有新調整的曲目，依設定批次算圖為無損 24-bit WAV（於背景執行不影響操作）"
            className={`h-8 px-3 rounded-[7px] border text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 ${
              isBatchRunning
                ? 'bg-[#4CC38A]/18 border-[#4CC38A]/50 text-[#4CC38A]'
                : 'bg-[#20242B] border-white/12 hover:bg-[#2A303A] text-[#ECEFF4]'
            }`}
          >
            <FileAudio className="w-3.5 h-3.5 text-[#4CC38A]" strokeWidth={1.7} />
            <span className="font-mono-num">
              {isBatchRunning && batchRenderProgress
                ? `算圖中 ${batchRenderProgress.current}/${batchRenderProgress.total}`
                : '全部算圖 WAV'}
            </span>
          </button>

          {/* Batch end-action presets */}
          <div className="flex items-center gap-1 bg-[#0D0F12] border border-white/8 rounded-[7px] p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => onApplyEndActionAll('pauseAndCueNext')}
              title="全部曲目設為：播完自動跳下一首並暫停待命"
              className="h-7 px-2.5 rounded-[5px] text-[#A0A8B4] hover:text-[#ECEFF4] hover:bg-[#20242B] transition-colors cursor-pointer"
            >
              全部播完暫停
            </button>
            <button
              type="button"
              onClick={() => onApplyEndActionAll('autoContinue')}
              title="全部曲目設為：播完自動跳下一首並接續播放（BGM 模式）"
              className="h-7 px-2.5 rounded-[5px] text-[#A0A8B4] hover:text-[#ECEFF4] hover:bg-[#20242B] transition-colors cursor-pointer"
            >
              全部自動續播
            </button>
          </div>

          {/* Search box */}
          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 text-[#737C8A] absolute left-2.5 pointer-events-none"
              strokeWidth={1.7}
            />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="篩選曲名或備註"
              className="h-8 w-44 pl-8 pr-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 focus:border-[#38BDF8] text-[13px] text-[#ECEFF4] placeholder:text-[#737C8A] outline-none"
            />
          </div>
        </div>
      </div>

      {/* Column Headers */}
      <div className="px-4 h-9 shrink-0 border-b border-white/6 bg-[#14171C]/60 grid grid-cols-[64px_minmax(180px,1fr)_68px_132px_70px_124px_92px] items-center gap-2 text-[12px] text-[#8E97A4]">
        <span>序號</span>
        <span>曲目與現場備註</span>
        <span className="text-right">長度</span>
        <span className="text-right">LUFS / 補償</span>
        <span className="text-center">包絡線</span>
        <span className="text-center">播完動作</span>
        <span className="text-right">操作</span>
      </div>

      {/* Scrollable Track Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
        {indexedTracks.length === 0 ? (
          <div className="py-12 text-center text-[14px] text-[#737C8A]">
            {project.tracks.length === 0
              ? '此資料夾內未找到支援的音檔（WAV / FLAC / MP3 / M4A / AAC / OGG / AIFF）'
              : '沒有符合篩選條件的曲目'}
          </div>
        ) : (
          indexedTracks.map(({ track, idx }) => {
            const isPlayingSlot = playingTrackIndex === idx;
            const isPreviewSlot = viewedTrackIndex === idx && !isPlayingSlot;
            const isPlayingThis = isPlayingSlot && playbackState === 'playing';
            const isMissing = missingSet.has(track.id);
            const isAnalyzing = analyzingSet.has(track.id);
            const isDragTarget = dragOverIdx === idx && dragFromIdx !== null && dragFromIdx !== idx;
            const hasTrim = !!(track.inPointMs || track.outPointMs);

            const lufs = computeTrackLufsTrim(
              track.analysis,
              project.lufsEnabled,
              track.lufsEnabled,
              targetLufs,
              settings.truePeakCeilingDbtp,
              settings.protectionMode,
            );

            return (
              <div
                key={track.id}
                draggable={!q}
                onDragStart={() => setDragFromIdx(idx)}
                onDragOver={(e) => {
                  if (q) return;
                  e.preventDefault();
                  setDragOverIdx(idx);
                }}
                onDragLeave={() => {
                  if (dragOverIdx === idx) setDragOverIdx(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragFromIdx !== null && dragFromIdx !== idx) {
                    onReorderTrack(dragFromIdx, idx);
                  }
                  setDragFromIdx(null);
                  setDragOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragFromIdx(null);
                  setDragOverIdx(null);
                }}
                onClick={() => {
                  onPreviewTrack(idx);
                }}
                onDoubleClick={() => {
                  if (!isMissing) onPlayTrack(idx);
                }}
                className={`px-4 min-h-[50px] py-2 grid grid-cols-[64px_minmax(180px,1fr)_68px_132px_70px_124px_92px] items-center gap-2 transition-colors cursor-pointer ${
                  isDragTarget ? 'border-t-2 border-t-[#38BDF8]' : ''
                } ${
                  isPlayingSlot
                    ? 'bg-[#20242B] shadow-[inset_3px_0_0_#38BDF8]'
                    : isPreviewSlot
                      ? 'bg-[#1D1A14] shadow-[inset_3px_0_0_#E5B53B]'
                      : 'hover:bg-[#171A1F]'
                }`}
              >
                {/* Grip + Cue Number */}
                <div className="flex items-center gap-1.5">
                  <GripVertical
                    className={`w-4 h-4 shrink-0 ${
                      q ? 'text-white/10' : 'text-[#5A6270] cursor-grab'
                    }`}
                    strokeWidth={1.6}
                  />
                  {isPlayingThis ? (
                    <Play className="w-4 h-4 text-[#38BDF8] fill-[#38BDF8] shrink-0" />
                  ) : (
                    <span
                      className={`font-mono-num text-[13px] w-6 ${
                        isPlayingSlot
                          ? 'text-[#38BDF8] font-medium'
                          : isPreviewSlot
                            ? 'text-[#E5B53B] font-medium'
                            : 'text-[#8E97A4]'
                      }`}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  )}
                </div>

                {/* Track Title + Memo + Badges */}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-[14px] truncate ${
                        isMissing
                          ? 'text-[#FCA5A5] line-through'
                          : isPlayingSlot
                            ? 'text-[#ECEFF4] font-medium'
                            : 'text-[#ECEFF4]/90'
                      }`}
                      title={track.relPath}
                    >
                      {track.displayName}
                    </span>

                    {isPreviewSlot && (
                      <span className="px-1.5 py-0.5 rounded bg-[#E5B53B]/15 border border-[#E5B53B]/35 text-[11px] text-[#FDE047] shrink-0">
                        預覽
                      </span>
                    )}

                    {hasTrim && (
                      <span className="px-1.5 py-0.5 rounded bg-[#38BDF8]/10 border border-[#38BDF8]/25 text-[11px] text-[#38BDF8] shrink-0">
                        裁切
                      </span>
                    )}

                    {track.renderedFromRelPath && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRestoreOriginalTrack(track.id);
                        }}
                        title={`此為算圖新檔（已自動隱藏原檔 ${track.renderedFromRelPath}）。點擊還原回原始音檔`}
                        className="px-1.5 py-0.5 rounded bg-[#4CC38A]/12 border border-[#4CC38A]/35 text-[11px] text-[#4CC38A] hover:bg-[#4CC38A]/25 flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>已算圖</span>
                        <RotateCcw className="w-3 h-3" strokeWidth={1.8} />
                      </button>
                    )}

                    {isMissing && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRelocateMissingTrack(track.id);
                        }}
                        className="px-2 py-0.5 rounded bg-[#E5484D]/15 border border-[#E5484D]/45 text-[11px] text-[#FCA5A5] hover:bg-[#E5484D]/25 flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.7} />
                        <span>遺失 · 重定位</span>
                        <FolderSearch className="w-3 h-3" strokeWidth={1.7} />
                      </button>
                    )}
                  </div>

                  {/* Inline Memo */}
                  {editingMemoId === track.id ? (
                    <input
                      type="text"
                      autoFocus
                      value={memoDraft}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setMemoDraft(e.target.value)}
                      onBlur={() => commitMemo(track.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitMemo(track.id);
                        if (e.key === 'Escape') setEditingMemoId(null);
                      }}
                      placeholder="輸入現場備註（Enter 儲存）"
                      className="mt-1 w-full max-w-[340px] h-6 px-2 rounded bg-[#0D0F12] border border-[#38BDF8] text-[12px] text-[#ECEFF4] outline-none"
                    />
                  ) : (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingMemoId(track.id);
                        setMemoDraft(track.memo);
                      }}
                      title="點擊編輯現場備註（不修改原始檔名）"
                      className="text-[12px] text-[#737C8A] hover:text-[#A0A8B4] truncate max-w-[380px]"
                    >
                      {track.memo || '點此新增備註…'}
                    </div>
                  )}
                </div>

                {/* Duration */}
                <div className="font-mono-num text-[13px] text-[#A0A8B4] text-right">
                  {track.analysis ? formatTimeMs(track.analysis.durationMs) : '--:--'}
                </div>

                {/* LUFS & Auto-Trim */}
                <div className="flex items-center justify-end gap-1.5">
                  {track.analysis ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleTrackLufs(track);
                      }}
                      title={
                        track.lufsEnabled
                          ? '本曲已啟用 LUFS 對齊（點擊停用）'
                          : '本曲未啟用 LUFS 對齊（點擊啟用）'
                      }
                      className={`px-2 py-1 rounded-[6px] border font-mono-num text-[12px] transition-colors cursor-pointer ${
                        project.lufsEnabled && track.lufsEnabled
                          ? lufs.headroomWarning
                            ? 'bg-[#E5B53B]/10 border-[#E5B53B]/35 text-[#FDE047]'
                            : 'bg-[#0D0F12] border-white/10 text-[#ECEFF4]'
                          : 'bg-transparent border-white/8 text-[#697280] line-through'
                      }`}
                    >
                      {track.analysis.integratedLufs.toFixed(1)}{' '}
                      <span className="text-[#38BDF8]">
                        {project.lufsEnabled && track.lufsEnabled
                          ? `${lufs.appliedDb > 0 ? '+' : ''}${lufs.appliedDb.toFixed(1)}`
                          : ''}
                      </span>
                    </button>
                  ) : (
                    <span className="font-mono-num text-[12px] text-[#737C8A]">
                      {isAnalyzing ? '分析中' : '--'}
                    </span>
                  )}
                </div>

                {/* Envelope badge */}
                <div className="text-center font-mono-num text-[12px]">
                  {track.envelope.nodes.length > 0 ? (
                    <span
                      className={`px-2 py-0.5 rounded-[5px] ${
                        track.envelope.enabled
                          ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                          : 'bg-white/6 text-[#737C8A]'
                      }`}
                    >
                      {track.envelope.nodes.length} 點
                    </span>
                  ) : Math.abs(track.trimDb) > 0.05 ? (
                    <span className="text-[#A0A8B4]">{formatSignedDb(track.trimDb)}</span>
                  ) : (
                    <span className="text-white/15">—</span>
                  )}
                </div>

                {/* One-click End Action toggle */}
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCycleEndAction(track);
                    }}
                    title="點擊切換播完動作：播完跳下首暫停 → 自動接續播放 → 單曲循環"
                    className={`h-7 px-2.5 rounded-[6px] border text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                      track.endAction === 'autoContinue'
                        ? 'bg-[#4CC38A]/12 border-[#4CC38A]/35 text-[#4CC38A]'
                        : track.endAction === 'loop'
                          ? 'bg-[#E5B53B]/12 border-[#E5B53B]/35 text-[#FDE047]'
                          : 'bg-[#171A1F] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4]'
                    }`}
                  >
                    {track.endAction === 'loop' ? (
                      <>
                        <Repeat className="w-3.5 h-3.5" strokeWidth={1.7} />
                        <span>單曲循環</span>
                      </>
                    ) : track.endAction === 'autoContinue' ? (
                      <>
                        <SkipForward className="w-3.5 h-3.5" strokeWidth={1.7} />
                        <span>自動續播</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" strokeWidth={1.7} />
                        <span>播完暫停</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Row Reorder / Remove Actions */}
                <div
                  className="flex items-center justify-end gap-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    disabled={idx === 0 || !!q}
                    onClick={() => onReorderTrack(idx, idx - 1)}
                    title="上移順序"
                    className="p-1.5 rounded text-[#8E97A4] hover:text-[#ECEFF4] hover:bg-white/6 disabled:opacity-25 cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4" strokeWidth={1.7} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === project.tracks.length - 1 || !!q}
                    onClick={() => onReorderTrack(idx, idx + 1)}
                    title="下移順序"
                    className="p-1.5 rounded text-[#8E97A4] hover:text-[#ECEFF4] hover:bg-white/6 disabled:opacity-25 cursor-pointer"
                  >
                    <ArrowDown className="w-4 h-4" strokeWidth={1.7} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveTrack(track.id)}
                    title="從播放清單移除（絕不刪除磁碟原始音檔）"
                    className="p-1.5 rounded text-[#8E97A4] hover:text-[#E5484D] hover:bg-white/6 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
