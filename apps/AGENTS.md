# apps/ 的 agent 規則

## UI 工作前必讀

1. [docs/design/ui-direction.md](../docs/design/ui-direction.md)
2. `.agents/skills/unslop/SKILL.md`，以及 `references/tokens.md`、`references/signs.md`、`references/cjk.md`

完成 UI 變更後，跑一次 `unslop` 的 checklist，並在回報中列出結果。

## 架構規則

- **Rust 引擎是唯一事實來源**：前端 UI 只負責呈現狀態與發送操作指令，不以瀏覽器 `<audio>` 或 Web Audio API 取代原生音訊播放。
- **不阻塞音訊**：所有檔案掃描、波形計算、LUFS 分析都由 Rust 背景任務執行，前端重繪 Canvas 波形或類比 VU 指針不得影響音訊輸出。
- **防失焦全域快捷鍵**：全域監聽器須在 `capture` 階段攔截現場快捷鍵（`Space`、`Shift+Space`、`←`/`→`、`↑`/`↓`、`Home`、`Enter`、`M`），僅在焦點明確處於文字輸入框時放行，並對非文字控制項於操作後主動 blur，確保滑鼠左鍵點擊任何按鈕、推桿或下拉選單後快捷鍵依然 100% 靈敏有效。
- **關鍵控制常駐**：目前輸出裝置與格式狀態、多模式表頭（dBFS / LUFS / VU）與主音量推桿必須在主工作區隨時可見並可即時操作。
- **輸出誠實原則**：裝置斷線、欠載（underrun）或限幅器啟動必須即時明確標示，不得隱藏。
