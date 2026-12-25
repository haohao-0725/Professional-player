# apps/ 的 agent 規則

## UI 工作前必讀

1. [docs/design/ui-direction.md](../docs/design/ui-direction.md)
2. `.agents/skills/unslop/SKILL.md`，以及 `references/tokens.md`、`references/signs.md`、`references/cjk.md`

完成 UI 變更後，跑一次 `unslop` 的 checklist，並在回報中列出結果。

## 架構規則

- **Rust 引擎是唯一事實來源**：前端 UI 只負責呈現狀態與發送操作指令，不以瀏覽器 `<audio>` 或 Web Audio API 取代原生音訊播放。
- **不阻塞音訊**：所有檔案掃描、波形計算、LUFS 分析都由 Rust 背景任務執行，前端重繪 Canvas 或捲動長歌單不得影響音訊輸出。
- **關鍵控制常駐**：空白鍵播放／暫停、方向鍵快進後退、目前輸出裝置與格式狀態、主音量控制與靜音按鈕必須在主工作區隨時可見並可即時操作。
- **輸出誠實原則**：裝置斷線、欠載（underrun）或限幅器啟動必須即時明確標示，不得隱藏。
- **文字輸入與全域快捷鍵隔離**：當焦點位於搜尋框、專案改名或備註輸入欄位時，暫停攔截空白鍵與方向鍵；按 `Esc` 可立即退出輸入焦點並恢復現場快捷鍵控制。
