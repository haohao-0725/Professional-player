---
id: ADR-0002
title: Repo 目錄結構與模組邊界
status: proposed
date: 2026-12-26
related: [ADR-0001, ADR-0003]
---

# ADR-0002：Repo 目錄結構與模組邊界

## 背景

專案需支援 Windows 與 macOS 跨平台桌面軟體開發，包含純領域邏輯（歌單、排序、音量包絡線、LUFS 增益數學）、原生低延遲音訊處理與輸出、桌面 GUI，以及持續演進的文件與診斷工具。希望結構乾淨明確，讓 agent 能快速定位且不易產生循環相依。

## 決策驅動因素

- 清楚隔離「純邏輯」與「即時音訊 IO / UI 框架」，使核心可 100% 單元測試
- 參考 `DMX512-USB` 經過驗證的工程治理模式（`AGENTS.md`、`.githooks/`、`.agents/skills/`、`docs/`）
- 支援未來無痛擴充（例如 CLI 診斷工具或額外介面）

## 選項

### 選項 A：分層 Cargo Workspace（`core/`、`audio/`、`apps/desktop/`、`apps/cli/`）

- 優點：
  - `core/` 嚴格零 IO，可獨立快速測試且邏輯高度內聚
  - `audio/` 獨立承載解碼、LUFS、DSP 與 `cpal` 輸出，能提供 Null 後端讓 CI 免音效卡測試
  - `apps/desktop/` 只負責介面與組裝，結構與 `DMX512-USB` 一致，agent 上手零摩擦
- 缺點：初期有 3–4 個 crate，跨層介面需先定義清楚

### 選項 B：所有 Rust 程式碼集中在 `src-tauri/` 單一 crate

- 優點：目錄最少
- 缺點：UI、檔案 IO、音訊 callback 與領域邏輯容易纏繞，單元測試被迫綁定 Tauri build 系統，長期維護不易

## 決策

**待使用者決定**（建議採納 **選項 A**，將純邏輯 `core/`、原生音訊 `audio/` 與桌面應用 `apps/desktop/` 明確分層）。

## 後果

- 正面：模組邊界清晰、編譯與測試回饋快、極利於長期多回合 agent 協作。
- 負面 / 代價：新增頂層目錄或調整模組邊界時需同步更新 `AGENTS.md` 與對應 ADR。
- 需要的後續工作：使用者確認後將本 ADR 改為 `accepted`，於 Phase 1 建立根目錄 `Cargo.toml` workspace。
