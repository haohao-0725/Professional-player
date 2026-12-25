---
id: SPEC-NNNN
title: <功能名稱>
status: draft        # draft | ready | in-progress | done | superseded
phase: <1-4>
created: YYYY-MM-DD
updated: YYYY-MM-DD
related: []          # e.g. [ADR-0003, SPEC-0001]
---

# SPEC-NNNN：<功能名稱>

## 摘要

一到兩句話：這個功能讓現場 PA 工程師可以做到什麼。

## 背景與動機

為什麼現在要做，對應 roadmap 項目或現場操作痛點。

## 目標

- 

## 非目標

- 明確寫出這次不做的事，避免範圍膨脹。

## 使用情境

1. **情境名稱**：PA 在什麼情境下、做了什麼操作、聽到／看到什麼結果。

## 需求

### 功能需求

| ID | 需求 | 優先度 |
| --- | --- | --- |
| FR-1 | 系統必須… | must |
| FR-2 | 系統應該… | should |

### 非功能需求

| ID | 需求 | 量測方式 |
| --- | --- | --- |
| NFR-1 | 例如：播放／暫停／Seek 零爆音且回應延遲 ≤ 20 ms | 例如：離線波形階躍檢查與實機試聽 |

## 介面與資料

外部可見契約（Tauri IPC 指令、檔案格式、快捷鍵、畫面輪廓），不寫內部實作細節。

## 驗收條件

每一條都必須可驗證（自動測試或明確的手動步驟）。

- [ ] **AC-1**：Given …，When …，Then …
- [ ] **AC-2**：

## 測試計畫

- 自動測試（`pa-core` / `pa-audio` Null 後端）：
- 手動 / 實機音訊介面測試（Windows WASAPI / macOS CoreAudio）：

## 風險與未決問題

| 問題 | 影響 | 處理方式 |
| --- | --- | --- |
| | | |

## 參考

- 
