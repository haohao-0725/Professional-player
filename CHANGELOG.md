# Changelog

格式依循 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號依循 [SemVer](https://semver.org/zh-TW/)。
每個任務收尾時，把使用者看得到的變化加到 `Unreleased`。里程碑完成時改成版本號並打 git tag。

## [Unreleased]

## [0.1.0] - 2026-12-26

### Added

- **純邏輯領域核心（`pp-core`）**：單副檔名 `.pp` 專案檔與 `.ppfx` 單曲調音側檔模型、自訂歌單排序、逐曲結束行為（`PauseAndCueNext` / `AutoContinue` / `Loop`）、非破壞性段落出入點（In / Out Point）、音量包絡線內插與 Undo/Redo、EBU R128 LUFS 自動補償與 True Peak 防爆表計算、對數控制台主音量曲線、設定模型與 Transport 狀態機（14 項單元測試通過）。
- **原生 Rust 音訊引擎（`pp-audio`）**：純 Rust 多格式唯讀串流解碼（`symphonia`）、16-tap Blackman-Harris windowed-sinc 重取樣、無鎖環狀緩衝區、零配置即時 DSP 鏈（微淡變／`Shift+Space` 平順淡出暫停／True Peak 安全限幅器／對數主音量）、背景 EBU R128 LUFS 與 3600 區間雙層 Peak+RMS 波形分析及指紋快取、單曲與批次無損 24-bit WAV 算圖匯出、跨平台 WASAPI / CoreAudio 輸出與聲道對切換、線路測試音與 Null 測試後端（8 項單元測試通過）。
- **診斷 CLI（`pp-cli`）**：支援列舉音訊裝置、單檔 LUFS / 波形分析與算圖測試。
- **跨平台桌面程式（`apps/desktop`，Tauri 2 + React 19 + TypeScript + Tailwind CSS 4）**：
  - 頂部常駐輸出鎖定列（可收合專案側邊欄鈕、裝置與多聲道對選擇、驅動模式／取樣率／格式／延遲／欠載計數、斷線鎖定警示、演前線路測試音）。
  - 左側 `.pp` 多專案管理與本機資料夾核對面板（就緒／缺檔重定位／新檔一鍵加入／已略過原檔計數），`.pp` 存檔目錄可於設定自由指定於音樂目錄之外。
  - 中央精密播控區（大字等寬剩餘時間讀數、精簡「播放／暫停」「淡出暫停」「回到開頭」三鍵與防失焦全域快捷鍵 `Space` / `Shift+Space` / `←` / `→` / `↑` / `↓` / `Enter` / 主鍵盤 `0` / `M`、播完自動介面與波形跳轉下一首並依設定暫停待命或自動續播）。
  - 高解析可縮放（1x–16x）HiDPI 雙層波形與零卡頓節點音量包絡線畫布（零高度跳動單擊預覽疊層、雙擊或新增模式加點、4 點快速壓低、拖曳磁吸 `0 dB`、右鍵刪除、Undo/Redo、「關閉包絡調整」切換、低調非破壞性出入點裁切彈窗、`.ppfx` 匯出／載入、單曲與歌單「一鍵全部算圖 WAV」附背景進度顯示）。
  - 右側可切換多模式專業表頭機架（**全覽**、**dBFS / True Peak + 限幅 GR**、**LUFS M / S / I**、**精準圓心類比跳動指針 VU 表頭**，預設 `0 VU = -14 dBFS` 並支援 `-12 / -14 / -18 / -20` 校準）及像素精準對齊的控制台主輸出音量推桿與靜音鈕。
  - 放大 14 吋筆電友善字級與寬敞排版、Windows 標準 7 解析度工作列圖示、雙平台使用指南與 GitHub Actions 自動打包工作流（`.github/workflows/release.yml`）。
