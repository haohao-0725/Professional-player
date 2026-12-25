# 文件規範

文件的首要讀者是未來的 agent，其次是專案維護者。核心目標：**好找、精確、與程式碼同步**。

## 放哪裡

| 內容 | 位置 | 檔名 |
| --- | --- | --- |
| 願景、路線圖、架構、術語 | `docs/` 根目錄 | 固定檔名 |
| 規範 | `docs/conventions/` | `<topic>.md` |
| 功能 spec | `docs/specs/` | `SPEC-NNNN-<slug>.md` |
| 技術決策（ADR） | `docs/adr/` | `NNNN-<slug>.md` |
| UI / 視覺設計 | `docs/design/` | `<topic>.md` |
| 研究 / 量測紀錄 | `docs/research/` | `YYYY-MM-DD-<slug>.md` |
| 模組說明 | 該模組資料夾的 `README.md` | — |
| 只給 agent 的目錄規則 | 該資料夾的 `AGENTS.md` | — |

## 寫法

- 繁體中文；專有名詞保留英文；使用全形標點（，。「」）。
- 檔名一律小寫 kebab-case（`SPEC-` 前綴例外）。
- 開頭一句話說明本文件用途。
- 可列舉的資訊使用表格，流程與系統架構使用 Mermaid 圖表。
- 連結使用相對路徑，確保編輯器與 agent 皆可直接跳轉。
- 一份文件專注單一主題；過長（約 > 300 行）時適當拆分。

## 可信度標記

針對作業系統音訊後端行為（WASAPI Exclusive、CoreAudio 延遲、LUFS 誤差量測等）須標明可信度：

| 標記 | 意思 |
| --- | --- |
| `[已驗證]` | 有實機量測或自動化測試證據，並附連結 |
| `[推測]` | 依規格或經驗推論，尚未實測 |
| `[待確認]` | 已知需要進一步查證或請使用者拍板 |

## Front matter

spec、ADR、研究紀錄統一使用 YAML front matter：

```yaml
---
id: SPEC-0001
title: 核心音訊引擎與專案模型
status: draft        # 依文件類型，見各模板
created: 2026-12-26
updated: 2026-12-26
related: [ADR-0003]
---
```

## 索引與新鮮度

- 新增 spec、ADR 或研究紀錄時，必須**同步更新**該資料夾 `README.md` 索引表。
- 程式行為變更時，於同一個分支內更新對應文件。
- 過時的 spec / ADR 不刪除，狀態改為 `superseded` 並連向新文件。
