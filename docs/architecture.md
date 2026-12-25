# 系統架構

狀態：**Accepted**（對應 [ADR-0002](adr/0002-repository-layout.md)、[ADR-0003](adr/0003-tech-stack-and-audio-engine.md)、[ADR-0004](adr/0004-project-storage-and-cache.md)）。

## 技術棧總覽

| 層 | 技術 | 職責 |
| --- | --- | --- |
| `core/` | 純 Rust library crate（`pp-core`，零 IO） | `.pp` 專案／歌單資料模型、排序、播完規則、音量包絡線數學、LUFS 增益與防破音數學、設定模型、Transport 狀態機 |
| `audio/` | 原生 Rust library crate（`pp-audio`） | `symphonia` 解碼、`rubato` 重取樣、`ebur128` LUFS 分析、高解析雙層波形提取、即時 DSP（微淡變／包絡線／安全限幅器／dBFS·LUFS·類比 VU 表頭）、`hound` 無損算圖匯出、`cpal` 跨平台輸出（WASAPI / CoreAudio）與 Null 測試後端 |
| `apps/desktop/` | Tauri 2（`pp-desktop`）+ React 19 / TypeScript / Vite / Tailwind CSS 4 | 桌面應用程式殼、IPC 指令橋接、高頻遙測推播、HiDPI 波形與節點編輯器、多模式視覺化表頭（dBFS / LUFS / VU 指針）與現場控場介面 |
| `apps/cli/` | Rust binary crate（`pp-cli`） | 開發與除錯用命令列工具（裝置列舉、單檔 LUFS 與波形檢查、無 UI 播放與算圖驗證） |

## 系統分層圖

```mermaid
flowchart TD
  subgraph UI["apps/desktop（React / TS / Tailwind）"]
    TOP["頂部輸出鎖定與狀態列<br/>裝置 / 聲道對 / 規格 / 設定"]
    PROJ["左側多專案（.pp）與資料夾核對面板"]
    WAVE["中央高解析可縮放波形與節點音量包絡線"]
    METER["右側多模式表頭（dBFS / LUFS / 類比 VU）與主音量推桿"]
    LIST["下方歌單清單<br/>自由排序 / 播完動作 / LUFS / 算圖匯出"]
    KEYS["防失焦全域現場快捷鍵<br/>Space / Shift+Space / 方向鍵 / Mute"]
  end

  subgraph TAURI["apps/desktop/src-tauri（應用服務層）"]
    IPC["Tauri Commands & 60fps Telemetry Events"]
    FS[".pp 專案檔讀寫 / 系統設定 / 資料夾掃描 / 分析快取"]
    WORKERS["背景分析執行緒池<br/>Waveform Pyramid + EBU R128 LUFS"]
  end

  subgraph CORE["core/（pp-core，純邏輯零 IO）"]
    MODEL["Project / Track / SortOrder / EndAction / IgnoredOriginals"]
    ENV["VolumeEnvelope 節點內插與 Undo/Redo"]
    LOUD["LUFS Target Gain & Headroom Math"]
    TRANS["Transport 狀態機（播完自動跳下一首）"]
  end

  subgraph AUDIO["audio/（pp-audio，原生即時音訊管線）"]
    DEC["解碼執行緒<br/>symphonia + rubato"]
    RB[("Lock-free RingBuffer")]
    DSP["即時 DSP 處理<br/>LUFS Trim + Envelope + Micro-Fade + FadeOut + Limiter + Master"]
    MET["即時表頭運算<br/>dBFS / True Peak / Momentary & Short-Term LUFS / Analog VU Ballistics"]
    OUT["AudioOutput Trait<br/>WASAPI / CoreAudio / Null"]
  end

  UI <-->|"IPC / 30-60Hz 遙測"| IPC
  IPC --> CORE
  IPC --> FS
  IPC --> WORKERS
  WORKERS -->|"指紋快取"| FS
  IPC -->|"無鎖參數快照 / Seek 指令"| DEC
  DEC -->|"32-bit float PCM"| RB
  RB --> DSP
  ENV -.->|"取樣點增益曲線"| DSP
  LOUD -.->|"Trim dB"| DSP
  DSP --> MET
  DSP --> OUT
```

## 即時音訊執行緒模型與非破壞性保證

1. **原檔絕對唯讀**：解碼與分析皆以唯讀檔案控制代碼開啟使用者音檔，日常調整 LUFS 與包絡線節點完全在即時 32-bit 浮點 DSP 管線動態計算，零損耗、零改寫原始音檔。
2. **獨立高優先權音訊執行緒（Audio Callback Thread）**：
   - 僅從無鎖環狀緩衝區（`ringbuf`）讀取已解碼並重取樣至目標取樣率的 `f32` PCM 樣本。
   - 嚴禁任何 `Mutex::lock`、heap allocation、檔案 IO 或 IPC 呼叫。
   - 所有控制變更皆透過原子變數與無鎖快照傳入，並經過可設定的 **微淡變（預設 10 ms）** 消除切音爆音；`Shift + Space` 則觸發平滑 **淡出暫停（預設 2000 ms）**。
3. **即時三合一專業表頭引擎**：
   - **dBFS / True Peak**：逐幀偵測左右聲道瞬時峰值、峰值保持（Peak Hold）、RMS 能量與限幅器增益衰減（GR）。
   - **LUFS**：遵循 ITU-R BS.1770-4 K-weighting 濾波器即時計算 `400 ms` Momentary LUFS 與 `3 s` Short-Term LUFS。
   - **Analog VU Ballistics**：依 IEC 60268-17 規範實作 `300 ms` 積分響應與阻尼物理模型，提供流暢真實的左右聲道類比跳動指針讀數（可於設定自訂 `0 VU` 校準基準，如 `-14` / `-18` / `-20 dBFS`）。
4. **播完自動跳轉流程**：
   - 當曲目播至最後一幀時，引擎發送 `TrackFinished` 事件至狀態機：介面與引擎自動切換至下一首並歸零至 `00:00`，再依該曲目（或專案預設）設定決定「暫停待命（`PauseAndCueNext`）」或「立即接續播放（`AutoContinue`）」。

## 訊號增益鏈（Gain Staging Pipeline）

```mermaid
flowchart LR
  PCM["解碼與重取樣後 f32 PCM"] --> LUFS["1. LUFS 對齊增益<br/>(Target - Integrated)"]
  LUFS --> TRIM["2. 單曲手動 Trim (dB)"]
  TRIM --> ENV["3. 波形節點音量包絡線<br/>Envelope(t)"]
  ENV --> FADE["4. 播放／暫停／淡出暫停平滑斜坡"]
  FADE --> LIM["5. True Peak 安全限幅器<br/>(預設 -1.0 dBTP，可自訂)"]
  LIM --> MASTER["6. 主輸出音量 (對數推桿) & Mute"]
  MASTER --> METER["7. dBFS / LUFS / VU 表頭量測"]
  METER --> DEV["8. 實體音訊裝置<br/>(指定聲道對 Out 1-2 / 3-4...)"]
```

## 跨平台打包與發佈（Windows / macOS）

透過 GitHub Actions（`.github/workflows/release.yml`）在打上 `v*` tag 時自動建置雙平台發佈檔：

- **Windows（64-bit）**：Tauri 2（系統內建 WebView2），產出可攜式單檔 `professional-player.exe`。
- **macOS（Universal：Apple Silicon + Intel）**：Tauri 2（系統內建 WKWebView），產出 `universal-apple-darwin` `.dmg`。
