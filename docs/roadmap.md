# 路線圖

本檔同時是任務清單。完成一項就打勾，並在後面附上 commit 或研究紀錄連結。
每個 Phase 完成時更新 `CHANGELOG.md` 並打 tag（見 [git 規範](conventions/git.md#版本與-tag)）。

```mermaid
flowchart LR
  P0["Phase 0<br/>工作區與架構確認 ✅"] --> P1["Phase 1<br/>pp-core + pp-audio + CLI"]
  P1 --> P2["Phase 2<br/>桌面基礎播放與 .pp 專案"]
  P2 --> P3["Phase 3<br/>波形、節點音量、LUFS 與多模式表頭"]
  P3 --> P4["Phase 4<br/>輸出打磨、驗證與雙平台發佈"]
```

## Phase 0：工作區準備與架構確認 ✅

目標：建立乾淨、可持續演進的 repo 結構、Git 規則、文件體系與技術共識。

- [x] 建立目錄結構、`.editorconfig`、`.gitattributes`、`.gitignore`
- [x] 建立 `.githooks/`（`commit-msg`、`pre-commit`）與 Windows / macOS 設定腳本
- [x] 建立 `AGENTS.md`、專案專用 skills（`write-spec`、`record-decision`、`finish-task`、`log-research`）並匯入 `unslop`（CC BY 4.0）
- [x] 定名 **Professional Player（PP）**，確認 [ADR-0002](adr/0002-repository-layout.md)、[ADR-0003](adr/0003-tech-stack-and-audio-engine.md)、[ADR-0004](adr/0004-project-storage-and-cache.md) 與 [UI 設計方向](design/ui-direction.md)
- [x] 完成規格文件 `SPEC-0001`、`SPEC-0002`、`SPEC-0003`

## Phase 1：純邏輯 Core 與原生 Rust 音訊引擎（`pp-core` + `pp-audio` + `pp-cli`） ✅

詳見 [SPEC-0001](specs/SPEC-0001-core-and-audio-engine.md)（`done`）。

- [x] 建立 Cargo Workspace（`core/`、`audio/`、`apps/cli/`）
- [x] `pp-core`：`.pp` 專案／歌單模型、自訂排序、逐曲結束行為（`PauseAndCueNext` / `AutoContinue` / `Loop`）、`ignored_originals` 過濾與資料夾差異比對
- [x] `pp-core`：音量包絡線（節點編輯、內插求值、Undo/Redo、`.ppfx` 側檔）、LUFS 目標增益與 True Peak 防破音計算、對數主音量曲線、設定模型與 Transport 狀態機
- [x] `pp-audio`：多格式唯讀串流解碼（`symphonia`）、高品質重取樣（sinc）、無鎖環狀緩衝區
- [x] `pp-audio`：EBU R128 Integrated LUFS + True Peak 分析器與高解析雙層波形提取器（Peak + RMS）
- [x] `pp-audio`：即時 DSP（LUFS Trim + 單曲 Trim + Envelope + 微淡變 + 平順淡出暫停 + True Peak 安全限幅器 + dBFS / LUFS / 類比 VU 物理阻尼表頭）
- [x] `pp-audio`：無損 WAV 算圖匯出器（支援另建新檔或原子覆蓋）
- [x] `pp-audio`：`cpal` 輸出後端（WASAPI / CoreAudio、聲道對選擇、斷線偵測、線路測試音）＋ Null 測試後端
- [x] `pp-cli`：命令列驗證工具（裝置列舉、LUFS/波形分析、算圖）

## Phase 2：桌面版基礎介面、`.pp` 多專案管理與現場播控（`apps/desktop`） ✅

詳見 [SPEC-0002](specs/SPEC-0002-desktop-playback-and-projects.md)（`done`）。

- [x] 初始化 Tauri 2 + React 19 + TypeScript + Vite + Tailwind CSS 4 專案殼與 Rust IPC 介面
- [x] 多專案管理（單副檔名 `.pp`，預設存於設定指定之音樂目錄外位置）：建立／切換／重新命名／刪除／匯入／匯出、連結本機資料夾、即時掃描核對（`Ready` / `New` / `Missing` / `IgnoredOriginal`）
- [x] 自由排序歌單（拖曳排序＋鍵盤按鈕微調）、行內備註、播完自動跳轉下一首並依設定決定暫停待命或續播
- [x] 防失焦全域快捷鍵：`Space` 播放／暫停、`Shift + Space` 平順淡出暫停、`←`/`→` 快退快進、`↑`/`↓` 選曲、`Home` 歸零、`M` 靜音（點過任何 UI 元件皆不失效）
- [x] 完整設定頁：`.pp` 存檔路徑、LUFS / True Peak / 保護模式、微淡變與淡出時間、快進步進、VU 校準、算圖政策（另建新檔並自動忽略原檔 vs 覆蓋原檔）

## Phase 3：高解析波形、節點音量自動化、LUFS 與多模式專業表頭 ✅

詳見 [SPEC-0003](specs/SPEC-0003-waveform-envelope-lufs-and-meters.md)（`done`）。

- [x] 高解析 HiDPI Canvas 雙層波形（Peak + RMS），支援本機指紋快取、時間與 dB 刻度、點擊／拖曳跳轉與最高 16x 縮放捲動
- [x] 波形上互動式節點音量包絡線（雙擊或新增模式加入節點、拖曳調整時間與 dB、磁吸 `0.0 dB`、4 點快速壓低、右鍵刪除、Undo/Redo、Bypass A/B 比較、即時預覽增益後輪廓、單曲 `.ppfx` 匯出與算圖按鈕）
- [x] 可切換式專業表頭機架：**dBFS / True Peak**、**LUFS（M / S / I）**、**類比跳動指針 VU（Analog VU）** 與 **全覽模式**
- [x] LUFS 控制整合：顯示每首曲目 LUFS / True Peak / 自動補償 dB、單曲與專案開關、一鍵算圖（自動隱藏原檔且保留原檔路徑）

## Phase 4：輸出品質強化、實戰驗證與雙平台發佈 ✅

- [x] 頂部常駐輸出列強化：裝置與聲道對選擇、欠載（xrun）監控、裝置斷線鎖定警示、演前線路測試音（L / R / Stereo `-20 dBFS`）
- [x] 完整 `unslop` 設計與 CJK 排版審查
- [x] 全自動化測試通過（`cargo test --workspace`、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`）
- [x] 建立 `.github/workflows/release.yml` 支援 Windows 64-bit `.exe` 與 macOS Universal `.dmg` 自動建置
- [x] 編譯並驗證 Windows 可執行檔 `target/release/professional-player.exe`
