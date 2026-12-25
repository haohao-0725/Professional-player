# core/

純邏輯領域核心（crate：`pp-core`）。**嚴格零 IO**（不碰音訊裝置、檔案系統、系統時鐘、執行緒或 UI 框架），可 100% 單元測試。

## 模組職責

- **專案與歌單模型（`project.rs`）**：`.pp` 專案檔模型（`schemaVersion: 1`）、`TrackItem`、相對路徑正規化、自訂排序、逐曲結束行為（`PauseAndCueNext` / `AutoContinue` / `Loop`）、算圖取代對應（`ignored_originals`）與資料夾差異比對
- **音量包絡線（`envelope.rs`）**：節點 `(time_ms, gain_db)`、排序去重、線性分貝內插求值、Undo / Redo 歷史快照與 `.ppfx` 單曲調音側檔序列化
- **響度與增益數學（`loudness.rs`）**：LUFS 目標增益計算、True Peak 防爆表上限與限幅策略、dB ↔ 線性倍率轉換、對數主音量推桿映射、類比 VU 校準換算
- **系統設定模型（`settings.rs`）**：可自訂 `.pp` 存檔目錄、預設 LUFS／True Peak／保護模式、微淡變與淡出暫停毫秒數、快進步進秒數、VU 校準、算圖覆蓋或另建新檔策略
- **播放控制狀態機（`transport.rs`）**：Play / Pause / FadeOutPause / Seek / Next / Prev / TrackFinished（播完自動跳下一首並依 `EndAction` 決定暫停待命或續播）

## 測試

```powershell
cargo test -p pp-core
```
