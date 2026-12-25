---
id: ADR-0001
title: 使用 ADR 記錄技術決策
status: accepted
date: 2026-12-26
related: []
---

# ADR-0001：使用 ADR 記錄技術決策

## 背景

本專案預計長期持續演進，並會跨多回合由使用者與不同 AI agent 協作開發。如果關鍵技術選擇（例如音訊引擎架構、取樣率處理、專案檔格式、模組邊界）只存在於對話紀錄中，後續維護極易出現架構漂移或重複踩坑。

## 決策驅動因素

- 讓任何新加入的 agent 或未來的開發者能快速理解「為什麼當時這樣選」
- 避免重複推翻已達成共識的核心架構
- 保持文件輕量、與程式碼同在一個 git repo 中版本控管

## 選項

### 選項 A：在 `docs/adr/` 維護輕量 Markdown ADR

- 優點：與程式碼同步版控、易檢索、可由 `record-decision` skill 標準化撰寫
- 缺點：做重大決定時多花幾分鐘撰寫文件

### 選項 B：只靠 `README.md` 與 commit message 記錄

- 優點：零額外結構
- 缺點：決策分散難以定位，未來 agent 很難判斷既有取捨

## 決策

選擇 **選項 A**：採用輕量 ADR（Architecture Decision Records），存放於 `docs/adr/` 並由 `docs/adr/README.md` 索引。

## 後果

- 正面：技術脈絡可追溯，跨回合 agent 開發穩定度大幅提升。
- 負面 / 代價：新增框架、音訊套件、檔案格式或頂層資料夾前須先記錄 ADR。
- 需要的後續工作：已建立 `docs/adr/_template.md` 與 `.agents/skills/record-decision/SKILL.md`。
