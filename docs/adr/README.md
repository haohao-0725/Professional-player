# ADR（Architecture Decision Records）

記錄「為什麼做這個技術決定」。程式碼說明做了什麼，ADR 說明當時的限制、選項取捨與後果。

## 規則

- 使用 `record-decision` skill 從 [_template.md](_template.md) 建立。
- 編號連續、不重複使用：`NNNN-<slug>.md`。
- **`accepted` 的 ADR 不直接修改正文**；若要推翻，改寫新 ADR 並將舊檔狀態改為 `superseded by ADR-XXXX`。
- 凡涉及語言、框架、音訊引擎／套件、存檔格式、模組邊界或頂層資料夾變更，都必須寫 ADR。

## 狀態

| 狀態 | 意思 |
| --- | --- |
| `proposed` | 提案中，待使用者確認決定 |
| `accepted` | 已採納 |
| `rejected` | 討論後不採納（保留紀錄） |
| `superseded by ADR-XXXX` | 已被新決策取代 |

## 索引

| ADR | 標題 | 狀態 |
| --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | 使用 ADR 記錄技術決策 | accepted |
| [0002](0002-repository-layout.md) | Repo 目錄結構與模組邊界 | accepted |
| [0003](0003-tech-stack-and-audio-engine.md) | 技術棧與原生 Rust 音訊引擎選型 | accepted |
| [0004](0004-project-storage-and-cache.md) | 多專案存檔格式（`.pp`）、非破壞性調整與音檔算圖策略 | accepted |
