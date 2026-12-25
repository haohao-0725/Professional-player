import { useState } from 'react';
import {
  AlertTriangle,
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
  devices: AudioDeviceInfo[];
  selectedDeviceName: string | null;
  selectedChannelPairStart: number;
  streamFormat: ActiveStreamFormat;
  underrunCount: number;
  testTone: TestToneMode;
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
  devices,
  selectedDeviceName,
  selectedChannelPairStart,
  streamFormat,
  underrunCount,
  testTone,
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
    <header className="h-14 shrink-0 bg-[#0D0F12] border-b border-white/8 px-4 flex items-center justify-between gap-4 select-none">
      {/* Left: Flat geometric brand mark + product title + active project */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-[6px] bg-[#171A1F] border border-white/12 flex items-end justify-center gap-[2px] px-1.5 py-1.5">
            <span className="w-[2.5px] h-2 bg-[#38BDF8] rounded-[1px]" />
            <span className="w-[2.5px] h-3.5 bg-[#38BDF8] rounded-[1px]" />
            <span className="w-[2.5px] h-4 bg-[#ECEFF4] rounded-[1px]" />
            <span className="w-[2.5px] h-2.5 bg-[#4CC38A] rounded-[1px]" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-semibold tracking-tight text-[#ECEFF4]">
              Professional Player
            </span>
            <span className="font-mono-num text-[11px] text-[#737C8A]">PP</span>
          </div>
        </div>

        {projectName && (
          <>
            <span className="h-4 w-px bg-white/10 shrink-0" />
            <span
              className="text-[13px] text-[#A0A8B4] truncate max-w-[200px]"
              title={projectName}
            >
              {projectName}
            </span>
          </>
        )}
      </div>

      {/* Right: Output hardware lock strip + technical telemetry + test tone + settings */}
      <div className="flex items-center gap-2 min-w-0">
        {/* Connection / disconnect honest status */}
        {!streamFormat.connected ? (
          <div
            className="flex items-center gap-1.5 px-2.5 h-8 rounded-[6px] bg-[#E5484D]/15 border border-[#E5484D]/45 text-[#FCA5A5] text-[12px] shrink-0"
            title={streamFormat.lastError ?? '輸出裝置未連接'}
          >
            <AlertTriangle className="w-4 h-4 text-[#E5484D] shrink-0" strokeWidth={1.6} />
            <span>輸出中斷（已鎖定暫停）</span>
          </div>
        ) : (
          <div
            className="hidden xl:flex items-center gap-2 px-2.5 h-8 rounded-[6px] bg-[#171A1F] border border-white/8 text-[12px] font-mono-num text-[#A0A8B4] shrink-0"
            title={`驅動：${streamFormat.hostName} · 取樣率：${streamFormat.sampleRateHz} Hz · 格式：${streamFormat.sampleFormat} · 緩衝：${streamFormat.bufferFrames} frames`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#4CC38A]" />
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
        <div className="flex items-center gap-1.5 bg-[#171A1F] border border-white/10 rounded-[8px] px-2 h-8">
          <Volume2 className="w-4 h-4 text-[#737C8A] shrink-0" strokeWidth={1.6} />
          <select
            aria-label="選擇音訊輸出裝置"
            className="bg-transparent text-[12px] text-[#ECEFF4] outline-none max-w-[210px] truncate cursor-pointer"
            value={selectedDeviceName ?? ''}
            onChange={(e) => {
              const val = e.target.value === '' ? null : e.target.value;
              onSelectDevice(val, 0);
              e.currentTarget.blur();
            }}
          >
            <option value="" className="bg-[#171A1F] text-[#ECEFF4]">
              系統預設（{devices.find((d) => d.isDefault)?.name ?? streamFormat.deviceName}）
            </option>
            {devices.map((dev) => (
              <option key={dev.id} value={dev.name} className="bg-[#171A1F] text-[#ECEFF4]">
                {dev.name}
              </option>
            ))}
          </select>

          {channelPairs.length > 1 && (
            <>
              <span className="h-3.5 w-px bg-white/10" />
              <select
                aria-label="選擇輸出聲道對"
                className="bg-transparent text-[12px] font-mono-num text-[#38BDF8] outline-none cursor-pointer"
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
            className="p-1 text-[#737C8A] hover:text-[#ECEFF4] rounded transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
        </div>

        {/* Line-check test tone selector */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowToneMenu((v) => !v)}
            title="演前線路測試音（1 kHz -20 dBFS）"
            className={`h-8 px-2.5 rounded-[8px] border text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
              testTone !== 'off'
                ? 'bg-[#E5B53B]/15 border-[#E5B53B]/50 text-[#FDE047]'
                : 'bg-[#171A1F] border-white/10 text-[#A0A8B4] hover:text-[#ECEFF4] hover:bg-[#20242B]'
            }`}
          >
            <Radio className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>{testTone === 'off' ? '線路測試' : `測試音 ${TEST_TONE_OPTIONS.find((o) => o.mode === testTone)?.label}`}</span>
          </button>

          {showToneMenu && (
            <div className="absolute right-0 mt-1.5 w-52 rounded-[10px] bg-[#171A1F] border border-white/12 p-2.5 shadow-xl z-40">
              <div className="text-[12px] text-[#A0A8B4] mb-2">
                線路測試音（1 kHz · -20 dBFS）
              </div>
              <div className="grid grid-cols-4 gap-1">
                {TEST_TONE_OPTIONS.map((opt) => (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => {
                      onSetTestTone(opt.mode);
                      if (opt.mode === 'off') setShowToneMenu(false);
                    }}
                    className={`h-7 rounded-[6px] text-[12px] font-mono-num border transition-colors cursor-pointer ${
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
          title="偏好設定（.pp 路徑、LUFS、防破音、快捷鍵與算圖策略）"
          className="h-8 px-2.5 rounded-[8px] bg-[#171A1F] border border-white/10 hover:bg-[#20242B] text-[#ECEFF4] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4 text-[#A0A8B4]" strokeWidth={1.6} />
          <span>設定</span>
        </button>
      </div>
    </header>
  );
}
