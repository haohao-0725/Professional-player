import { useCallback, useEffect, useState } from 'react';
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
  EndAction,
  EngineTelemetry,
  MeterMode,
  TelemetryEventPayload,
  TestToneMode,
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
  const [waveforms, setWaveforms] = useState<Record<string, WaveformData>>({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(
    null,
  );

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setNotice({ kind, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(t);
  }, [notice]);

  const applySnapshot = useCallback((snap: AppStateSnapshot) => {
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

    return () => {
      mounted = false;
      unlistenTelemetry.then((f) => f());
      unlistenState.then((f) => f());
      unlistenAnalysis.then((f) => f());
    };
  }, [applySnapshot, showToast]);

  const activeProject = state?.activeProject ?? null;
  const activeTrackIndex = state?.activeTrackIndex ?? null;
  const activeTrack: TrackItem | null =
    activeProject && activeTrackIndex !== null
      ? (activeProject.tracks[activeTrackIndex] ?? null)
      : null;

  // Ensure active track waveform is fetched immediately when switching tracks.
  useEffect(() => {
    if (!activeTrack) return;
    if (waveforms[activeTrack.id]) return;
    let cancelled = false;
    api
      .getTrackWaveform(activeTrack.id)
      .then((wf) => {
        if (!cancelled) {
          setWaveforms((prev) => ({ ...prev, [activeTrack.id]: wf }));
        }
      })
      .catch(() => {
        // Background worker or missing file badge handles unreadable tracks cleanly.
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrack, waveforms]);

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
      api.prevTrack(false).then(applySnapshot).catch(() => {});
    },
    onSelectNext: () => {
      api.nextTrack(false).then(applySnapshot).catch(() => {});
    },
    onRestartTrack: () => {
      api.seekMs(0).catch(() => {});
    },
    onToggleMute: () => {
      api
        .toggleMute()
        .then((m) => setMuted(m))
        .catch(() => {});
    },
    onUndoEnvelope: () => {
      if (activeTrack) {
        api.undoTrackEnvelope(activeTrack.id).then(applySnapshot).catch(() => {});
      }
    },
    onRedoEnvelope: () => {
      if (activeTrack) {
        api.redoTrackEnvelope(activeTrack.id).then(applySnapshot).catch(() => {});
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
  const activeLufsCalc = activeTrack
    ? computeTrackLufsTrim(
        activeTrack.analysis,
        activeProject?.lufsEnabled ?? true,
        activeTrack.lufsEnabled,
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
          applySnapshot(snap);
          showToast('已重新定位音檔並排入背景分析');
        })
        .catch((e) => showToast(String(e), 'error'));
    }
  };

  const handleExportPpfx = async () => {
    if (!activeTrack) return;
    const dest = await save({
      title: '匯出單曲調音側檔（.ppfx）',
      defaultPath: `${activeTrack.displayName}.ppfx`,
      filters: [{ name: 'PP Track FX Sidecar', extensions: ['ppfx'] }],
    });
    if (dest) {
      api
        .exportTrackPpfx(activeTrack.id, dest)
        .then(() => showToast('已儲存單曲調音側檔（.ppfx）'))
        .catch((e) => showToast(String(e), 'error'));
    }
  };

  const handleImportPpfx = async () => {
    if (!activeTrack) return;
    const src = await open({
      multiple: false,
      title: '載入單曲調音側檔（.ppfx）',
      filters: [{ name: 'PP Track FX Sidecar', extensions: ['ppfx'] }],
    });
    if (typeof src === 'string' && src) {
      api
        .importTrackPpfx(activeTrack.id, src)
        .then((snap) => {
          applySnapshot(snap);
          showToast('已套用單曲 .ppfx 調音設定');
        })
        .catch((e) => showToast(String(e), 'error'));
    }
  };

  const handleRenderTrack = () => {
    if (!activeTrack || isRendering) return;
    if (settings.renderOutputMode === 'overwriteOriginal') {
      const ok = window.confirm(
        `您目前設定為「覆蓋原始 WAV 檔案」。確定要將目前的 LUFS 與節點音量直接寫回「${activeTrack.relPath}」嗎？`,
      );
      if (!ok) return;
    }
    setIsRendering(true);
    api
      .renderTrackAudio(activeTrack.id, null)
      .then((snap) => {
        applySnapshot(snap);
        setWaveforms((prev) => {
          const next = { ...prev };
          delete next[activeTrack.id];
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

  return (
    <div className="h-dvh w-screen overflow-hidden flex flex-col bg-[#121418] text-[#ECEFF4]">
      {/* Persistent Top Output Hardware Assurance Bar */}
      <TopOutputBar
        projectName={activeProject?.name ?? null}
        devices={state.devices}
        selectedDeviceName={settings.preferredDeviceName}
        selectedChannelPairStart={settings.channelPairStart}
        streamFormat={liveTelemetry.streamFormat}
        underrunCount={liveTelemetry.underrunCount}
        testTone={liveTelemetry.testTone}
        onSelectDevice={handleSelectDevice}
        onRefreshDevices={() => {
          api.getBootstrapState().then(applySnapshot).catch(() => {});
        }}
        onSetTestTone={(mode: TestToneMode) => {
          api.setTestTone(mode).catch((e) => showToast(String(e), 'error'));
        }}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      {/* Main 3-Column Console Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left: Multi-Project (.pp) Switcher & Linked Local Folder Verification */}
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
                setWaveforms({});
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

        {/* Center: Precision Transport + Detailed Waveform & Envelope + Reorderable Cue List */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <TransportDeck
            project={activeProject}
            track={activeTrack}
            trackIndex={activeTrackIndex}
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
            onSeekBackward={() => {
              api.seekRelative(-Math.round(settings.seekStepSec * 1000)).catch(() => {});
            }}
            onSeekForward={() => {
              api.seekRelative(Math.round(settings.seekStepSec * 1000)).catch(() => {});
            }}
            onRestartTrack={() => {
              api.seekMs(0).catch(() => {});
            }}
            onPrevTrack={() => {
              api.prevTrack(false).then(applySnapshot).catch(() => {});
            }}
            onNextTrack={() => {
              api.nextTrack(false).then(applySnapshot).catch(() => {});
            }}
            onToggleProjectLufs={() => {
              if (!activeProject) return;
              api
                .setProjectLufs(!activeProject.lufsEnabled, activeProject.targetLufs)
                .then(applySnapshot)
                .catch((e) => showToast(String(e), 'error'));
            }}
            onCycleTrackEndAction={() => {
              if (!activeTrack) return;
              api
                .updateTrackMeta({
                  trackId: activeTrack.id,
                  endAction: NEXT_END_ACTION[activeTrack.endAction],
                })
                .then(applySnapshot)
                .catch(() => {});
            }}
          />

          <WaveformEnvelopeCanvas
            trackId={activeTrack?.id ?? null}
            waveform={activeTrack ? (waveforms[activeTrack.id] ?? null) : null}
            isAnalyzing={
              activeTrack ? state.analyzingTrackIds.includes(activeTrack.id) : false
            }
            positionMs={liveTelemetry.positionMs}
            durationMs={liveTelemetry.durationMs}
            lufsTrimDb={activeLufsCalc.appliedDb}
            trackTrimDb={activeTrack?.trimDb ?? 0}
            envelope={activeTrack?.envelope ?? { enabled: true, nodes: [] }}
            canUndo={state.activeEnvelopeCanUndo}
            canRedo={state.activeEnvelopeCanRedo}
            isRendering={isRendering}
            onSeekMs={(ms) => {
              api.seekMs(ms).catch(() => {});
            }}
            onChangeEnvelope={(next: VolumeEnvelope, recordUndo: boolean) => {
              if (!activeTrack) return;
              api
                .updateTrackEnvelope(activeTrack.id, next, recordUndo)
                .then(applySnapshot)
                .catch(() => {});
            }}
            onUndoEnvelope={() => {
              if (!activeTrack) return;
              api.undoTrackEnvelope(activeTrack.id).then(applySnapshot).catch(() => {});
            }}
            onRedoEnvelope={() => {
              if (!activeTrack) return;
              api.redoTrackEnvelope(activeTrack.id).then(applySnapshot).catch(() => {});
            }}
            onChangeTrackTrimDb={(trimDb) => {
              if (!activeTrack) return;
              api
                .updateTrackMeta({ trackId: activeTrack.id, trimDb })
                .then(applySnapshot)
                .catch(() => {});
            }}
            onExportPpfx={handleExportPpfx}
            onImportPpfx={handleImportPpfx}
            onRenderTrack={handleRenderTrack}
          />

          <PlaylistTable
            project={activeProject}
            activeTrackIndex={activeTrackIndex}
            playbackState={liveTelemetry.playbackState}
            folderDiff={state.folderDiff}
            analyzingTrackIds={state.analyzingTrackIds}
            settings={settings}
            onSelectTrack={(index, autoplay) => {
              api
                .selectTrack(index, autoplay)
                .then(applySnapshot)
                .catch((e) => showToast(String(e), 'error'));
            }}
            onReorderTrack={(fromIndex, toIndex) => {
              api
                .reorderTrack(fromIndex, toIndex)
                .then(applySnapshot)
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
              api
                .removeTrack(trackId)
                .then(applySnapshot)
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
          trackIntegratedLufs={activeTrack?.analysis?.integratedLufs ?? null}
          masterVolumeDb={masterVolumeDb}
          muted={muted}
          onChangeMeterMode={handleChangeMeterMode}
          onChangeMasterVolumeDb={(db) => {
            setMasterVolumeDb(db);
            api.setMasterVolumeDb(db).catch(() => {});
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
