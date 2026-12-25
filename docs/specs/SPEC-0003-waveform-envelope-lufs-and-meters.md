---
id: SPEC-0003
title: 高解析波形、節點音量包絡線、LUFS 對齊、算圖與多模式表頭
status: ready
phase: 3
created: 2026-12-26
updated: 2026-12-26
related: [ADR-0003, ADR-0004, SPEC-0001, SPEC-0002]
---

# SPEC-0003：高解析波形、節點音量包絡線、LUFS 對齊、算圖與多模式表頭

## 摘要

打造 Professional Player（PP）的兩大視覺與專業音訊核心：高解析可縮放雙層波形＋直接拖曳節點音量包絡線編輯器，以及可像專業效果器般切換 **dBFS / LUFS / 類比跳動指針 VU** 的即時表頭機架，同時整合常駐輸出品質監控與 Windows / macOS 跨平台打包。

## 目標

- 顯示足夠詳細且完整的雙層（Peak + RMS）可縮放波形，支援本機指紋快取、時間與 dB 尺標、點擊跳轉與增益後輪廓預覽。
- 在波形上直覺新增／拖曳／刪除音量節點（磁吸 `0 dB`、Undo/Redo、Bypass A/B），即時生效且非破壞原檔；另支援一鍵算圖並依設定另建新檔（歌單自動忽略原檔）或覆蓋原檔。
- 提供可即時切換的專業電平表頭：**dBFS / True Peak**、**LUFS（M / S / I）**、**類比跳動指針 VU（Analog VU）** 與 **全覽模式**。
- 常駐輸出狀態列呈現裝置名稱、聲道對、驅動模式、取樣率、位元格式、延遲、欠載次數、斷線警示與演前測試音；產出可執行的 Windows `.exe` 並備妥跨平台 GitHub Actions Release workflow。

## 驗收條件

- [ ] **AC-1**：Given 載入音檔，When 顯示波形並放大至 `4x`–`16x`，Then 清晰呈現 Peak / RMS 細節與時間刻度，點擊或拖曳波形立即無爆音跳轉。
- [ ] **AC-2**：Given 在波形上新增節點壓低副歌 `-6 dB`，When 播放經過該區段，Then 實際輸出與波形有效輪廓平滑下降 `-6 dB`，支援 `Ctrl+Z` 還原與 Bypass A/B 比較。
- [ ] **AC-3**：Given 播放音訊中，When 在右側表頭機架切換 `dBFS`、`LUFS`、`VU` 與 `全覽`，Then 各表頭即時反映原生 Rust 引擎真實訊號，其中 VU 表頭呈現平滑物理阻尼跳動指針。
- [ ] **AC-4**：Given 通過 `unslop` checklist 審查與全部測試，When 執行 Tauri build，Then 成功產出可啟動執行之 `target/release/professional-player.exe`。
