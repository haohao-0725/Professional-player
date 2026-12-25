# 路線圖

本檔同時是任務清單。完成一項就打勾，並在後面附上 commit 或研究紀錄連結。
每個 Phase 完成時更新 `CHANGELOG.md` 並打 tag（見 [git 規範](conventions/git.md#版本與-tag)）。

```mermaid
flowchart LR
  P0["Phase 0<br/>工作區準備與架構確認"] --> P1["Phase 1<br/>Core + 原生音訊引擎"]
  P1 --> P2["Phase 2<br/>桌面基礎播放與歌單專案"]
  P2 --> P3["Phase 3<br/>LUFS 對齊、波形與節點音量"]
  P3 --> P4["Phase 4<br/>專業輸出品質、穩定度打磨與雙平台發佈"]
```

## Phase 0：工作區準備與架構確認 ← 進行中

目標：建立乾淨、可持續演進的 repo 結構、Git 規則、文件體系與技術共識，經使用者確認後開始寫程式。

- [x] 建立目錄結構、`.editorconfig`、`.gitattributes`、`.gitignore`
- [x] 建立 `.githooks/`（`commit-msg`、`pre-commit`）與 Windows / macOS 設定腳本
- [x] 建立 `AGENTS.md`、專案專用 skills（`write-spec`、`record-decision`、`finish-task`、`log-research`）並匯入 `unslop`（CC BY 4.0）
- [x] 完成初版 `vision.md`、`architecture.md`、`roadmap.md`、`glossary.md`、`ui-direction.md` 與待確認 ADR（0001–0004）
- [ ] 使用者審閱並確認開發重點、架構、UI 方向與待決選項（正式將 ADR-0002 / 0003 / 0004 轉為 `accepted`）

## Phase 1：純邏輯 Core 與原生 Rust 音訊引擎（`pa-core` + `pa-audio` + 選用 `pa-cli`）

目標：不依賴 UI，先把最核心、最不能出錯的聲音引擎、LUFS 與包絡線數學做穩並完成單元測試。

- [ ] 建立 Cargo Workspace（`core/`、`audio/`、`apps/cli/`）與基礎 CI 測試流程
- [ ] `pa-core`：專案／歌單模型、自訂排序、逐曲結束行為（播完暫停待命／自動接續／停止／循環）、資料夾差異比對邏輯
- [ ] `pa-core`：音量包絡線（節點編輯、內插求值、Undo/Redo）、LUFS 目標增益與 True Peak 防破音計算、對數主音量曲線、Transport 狀態機
- [ ] `pa-audio`：多格式串流解碼（`symphonia`）、高品質重取樣（`rubato`）、無鎖環狀緩衝區
- [ ] `pa-audio`：EBU R128 Integrated LUFS + True Peak 分析器與多解析度波形金字塔提取器
- [ ] `pa-audio`：即時 DSP（LUFS Trim + Envelope + 5–10 ms 零爆音微淡變 + True Peak 安全限幅器 + 即時電平量測）
- [ ] `pa-audio`：`cpal` 輸出後端（Windows WASAPI / macOS CoreAudio、多聲道對選擇、斷線偵測）＋ Null / Offline 測試後端

## Phase 2：桌面版基礎介面、多專案管理與現場播控（`apps/desktop`）

目標：完成可實際在現場順手播放的桌面主程式（遵守 `unslop` 審查）。

- [ ] 初始化 Tauri 2 + React 19 + TypeScript + Vite + Tailwind CSS 4 專案殼與 Rust IPC 介面
- [ ] 多專案管理：建立／切換／重新命名／刪除專案、連結本機資料夾、即時掃描核對（`Ready` / `New` / `Missing` / `Error`）與一鍵重新定位遺失檔
- [ ] 自由排序歌單（拖曳排序與鍵盤微調）、行內備註（不改動實體檔名）
- [ ] 播完行為設定：專案預設模式（演出單曲待命 vs BGM 連續播放）＋每首歌獨立一鍵切換（播完暫停待命 / 自動接續 / 循環）
- [ ] 現場核心操控：空白鍵播放／暫停、方向鍵快進後退（可設步進秒數）、上一首／下一首、對數刻度主音量推桿、Unity `0 dB` 復位、靜音、大字剩餘時間顯示

## Phase 3：波形顯示、節點音量自動化與 LUFS 視覺整合

目標：把 PA 最實用的音量對齊與微調工作流做到極致直覺。

- [ ] 高解析 HiDPI Canvas 雙層波形（Peak + RMS），支援本機指紋快取秒載、點擊／拖曳跳轉與局部縮放
- [ ] 波形上直接疊加互動式節點音量包絡線（點擊新增、拖曳調整時間與 dB、磁吸 `0 dB`、右鍵或 Delete 刪除、Undo/Redo、Bypass A/B 比較）
- [ ] 響度視覺預覽：在波形上對比原始振幅與套用 LUFS＋包絡線後的實際輸出輪廓
- [ ] LUFS 控制面板：專案目標 LUFS 設定（`-14` / `-16` / `-18` / `-23` 預設與自訂）、全域與單曲開關、顯示每首曲目 LUFS / dBTP / 自動補償 dB、True Peak 保護模式切換

## Phase 4：輸出品質保證強化、實戰打磨與雙平台發佈

目標：確保長時間演出零故障，並可一鍵產出 Windows 與 macOS 正式版本。

- [ ] 頂部常駐輸出狀態列強化：即時立體聲 Peak/RMS + 短期 LUFS 表頭、WASAPI Shared / Exclusive 切換、緩衝延遲選擇、欠載（xrun）計數器、介面拔除安全鎖定警示
- [ ] 演前線路測試小工具（選配）：左／右聲道確認與 `-20 dBFS` 測試音（具防誤觸保護）
- [ ] 專案資料夾可攜化（相對路徑儲存，Windows ↔ macOS 跨機開啟無縫銜接）
- [ ] 完整 `unslop` 視覺與 CJK 排版審查、鍵盤盲操與長時間播放壓力測試
- [ ] 建立 `.github/workflows/release.yml` 自動打包 Windows 64-bit `.exe` 與 macOS Universal `.dmg`

## Backlog（未來可評估擴充）

- 一鍵緊急平順淡出暫停（Panic Fade-out，例如 `Shift + Space` 2 秒淡出）
- 單曲起點／終點裁切（In / Out Point，非破壞性跳過片頭空白或片尾掌聲）
- 支援單專案掛載多個資料夾或分區（例如「暖場 BGM」、「頒獎」、「壓軸演出」分隔標題）
- Windows ASIO 專業驅動選項（需考量授權與建置流程）
- 區域網路平板簡易遙控介面（如未來有離開主控台操作需求，可複用 `axum` 模式）
