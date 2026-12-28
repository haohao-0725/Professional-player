# Changelog

格式依循 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號依循 [SemVer](https://semver.org/zh-TW/)。
每個任務收尾時，把使用者看得到的變化加到 `Unreleased`。里程碑完成時改成版本號並打 git tag。

## [Unreleased]

## [0.1.2] - 2026-12-28

### Added

- **中英雙語 GitHub 文件與搜尋曝光優化**：新增國際英文版主頁 `README.md` 與完整繁體中文版 `README.zh-TW.md`（頂部雙向語言切換）、補齊 `MIT` `LICENSE`、雙語 GitHub Release 說明範本，並擴充 GitHub 專案雙語簡介與 20 個音訊／現場 PA 搜尋標籤。
- **更多專業音訊介面取樣格式支援**：`pp-audio` 原生輸出引擎新增 `SampleFormat::I32`（32-bit integer PCM）與 `SampleFormat::F64` 渲染路徑，且固定緩衝區（Fixed Buffer）遭驅動拒絕時自動平滑退回系統預設緩衝區。

### Fixed

- **Windows 覆蓋原始 WAV 檔案鎖定與安全替換修復（Critical）**：算圖完成寫入前顯式釋放解碼器檔案控制代碼、暫存檔改用非音訊副檔名 `.pp-render-tmp`（失敗自動清理不污染歌單），並採用備份交換（`.pp-render-bak`）保護原檔不遺失。
- **修復播完自動跳下一首／自動續播／單曲循環偶發失效（Critical）**：將 `AudioEngine::poll_telemetry()` 改為非破壞性唯讀查詢，並拆分 `take_track_finished()` 專供主遙測迴圈單次消費。
- **強化現場零爆音（Click-free）保護與正確 Underrun 統計（Critical）**：Seek／切歌重置淡入斜坡並抑制尋軌期間假性 underrun；Out-Point 結尾套用 5ms 平滑淡出；暫停淡出尾段不再吞掉下一首待命曲目開頭；切換硬體裝置前等待微淡變完成。
- **解除即時 DSP `+12 dB` 靜默上限（Critical）**：`static_trim_ramp` 上限放寬至 `+36 dB`（64x），使小聲曲目即時播放與離線 24-bit WAV 算圖響度完全一致。
- **測試音安全與表頭削波精準度（High）**：`TestToneGenerator` 改採左右獨立平滑斜坡（關音／換聲道零爆音）並受主音量推桿與緊急靜音鍵 `M` 控制；`RealtimeMeter` 改於 DAC 硬夾前量測真實過載訊號，確保 True Peak 與 `CLIP` 不漏報並防範 `NaN` 污染。
- **波形雙擊加點不跳針與輸入法體驗修復（High）**：波形區雙擊新增包絡線節點不再觸發現場播放頭跳轉（頂部時間尺仍維持即時 0ms 拖曳）；支援繁體中文輸入法（IME `isComposing`）組字不誤送出，修正行內備註按 `Esc` 取消不再誤存。
- **取樣精準 Seek、單曲／批次算圖競態與跨平台路徑修正（High & Medium）**：`StreamingDecoder::seek_ms` 依 `TimeBase` 丟棄殘餘樣本達取樣級精準；單曲算圖自動補跑缺失的 LUFS 分析與清除覆蓋模式出入點；批次算圖遇切換專案自動中止並同步重載已算圖曲目；修正 Windows 大小寫路徑重定位、主推桿拖曳改零磁碟寫入（放開才存檔）、原子寫入 `settings.json` / `.pp` 檔、專案列表快取、預覽他曲獨立 Undo/Redo 狀態與斷線裝置明確標示。

## [0.1.1] - 2026-12-26

### Added

- **可自由設定介面縮放比例（UI Scale）**：於「偏好設定」新增 `90%`（緊湊）、`100%`（標準）、`110%`（舒適）、`125%`（大字）、`135%`（特大）五段原生 WebView 縮放選項，點擊即可即時預覽（取消或按 `Esc` 自動還原），並跨重啟持久化於 `settings.json`（完全相容舊版設定檔）。

### Changed

- **全介面防擠壓響應式佈局強化**：於高縮放比例（`125%`–`135%`）或 14 吋筆電螢幕下，所有工具列與播控按鈕強制不折行不壓縮、波形畫布採用自適應高度與 `ResizeObserver` 即時重繪、歌單區域具水平保護捲動不裁切操作按鈕，且窄視窗下左側專案欄自動轉為抽屜疊層，確保控場視野寬敞清晰。

### Fixed

- **修復播放清單拖曳排序出現禁止符號的問題**：關閉 Tauri 視窗預設原生檔案拖放攔截（`dragDropEnabled: false`），並以純 Pointer Events 重寫播放清單拖曳排序引擎（支援按住左鍵流暢拖曳、即時藍色插入線、隨行浮動提示條、捲動邊緣自動捲動與 `Esc` 取消，同時完整保留單擊預覽與雙擊播放體驗）。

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
