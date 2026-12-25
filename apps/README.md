# apps/

使用者介面與執行檔所在目錄。

## 預計結構

| 路徑 | 用途 |
| --- | --- |
| `apps/desktop/` | Tauri 2 跨平台桌面程式（`src-tauri/` 內嵌 `pa-core` 與 `pa-audio` + React / TypeScript / Vite / Tailwind 前端） |
| `apps/cli/` | （選用）命令列音訊診斷工具：列舉音訊裝置、單檔 LUFS 掃描、波形匯出與無 UI 播放驗證 |

進入本目錄開發前，請先讀 [apps/AGENTS.md](AGENTS.md)。
