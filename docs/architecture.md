# 系統架構

狀態：**Proposed**（對應 [ADR-0002](adr/0002-repository-layout.md)、[ADR-0003](adr/0003-tech-stack-and-audio-engine.md)、[ADR-0004](adr/0004-project-storage-and-cache.md)，待使用者確認後轉為 `Accepted`）。

## 技術棧總覽

| 層 | 技術（建議方案） | 職責 |
| --- | --- | --- |
| `core/` | 純 Rust library crate（`pa-core`，零 IO） | 專案／歌單資料模型、排序、播完策略、音量包絡線計算、LUFS 增益數學、Transport 狀態機 |
| `audio/` | 原生 Rust library crate（`pa-audio`） | `symphonia` 解碼、`rubato` 重取樣、`ebur128` LUFS 分析、波形金字塔提取、`cpal` 跨平台輸出（WASAPI / CoreAudio）與 Null 模擬後端 |
| `apps/desktop/` | Tauri 2（`src-tauri`）+ React 19 / TypeScript / Vite / Tailwind CSS 4 | 桌面應用程式殼、IPC 指令橋接、高頻遙測推播、Canvas 波形＋節點編輯器與現場控場介面 |
| `apps/cli/` | Rust binary crate（選用） | 開發與除錯用命令列工具（裝置列舉、單檔 LUFS 檢查、無 UI 播放壓力測試） |

## 系統分層圖

```mermaid
flowchart TD
  subgraph UI["apps/desktop（React / TS / Tailwind）"]
    TOP["頂部輸出鎖定與狀態列<br/>裝置 / 規格 / 電平 / 主音量"]
    PROJ["左側多專案與資料夾核對面板"]
    WAVE["中央波形與節點音量包絡線畫布"]
    LIST["歌單／Cue 清單<br/>自由排序 / 播完動作 / LUFS 讀數"]
    KEYS["全域現場快捷鍵控制器<br/>Space / Arrow / Mute"]
  end

  subgraph TAURI["apps/desktop/src-tauri（應用服務層）"]
    IPC["Tauri Commands & Telemetry Events"]
    FS["專案 JSON 讀寫 / 本機資料夾監看 / 分析快取"]
    WORKERS["背景分析執行緒池<br/>Waveform + EBU R128 LUFS"]
  end

  subgraph CORE["core/（純邏輯，嚴格零 IO）"]
    MODEL["Project / Track / SortOrder / EndAction"]
    ENV["VolumeEnvelope 節點內插與 Undo"]
    LOUD["LUFS Target Gain & Headroom Math"]
    TRANS["Transport 狀態機"]
  end

  subgraph AUDIO["audio/（原生即時音訊管線）"]
    DEC["解碼執行緒<br/>symphonia + rubato"]
    RB[("Lock-free RingBuffer")]
    DSP["即時 DSP 處理<br/>LUFS Trim + Envelope + Master + Micro-Fade + Limiter"]
    OUT["AudioOutput Trait<br/>WASAPI / CoreAudio / Null"]
  end

  UI <-->|"IPC / 60fps 電平與播放位置"| IPC
  IPC --> CORE
  IPC --> FS
  IPC --> WORKERS
  WORKERS -->|"波形 / LUFS 快取"| FS
  IPC -->|"無鎖參數快照 / Seek 指令"| DEC
  DEC -->|"解碼後 f32 PCM"| RB
  RB --> DSP
  ENV -.->|"取樣點增益曲線"| DSP
  LOUD -.->|"Trim dB"| DSP
  DSP --> OUT
```

## 即時音訊執行緒模型（為何不採用瀏覽器 `<audio>`）

現場 PA 播放對**穩定度、輸出可控性與零爆音**的要求遠高於一般網頁播放：

