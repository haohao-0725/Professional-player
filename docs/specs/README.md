# Specs

功能規格。每份 spec 定義「要做什麼」與「怎樣算完成」，不綁定內部實作細節。

## 規則

- 新功能動工前必須有 spec，且狀態為 `ready`。
- 使用 `write-spec` skill 從 [_template.md](_template.md) 建立。
- 編號連續：`SPEC-0001`、`SPEC-0002`…，不重複使用。

## 狀態

| 狀態 | 意思 |
| --- | --- |
| `draft` | 草稿，尚未確認 |
| `ready` | 已確認，可以動工 |
| `in-progress` | 實作中 |
| `done` | 所有驗收條件通過 |
| `superseded` | 被新 spec 取代 |

## 索引

| ID | 標題 | 狀態 | Phase |
| --- | --- | --- | --- |
| [SPEC-0001](SPEC-0001-core-and-audio-engine.md) | 純邏輯核心（`pp-core`）、原生音訊引擎（`pp-audio`）與診斷 CLI | ready | 1 |
| [SPEC-0002](SPEC-0002-desktop-playback-and-projects.md) | 桌面主程式、`.pp` 多專案管理、防失焦快捷鍵與設定系統 | ready | 2 |
| [SPEC-0003](SPEC-0003-waveform-envelope-lufs-and-meters.md) | 高解析波形、節點音量包絡線、LUFS 對齊、算圖與多模式表頭（dBFS / LUFS / VU） | ready | 3–4 |
