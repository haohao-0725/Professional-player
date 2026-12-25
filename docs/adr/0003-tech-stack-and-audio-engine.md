---
id: ADR-0003
title: 技術棧與原生 Rust 音訊引擎選型
status: accepted
date: 2026-12-26
related: [ADR-0002, ADR-0004]
---

# ADR-0003：技術棧與原生 Rust 音訊引擎選型

## 背景

Professional Player（PP）定位為現場 PA 專業音樂播放軟體，需同時支援 **Windows 與 macOS**，並滿足以下關鍵需求：

- 穩定、低延遲且零爆音的即時音訊播放（不受 UI 重繪高解析波形或捲動歌單影響）
- 預設嚴格**非破壞性唯讀原檔**，所有響度補償與節點音量於即時 32-bit 浮點管線精準運算
- 明確指定實體輸出音訊裝置與多聲道介面聲道對，即時呈現實際取樣率、位元格式與裝置健康狀態
- 精準的 ITU-R BS.1770-4 / EBU R128 LUFS 響度分析與多模式即時表頭（dBFS / LUFS / 類比 VU 指針）
- 遵循 `unslop`（HTML / CSS / Tailwind）的克制專業介面品質規範

## 決策驅動因素

1. **原檔安全與音訊品質**：絕不破壞原始音檔，高精度浮點 DSP 運算與高品質重取樣
2. **現場穩定度與零爆音**：音訊播放運行於獨立即時執行緒，不因 UI 重繪而斷音或產生爆音
3. **跨平台硬體控制**：在 Windows（WASAPI）與 macOS（CoreAudio）上皆能可靠列舉並鎖定外接音訊介面與聲道
4. **跨平台打包乾淨度**：純 Rust 音訊工具鏈，無外部 FFmpeg 依賴，利於 Windows `.exe` 與 macOS Universal `.dmg` 自動建置

## 選項

### 選項 A：Rust 原生音訊引擎（`symphonia` + `rubato` + `ebur128` + `cpal`）+ Tauri 2 + React/TS/Tailwind

- 優點：
  - 音訊完全在原生 Rust 獨立執行緒運作，無鎖環狀緩衝區＋零配置即時 DSP，完全擺脫瀏覽器 WebView 音訊 API 限制
  - `symphonia` 為純 Rust 多格式解碼器（WAV / FLAC / MP3 / AAC / M4A / OGG / AIFF / ALAC），唯讀原檔且免外部 FFmpeg
  - `rubato` 提供高品質重取樣，確保 44.1 kHz / 48 kHz / 96 kHz 音檔準確匹配現場介面取樣率
  - `ebur128` 提供標準 ITU-R BS.1770-4 / EBU R128 響度與 True Peak 量測
  - `cpal` 原生支援 Windows WASAPI 與 macOS CoreAudio，可存取多聲道介面並偵測斷線
  - Tauri 2 搭配 React 19 / TypeScript / Vite / Tailwind CSS 4，安裝包輕量，並可完整執行 `unslop` 介面審查與 HiDPI Canvas 波形／表頭繪製
- 缺點：
  - 即時音訊執行緒與無鎖緩衝設計技術門檻高於瀏覽器 `<audio>` 標籤

### 選項 B：Tauri 2 + 前端 Web Audio API / HTML `<audio>`

- 優點：初期原型快
- 缺點：macOS WKWebView 無法可靠切換外接介面與多聲道對、無法顯示真實硬體取樣率與欠載計數、大檔記憶體負擔重且易受渲染執行緒影響

### 選項 C：Electron 或 C++ / JUCE

- 優點：JUCE 音訊生態成熟
- 缺點：Electron 體積龐大；C++ / JUCE 無法直接運用 `unslop` Web 工具鏈且跨平台開發迭代較慢

## 決策

選擇 **選項 A：純 Rust 原生音訊引擎 + Tauri 2 + React / TypeScript / Tailwind CSS**。

核心 Rust crates：
- 解碼：`symphonia`（MPL-2.0，純 Rust）
- 高品質重取樣：`rubato`（MIT，純 Rust）
- 響度分析：`ebur128`（MIT，純 Rust）
- 跨平台音訊裝置：`cpal`（Apache-2.0）
- 無鎖環狀緩衝：`ringbuf`（MIT / Apache-2.0）
- 無損 WAV 算圖輸出（供使用者主動匯出用）：`hound`（Apache-2.0，純 Rust）

## 後果

- 正面：兼具非破壞性廣播級音質、零爆音穩定度、精準硬體輸出監控與跨雙平台輕量發佈。
- 負面 / 代價：Phase 1 需完整建立原生音訊管線與無音效卡自動化測試後端。
- 需要的後續工作：於 Phase 1 建立 `pp-core`、`pp-audio` 與 `pp-cli` 並完成完整單元測試。
