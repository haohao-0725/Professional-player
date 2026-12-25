# experiments/ 的 agent 規則

本資料夾只存放**可丟棄的技術驗證（spike / prototype）**，例如比較不同 Rust audio crate 的延遲、實測 WASAPI Exclusive 行為、驗證某種 Canvas 波形繪製效能。

## 規則

- 任何正式模組（`core/`、`audio/`、`apps/`）**絕對不可** import 或依賴 `experiments/` 的任何檔案。
- 實驗完成並將結論寫入 `docs/research/` 後，可依需要清理或保留於此並標註過期。
- commit 實驗程式碼時使用 `exp(<scope>): ...`（詳見 [docs/conventions/git.md](../docs/conventions/git.md)）。
