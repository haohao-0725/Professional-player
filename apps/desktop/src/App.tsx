import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { CreateProjectModal } from './components/CreateProjectModal';
import { MeterRack } from './components/MeterRack';
import { PlaylistTable } from './components/PlaylistTable';
import { ProjectSidebar } from './components/ProjectSidebar';
import { SettingsModal } from './components/SettingsModal';
import { TopOutputBar } from './components/TopOutputBar';
import { TransportDeck } from './components/TransportDeck';
import { WaveformEnvelopeCanvas } from './components/WaveformEnvelopeCanvas';
import { api } from './lib/api';
import { computeTrackLufsTrim } from './lib/audioMath';
import type {
  AnalysisUpdatedPayload,
  AppSettings,
  AppStateSnapshot,
  BatchRenderProgressPayload,
  EndAction,
  EngineTelemetry,
  MeterMode,
  TelemetryEventPayload,
  TestToneMode,
  TrackAutoAdvancedPayload,
  TrackItem,
  VolumeEnvelope,
  WaveformData,
} from './lib/types';
import { useGlobalShortcuts } from './lib/useGlobalShortcuts';

const NEXT_END_ACTION: Record<EndAction, EndAction> = {
  pauseAndCueNext: 'autoContinue',
  autoContinue: 'loop',
  loop: 'pauseAndCueNext',
};

