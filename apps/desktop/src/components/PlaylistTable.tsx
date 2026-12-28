import { useEffect, useRef, useState } from 'react';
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

interface ActivePointerDrag {
  fromIndex: number;
  insertIndex: number;
  pointerX: number;
  pointerY: number;
  trackName: string;
  cueNumber: string;
}

interface PendingDragSession {
  fromIndex: number;
  startX: number;
  startY: number;
  thresholdPx: number;
  trackName: string;
  cueNumber: string;
  trackCount: number;
  active: boolean;
  insertIndex: number;
  lastClientX: number;
  lastClientY: number;
}

const ROW_GRID_CLASS =
  'grid grid-cols-[56px_minmax(160px,1fr)_56px_112px_60px_104px_84px] items-center gap-1.5';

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
  const [activeDrag, setActiveDrag] = useState<ActivePointerDrag | null>(null);
  const [editingMemoId, setEditingMemoId] = useState<string | null>(null);
  const [memoDraft, setMemoDraft] = useState('');

  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingDragRef = useRef<PendingDragSession | null>(null);
  const suppressNextClickRef = useRef(false);
  const memoCancelledRef = useRef(false);
  const autoScrollRafRef = useRef<number | null>(null);
  const onReorderRef = useRef(onReorderTrack);
  onReorderRef.current = onReorderTrack;

  // Reset search filter when switching projects so tracks in the new project are immediately visible.
  useEffect(() => {
    setFilterQuery('');
    setEditingMemoId(null);
  }, [project?.id]);

  // Keep keyboard-selected or auto-advanced track visible inside the scrollable playlist viewport.
  useEffect(() => {
    if (viewedTrackIndex === null || activeDrag !== null) return;
    const container = listScrollRef.current;
    if (!container) return;
    const row = container.querySelector<HTMLElement>(
      `[data-track-row-idx="${viewedTrackIndex}"]`,
    );
    row?.scrollIntoView({ block: 'nearest' });
  }, [viewedTrackIndex, activeDrag]);

  const computeInsertIndex = (clientY: number, trackCount: number): number => {
    const container = listScrollRef.current;
    if (!container) return 0;
    const rows = container.querySelectorAll<HTMLElement>('[data-track-row-idx]');
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i].getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        const rowIdx = Number(rows[i].dataset.trackRowIdx);
        return Number.isFinite(rowIdx) ? rowIdx : i;
      }
    }
    return trackCount;
  };

  // Global Pointer Events drag-and-drop reorder engine (immune to WebView2/WKWebView native file-drop cursor interception).
  useEffect(() => {
    const stopAutoScroll = () => {
      if (autoScrollRafRef.current !== null) {
        cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = null;
      }
    };

    const finishSession = (commit: boolean) => {
      const session = pendingDragRef.current;
      pendingDragRef.current = null;
      stopAutoScroll();
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      if (session && session.active) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 60);

        if (commit) {
          const from = session.fromIndex;
          const ins = session.insertIndex;
          const toIndex = from < ins ? ins - 1 : ins;
          if (toIndex !== from && toIndex >= 0 && toIndex < session.trackCount) {
            onReorderRef.current(from, toIndex);
          }
        }
      }
      setActiveDrag(null);
    };

    const runAutoScrollStep = () => {
      const session = pendingDragRef.current;
      const container = listScrollRef.current;
      if (!session || !session.active || !container) {
        autoScrollRafRef.current = null;
        return;
      }
      const rect = container.getBoundingClientRect();
      const edgeZone = 44;
      let delta = 0;
      if (session.lastClientY < rect.top + edgeZone) {
        const ratio = 1 - Math.max(0, session.lastClientY - rect.top) / edgeZone;
        delta = -Math.ceil(4 + ratio * 12);
      } else if (session.lastClientY > rect.bottom - edgeZone) {
        const ratio = 1 - Math.max(0, rect.bottom - session.lastClientY) / edgeZone;
        delta = Math.ceil(4 + ratio * 12);
      }

      if (delta !== 0) {
        const prevTop = container.scrollTop;
        container.scrollTop += delta;
        if (container.scrollTop !== prevTop) {
          const nextInsert = computeInsertIndex(session.lastClientY, session.trackCount);
          if (nextInsert !== session.insertIndex) {
            session.insertIndex = nextInsert;
            setActiveDrag({
              fromIndex: session.fromIndex,
              insertIndex: nextInsert,
              pointerX: session.lastClientX,
              pointerY: session.lastClientY,
              trackName: session.trackName,
              cueNumber: session.cueNumber,
            });
          }
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(runAutoScrollStep);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const session = pendingDragRef.current;
      if (!session) return;

      session.lastClientX = e.clientX;
      session.lastClientY = e.clientY;

      if (!session.active) {
        const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
        if (dist < session.thresholdPx) return;
        session.active = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
        if (autoScrollRafRef.current === null) {
          autoScrollRafRef.current = requestAnimationFrame(runAutoScrollStep);
        }
      }

      const nextInsert = computeInsertIndex(e.clientY, session.trackCount);
      session.insertIndex = nextInsert;
      setActiveDrag({
        fromIndex: session.fromIndex,
        insertIndex: nextInsert,
        pointerX: e.clientX,
        pointerY: e.clientY,
        trackName: session.trackName,
        cueNumber: session.cueNumber,
      });
    };

    const handlePointerUp = () => {
      if (pendingDragRef.current) {
        finishSession(true);
      }
    };

    const handlePointerCancel = () => {
      if (pendingDragRef.current) {
        finishSession(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pendingDragRef.current?.active) {
        e.preventDefault();
        finishSession(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('blur', handlePointerCancel);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      stopAutoScroll();
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('blur', handlePointerCancel);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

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
  const canDragReorder = !q && !editingMemoId && project.tracks.length > 1;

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
    if (memoCancelledRef.current) {
      memoCancelledRef.current = false;
      setEditingMemoId(null);
      return;
    }
    onUpdateTrackMemo(trackId, memoDraft.trim());
    setEditingMemoId(null);
  };

  const handleRowPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    track: TrackItem,
    idx: number,
  ) => {
    if (!canDragReorder || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('button, input, textarea, select, a, [data-no-drag="true"]')
    ) {
      return;
    }
    const isHandle = !!target?.closest('[data-drag-handle="true"]');
    pendingDragRef.current = {
      fromIndex: idx,
      startX: e.clientX,
      startY: e.clientY,
      thresholdPx: isHandle ? 4 : 6,
      trackName: track.displayName,
      cueNumber: String(idx + 1).padStart(2, '0'),
      trackCount: project.tracks.length,
      active: false,
      insertIndex: idx,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
    };
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#121418] select-none">
      {/* Playlist Header & Batch Controls */}
      <div className="px-4 py-2 border-b border-white/8 bg-[#14171C] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[14px] font-medium text-[#ECEFF4] shrink-0 whitespace-nowrap">
            播放歌單
          </span>
          <span className="font-mono-num text-[12px] text-[#8E97A4] truncate">
            {project.tracks.length} 曲 · 單擊預覽 · 雙擊播放 · 按住拖曳排序
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* One-click Batch Render All Tracks to WAV */}
          <button
            type="button"
            disabled={project.tracks.length === 0 || isBatchRunning}
            onClick={onBatchRenderAll}
            title="將清單內所有尚未算圖或有新調整的曲目，依設定批次算圖為無損 24-bit WAV（於背景執行不影響操作）"
            className={`h-8 px-2.5 rounded-[7px] border text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-45 ${
              isBatchRunning
                ? 'bg-[#4CC38A]/18 border-[#4CC38A]/50 text-[#4CC38A]'
                : 'bg-[#20242B] border-white/12 hover:bg-[#2A303A] text-[#ECEFF4]'
            }`}
          >
            <FileAudio className="w-3.5 h-3.5 text-[#4CC38A] shrink-0" strokeWidth={1.7} />
            <span className="font-mono-num">
              {isBatchRunning && batchRenderProgress
                ? `算圖中 ${batchRenderProgress.current}/${batchRenderProgress.total}`
                : '全部算圖 WAV'}
            </span>
          </button>

          {/* Batch end-action presets */}
          <div className="flex items-center gap-0.5 bg-[#0D0F12] border border-white/8 rounded-[7px] p-0.5 text-[12px] shrink-0">
            <button
              type="button"
              onClick={() => onApplyEndActionAll('pauseAndCueNext')}
              title="全部曲目設為：播完自動跳下一首並暫停待命"
              className="h-7 px-2 rounded-[5px] text-[#A0A8B4] hover:text-[#ECEFF4] hover:bg-[#20242B] transition-colors whitespace-nowrap cursor-pointer"
            >
              全部播完暫停
            </button>
            <button
              type="button"
              onClick={() => onApplyEndActionAll('autoContinue')}
              title="全部曲目設為：播完自動跳下一首並接續播放（BGM 模式）"
              className="h-7 px-2 rounded-[5px] text-[#A0A8B4] hover:text-[#ECEFF4] hover:bg-[#20242B] transition-colors whitespace-nowrap cursor-pointer"
            >
              全部自動續播
            </button>
          </div>

          {/* Search box */}
          <div className="relative flex items-center shrink-0">
            <Search
              className="w-3.5 h-3.5 text-[#737C8A] absolute left-2.5 pointer-events-none"
              strokeWidth={1.7}
            />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="篩選曲名或備註"
              className="h-8 w-36 xl:w-44 pl-8 pr-2.5 rounded-[7px] bg-[#0D0F12] border border-white/10 focus:border-[#38BDF8] text-[12px] text-[#ECEFF4] placeholder:text-[#737C8A] outline-none"
            />
          </div>
        </div>
      </div>

      {/* Horizontally protected table viewport so zooming to 125%–135% never crushes or clips buttons */}
      <div className="flex-1 min-h-0 overflow-x-auto flex flex-col">
        <div className="min-w-[680px] flex-1 min-h-0 flex flex-col">
          {/* Column Headers */}
          <div
            className={`px-3 h-8 shrink-0 border-b border-white/6 bg-[#14171C]/60 ${ROW_GRID_CLASS} text-[12px] text-[#8E97A4] whitespace-nowrap`}
          >
            <span>序號</span>
            <span>曲目與現場備註</span>
            <span className="text-right">長度</span>
            <span className="text-right">LUFS / 補償</span>
            <span className="text-center">包絡線</span>
            <span className="text-center">播完動作</span>
            <span className="text-right">操作</span>
          </div>

          {/* Scrollable Track Rows */}
          <div
            ref={listScrollRef}
            className="flex-1 overflow-y-auto divide-y divide-white/[0.04] relative"
          >
            {indexedTracks.length === 0 ? (
              <div className="py-12 text-center text-[14px] text-[#737C8A]">
                {project.tracks.length === 0
                  ? '此資料夾內未找到支援的音檔（WAV / FLAC / MP3 / M4A / AAC / OGG / AIFF）'
                  : '沒有符合篩選條件的曲目'}
              </div>
            ) : (
              indexedTracks.map(({ track, idx }, visiblePos) => {
                const isPlayingSlot = playingTrackIndex === idx;
                const isPreviewSlot = viewedTrackIndex === idx && !isPlayingSlot;
                const isPlayingThis = isPlayingSlot && playbackState === 'playing';
                const isMissing = missingSet.has(track.id);
                const isAnalyzing = analyzingSet.has(track.id);
                const hasTrim = !!(track.inPointMs || track.outPointMs);

                const isDraggedOrigin = activeDrag?.fromIndex === idx;
                const showTopDropLine =
                  activeDrag !== null &&
                  activeDrag.insertIndex === idx &&
                  activeDrag.fromIndex !== idx &&
                  activeDrag.fromIndex !== idx - 1;
                const isLastRow = visiblePos === indexedTracks.length - 1;
                const showBottomDropLine =
                  isLastRow &&
                  activeDrag !== null &&
                  activeDrag.insertIndex === project.tracks.length &&
                  activeDrag.fromIndex !== project.tracks.length - 1;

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
                    data-track-row-idx={idx}
                    onPointerDown={(e) => handleRowPointerDown(e, track, idx)}
                    onClick={() => {
                      if (suppressNextClickRef.current) return;
                      onPreviewTrack(idx);
                    }}
                    onDoubleClick={() => {
                      if (suppressNextClickRef.current) return;
                      if (!isMissing) onPlayTrack(idx);
                    }}
                    className={`relative px-3 min-h-[48px] py-1.5 ${ROW_GRID_CLASS} transition-colors ${
                      activeDrag ? 'cursor-grabbing' : 'cursor-pointer'
                    } ${
                      isDraggedOrigin
                        ? 'opacity-40 bg-[#1B1F27]'
                        : isPlayingSlot
                          ? 'bg-[#20242B] shadow-[inset_3px_0_0_#38BDF8]'
                          : isPreviewSlot
                            ? 'bg-[#1D1A14] shadow-[inset_3px_0_0_#E5B53B]'
                            : 'hover:bg-[#171A1F]'
                    }`}
                  >
                    {/* Zero-shift cyan drop insertion indicator (top) */}
                    {showTopDropLine && (
                      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center">
                        <span className="w-2 h-2 rounded-full bg-[#38BDF8] -ml-0.5 shrink-0" />
                        <span className="h-[2px] flex-1 bg-[#38BDF8]" />
                      </div>
                    )}

                    {/* Zero-shift cyan drop insertion indicator (bottom of list) */}
                    {showBottomDropLine && (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-center">
                        <span className="w-2 h-2 rounded-full bg-[#38BDF8] -ml-0.5 shrink-0" />
                        <span className="h-[2px] flex-1 bg-[#38BDF8]" />
                      </div>
                    )}

                    {/* Grip + Cue Number */}
                    <div
                      data-drag-handle="true"
                      title={
                        canDragReorder
                          ? '按住上下拖曳重新排序'
                          : q
                            ? '清除篩選條件後可拖曳排序'
                            : undefined
                      }
                      className={`flex items-center gap-1 ${
                        canDragReorder
                          ? activeDrag
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                          : ''
                      }`}
                    >
                      <GripVertical
                        className={`w-4 h-4 shrink-0 ${
                          canDragReorder
                            ? 'text-[#687282] hover:text-[#ECEFF4]'
                            : 'text-white/10'
                        }`}
                        strokeWidth={1.6}
                      />
                      {isPlayingThis ? (
                        <Play className="w-3.5 h-3.5 text-[#38BDF8] fill-[#38BDF8] shrink-0" />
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
                      <div className="flex items-center gap-1.5 min-w-0">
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
                          <span className="px-1.5 py-0.5 rounded bg-[#E5B53B]/15 border border-[#E5B53B]/35 text-[11px] text-[#FDE047] shrink-0 whitespace-nowrap">
                            預覽
                          </span>
                        )}

                        {hasTrim && (
                          <span className="px-1.5 py-0.5 rounded bg-[#38BDF8]/10 border border-[#38BDF8]/25 text-[11px] text-[#38BDF8] shrink-0 whitespace-nowrap">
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
                            className="px-1.5 py-0.5 rounded bg-[#4CC38A]/12 border border-[#4CC38A]/35 text-[11px] text-[#4CC38A] hover:bg-[#4CC38A]/25 flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
                          >
                            <span>已算圖</span>
                            <RotateCcw className="w-3 h-3 shrink-0" strokeWidth={1.8} />
                          </button>
                        )}

                        {isMissing && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRelocateMissingTrack(track.id);
                            }}
                            className="px-2 py-0.5 rounded bg-[#E5484D]/15 border border-[#E5484D]/45 text-[11px] text-[#FCA5A5] hover:bg-[#E5484D]/25 flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
                          >
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                            <span>遺失 · 重定位</span>
                            <FolderSearch className="w-3 h-3 shrink-0" strokeWidth={1.7} />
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
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              memoCancelledRef.current = false;
                              commitMemo(track.id);
                            }
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              memoCancelledRef.current = true;
                              setEditingMemoId(null);
                            }
                          }}
                          placeholder="輸入現場備註（Enter 儲存，Esc 取消）"
                          className="mt-1 w-full max-w-[320px] h-6 px-2 rounded bg-[#0D0F12] border border-[#38BDF8] text-[12px] text-[#ECEFF4] outline-none"
                        />
                      ) : (
                        <div
                          data-no-drag="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            memoCancelledRef.current = false;
                            setEditingMemoId(track.id);
                            setMemoDraft(track.memo);
                          }}
                          title="點擊編輯現場備註（不修改原始檔名）"
                          className="inline-block text-[12px] text-[#737C8A] hover:text-[#A0A8B4] truncate max-w-full cursor-text"
                        >
                          {track.memo || '點此新增備註…'}
                        </div>
                      )}
                    </div>

                    {/* Duration */}
                    <div className="font-mono-num text-[12px] text-[#A0A8B4] text-right whitespace-nowrap">
                      {track.analysis ? formatTimeMs(track.analysis.durationMs) : '--:--'}
                    </div>

                    {/* LUFS & Auto-Trim */}
                    <div className="flex items-center justify-end">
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
                          className={`px-2 py-1 rounded-[6px] border font-mono-num text-[12px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                        <span className="font-mono-num text-[12px] text-[#737C8A] whitespace-nowrap">
                          {isAnalyzing ? '分析中' : '--'}
                        </span>
                      )}
                    </div>

                    {/* Envelope badge */}
                    <div className="text-center font-mono-num text-[12px] whitespace-nowrap">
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
                        className={`h-7 px-2 rounded-[6px] border text-[12px] flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          track.endAction === 'autoContinue'
                            ? 'bg-[#4CC38A]/12 border-[#4CC38A]/35 text-[#4CC38A]'
                            : track.endAction === 'loop'
                              ? 'bg-[#E5B53B]/12 border-[#E5B53B]/35 text-[#FDE047]'
                              : 'bg-[#171A1F] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4]'
                        }`}
                      >
                        {track.endAction === 'loop' ? (
                          <>
                            <Repeat className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                            <span>單曲循環</span>
                          </>
                        ) : track.endAction === 'autoContinue' ? (
                          <>
                            <SkipForward className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                            <span>自動續播</span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                            <span>播完暫停</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Row Reorder / Remove Actions */}
                    <div
                      className="flex items-center justify-end gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={idx === 0 || !!q}
                        onClick={() => onReorderTrack(idx, idx - 1)}
                        title="上移順序"
                        className="p-1 rounded text-[#8E97A4] hover:text-[#ECEFF4] hover:bg-white/6 disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === project.tracks.length - 1 || !!q}
                        onClick={() => onReorderTrack(idx, idx + 1)}
                        title="下移順序"
                        className="p-1 rounded text-[#8E97A4] hover:text-[#ECEFF4] hover:bg-white/6 disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveTrack(track.id)}
                        title="從播放清單移除（絕不刪除磁碟原始音檔）"
                        className="p-1 rounded text-[#8E97A4] hover:text-[#E5484D] hover:bg-white/6 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Crisp floating drag pill following pointer during reorder */}
      {activeDrag && (
        <div
          className="fixed pointer-events-none z-50 px-3 py-1.5 rounded-[8px] bg-[#171A1F]/95 border border-[#38BDF8]/65 shadow-xl flex items-center gap-2 max-w-[320px]"
          style={{
            left: `${Math.min(window.innerWidth - 220, activeDrag.pointerX + 14)}px`,
            top: `${Math.max(8, activeDrag.pointerY - 18)}px`,
          }}
        >
          <GripVertical className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" strokeWidth={1.8} />
          <span className="font-mono-num text-[12px] text-[#38BDF8] font-medium shrink-0">
            {activeDrag.cueNumber}
          </span>
          <span className="text-[13px] text-[#ECEFF4] truncate">{activeDrag.trackName}</span>
        </div>
      )}
    </section>
  );
}
