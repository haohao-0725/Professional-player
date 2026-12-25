# Professional Player（PP）

專為現場音響系統（PA / FOH）工程師打造的跨平台（Windows / macOS）專業音樂播放軟體：以純 Rust 打造低延遲、零爆音、非破壞性的原生音訊引擎，搭配 Tauri 2 桌面介面，讓演前音檔整備、響度對齊、波形音量微調與現場即時控場都能直覺、穩定完成。

## 快速開始（Windows / macOS）

### Windows（64-bit）
1. 到 [GitHub Releases](https://github.com/haohao-0725/Professional-player/releases) 下載最新 **`professional-player.exe`**（單檔免安裝，使用系統內建 WebView2 與原生 WASAPI 音訊輸出）。
2. 直接雙擊開啟，於頂部狀態列確認輸出介面、聲道對與取樣率後即可建立演出專案。詳見 [Windows 使用指南](docs/windows-setup.md)。

### macOS（Apple Silicon & Intel，macOS 11.0+）
1. 到 [GitHub Releases](https://github.com/haohao-0725/Professional-player/releases) 下載最新 **`Professional Player_<版本>_universal.dmg`**，將 App 拖入「應用程式」（使用原生 CoreAudio 音訊輸出）。
2. 若未經 Apple 公證簽章而遭 Gatekeeper 提示，請執行 `xattr -cr "/Applications/Professional Player.app"` 或至「系統設定 → 隱私權與安全性」按「仍要打開」。詳見 [macOS 使用指南](docs/macos-setup.md)。

## 主要功能

- **純 Rust 原生即時音訊引擎（非破壞性唯讀）**：
  - 採用 `symphonia` 唯讀串流解碼（WAV / FLAC / MP3 / M4A / AAC / OGG / AIFF / ALAC）＋ 16-tap Blackman-Harris windowed-sinc 重取樣＋無鎖環狀緩衝區（audio callback 零配置、零阻塞）。
  - 播放、暫停、跳轉、靜音自動套用可調式微淡變消除 PA 爆音；`Shift + Space` 提供可自訂秒數的平順淡出暫停。
- **防失焦全域現場快捷鍵**：
  - `Space` 播放／暫停、`Shift + Space` 平順淡出暫停、`←` / `→` 快退快進（`Shift` 細調）、`0`（主鍵盤上方數字鍵）回到開頭或入點、`↑` / `↓` 歌單預覽選曲、`Enter` 切換播放、`M` 靜音。
  - 無論滑鼠點過按鈕、下拉選單、音量推桿或波形畫布，快捷鍵皆 100% 維持有效（僅在文字輸入框輸入時暫停，按 `Esc` 立即交回控場）。
- **多專案（`.pp`）與本機資料夾核對**：
  - 單一副檔名 **`.pp`** 專案檔預設存於音樂目錄之外（可在設定自訂路徑），連結本地資料夾即時核對就緒／缺檔重定位／新檔一鍵加入；支援拖曳自由排序與行內備註，絕不改動原始檔名。
  - 支援 **單擊預覽波形與編輯（不中斷背景播放）**，**雙擊才切換播放**；曲目播完時自動切換介面與波形至下一首，並依逐曲或全域設定決定「播完暫停待命」、「自動續播」或「單曲循環」。
- **高解析波形、節點音量包絡線與出入點裁切**：
  - 3600 區間雙層（Peak + RMS）可縮放（1x–16x）HiDPI 波形，即時疊加對比原始振幅與套用 LUFS＋節點包絡線後的有效輪廓。
  - 雙擊加點、一鍵 4 點壓低、拖曳磁吸 `0 dB`、右鍵刪點、`Ctrl/Cmd+Z` 復原重做、單曲 `.ppfx` 側檔匯出，以及低調非破壞性「出入點」段落裁切（跳過音檔前後空白）。
- **可自由設定的 EBU R128 LUFS 對齊與一鍵無損算圖**：
  - 背景自動分析 Integrated LUFS 與 True Peak（dBTP），於設定自由調整目標 LUFS、True Peak 上限與保護模式（True Peak 安全限幅器 / 僅封頂增益不壓縮 / 關閉）。
  - 支援單曲或**播放清單一鍵批次算圖為 24-bit 無損 WAV**，可於設定選擇「另建新檔並自動於歌單隱藏原檔（原檔路徑與內容完全不變，可隨時還原）」或「安全原子覆蓋原 WAV 檔」。
- **可切換專業電平表頭、介面縮放與硬體輸出鎖定**：
  - 右側表頭機架支援一鍵切換 **全覽**、**dBFS / True Peak（含限幅 GR）**、**LUFS（M / S / I）** 與 **雙聲道類比跳動指針 VU（IEC 60268-17 阻尼物理模型，可自訂 0 VU 校準基準）**，搭配對數刻度主音量推桿與 `0 dB` 一鍵復位。
  - 偏好設定支援 **90%–135% 介面縮放即時預覽**，搭配防擠壓響應式佈局，讓 14 吋筆電與外接螢幕皆可舒適閱讀操控。
  - 頂部常駐輸出裝置與多聲道對選擇、即時取樣率／位元格式／延遲／欠載監控、外接介面拔除自動暫停保護，以及 `1 kHz -20 dBFS`（L / R / L+R）演前線路測試音。

## 系統架構

| 模組 | 職責 |
| --- | --- |
| `core/`（`pp-core`） | 純邏輯領域引擎（嚴格零 IO）：`.pp` / `.ppfx` 模型、排序、播完規則、包絡線內插與 Undo、LUFS 增益與對數推桿數學、Transport 狀態機 |
| `audio/`（`pp-audio`） | 原生音訊引擎：唯讀解碼、sinc 重取樣、EBU R128 分析與波形金字塔、零配置即時 DSP 與三合一表頭、無損 WAV 算圖、WASAPI / CoreAudio 與 Null 測試後端 |
| `apps/desktop/`（`pp-desktop`） | Tauri 2 + React 19 / TypeScript / Vite / Tailwind CSS 4 跨平台桌面程式 |
| `apps/cli/`（`pp-cli`） | 開發與音訊診斷命令列工具（裝置列舉、單檔 LUFS 分析與算圖驗證） |

## 文件導覽

- Windows 使用指南：[docs/windows-setup.md](docs/windows-setup.md)
- macOS 使用指南：[docs/macos-setup.md](docs/macos-setup.md)
- 系統架構與執行緒模型：[docs/architecture.md](docs/architecture.md)
- 產品願景與路線圖：[docs/vision.md](docs/vision.md) · [docs/roadmap.md](docs/roadmap.md)
- UI 設計方向：[docs/design/ui-direction.md](docs/design/ui-direction.md)
- 技術決策紀錄（ADR）：[docs/adr/README.md](docs/adr/README.md)
- 開發與 Git 規範：[AGENTS.md](AGENTS.md) · [docs/conventions/git.md](docs/conventions/git.md) · [docs/conventions/coding.md](docs/conventions/coding.md)

## 本機開發與建置

```powershell
# 啟用 repo 內建 git hooks（Windows；macOS 請執行 bash scripts/setup-hooks.sh）
powershell -ExecutionPolicy Bypass -File scripts\setup-hooks.ps1

# 執行 Rust workspace 自動化測試（免實體音效卡全過）
cargo test --workspace

# 建置 Windows 單檔可執行檔（輸出於 target/release/professional-player.exe）
cd apps/desktop
npm install
npm run tauri build -- --no-bundle
```

## 第三方內容與授權

- `.agents/skills/unslop/`：[unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky（[@heydamir](https://x.com/heydamir)），CC BY 4.0。
