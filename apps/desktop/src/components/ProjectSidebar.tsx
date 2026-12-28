import { useState } from 'react';
import {
  Check,
  Download,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { FolderDiff, ProjectFile, ProjectSummary } from '../lib/types';

interface ProjectSidebarProps {
  projects: ProjectSummary[];
  effectiveProjectsDir: string;
  activeProject: ProjectFile | null;
  activeProjectPath: string | null;
  folderDiff: FolderDiff | null;
  onOpenCreateModal: () => void;
  onOpenProject: (filePath: string) => void;
  onImportProject: () => void;
  onExportProject: () => void;
  onRenameProject: (filePath: string, newName: string) => void;
  onDeleteProject: (filePath: string) => void;
  onRescanFolder: () => void;
  onAddNewTracks: (relPaths: string[]) => void;
}

function folderBasename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  return norm.split('/').pop() || norm;
}

export function ProjectSidebar({
  projects,
  effectiveProjectsDir,
  activeProject,
  activeProjectPath,
  folderDiff,
  onOpenCreateModal,
  onOpenProject,
  onImportProject,
  onExportProject,
  onRenameProject,
  onDeleteProject,
  onRescanFolder,
  onAddNewTracks,
}: ProjectSidebarProps) {
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const commitRename = () => {
    if (renamingPath && renameDraft.trim()) {
      onRenameProject(renamingPath, renameDraft.trim());
    }
    setRenamingPath(null);
  };

  return (
    <aside className="w-[224px] xl:w-[252px] shrink-0 bg-[#0D0F12] border-r border-white/8 flex flex-col h-full min-h-0 select-none">
      {/* Header */}
      <div className="p-3 border-b border-white/8">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[13px] font-medium text-[#ECEFF4] whitespace-nowrap">
            演出專案（.pp）
          </span>
          <span className="font-mono-num text-[12px] text-[#737C8A]">{projects.length}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenCreateModal}
            className="flex-1 h-9 px-2.5 rounded-[8px] bg-[#ECEFF4] hover:bg-white text-[#111316] text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4 shrink-0" strokeWidth={1.8} />
            <span>建立專案</span>
          </button>
          <button
            type="button"
            onClick={onImportProject}
            title="匯入既有的 .pp 專案檔"
            className="h-9 w-9 shrink-0 rounded-[8px] bg-[#171A1F] border border-white/10 hover:bg-[#20242B] text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center justify-center transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" strokeWidth={1.7} />
          </button>
          {activeProject && (
            <button
              type="button"
              onClick={onExportProject}
              title="另存匯出目前專案為 .pp"
              className="h-9 w-9 shrink-0 rounded-[8px] bg-[#171A1F] border border-white/10 hover:bg-[#20242B] text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" strokeWidth={1.7} />
            </button>
          )}
        </div>
      </div>

      {/* Project list */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
        {projects.length === 0 ? (
          <div className="px-3 py-8 text-center text-[13px] text-[#737C8A] leading-relaxed">
            尚未建立演出專案。
            <br />
            點選上方「建立專案」連結本機音樂資料夾即可開始整備。
          </div>
        ) : (
          projects.map((proj) => {
            const isActive = activeProjectPath === proj.filePath;
            const isRenaming = renamingPath === proj.filePath;
            const isDeleting = confirmDeletePath === proj.filePath;

            return (
              <div
                key={proj.filePath}
                className={`group rounded-[8px] px-3 py-2.5 border transition-colors ${
                  isActive
                    ? 'bg-[#20242B] border-white/14 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'bg-transparent border-transparent hover:bg-[#171A1F]'
                }`}
              >
                {isRenaming ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitRename();
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setRenamingPath(null);
                        }
                      }}
                      className="flex-1 min-w-0 h-8 px-2 rounded bg-[#0D0F12] border border-[#38BDF8] text-[13px] text-[#ECEFF4] outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitRename}
                      className="p-1 text-[#4CC38A] hover:bg-white/5 rounded cursor-pointer"
                    >
                      <Check className="w-4 h-4" strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingPath(null)}
                      className="p-1 text-[#737C8A] hover:bg-white/5 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" strokeWidth={1.8} />
                    </button>
                  </div>
                ) : isDeleting ? (
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#FCA5A5] truncate">刪除專案檔？</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteProject(proj.filePath);
                          setConfirmDeletePath(null);
                        }}
                        className="px-2.5 py-1 rounded bg-[#E5484D] text-white text-[12px] cursor-pointer"
                      >
                        刪除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePath(null)}
                        className="px-2.5 py-1 rounded bg-[#171A1F] text-[#A0A8B4] text-[12px] cursor-pointer"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={-1}
                    onClick={() => onOpenProject(proj.filePath)}
                    className="cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isActive ? 'bg-[#38BDF8]' : 'bg-white/15'
                          }`}
                        />
                        <span
                          className={`text-[14px] truncate ${
                            isActive ? 'font-medium text-[#ECEFF4]' : 'text-[#A0A8B4]'
                          }`}
                        >
                          {proj.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          title="重新命名專案"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingPath(proj.filePath);
                            setRenameDraft(proj.name);
                          }}
                          className="p-1 text-[#737C8A] hover:text-[#ECEFF4] rounded cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          title="刪除 .pp 專案檔（不動原始音檔）"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeletePath(proj.filePath);
                          }}
                          className="p-1 text-[#737C8A] hover:text-[#E5484D] rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.7} />
                        </button>
                      </div>
                    </div>
                    <div className="mt-1 pl-4 flex items-center justify-between text-[12px] text-[#737C8A]">
                      <span className="truncate max-w-[145px]" title={proj.musicDir}>
                        {folderBasename(proj.musicDir)}
                      </span>
                      <span className="font-mono-num shrink-0">{proj.trackCount} 曲</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Linked local music folder verification panel */}
      {activeProject && (
        <div className="p-3 border-t border-white/8 bg-[#121418] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] text-[#ECEFF4] font-medium whitespace-nowrap">
              <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" strokeWidth={1.7} />
              <span>連結資料夾核對</span>
            </div>
            <button
              type="button"
              onClick={onRescanFolder}
              title="立即重新掃描資料夾確認音檔狀態"
              className="h-7 px-2 rounded-[6px] bg-[#171A1F] border border-white/10 hover:bg-[#20242B] text-[12px] text-[#A0A8B4] hover:text-[#ECEFF4] flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <FolderSync className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
              <span>掃描</span>
            </button>
          </div>

          <div
            className="text-[12px] font-mono-num text-[#737C8A] truncate"
            title={activeProject.musicDir}
          >
            {activeProject.musicDir}
          </div>

          {folderDiff && (
            <div className="grid grid-cols-2 gap-1.5 text-[12px] font-mono-num">
              <div className="px-2.5 py-1.5 rounded-[6px] bg-[#171A1F] border border-white/6 flex justify-between">
                <span className="text-[#737C8A]">就緒</span>
                <span className="text-[#4CC38A]">{folderDiff.presentTrackIds.length}</span>
              </div>
              <div className="px-2.5 py-1.5 rounded-[6px] bg-[#171A1F] border border-white/6 flex justify-between">
                <span className="text-[#737C8A]">缺檔</span>
                <span
                  className={
                    folderDiff.missingTrackIds.length > 0 ? 'text-[#E5484D]' : 'text-[#737C8A]'
                  }
                >
                  {folderDiff.missingTrackIds.length}
                </span>
              </div>
              <div className="px-2.5 py-1.5 rounded-[6px] bg-[#171A1F] border border-white/6 flex justify-between">
                <span className="text-[#737C8A]">新音檔</span>
                <span
                  className={
                    folderDiff.newRelPaths.length > 0 ? 'text-[#38BDF8]' : 'text-[#737C8A]'
                  }
                >
                  {folderDiff.newRelPaths.length}
                </span>
              </div>
              <div
                className="px-2.5 py-1.5 rounded-[6px] bg-[#171A1F] border border-white/6 flex justify-between"
                title="已被算圖新檔替代而自動隱藏的原始音檔（原檔仍保留於磁碟）"
              >
                <span className="text-[#737C8A]">略過原檔</span>
                <span className="text-[#A0A8B4]">{folderDiff.ignoredOriginalPaths.length}</span>
              </div>
            </div>
          )}

          {folderDiff && folderDiff.newRelPaths.length > 0 && (
            <button
              type="button"
              onClick={() => onAddNewTracks(folderDiff.newRelPaths)}
              className="w-full h-8 rounded-[7px] bg-[#38BDF8]/15 border border-[#38BDF8]/40 hover:bg-[#38BDF8]/25 text-[#38BDF8] text-[13px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={1.8} />
              <span>加入 {folderDiff.newRelPaths.length} 首新音檔</span>
            </button>
          )}
        </div>
      )}

      {/* Footer showing where .pp project files are stored */}
      <div
        className="px-3.5 py-2 border-t border-white/6 text-[11px] font-mono-num text-[#737C8A] truncate"
        title={`專案檔（.pp）存檔位置：${effectiveProjectsDir}`}
      >
        .pp 位置：{folderBasename(effectiveProjectsDir)}
      </div>
    </aside>
  );
}
