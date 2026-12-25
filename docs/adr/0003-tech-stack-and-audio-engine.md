---
id: ADR-0003
title: 技術棧與原生 Rust 音訊引擎選型
status: proposed
date: 2026-12-26
related: [ADR-0002, ADR-0004]
---

# ADR-0003：技術棧與原生 Rust 音訊引擎選型

## 背景

本軟體定位為現場 PA 專業音樂播放工具，需同時支援 **Windows 與 macOS**，並滿足以下關鍵技術需求：

- 穩定、低延遲且零爆音的即時音訊播放（不受 UI 重繪波形或捲動歌單影響）
- 明確指定實體輸出音訊裝置與多聲道介面聲道對，顯示實際取樣率、位元格式與裝置狀態
- 精準的 ITU-R BS.1770-4 / EBU R128 LUFS 響度分析與即時對齊
- 波形上直接編輯節點式音量包絡線並即時生效
- 遵循 `unslop`（以 HTML / CSS / Tailwind 為主）的高質感專業 UI 審查流程

## 決策驅動因素

1. **現場穩定度與零爆音**：音訊播放絕不能因畫面更新或瀏覽器背景節流而中斷或產生爆音
2. **輸出對象與音質可控性**：在 Windows（WASAPI）與 macOS（CoreAudio）上皆能可靠列舉並鎖定外接音訊介面與聲道
3. **跨平台建置乾淨度**：優先選用純 Rust 音訊工具鏈，避免外部 FFmpeg / C 函式庫在雙平台打包踩雷
4. **UI 品質與開發效率**：直接沿用 `DMX512-USB` 驗證成功的 `Tauri 2 + React + TypeScript + Tailwind CSS` + `unslop` 工作流

## 選項

### 選項 A（建議）：Rust 原生音訊引擎（`symphonia` + `rubato` + `ebur128` + `cpal`）+ Tauri 2 + React/TS/Tailwind

- 優點：
  - 與 `DMX512-USB` 技術棧完全對齊（Rust + Tauri 2 + React 19 + TS + Vite + Tailwind CSS 4），打包體積小、雙平台 CI 流程成熟
  - 音訊完全在原生 Rust 獨立執行緒運作，完全擺脫 WebView2 / WKWebView 瀏覽器音訊 API 的裝置選擇限制與重繪卡頓風險
  - `symphonia` 為純 Rust 多格式解碼器（WAV / FLAC / MP3 / AAC / M4A / OGG / AIFF / ALAC），免綁外部 FFmpeg
  - `cpal` 原生支援 Windows WASAPI（含 Shared/Exclusive 評估）與 macOS CoreAudio，可存取多聲道介面與即時裝置狀態
  - 前端為標準 Web 技術，可完整套用 `unslop` 設計規範與高效能 HiDPI Canvas 波形＋節點互動
- 缺點：
  - 即時音訊執行緒與無鎖緩衝設計技術門檻高於直接丟給 `<audio>` 標籤
  - WASAPI Exclusive 模式與不同外接音效卡的取樣率協商需在實機驗證（將於 `docs/research/` 留紀錄）

### 選項 B：Tauri 2 + 前端 Web Audio API / HTML `<audio>`

- 優點：開發初期最快
- 缺點：
  - macOS WKWebView 對 `HTMLMediaElement.setSinkId()` 支援度極差，無法可靠切換外接音訊介面與多聲道對
  - 無法取得真實硬體取樣率、位元格式與欠載計數，且無法支援 WASAPI Exclusive
  - 長時間大檔（如 60 分鐘 24-bit WAV）在 WebView 記憶體開銷大且易受渲染執行緒影響

### 選項 C：Electron + Node 原生音訊模組（或 C++ / JUCE）

- 優點：JUCE 音訊生態成熟
- 缺點：Electron 安裝包龐大；C++ / JUCE 無法直接運用 `unslop` HTML/CSS 設計工作流且與參考專案技術路線偏離

## 決策

**待使用者決定**（強烈建議採納 **選項 A：純 Rust 原生音訊引擎 + Tauri 2 + React / TypeScript / Tailwind CSS**）。

預定核心 Rust crates 候選清單（Phase 1 實作前會確認最新穩定版本與授權）：

- 音訊解碼：`symphonia`（MPL-2.0，純 Rust）
- 高品質重取樣：`rubato`（MIT，純 Rust）
- 響度分析（EBU R128 / ITU-R BS.1770-4）：`ebur128`（MIT，純 Rust）
- 音訊裝置輸出：`cpal`（Apache-2.0）
- 無鎖環狀緩衝區：`ringbuf`（MIT / Apache-2.0）

## 後果

- 正面：同時兼顧廣播級音訊穩定度、精準硬體輸出控制、跨 Windows/macOS 輕量打包與 `unslop` 頂級介面工藝。
- 負面 / 代價：Phase 1 需扎實完成原生音訊管線與離線測試，前期投入略高，但後續所有功能（LUFS、包絡線、微淡變、限幅器）皆可乾淨疊加於同一套 DSP 鏈。
- 需要的後續工作：使用者確認後將本 ADR 轉為 `accepted`，建立 `SPEC-0001` 並初始化 Cargo Workspace。
