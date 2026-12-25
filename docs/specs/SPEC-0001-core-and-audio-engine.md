---
id: SPEC-0001
title: 純邏輯核心（pp-core）、原生音訊引擎（pp-audio）與診斷 CLI
status: ready
phase: 1
created: 2026-12-26
updated: 2026-12-26
related: [ADR-0002, ADR-0003, ADR-0004]
---

# SPEC-0001：純邏輯核心（`pp-core`）、原生音訊引擎（`pp-audio`）與診斷 CLI

## 摘要

建立 Professional Player（PP）的無 IO 領域核心 crate（`pp-core`）、純 Rust 原生低延遲音訊引擎（`pp-audio`）與診斷用 CLI（`pp-cli`），提供非破壞性即時播控、EBU R128 LUFS 分析、高解析波形提取、節點包絡線 DSP、多模式即時表頭量測與無損算圖能力。

## 目標

- 透過純邏輯 `pp-core` 管理 `.pp` 專案模型、歌單排序、逐曲結束行為、`ignored_originals` 過濾、音量包絡線內插與 Undo/Redo、LUFS 增益數學、設定與 Transport 狀態機。
- 透過 `pp-audio` 提供唯讀多格式串流解碼、高品質重取樣、零分配零阻塞即時播放、零爆音微淡變與平順淡出暫停、True Peak 保護、即時 dBFS / LUFS / 類比 VU 指針阻尼量測，以及無音效卡 Null 測試後端。
- 提供無損 24-bit WAV 離線算圖能力，支援「另建新檔」或「安全原子覆蓋」。

## 非目標

- 本規格不含 Tauri 桌面視窗與 React 前端 UI（見 `SPEC-0002`、`SPEC-0003`）。

## 需求

### 功能需求

| ID | 需求 | 優先度 |
| --- | --- | --- |
| FR-1 | `pp-core` 必須序列化／反序列化單一副檔名 `.pp` 專案檔（含 `schemaVersion: 1`）與 `.ppfx` 單曲調音側檔 | must |
| FR-2 | `pp-core` 必須支援自訂排序、行內備註、逐曲結束行為（`PauseAndCueNext` / `AutoContinue` / `Loop`）與 `ignored_originals` 原檔自動隱藏比對 | must |
| FR-3 | `pp-core` 必須實作節點音量包絡線 `(time_ms, gain_db)` 排序、線性 dB 內插與 Undo/Redo | must |
| FR-4 | `pp-core` Transport 狀態機於曲目播完時必須自動切換介面至下一首（位置歸零），並依結束行為決定保持暫停或續播 | must |
| FR-5 | `pp-audio` 必須以唯讀模式解碼 WAV / FLAC / MP3 / AAC / M4A / OGG / AIFF / ALAC 並自動重取樣至目標輸出取樣率 | must |
| FR-6 | `pp-audio` 必須計算標準 EBU R128 Integrated LUFS、True Peak（dBTP）及高解析雙層（Peak + RMS）波形資料 | must |
| FR-7 | `pp-audio` 即時 DSP 必須依序套用 LUFS 補償、單曲 Trim、節點包絡線、微淡變／淡出暫停、True Peak 安全限幅器與對數主音量，並輸出 dBFS / LUFS / Analog VU 即時遙測 | must |
| FR-8 | `pp-audio` 必須能列舉並輸出至指定 WASAPI / CoreAudio 裝置與聲道對，偵測斷線不自動切回預設喇叭，並提供 Null 測試後端與線路測試音 | must |
| FR-9 | `pp-audio` 必須支援將單曲 LUFS＋Trim＋包絡線算圖為無損 24-bit WAV（另建新檔或安全覆蓋 WAV 原檔） | must |

### 非功能需求

| ID | 需求 | 量測方式 |
| --- | --- | --- |
| NFR-1 | `pp-core` 與 `pp-audio` 在無實體音效卡環境下可執行 100% 自動化單元測試 | `cargo test --workspace` 全數通過 |
| NFR-2 | 播放／暫停／跳轉／靜音不得出現明顯單取樣階躍爆音 | 離線 DSP 測試驗證相鄰樣本斜坡平滑 |
| NFR-3 | 零 clippy 警告且 audio callback 無阻塞 | `cargo clippy --workspace --all-targets` 通過 |

## 驗收條件

- [ ] **AC-1**：Given 任意多節點音量包絡線與 LUFS 目標，When `pp-core` 計算指定時間點增益與限幅封頂，Then 回傳精準 dB 與線性倍率，且 Undo/Redo 完整還原節點狀態。
- [ ] **AC-2**：Given 一份含 3 首歌的歌單，第 1 首設為 `PauseAndCueNext`、第 2 首設為 `AutoContinue`，When 第 1 首播完，Then 狀態機自動跳至第 2 首 `00:00` 且處於暫停；When 第 2 首播完，Then 自動跳至第 3 首 `00:00` 且處於播放。
- [ ] **AC-3**：Given 合成的 `-18 dBFS` 標準立體聲正弦波 WAV 測試檔，When 執行 `pp-audio` 分析器，Then 量測之 Integrated LUFS 與 True Peak 落在標準誤差範圍內，且高解析波形 Peak/RMS 準確反映振幅。
- [ ] **AC-4**：Given 載入曲目並執行暫停、淡出暫停與 Seek，When 透過離線 DSP 引擎取樣輸出，Then 轉場皆平滑漸變無突變爆音，且 Analog VU / dBFS / LUFS 表頭皆產生合理數值。
- [ ] **AC-5**：Given 對曲目套用 `-6 dB` 節點並執行算圖匯出，When 以 `NewFileHideOriginal` 模式寫出 WAV，Then 原始檔案完全未被修改、新檔精準反映音量變化，且資料夾比對自動忽略原檔。
