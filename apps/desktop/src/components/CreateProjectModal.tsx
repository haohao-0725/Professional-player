import { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';

interface CreateProjectModalProps {
  effectiveProjectsDir: string;
  onCreate: (name: string, musicDir: string) => void;
  onClose: () => void;
}

export function CreateProjectModal({
  effectiveProjectsDir,
  onCreate,
  onClose,
}: CreateProjectModalProps) {
  const [name, setName] = useState('');
  const [musicDir, setMusicDir] = useState('');

  const pickMusicFolder = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: '選擇此演出專案對應的本機音樂資料夾',
    });
    if (typeof selected === 'string' && selected.trim()) {
      setMusicDir(selected);
      if (!name.trim()) {
        const base = selected.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? '';
        if (base) setName(base);
      }
    }
  };

  const canSubmit = name.trim().length > 0 && musicDir.trim().length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-[14px] bg-[#171A1F] border border-white/12 overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-[#ECEFF4]">建立演出專案（.pp）</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[8px] text-[#737C8A] hover:text-[#ECEFF4] hover:bg-white/6 cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-[13px] text-[#A0A8B4] block">
              對應本機音樂資料夾（唯讀掃描，絕不更動原檔）
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-10 px-3 rounded-[8px] bg-[#0D0F12] border border-white/10 font-mono-num text-[13px] text-[#ECEFF4] flex items-center truncate">
                {musicDir || <span className="text-[#737C8A]">尚未選擇資料夾</span>}
              </div>
              <button
                type="button"
                onClick={pickMusicFolder}
                className="h-10 px-3.5 rounded-[8px] bg-[#20242B] border border-white/12 hover:bg-[#282D36] text-[#ECEFF4] text-[13px] flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <FolderOpen className="w-4 h-4 text-[#38BDF8]" strokeWidth={1.7} />
                <span>瀏覽</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[13px] text-[#A0A8B4] block">專案名稱</label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && canSubmit) onCreate(name.trim(), musicDir.trim());
                if (e.key === 'Escape') onClose();
              }}
              placeholder="例如：2026 校慶晚會"
              className="w-full h-10 px-3 rounded-[8px] bg-[#0D0F12] border border-white/10 focus:border-[#38BDF8] text-[14px] text-[#ECEFF4] placeholder:text-[#737C8A] outline-none"
            />
          </div>

          <div className="text-[11px] font-mono-num text-[#737C8A] truncate">
            專案檔將存於：{effectiveProjectsDir}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-white/8 bg-[#13161B] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-[8px] bg-[#20242B] border border-white/10 hover:bg-[#282D36] text-[#A0A8B4] text-[13px] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => onCreate(name.trim(), musicDir.trim())}
            className="h-9 px-5 rounded-[8px] bg-[#ECEFF4] hover:bg-white disabled:opacity-35 text-[#111316] font-medium text-[13px] cursor-pointer"
          >
            建立並掃描音檔
          </button>
        </div>
      </div>
    </div>
  );
}
