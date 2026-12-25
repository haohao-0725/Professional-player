---
id: ADR-0002
title: Repo 目錄結構與模組邊界
status: accepted
date: 2026-12-26
related: [ADR-0001, ADR-0003]
---

# ADR-0002：Repo 目錄結構與模組邊界

## 背景

Professional Player（簡稱 PP）需支援 Windows 與 macOS 跨平台桌面開發，涵蓋純領域邏輯（多專案、歌單排序、播完規則、音量包絡線、LUFS 增益數學）、原生低延遲音訊處理與硬體輸出、桌面 GUI，以及持續演進的文件與診斷工具。

## 決策驅動因素

- 清楚隔離「純邏輯」與「即時音訊 IO / UI 框架」，使核心可 100% 單元測試
- 結構清晰、模組邊界明確，讓後續維護者與 AI agent 皆能安全編輯、不易產生循環相依
- 支援未來無痛擴充（例如 CLI 診斷工具或額外控制介面）

## 選項

### 選項 A：分層 Cargo Workspace（`core/`、`audio/`、`apps/desktop/`、`apps/cli/`）

- 優點：
  - `core/`（`pp-core`）嚴格零 IO，可獨立快速測試且邏輯高度內聚
  - `audio/`（`pp-audio`）獨立承載解碼、LUFS、DSP、算圖與 `cpal` 輸出，提供 Null 後端讓 CI 免音效卡測試
  - `apps/desktop/`（`pp-desktop`）專責 Tauri 2 桌面介面與系統組裝
- 缺點：初期有多個 crate，需明確定義跨層介面契約

### 選項 B：所有 Rust 程式碼集中在單一桌面 crate

- 優點：目錄最少
- 缺點：UI、檔案 IO、即時音訊 callback 與領域邏輯易纏繞，單元測試被迫綁定桌面打包工具鏈

## 決策

選擇 **選項 A**：採用分層 Cargo Workspace（`core/` → `pp-core`、`audio/` → `pp-audio`、`apps/cli/` → `pp-cli`、`apps/desktop/src-tauri/` → `pp-desktop`）。

## 後果

- 正面：模組邊界清晰、編譯與測試回饋快、利於長期永續維護。
- 負面 / 代價：新增頂層目錄或調整模組邊界時須同步更新 `AGENTS.md` 與對應 ADR。
- 需要的後續工作：於 Phase 1 建立根目錄 `Cargo.toml` workspace。