export function App() {
  const [state, setState] = useState<AppStateSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<EngineTelemetry | null>(null);
  const [muted, setMuted] = useState(false);
  const [masterVolumeDb, setMasterVolumeDb] = useState(0);
  const [viewedTrackIndex, setViewedTrackIndex] = useState<number | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [waveforms, setWaveforms] = useState<Record<string, WaveformData>>({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const [batchRenderProgress, setBatchRenderProgress] =
    useState<BatchRenderProgressPayload | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(
    null,
  );

  // Track previous playing track index so auto-advance seamlessly follows when not previewing another track.
  const prevPlayingIdxRef = useRef<number | null>(null);
  const prevProjectIdRef = useRef<string | null>(null);
  const failedWaveformIdsRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setNotice({ kind, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(t);
  }, [notice]);

  const applySnapshot = useCallback((snap: AppStateSnapshot) => {
    const newProjId = snap.activeProject?.id ?? null;
    const newPlayingIdx = snap.activeTrackIndex;
    const trackLen = snap.activeProject?.tracks.length ?? 0;

    setViewedTrackIndex((prevViewed) => {
      if (newProjId !== prevProjectIdRef.current) {
        return newPlayingIdx;
      }
      if (prevViewed === null) {
        return newPlayingIdx;
      }
      if (prevViewed >= trackLen) {
        return newPlayingIdx;
      }
      // If user was viewing the previously playing track and playback advanced (e.g. end of track), follow it.
      if (prevViewed === prevPlayingIdxRef.current && newPlayingIdx !== prevPlayingIdxRef.current) {
        return newPlayingIdx;
      }
      return prevViewed;
    });

    prevProjectIdRef.current = newProjId;
    prevPlayingIdxRef.current = newPlayingIdx;

    setState(snap);
    setTelemetry(snap.telemetry);
    setMuted(snap.muted);
    setMasterVolumeDb(snap.settings.masterVolumeDb);
  }, []);

  // Bootstrap initial state and subscribe to 30Hz native Rust telemetry & state events.
  useEffect(() => {
    let mounted = true;
    api
      .getBootstrapState()
      .then((snap) => {
        if (mounted) applySnapshot(snap);
      })
      .catch((err) => {
        if (mounted) showToast(`初始化失敗：${String(err)}`, 'error');
      });

    const unlistenTelemetry = listen<TelemetryEventPayload>('pp://telemetry', (ev) => {
      if (!mounted) return;
      setTelemetry(ev.payload.telemetry);
      setMuted(ev.payload.muted);
    });

    const unlistenState = listen<AppStateSnapshot>('pp://state-updated', (ev) => {
      if (!mounted) return;
      applySnapshot(ev.payload);
    });

    const unlistenAnalysis = listen<AnalysisUpdatedPayload>('pp://analysis-updated', (ev) => {
      if (!mounted) return;
      setWaveforms((prev) => ({
        ...prev,
        [ev.payload.trackId]: ev.payload.waveform,
      }));
    });

    // When the playing song finishes and moves to the next prepared song, immediately snap the waveform view to it.
    const unlistenAutoAdvance = listen<TrackAutoAdvancedPayload>(
      'pp://track-auto-advanced',
      (ev) => {
        if (!mounted) return;
        setViewedTrackIndex(ev.payload.nextTrackIndex);
      },
    );

    const unlistenBatchRender = listen<BatchRenderProgressPayload>(
      'pp://batch-render-progress',
      (ev) => {
        if (!mounted) return;
        setBatchRenderProgress(ev.payload);
        if (!ev.payload.running) {
          setWaveforms({});
          if (ev.payload.failed > 0) {
            showToast(
              `批次算圖結束：成功 ${ev.payload.succeeded} 首、略過 ${ev.payload.skipped} 首、失敗 ${ev.payload.failed} 首（${ev.payload.lastError ?? ''}）`,
              'error',
            );
          } else {
            showToast(
              `批次算圖完成：已產生 ${ev.payload.succeeded} 首無損 WAV${ev.payload.skipped > 0 ? `（略過 ${ev.payload.skipped} 首已算圖／缺檔）` : ''}`,
            );
          }
        }
      },
    );

    return () => {
      mounted = false;
      unlistenTelemetry.then((f) => f());
      unlistenState.then((f) => f());
      unlistenAnalysis.then((f) => f());
      unlistenAutoAdvance.then((f) => f());
      unlistenBatchRender.then((f) => f());
    };
  }, [applySnapshot, showToast]);

  const activeProject = state?.activeProject ?? null;
  const playingTrackIndex = state?.activeTrackIndex ?? null;
  const effectiveViewedIndex =
    viewedTrackIndex !== null &&
    activeProject &&
    viewedTrackIndex < activeProject.tracks.length
      ? viewedTrackIndex
      : playingTrackIndex;

  const playingTrack: TrackItem | null =
    activeProject && playingTrackIndex !== null
      ? (activeProject.tracks[playingTrackIndex] ?? null)
      : null;
  const viewedTrack: TrackItem | null =
    activeProject && effectiveViewedIndex !== null
      ? (activeProject.tracks[effectiveViewedIndex] ?? null)
      : null;

  const isPreviewingOther =
    effectiveViewedIndex !== null &&
    playingTrackIndex !== null &&
    effectiveViewedIndex !== playingTrackIndex;

  // Ensure the currently viewed track's waveform is fetched when needed without duplicating background analysis
  // or repeatedly requesting missing/unreadable audio files.
  const viewedTrackId = viewedTrack?.id ?? null;
  const isViewedInBackgroundQueue =
    viewedTrackId !== null && (state?.analyzingTrackIds.includes(viewedTrackId) ?? false);
  const hasViewedWaveform = viewedTrackId !== null && !!waveforms[viewedTrackId];

  useEffect(() => {
    if (!viewedTrackId || hasViewedWaveform || isViewedInBackgroundQueue) return;
    if (failedWaveformIdsRef.current.has(viewedTrackId)) return;
    let cancelled = false;
    api
      .getTrackWaveform(viewedTrackId)
      .then((wf) => {
        if (!cancelled) {
          failedWaveformIdsRef.current.delete(viewedTrackId);
          setWaveforms((prev) => ({ ...prev, [viewedTrackId]: wf }));
        }
      })
      .catch(() => {
        failedWaveformIdsRef.current.add(viewedTrackId);
      });
    return () => {
      cancelled = true;
    };
  }, [viewedTrackId, hasViewedWaveform, isViewedInBackgroundQueue]);

  const settings = state?.settings;
  const liveTelemetry = telemetry ?? state?.telemetry;

  // Bulletproof focus-independent PA keyboard shortcuts
  useGlobalShortcuts({
    disabled: showCreateModal || showSettingsModal,
    onTogglePlayPause: () => {
      api.togglePlayPause().catch((e) => showToast(String(e), 'error'));
    },
    onFadeOutPause: () => {
      api.fadeOutPause().catch((e) => showToast(String(e), 'error'));
    },
    onSeekBackward: (fine) => {
      const step = fine
        ? (settings?.fineSeekStepSec ?? 1)
        : (settings?.seekStepSec ?? 5);
      api.seekRelative(-Math.round(step * 1000)).catch(() => {});
    },
    onSeekForward: (fine) => {
      const step = fine
        ? (settings?.fineSeekStepSec ?? 1)
        : (settings?.seekStepSec ?? 5);
      api.seekRelative(Math.round(step * 1000)).catch(() => {});
    },
    onSelectPrev: () => {
      if (!activeProject || activeProject.tracks.length === 0) return;
      const cur = effectiveViewedIndex ?? 0;
      setViewedTrackIndex(Math.max(0, cur - 1));
    },
    onSelectNext: () => {
      if (!activeProject || activeProject.tracks.length === 0) return;
      const cur = effectiveViewedIndex ?? 0;
      setViewedTrackIndex(Math.min(activeProject.tracks.length - 1, cur + 1));
    },
    onLoadSelected: () => {
      if (effectiveViewedIndex === null) return;
      api
        .selectTrack(effectiveViewedIndex, true)
        .then((snap) => {
          setViewedTrackIndex(snap.activeTrackIndex);
          applySnapshot(snap);
        })
        .catch((e) => showToast(String(e), 'error'));
    },
    onRestartTrack: () => {
      api.restartTrack().catch(() => {});
    },
    onToggleMute: () => {
      api
        .toggleMute()
        .then((m) => setMuted(m))
        .catch(() => {});
    },
    onUndoEnvelope: () => {
      if (viewedTrack) {
        api.undoTrackEnvelope(viewedTrack.id).then(applySnapshot).catch(() => {});
      }
    },
    onRedoEnvelope: () => {
      if (viewedTrack) {
        api.redoTrackEnvelope(viewedTrack.id).then(applySnapshot).catch(() => {});
      }
    },
  });

  if (!state || !settings || !liveTelemetry) {
    return (
      <div className="h-dvh w-screen bg-[#111316] flex items-center justify-center text-[13px] text-[#A0A8B4]">
        正在啟動 Professional Player（PP）原生音訊引擎…
      </div>
    );
  }

  const targetLufs = activeProject?.targetLufs ?? settings.defaultTargetLufs;
  const viewedLufsCalc = viewedTrack
    ? computeTrackLufsTrim(
        viewedTrack.analysis,
        activeProject?.lufsEnabled ?? true,
        viewedTrack.lufsEnabled,
        targetLufs,
        settings.truePeakCeilingDbtp,
        settings.protectionMode,
      )
    : { appliedDb: 0, capped: false, headroomWarning: false };

  const handleSelectDevice = (deviceName: string | null, channelPairStart: number) => {
    api
      .selectAudioDevice({
        deviceName,
        channelPairStart,
        preferExclusive: settings.preferExclusiveMode,
        bufferSizeFrames: settings.bufferSizeFrames,
      })
      .then((snap) => {
        applySnapshot(snap);
        showToast(`已切換輸出裝置：${snap.telemetry.streamFormat.deviceName}`);
      })
      .catch((e) => showToast(`切換輸出裝置失敗：${String(e)}`, 'error'));
  };

  const handleSaveSettings = (next: AppSettings) => {
    api
      .updateSettings(next)
      .then((snap) => {
        applySnapshot(snap);
        setShowSettingsModal(false);
        showToast('偏好設定已儲存並即時生效');
      })
      .catch((e) => showToast(`儲存設定失敗：${String(e)}`, 'error'));
  };

  const handleChangeMeterMode = (meterMode: MeterMode) => {
    const next: AppSettings = { ...settings, meterMode };
    api.updateSettings(next).then(applySnapshot).catch(() => {});
  };

  const handleImportProject = async () => {
    const picked = await open({
      multiple: false,
      title: '匯入 .pp 專案檔',
      filters: [{ name: 'Professional Player Project', extensions: ['pp'] }],
    });
    if (typeof picked === 'string' && picked) {
      api
        .importProjectFile(picked)
        .then((snap) => {
          applySnapshot(snap);
          showToast(`已匯入專案：${snap.activeProject?.name ?? ''}`);
        })
        .catch((e) => showToast(`匯入失敗：${String(e)}`, 'error'));
    }
  };

  const handleExportProject = async () => {
    if (!activeProject) return;
    const dest = await save({
      title: '另存匯出專案檔（.pp）',
      defaultPath: `${activeProject.name}.pp`,
      filters: [{ name: 'Professional Player Project', extensions: ['pp'] }],
    });
    if (dest) {
      api
        .exportProjectFile(dest)
        .then(() => showToast('已另存匯出 .pp 專案檔'))
        .catch((e) => showToast(`匯出失敗：${String(e)}`, 'error'));
    }
  };

  const handleRelocateMissing = async (trackId: string) => {
    if (!activeProject) return;
    const picked = await open({
      multiple: false,
      defaultPath: activeProject.musicDir,
      title: '選擇替代音檔（須位於此專案連結資料夾內）',
      filters: [
        {
          name: 'Audio Files',
          extensions: ['wav', 'flac', 'mp3', 'm4a', 'aac', 'ogg', 'aiff', 'aif', 'alac', 'opus'],
        },
      ],
    });
    if (typeof picked === 'string' && picked) {
      api
        .relocateMissingTrack(trackId, picked)
        .then((snap) => {
          failedWaveformIdsRef.current.delete(trackId);
          applySnapshot(snap);
          showToast('已重新定位音檔並排入背景分析');
        })
        .catch((e) => showToast(String(e), 'error'));
    }
  };

  const handleExportPpfx = async () => {
    if (!viewedTrack) return;
    const dest = await save({
      title: '匯出單曲調音側檔（.ppfx）',
      defaultPath: `${viewedTrack.displayName}.ppfx`,
      filters: [{ name: 'PP Track FX Sidecar', extensions: ['ppfx'] }],
    });
    if (dest) {
      api
        .exportTrackPpfx(viewedTrack.id, dest)
        .then(() => showToast('已儲存單曲調音側檔（.ppfx）'))
        .catch((e) => showToast(String(e), 'error'));
    }
  };

  const handleImportPpfx = async () => {
    if (!viewedTrack) return;
    const src = await open({
      multiple: false,
      title: '載入單曲調音側檔（.ppfx）',
      filters: [{ name: 'PP Track FX Sidecar', extensions: ['ppfx'] }],
    });
    if (typeof src === 'string' && src) {
      api
        .importTrackPpfx(viewedTrack.id, src)
        .then((snap) => {
          applySnapshot(snap);
          showToast('已套用單曲 .ppfx 調音設定');
        })
        .catch((e) => showToast(String(e), 'error'));
    }
  };

  const handleRenderTrack = () => {
    if (!viewedTrack || isRendering) return;
    if (settings.renderOutputMode === 'overwriteOriginal') {
      const ok = window.confirm(
        `您目前設定為「覆蓋原始 WAV 檔案」。確定要將目前的 LUFS、段落裁切與節點音量直接寫回「${viewedTrack.relPath}」嗎？`,
      );
      if (!ok) return;
    }
    setIsRendering(true);
    api
      .renderTrackAudio(viewedTrack.id, null)
      .then((snap) => {
        applySnapshot(snap);
        setWaveforms((prev) => {
          const next = { ...prev };
          delete next[viewedTrack.id];
          return next;
        });
        showToast(
          settings.renderOutputMode === 'newFileHideOriginal'
            ? '算圖完成：已另建無損 WAV 新檔，並自動於歌單隱藏原檔（原檔路徑不變）'
            : '算圖完成：已安全覆蓋原始 WAV 檔案',
        );
      })
      .catch((e) => showToast(`算圖失敗：${String(e)}`, 'error'))
      .finally(() => setIsRendering(false));
  };

  const handleBatchRenderAll = () => {
    if (!activeProject || batchRenderProgress?.running) return;
    if (settings.renderOutputMode === 'overwriteOriginal') {
      const ok = window.confirm(
        `您目前設定為「覆蓋原始 WAV 檔案」。確定要批次算圖並覆蓋「${activeProject.name}」內的所有 WAV 原檔嗎？`,
      );
      if (!ok) return;
    }
    api
      .renderAllProjectTracks(null)
      .then((count) => {
        if (count === 0) {
          showToast('清單內所有曲目皆已算圖且無未套用的新調整');
        } else {
          showToast(`已啟動背景批次算圖（共 ${count} 首）`);
        }
      })
      .catch((e) => showToast(`批次算圖啟動失敗：${String(e)}`, 'error'));
  };

  const playingLabel =
    playingTrack && playingTrackIndex !== null
      ? `#${String(playingTrackIndex + 1).padStart(2, '0')} ${playingTrack.displayName}`
      : null;
  const viewedLabel =
    viewedTrack && effectiveViewedIndex !== null
      ? `#${String(effectiveViewedIndex + 1).padStart(2, '0')} ${viewedTrack.displayName}`
      : null;

  return (
    <div className="h-dvh w-screen overflow-hidden flex flex-col bg-[#121418] text-[#ECEFF4]">
      {/* Persistent Top Output Hardware Assurance Bar */}
      <TopOutputBar
        projectName={activeProject?.name ?? null}
        sidebarOpen={sidebarOpen}
        devices={state.devices}
        selectedDeviceName={settings.preferredDeviceName}
        selectedChannelPairStart={settings.channelPairStart}
        streamFormat={liveTelemetry.streamFormat}
        underrunCount={liveTelemetry.underrunCount}
        testTone={liveTelemetry.testTone}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onSelectDevice={handleSelectDevice}
        onRefreshDevices={() => {
          api.refreshAudioDevices().then(applySnapshot).catch(() => {});
        }}
        onSetTestTone={(mode: TestToneMode) => {
          api.setTestTone(mode).catch((e) => showToast(String(e), 'error'));
        }}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      {/* Main 3-Column Console Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Left: Collapsible Multi-Project (.pp) Switcher & Linked Local Folder Verification */}
        {sidebarOpen && (
          <>
            <div
              className="lg:hidden absolute inset-0 bg-black/55 z-30"
              onClick={() => setSidebarOpen(false)}
            />
            <div className="max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:shadow-2xl shrink-0 h-full">
              <ProjectSidebar
                projects={state.projects}
                effectiveProjectsDir={state.effectiveProjectsDir}
                activeProject={activeProject}
                activeProjectPath={state.activeProjectPath}
                folderDiff={state.folderDiff}
                onOpenCreateModal={() => setShowCreateModal(true)}
                onOpenProject={(filePath) => {
                  api
                    .openProject(filePath)
                    .then((snap) => {
                      failedWaveformIdsRef.current.clear();
                      setWaveforms({});
                      setViewedTrackIndex(snap.activeTrackIndex);
                      applySnapshot(snap);
                    })
                    .catch((e) => showToast(`開啟專案失敗：${String(e)}`, 'error'));
                }}
                onImportProject={handleImportProject}
                onExportProject={handleExportProject}
                onRenameProject={(filePath, newName) => {
                  api
                    .renameProject(filePath, newName)
                    .then(applySnapshot)
                    .catch((e) => showToast(String(e), 'error'));
                }}
                onDeleteProject={(filePath) => {
                  api
                    .deleteProject(filePath)
                    .then(applySnapshot)
                    .catch((e) => showToast(String(e), 'error'));
                }}
                onRescanFolder={() => {
                  api
                    .rescanActiveFolder()
                    .then((snap) => {
                      failedWaveformIdsRef.current.clear();
                      applySnapshot(snap);
                      showToast('已完成本機資料夾音檔核對');
                    })
                    .catch((e) => showToast(String(e), 'error'));
                }}
                onAddNewTracks={(relPaths) => {
                  api
                    .addNewFolderTracks(relPaths)
                    .then((snap) => {
                      applySnapshot(snap);
                      showToast(`已加入 ${relPaths.length} 首新音檔並排入背景分析`);
                    })
                    .catch((e) => showToast(String(e), 'error'));
                }}
              />
            </div>
          </>
        )}

        {/* Center: Precision Transport + Detailed Waveform & Envelope + Reorderable Cue List */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <TransportDeck
            project={activeProject}
            track={playingTrack}
            trackIndex={playingTrackIndex}
            settings={settings}
            playbackState={liveTelemetry.playbackState}
            positionMs={liveTelemetry.positionMs}
            durationMs={liveTelemetry.durationMs}
            fadeGain={liveTelemetry.fadeGain}
            onTogglePlayPause={() => {
              api.togglePlayPause().catch((e) => showToast(String(e), 'error'));
            }}
            onFadeOutPause={() => {
              api.fadeOutPause().catch((e) => showToast(String(e), 'error'));
            }}
            onRestartTrack={() => {
              api.restartTrack().catch(() => {});
            }}
            onToggleProjectLufs={() => {
              if (!activeProject) return;
              api
                .setProjectLufs(!activeProject.lufsEnabled, activeProject.targetLufs)
                .then(applySnapshot)
                .catch((e) => showToast(String(e), 'error'));
            }}
            onCycleTrackEndAction={() => {
              if (!playingTrack) return;
              api
                .updateTrackMeta({
                  trackId: playingTrack.id,
                  endAction: NEXT_END_ACTION[playingTrack.endAction],
                })
                .then(applySnapshot)
                .catch(() => {});
            }}
          />

          <WaveformEnvelopeCanvas
            trackId={viewedTrack?.id ?? null}
            trackLabel={viewedLabel}
            isPreviewingOther={isPreviewingOther}
            playingTrackLabel={playingLabel}
            waveform={viewedTrack ? (waveforms[viewedTrack.id] ?? null) : null}
            isAnalyzing={
              viewedTrack ? state.analyzingTrackIds.includes(viewedTrack.id) : false
            }
            positionMs={isPreviewingOther ? 0 : liveTelemetry.positionMs}
            durationMs={
              isPreviewingOther
                ? (viewedTrack?.analysis?.durationMs ?? waveforms[viewedTrack?.id ?? '']?.durationMs ?? 0)
                : liveTelemetry.durationMs
            }
            inPointMs={viewedTrack?.inPointMs ?? null}
            outPointMs={viewedTrack?.outPointMs ?? null}
            lufsTrimDb={viewedLufsCalc.appliedDb}
            trackTrimDb={viewedTrack?.trimDb ?? 0}
            envelope={viewedTrack?.envelope ?? { enabled: true, nodes: [] }}
            canUndo={
              viewedTrack
                ? state.envelopeCanUndoTrackIds.includes(viewedTrack.id)
                : false
            }
            canRedo={
              viewedTrack
                ? state.envelopeCanRedoTrackIds.includes(viewedTrack.id)
                : false
            }
            isRendering={isRendering}
            onSeekMs={(ms) => {
              if (!isPreviewingOther) {
                api.seekMs(ms).catch(() => {});
              }
            }}
            onPreviewEnvelope={(next: VolumeEnvelope) => {
              if (!viewedTrack) return;
              api.previewTrackEnvelope(viewedTrack.id, next).catch(() => {});
            }}
            onCommitEnvelope={(next: VolumeEnvelope, recordUndo: boolean) => {
              if (!viewedTrack) return;
              api
                .updateTrackEnvelope(viewedTrack.id, next, recordUndo)
                .then(applySnapshot)
                .catch(() => {});
            }}
            onUndoEnvelope={() => {
              if (!viewedTrack) return;
              api.undoTrackEnvelope(viewedTrack.id).then(applySnapshot).catch(() => {});
            }}
            onRedoEnvelope={() => {
              if (!viewedTrack) return;
              api.redoTrackEnvelope(viewedTrack.id).then(applySnapshot).catch(() => {});
            }}
            onChangeTrackTrimDb={(trimDb) => {
              if (!viewedTrack) return;
              api
                .updateTrackMeta({ trackId: viewedTrack.id, trimDb })
                .then(applySnapshot)
                .catch(() => {});
            }}
            onSetTrimPoints={(inMs, outMs) => {
              if (!viewedTrack) return;
              api
                .setTrackTrimPoints(viewedTrack.id, inMs, outMs)
                .then((snap) => {
                  applySnapshot(snap);
                  showToast('已更新非破壞性播放出入點');
                })
                .catch((e) => showToast(String(e), 'error'));
            }}
            onExportPpfx={handleExportPpfx}
            onImportPpfx={handleImportPpfx}
            onRenderTrack={handleRenderTrack}
            onReturnToPlaying={() => setViewedTrackIndex(playingTrackIndex)}
            onSwitchPlayToViewed={() => {
              if (effectiveViewedIndex === null) return;
              api
                .selectTrack(effectiveViewedIndex, true)
                .then((snap) => {
                  setViewedTrackIndex(snap.activeTrackIndex);
                  applySnapshot(snap);
                })
                .catch((e) => showToast(String(e), 'error'));
            }}
          />

          <PlaylistTable
            project={activeProject}
            playingTrackIndex={playingTrackIndex}
            viewedTrackIndex={effectiveViewedIndex}
            playbackState={liveTelemetry.playbackState}
            folderDiff={state.folderDiff}
            analyzingTrackIds={state.analyzingTrackIds}
            batchRenderProgress={batchRenderProgress}
            settings={settings}
            onPreviewTrack={(index) => {
              setViewedTrackIndex(index);
            }}
            onPlayTrack={(index) => {
              api
                .selectTrack(index, true)
                .then((snap) => {
                  setViewedTrackIndex(snap.activeTrackIndex);
                  applySnapshot(snap);
                })
                .catch((e) => showToast(String(e), 'error'));
            }}
            onReorderTrack={(fromIndex, toIndex) => {
              const viewedId =
                effectiveViewedIndex !== null
                  ? (activeProject?.tracks[effectiveViewedIndex]?.id ?? null)
                  : null;
              api
                .reorderTrack(fromIndex, toIndex)
                .then((snap) => {
                  if (viewedId && snap.activeProject) {
                    const nextIdx = snap.activeProject.tracks.findIndex(
                      (t) => t.id === viewedId,
                    );
                    if (nextIdx >= 0) setViewedTrackIndex(nextIdx);
                  }
                  applySnapshot(snap);
                })
                .catch((e) => showToast(String(e), 'error'));
            }}
            onCycleEndAction={(track) => {
              api
                .updateTrackMeta({
                  trackId: track.id,
                  endAction: NEXT_END_ACTION[track.endAction],
                })
                .then(applySnapshot)
                .catch(() => {});
            }}
            onApplyEndActionAll={(action) => {
              api
                .setAllTracksEndAction(action)
                .then((snap) => {
                  applySnapshot(snap);
                  showToast(
                    action === 'pauseAndCueNext'
                      ? '已將全部曲目設為「播完暫停待命」'
                      : '已將全部曲目設為「播完自動續播」',
                  );
                })
                .catch(() => {});
            }}
            onBatchRenderAll={handleBatchRenderAll}
            onToggleTrackLufs={(track) => {
              api
                .updateTrackMeta({
                  trackId: track.id,
                  lufsEnabled: !track.lufsEnabled,
                })
                .then(applySnapshot)
                .catch(() => {});
            }}
            onUpdateTrackMemo={(trackId, memo) => {
              api
                .updateTrackMeta({ trackId, memo })
                .then(applySnapshot)
                .catch(() => {});
            }}
            onRemoveTrack={(trackId) => {
              const viewedId =
                effectiveViewedIndex !== null
                  ? (activeProject?.tracks[effectiveViewedIndex]?.id ?? null)
                  : null;
              api
                .removeTrack(trackId)
                .then((snap) => {
                  if (viewedId && viewedId !== trackId && snap.activeProject) {
                    const nextIdx = snap.activeProject.tracks.findIndex(
                      (t) => t.id === viewedId,
                    );
                    if (nextIdx >= 0) setViewedTrackIndex(nextIdx);
                  } else if (viewedId === trackId) {
                    setViewedTrackIndex(snap.activeTrackIndex);
                  }
                  applySnapshot(snap);
                })
                .catch((e) => showToast(String(e), 'error'));
            }}
            onRelocateMissingTrack={handleRelocateMissing}
            onRestoreOriginalTrack={(trackId) => {
              api
                .restoreRenderedTrackOriginal(trackId)
                .then((snap) => {
                  setWaveforms((prev) => {
                    const next = { ...prev };
                    delete next[trackId];
                    return next;
                  });
                  applySnapshot(snap);
                  showToast('已還原為原始音檔');
                })
                .catch((e) => showToast(String(e), 'error'));
            }}
          />
        </main>

        {/* Right Dock: Switchable dBFS / LUFS / Analog VU Meter Rack + Master Output Fader */}
        <MeterRack
          meter={liveTelemetry.meter}
          meterMode={settings.meterMode}
          vuCalibrationDbfs={settings.vuCalibrationDbfs}
          targetLufs={targetLufs}
          trackIntegratedLufs={playingTrack?.analysis?.integratedLufs ?? null}
          masterVolumeDb={masterVolumeDb}
          muted={muted}
          onChangeMeterMode={handleChangeMeterMode}
          onChangeMasterVolumeDb={(db, persist) => {
            setMasterVolumeDb(db);
            api.setMasterVolumeDb(db, persist).catch(() => {});
          }}
          onToggleMute={() => {
            api
              .toggleMute()
              .then((m) => setMuted(m))
              .catch(() => {});
          }}
          onClearClip={() => {
            api.clearMeterHolds().catch(() => {});
          }}
        />
      </div>

      {/* Modals */}
      {showCreateModal && (
        <CreateProjectModal
          effectiveProjectsDir={state.effectiveProjectsDir}
          onCreate={(name, musicDir) => {
            api
              .createProject(name, musicDir)
              .then((snap) => {
                setWaveforms({});
                setViewedTrackIndex(snap.activeTrackIndex);
                applySnapshot(snap);
                setShowCreateModal(false);
                showToast(`已建立專案「${name}」，正在背景分析 LUFS 與波形`);
              })
              .catch((e) => showToast(`建立專案失敗：${String(e)}`, 'error'));
          }}
          onClose={() => setShowCreateModal(false)}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          effectiveProjectsDir={state.effectiveProjectsDir}
          onPreviewUiScale={(scalePercent) => {
            api.setUiScalePreview(scalePercent).catch(() => {});
          }}
          onSave={handleSaveSettings}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {/* Subtle status toast */}
      {notice && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[8px] border text-[12px] shadow-xl ${
            notice.kind === 'error'
              ? 'bg-[#2A1518] border-[#E5484D]/55 text-[#FCA5A5]'
              : 'bg-[#171A1F] border-white/15 text-[#ECEFF4]'
          }`}
        >
          {notice.text}
        </div>
      )}
    </div>
  );
}

export default App;
