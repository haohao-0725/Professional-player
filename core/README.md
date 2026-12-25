# core/

純邏輯領域核心（預計 crate：`pa-core`）。**嚴格零 IO**（不碰音訊裝置、檔案系統、系統時鐘、執行緒或 UI 框架），可 100% 單元測試。

## 預計職責

- **專案與歌單模型**：`Project`、`TrackItem`、相對路徑正規化、自訂排序、逐曲結束行為（`PauseAndCueNext` / `AutoContinue` / `StopAndHold` / `Loop`）
- **音量包絡線（Volume Envelope）**：節點資料結構 `(time_ms, gain_db)`、排序與合法化、單調線性／平滑內插求值、Undo/Redo 歷史快照
- **響度與增益數學**：LUFS 目標差值換算、True Peak 防破音增益上限、對數主音量推桿映射、dB ↔ 線性倍率轉換
- **播放控制狀態機（Transport State Machine）**：Play / Pause / Seek / Next / Prev / End-of-track 狀態轉換（由外部注入時間與事件，確定性可測）
- **資料夾差異比對邏輯**：根據外部掃描回傳的檔案清單，計算 `Ready` / `New` / `Missing` 狀態（本身不執行磁碟掃描）

狀態：規劃中（待 ADR-0002、ADR-0003 確認後建立 Cargo crate）。