1. **獨立高優先權音訊執行緒（Audio Callback Thread）**：
   - 僅從無鎖環狀緩衝區（`ringbuf`）讀取已解碼並重取樣至目標取樣率的 `f32` PCM 樣本。
   - 嚴禁任何 `Mutex::lock`、heap allocation、檔案系統讀寫或 Tauri IPC 呼叫。
   - 所有控制變更（Play/Pause、Seek、Master Volume、Envelope 節點編輯、LUFS 開關）皆透過原子值或雙緩衝無鎖快照（atomic / lock-free parameter swap）傳入，並經過 **5–10 ms 平滑微淡變（de-zippering / micro-fade）** 消除一切切音爆音。
2. **背景解碼執行緒（Decoder Thread）**：
   - 負責開啟音檔、以 `symphonia` 串流解碼（WAV / FLAC / MP3 / AAC / M4A / OGG / AIFF / ALAC），必要時透過 `rubato` 高品質重取樣至輸出裝置取樣率，預先填滿環狀緩衝區（例如 1–2 秒緩衝，同時對 Seek 支援瞬間清空重填）。
3. **背景分析執行緒池（Analyzer Pool）**：
   - 匯入資料夾時，以低於即時播放的優先權於背景逐檔計算：
     - **ITU-R BS.1770-4 / EBU R128 Integrated LUFS** 與 **True Peak（dBTP）**
     - **多解析度波形金字塔（Peak + RMS）**
   - 結果以檔案指紋（檔名＋檔案大小＋修改時間＋檔頭快速雜湊）存入本機快取；下次開啟專案直接秒載，完全不重新掃描。
4. **訊號增益鏈（Gain Staging Pipeline）**：

```mermaid
flowchart LR
  PCM["解碼與重取樣後 PCM (f32)"] --> LUFS["1. LUFS 對齊增益<br/>(Target - Integrated)"]
  LUFS --> TRIM["2. 單曲手動 Trim (dB)"]
  TRIM --> ENV["3. 波形節點音量包絡線<br/>Envelope(t)"]
  ENV --> FADE["4. 播放／暫停／靜音微淡變<br/>(5–10 ms 零爆音)"]
  FADE --> LIM["5. True Peak 安全限幅器<br/>(可選，預設 -1.0 dBTP)"]
  LIM --> MASTER["6. 主輸出音量 (對數推桿) & Mute"]
  MASTER --> METER["7. 輸出電平與短期 LUFS 取樣"]
  METER --> DEV["8. 實體音訊裝置<br/>(指定聲道對 Out 1-2 / 3-4...)"]
```

## 音訊輸出品質與防呆機制

- **明確指定輸出對象**：直接列舉系統 WASAPI（Windows）與 CoreAudio（macOS）裝置，支援指定多聲道介面的輸出聲道對（例如 USB 混音器或 Dante 的 `Ch 1-2`、`Ch 3-4`）。
- **誠實呈現輸出規格**：常駐顯示目前實際啟用的 `驅動模式 · 取樣率 · 位元格式 · 緩衝延遲 (ms)`。
- **斷線鎖定保護**：當目前綁定的外接音訊介面突然拔除時，引擎立即暫停播放並於頂部發出醒目斷線警告，**絕不偷偷切回筆電內建喇叭**；待介面重新接回或由 PA 手動切換裝置後才恢復。
- **零欠載監控**：即時統計音訊 callback underrun（xrun）次數與輸出是否觸發 True Peak 限幅。

## 跨平台打包與發佈（Windows / macOS）

參考 `DMX512-USB` 的驗證模式，透過 GitHub Actions（`.github/workflows/release.yml`）在打上 `v*` tag 時自動建置雙平台發佈檔：

- **Windows（64-bit）**：Tauri 2（系統內建 WebView2），產出可攜式單檔 `.exe`（與選用 `.msi` / `.exe` 安裝包）。
- **macOS（Universal：Apple Silicon + Intel）**：Tauri 2（系統內建 WKWebView），產出 `universal-apple-darwin` `.dmg`。
