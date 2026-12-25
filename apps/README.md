# apps/

Professional Player（PP）使用者介面與執行檔所在目錄。

## 結構

| 路徑 | 用途 |
| --- | --- |
| `apps/desktop/` | Tauri 2 跨平台桌面程式（`src-tauri/` 內嵌 `pp-core` 與 `pp-audio` + React / TypeScript / Vite / Tailwind 前端） |
| `apps/cli/` | 命令列音訊診斷與驗證工具（`pp-cli`）：列舉音訊裝置、單檔 LUFS / 波形分析、無 UI 播放與算圖驗證 |

進入本目錄開發前，請先讀 [apps/AGENTS.md](AGENTS.md)。
