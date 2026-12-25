# 程式碼規範

本文件定義 Professional Player（PP）跨模組的架構邊界、單位命名、即時音訊安全規則與各語言工具指令。

## 模組邊界

```text
apps/*  ──►  core (pp-core)  ◄──  audio (pp-audio)
  │                                     ▲
  └─────────────────────────────────────┘
```

- `core/`（`pp-core`）：純邏輯。**嚴禁**存取音訊硬體、檔案系統、系統時鐘、網路、執行緒或 UI 框架。所有時間、檔案列表與指令都從外部注入。
- `audio/`（`pp-audio`）：負責音訊解碼、分析、即時 DSP、算圖與作業系統音訊裝置（WASAPI / CoreAudio），可依賴 `pp-core` 的資料型別與純數學函式；必須提供不依賴實體硬體的 Null / Offline 後端。
- `apps/`（`apps/desktop`、`apps/cli`）：組裝 `pp-core` 與 `pp-audio`，負責本機 `.pp` 持久化、系統設定、資料夾掃描、Tauri IPC 與 UI 互動。
- `experiments/`：任何正式模組都不准 import。
- `tools/`：可以依賴 `pp-core` 與 `pp-audio`，反之不行。

## 命名與單位（嚴禁混用）

| 概念 | 規則 |
| --- | --- |
| 時間（毫秒） | 明確帶單位 `ms`，例如 `position_ms: u64`、`duration_ms: u64`、`fade_ms: u32` |
| 取樣幀數 | 明確帶單位 `frames`，例如 `sample_frame: u64`、`buffer_frames: usize`（1 frame = 所有聲道同一時刻各 1 個 sample） |
| 取樣率 | `sample_rate_hz: u32`（例如 `48_000`） |
| 增益（分貝） | 一律後綴 `_db`，型別 `f32` / `f64`，例如 `gain_db`、`trim_db`、`target_lufs`、`true_peak_dbtp` |
| 增益（線性倍率） | 一律後綴 `_linear`，例如 `gain_linear`，禁止把 dB 與線性倍率混用 |
| 聲道索引 | 程式內部 0 起算（`channel_index`），UI 顯示給 PA 一律 1 起算（`Out 1–2`、`Out 3–4`），轉換集中在單一輔助函式 |
| 音檔路徑 | 專案內以相對於音樂資料夾的標準化 POSIX 相對路徑（`/` 分隔）儲存，確保 Windows 與 macOS 跨機相容 |

## 即時音訊與現場安全規範

- **Audio Callback 零阻塞原則**：在 `cpal` 音訊輸出 callback 執行緒中：
  - 禁止 `Vec::push` / `String` / `Box::new` 等 heap allocation
  - 禁止 `Mutex::lock` / `RwLock`（改用無鎖 ring buffer 與 atomic / triple-buffer）
  - 禁止檔案 IO、console print、高頻日誌
- **零爆音斜坡（De-zippering）**：所有播放、暫停、跳轉、靜音與突變增益都必須套用平滑微淡變（預設 `10 ms`），絕不直接切斷波形產生階躍突波。
- **預設非破壞性唯讀原則**：播放與分析永遠以唯讀模式開啟使用者音檔；僅當使用者主動執行算圖匯出時，才依設定另建新檔或經二次確認安全覆蓋。
- **裝置斷線防呆**：輸出介面異常斷線時立即暫停播放並上報錯誤狀態，絕不自動靜默切換至筆電內建喇叭。

## 錯誤處理與 Log

- 所有音訊裝置與解碼錯誤須保留明確上下文（檔案相對路徑、裝置名稱、取樣率、錯誤原因），不得靜默吞掉。
- Log 分級：`error`（播放中斷／裝置失聯）、`warn`（缺檔／觸發限幅／發生 underrun）、`info`（裝置切換／專案載入／曲目切換）、`debug`（分析細節）。
- 音訊 callback 內禁止直接寫 log；若發生 underrun，僅遞增 `AtomicU64` 計數器，由外部監控迴圈定期讀取並回報。

## 測試要求

- `pp-core` 必須可 100% 單元測試（包絡線邊界與內插、LUFS 增益與限幅上限、排序、播完規則、狀態機轉換、`ignored_originals` 過濾）。
- `pp-audio` 須搭配合成測試波形（純弦波、直流偏移、脈衝測試）驗證解碼、重取樣、EBU R128 LUFS 準確度、零爆音斜坡、限幅器、VU 指針阻尼與算圖輸出，全程可在無實體音效卡的 CI 上執行。
- 需要實體音效卡的整合測試須以 `#[ignore]` 標記，避免阻塞預設測試。

## 各語言工具指令

| 語言 | Formatter | Linter | 測試 / 建置指令 |
| --- | --- | --- | --- |
| Rust | `cargo fmt` | `cargo clippy --workspace --all-targets` | `cargo test --workspace` |
| TypeScript / Web | — | `npm run lint` / `tsc --noEmit` | `npm run build` |
| Tauri 2 Desktop | — | — | `npm run tauri build`（在 `apps/desktop/`） |
