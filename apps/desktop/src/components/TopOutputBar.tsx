import { useState } from 'react';
import {
  AlertTriangle,
  PanelLeft,
  Radio,
  RefreshCw,
  Settings,
  Volume2,
} from 'lucide-react';
import type {
  ActiveStreamFormat,
  AudioDeviceInfo,
  TestToneMode,
} from '../lib/types';

interface TopOutputBarProps {
  projectName: string | null;
  sidebarOpen: boolean;
  devices: AudioDeviceInfo[];
  selectedDeviceName: string | null;
  selectedChannelPairStart: number;
  streamFormat: ActiveStreamFormat;
  underrunCount: number;
  testTone: TestToneMode;
  onToggleSidebar: () => void;
  onSelectDevice: (deviceName: string | null, channelPairStart: number) => void;
  onRefreshDevices: () => void;
  onSetTestTone: (mode: TestToneMode) => void;
  onOpenSettings: () => void;
}

const TEST_TONE_OPTIONS: { mode: TestToneMode; label: string }[] = [
  { mode: 'off', label: '關' },
  { mode: 'sine1kLeft', label: 'L' },
  { mode: 'sine1kRight', label: 'R' },
  { mode: 'sine1kStereo', label: 'L+R' },
];

export function TopOutputBar({
  projectName,
  sidebarOpen,
  devices,
  selectedDeviceName,
  selectedChannelPairStart,
  streamFormat,
  underrunCount,
  testTone,
  onToggleSidebar,
  onSelectDevice,
  onRefreshDevices,
  onSetTestTone,
  onOpenSettings,
}: TopOutputBarProps) {
  const [showToneMenu, setShowToneMenu] = useState(false);

  const currentDevice =
    devices.find((d) => d.name === selectedDeviceName) ??
    devices.find((d) => d.name === streamFormat.deviceName) ??
    devices.find((d) => d.isDefault) ??
    devices[0];

  const channelPairs = currentDevice?.channelPairs ?? [
    { startIndex: 0, label: 'Out 1-2' },
  ];

  const srKhz = (streamFormat.sampleRateHz / 1000).toFixed(
    streamFormat.sampleRateHz % 1000 === 0 ? 0 : 1,
  );

  return (
    <header className="h-14 shrink-0 bg-[#0D0F12] border-b border-white/8 px-3 sm:px-4 flex items-center justify-between gap-2.5 select-none">
      {/* Left: Sidebar toggle + flat geometric brand mark + product title + active project */}
      <div className="flex items-center gap-2.5 min-w-0 shrink">
        <button
          type="button"
          onClick={onToggleSidebar}
          title={sidebarOpen ? '收合專案側邊欄（加大波形與歌單視野）' : '展開專案側邊欄'}
          className={`h-9 w-9 rounded-[8px] border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            sidebarOpen
              ? 'bg-[#171A1F] border-white/10 text-[#ECEFF4] hover:bg-[#20242B]'
              : 'bg-[#171A1F] border-white/10 text-[#737C8A] hover:text-[#ECEFF4]'
          }`}
        >
          <PanelLeft className="w-4 h-4" strokeWidth={1.7} />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-[7px] bg-[#171A1F] border border-white/12 flex items-end justify-center gap-[2.5px] px-1.5 py-1.5">
            <span className="w-[3px] h-2.5 bg-[#38BDF8] rounded-[1px]" />
            <span className="w-[3px] h-4 bg-[#38BDF8] rounded-[1px]" />
            <span className="w-[3px] h-5 bg-[#ECEFF4] rounded-[1px]" />
            <span className="w-[3px] h-3 bg-[#4CC38A] rounded-[1px]" />
          </div>
          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="hidden lg:inline text-[15px] xl:text-[16px] font-semibold tracking-tight text-[#ECEFF4]">
              Professional Player
            </span>
            <span className="font-mono-num text-[13px] lg:text-[12px] font-semibold lg:font-normal text-[#ECEFF4] lg:text-[#737C8A]">
              PP
            </span>
          </div>
        </div>

        {projectName && (
          <>
            <span className="h-4 w-px bg-white/10 shrink-0 hidden xl:inline-block" />
            <span
              className="text-[13px] text-[#A0A8B4] truncate max-w-[150px] 2xl:max-w-[200px] hidden xl:inline"
              title={projectName}
            >
              {projectName}
            </span>
          </>
        )}
      </div>

      {/* Right: Output hardware lock strip + technical telemetry + test tone + settings */}
      <div className="flex items-center justify-end gap-2 min-w-0 flex-1">
        {!streamFormat.connected ? (
          <div
            className="flex items-center gap-1.5 px-2.5 h-9 rounded-[8px] bg-[#E5484D]/15 border border-[#E5484D]/45 text-[#FCA5A5] text-[12px] xl:text-[13px] shrink-0 whitespace-nowrap"
            title={streamFormat.lastError ?? '輸出裝置未連接'}
          >
            <AlertTriangle className="w-4 h-4 text-[#E5484D] shrink-0" strokeWidth={1.7} />
            <span>輸出中斷（已鎖定暫停）</span>
          </div>
        ) : (
          <div
            className="hidden 2xl:flex items-center gap-2 px-3 h-9 rounded-[8px] bg-[#171A1F] border border-white/8 text-[12px] font-mono-num text-[#A0A8B4] shrink-0 whitespace-nowrap"
            title={`驅動：${streamFormat.hostName} · 取樣率：${streamFormat.sampleRateHz} Hz · 格式：${streamFormat.sampleFormat} · 緩衝：${streamFormat.bufferFrames} frames`}
          >
            <span className="w-2 h-2 rounded-full bg-[#4CC38A]" />
            <span className="text-[#ECEFF4]">{streamFormat.hostName}</span>
            <span className="text-white/20">·</span>
            <span>{srKhz} kHz</span>
            <span className="text-white/20">·</span>
            <span>{streamFormat.sampleFormat}</span>
            <span className="text-white/20">·</span>
            <span>{streamFormat.latencyMs.toFixed(1)} ms</span>
            {underrunCount > 0 && (
              <>
                <span className="text-white/20">·</span>
                <span className="text-[#E5B53B]">xrun {underrunCount}</span>
              </>
            )}
          </div>
        )}

        {/* Output device selector */}
        <div
          className="flex items-center gap-1.5 bg-[#171A1F] border border-white/10 rounded-[8px] px-2.5 h-9 min-w-0 flex-initial max-w-[260px] xl:max-w-[330px]"
          title={`${streamFormat.hostName} · ${srKhz} kHz · ${streamFormat.sampleFormat} · ${streamFormat.latencyMs.toFixed(1)} ms`}
        >
          <Volume2 className="w-4 h-4 text-[#737C8A] shrink-0" strokeWidth={1.7} />
          <select
            aria-label="選擇音訊輸出裝置"
            className="bg-transparent text-[13px] text-[#ECEFF4] outline-none min-w-0 flex-1 w-full truncate cursor-pointer"
            value={selectedDeviceName ?? ''}
            onChange={(e) => {
              const val = e.target.value === '' ? null : e.target.value;
              onSelectDevice(val, 0);
              e.currentTarget.blur();
            }}
          >
            <option value="" className="bg-[#171A1F] text-[#ECEFF4]">
              預設：{devices.find((d) => d.isDefault)?.name ?? streamFormat.deviceName}
            </option>
            {selectedDeviceName && !devices.some((d) => d.name === selectedDeviceName) && (
              <option
                value={selectedDeviceName}
                disabled
                className="bg-[#171A1F] text-[#FCA5A5]"
              >
                {selectedDeviceName}（已斷線）
              </option>
            )}
            {devices.map((dev) => (
              <option key={dev.id} value={dev.name} className="bg-[#171A1F] text-[#ECEFF4]">
                {dev.name}
              </option>
            ))}
          </select>

          {channelPairs.length > 1 && (
            <>
              <span className="h-4 w-px bg-white/10 shrink-0" />
              <select
                aria-label="選擇輸出聲道對"
                className="bg-transparent text-[12px] font-mono-num text-[#38BDF8] outline-none cursor-pointer shrink-0"
                value={selectedChannelPairStart}
                onChange={(e) => {
                  onSelectDevice(selectedDeviceName, Number(e.target.value));
                  e.currentTarget.blur();
                }}
              >
                {channelPairs.map((pair) => (
                  <option
                    key={pair.startIndex}
                    value={pair.startIndex}
                    className="bg-[#171A1F] text-[#ECEFF4]"
                  >
                    {pair.label}
                  </option>
                ))}
              </select>
            </>
          )}

          <button
            type="button"
            onClick={onRefreshDevices}
            title="重新偵測音訊介面"
            className="p-1 text-[#737C8A] hover:text-[#ECEFF4] rounded transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        </div>

        {/* Line-check test tone selector */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowToneMenu((v) => !v)}
            title="演前線路測試音（1 kHz -20 dBFS）"
            className={`h-9 px-2.5 sm:px-3 rounded-[8px] border text-[13px] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              testTone !== 'off'
                ? 'bg-[#E5B53B]/15 border-[#E5B53B]/50 text-[#FDE047]'
                : 'bg-[#171A1F] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4] hover:bg-[#20242B]'
            }`}
          >
            <Radio className="w-4 h-4 shrink-0" strokeWidth={1.7} />
            <span>
              {testTone === 'off'
                ? '線路測試'
                : `測試音 ${TEST_TONE_OPTIONS.find((o) => o.mode === testTone)?.label}`}
            </span>
          </button>

          {showToneMenu && (
            <div className="absolute right-0 mt-1.5 w-60 rounded-[10px] bg-[#171A1F] border border-white/12 p-3 shadow-xl z-40">
              <div className="text-[13px] text-[#A0A8B4] mb-2.5">
                線路測試音（1 kHz · -20 dBFS）
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {TEST_TONE_OPTIONS.map((opt) => (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => {
                      onSetTestTone(opt.mode);
                      if (opt.mode === 'off') setShowToneMenu(false);
                    }}
                    className={`h-8 rounded-[6px] text-[13px] font-mono-num border transition-colors cursor-pointer ${
                      testTone === opt.mode
                        ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#ECEFF4]'
                        : 'bg-[#20242B] border-white/8 text-[#A0A8B4] hover:text-[#ECEFF4]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Settings button */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="偏好設定（介面縮放、.pp 路徑、LUFS、防破音、快捷鍵與算圖策略）"
          className="h-9 px-2.5 sm:px-3 rounded-[8px] bg-[#171A1F] border border-white/10 hover:bg-[#20242B] text-[#ECEFF4] text-[13px] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Settings className="w-4 h-4 text-[#A0A8B4] shrink-0" strokeWidth={1.7} />
          <span>設定</span>
        </button>
      </div>
    </header>
  );
}
