<div align="center">

# Professional Player（PP）

**專為現場音響（PA / FOH）工程師打造的跨平台專業音樂播放軟體**

*Cross-platform live PA / FOH music & cue player built with pure Rust & Tauri 2 — click-free playback, EBU R128 LUFS alignment, waveform volume automation, and analog VU/dBFS/LUFS meters*

[![Latest Release](https://img.shields.io/github/v/release/haohao-0725/Professional-player?color=38bdf8&label=Release)](https://github.com/haohao-0725/Professional-player/releases)
[![Platforms](https://img.shields.io/badge/Platform-Windows%2064--bit%20%7C%20macOS%20Universal-20242b)](https://github.com/haohao-0725/Professional-player/releases)
[![Built With](https://img.shields.io/badge/Built%20With-Rust%20%2B%20Tauri%202-4cc38a)](https://github.com/haohao-0725/Professional-player)
[![License: MIT](https://img.shields.io/badge/License-MIT-eceff4)](LICENSE)

**[English](README.md)** | **繁體中文 (Traditional Chinese)**

</div>

---

**Professional Player（簡稱 PP）** 是一款以 **純 Rust 原生音訊引擎 + Tauri 2** 打造的跨平台（Windows / macOS）現場音控音樂播放軟體，專為 **PA / FOH 音響工程師、活動音控、劇場、校園晚會、研討會與教會音控** 設計。

PP 的核心目標只有一個：讓現場音控師能夠**直覺、零失誤、零爆音、非破壞性**地完成演前整備與現場播歌，把專注力留給整場演出的聲音。

## 為什麼選擇 Professional Player？

- **真正防失焦的現場快捷鍵**：無論剛才滑鼠點過按鈕、下拉選單、主音量推桿或波形畫布，按下 `Space`（播放／暫停）、`Shift + Space`（平順淡出暫停）、方向鍵快進快退或 `0`（回到開頭）**永遠不會失效**。
- **預設 100% 非破壞性，絕不改動原始音檔**：所有 LUFS 響度對齊、節點音量包絡線、出入點裁切、歌單排序與現場備註，一律以單一副檔名 **`.pp`** 儲存在音樂目錄之外。
- **快速壓住音樂中突然爆大聲的段落**：不用另開 DAW，直接在高解析波形上點幾下就能拉出平滑的音量自動化包絡線（或一鍵插入 4 點壓低），即時生效、隨時可復原。
- **杜絕外接聲卡斷線改播筆電喇叭的悲劇**：頂部常駐輸出鎖定列如實顯示 WASAPI / CoreAudio 介面、聲道對、取樣率、格式與延遲；外接介面若意外拔除，**立即暫停並鎖定警示**，絕不會無聲無息改由筆電內建喇叭放出來。
- **免費開源、免安裝即開即用**：Windows 提供單檔可攜 `.exe`，macOS 提供 Apple Silicon + Intel 通用 `.dmg`。

---

## 快速開始（Windows / macOS）

前往 **[GitHub Releases](https://github.com/haohao-0725/Professional-player/releases)** 下載最新版本：

### Windows（64-bit，Windows 10 1903+ / Windows 11）
1. 下載最新 **`professional-player.exe`**（單檔免安裝，使用系統內建 WebView2 與原生 WASAPI 音訊輸出）。
2. 直接雙擊開啟，於頂部狀態列確認目標輸出介面、聲道對與取樣率後，點選左側「**建立專案**」連結本機音樂資料夾即可開始整備。
3. 詳細說明見 [Windows 使用指南](docs/windows-setup.md)。

### macOS（Universal：Apple Silicon M1–M4 + Intel，macOS 11.0+）
1. 下載最新 **`Professional.Player_<版本>_universal.dmg`**，將 **Professional Player.app** 拖入「應用程式」（使用原生 CoreAudio 音訊輸出）。
2. 因目前未經 Apple 公證簽章，若首次開啟遭 Gatekeeper 提示阻擋，請至「**系統設定 → 隱私權與安全性**」點選「**仍要打開**」，或於終端機執行：
   ```bash
   xattr -cr "/Applications/Professional Player.app"
   ```
3. 詳細說明見 [macOS 使用指南](docs/macos-setup.md)。

---

## 主要功能

### 純 Rust 原生即時音訊引擎（非破壞性唯讀）
- 採用 `symphonia` 唯讀串流解碼（WAV / FLAC / MP3 / M4A / AAC / OGG / AIFF / ALAC / Opus）搭配 16-tap Blackman-Harris windowed-sinc 高品質重取樣與無鎖環狀緩衝區。
- 即時音訊回呼執行緒（audio callback thread）嚴格遵守 **零記憶體配置、零互斥鎖阻塞、零檔案 IO** 原則，長時間演出穩如磐石。
- 播放、暫停、跳轉、靜音與切歌皆自動套用可調式微淡變（de-zippering），徹底消除大型 PA 系統的直流爆音（DC pop）；`Shift + Space` 提供可自訂秒數的平順淡出暫停。

### 多專案（`.pp`）管理與本機資料夾核對
- 單一副檔名 **`.pp`** 專案檔預設存於音樂目錄之外（可於設定自由指定存檔目錄），輕鬆切換多場演出專案。
- 即時掃描核對本機資料夾狀態：**就緒曲目**、**缺檔（一鍵重新定位）**、**新音檔（一鍵加入）**、**已略過原檔**一目了然。
- 支援流暢的 **按住左鍵拖曳自由排序**（附上下微調鈕）與行內現場備註，絕不修改磁碟上的原始檔名。
- **單擊預覽／雙擊播放**：單擊任一曲目可預覽波形並修整音量與出入點，**完全不中斷目前正在現場播放的音樂**；雙擊（或按 `Enter`）才切換播放。
- 曲目播完時自動將介面與波形切換至下一首待命曲目，並可逐曲或批次設定為「**播完暫停待命**」、「**自動接續播放（BGM）**」或「**單曲循環**」。

### 高解析波形、節點音量自動化與段落出入點
- 3,600 區間雙層（Peak + RMS）HiDPI 波形畫布，支援本機指紋快取與 **1x–16x 縮放**及水平預覽捲軸。
- 同步顯示淡淡的原始波形與套用 LUFS＋包絡線後的實際輸出輪廓（接近削波處以紅色警示）。
- 支援雙擊加點、一鍵 **4 點壓低**、拖曳磁吸 `0.0 dB`、右鍵刪點、`Ctrl/Cmd + Z` 復原重做、「關閉包絡調整」切換、單曲 `.ppfx` 調音側檔匯出／載入。
- 內建低調的非破壞性 **出入點（In / Out Point）裁切**，輕鬆跳過音檔開頭或結尾冗長空白。

### 可自由設定的 EBU R128 LUFS 對齊與一鍵無損 WAV 算圖
- 背景自動計算每首曲目的 EBU R128 Integrated LUFS 與 True Peak（dBTP）。
- 於設定自由調整 **目標響度**（`-30` 至 `-6` LUFS，內建 `-14 / -16 / -18 / -23` 預設）、**True Peak 上限**（dBTP）與保護策略（**True Peak 安全限幅器** / **僅封頂增益不壓縮動態** / **關閉**）。
- 支援單曲或 **歌單一鍵全部批次算圖為 24-bit 無損 WAV**：
  - *推薦模式*：另建無損 WAV 新檔（如 `曲名 [PP].wav`），保留原檔路徑與內容完全不動，並於 PP 歌單自動隱藏原檔（隨時可一鍵還原）。
  - *進階模式*：安全原子覆蓋既有 WAV 原檔（對 MP3/AAC 等有損格式自動拒絕覆蓋以防音質劣化）。

### 可切換專業表頭、介面縮放與硬體輸出保證
- 右側表頭機架支援一鍵切換 **全覽**、**dBFS / True Peak（含限幅 GR）**、**LUFS（M / S / I）** 與 **雙聲道類比跳動指針 VU（IEC 60268-17 物理阻尼模型，支援 `-12 / -14 / -18 / -20 dBFS` 校準基準）**。
- 控制台對數刻度主輸出音量推桿（附 `0 dB` Unity 精準刻線與一鍵復位）及靜音鍵 `M`。
- 頂部常駐硬體輸出列：WASAPI / CoreAudio 裝置與多聲道對選擇（`Out 1-2` / `Out 3-4` …）、取樣率／位元格式／延遲／欠載（xrun）即時監控、斷線鎖定保護，以及 `1 kHz -20 dBFS`（`L` / `R` / `L+R`）演前線路測試音。
- 偏好設定支援 **90%–135% 介面縮放即時預覽**與防擠壓響應式佈局，無論 14 吋筆電或大螢幕都能舒適觀看操控。

---

## 現場防失焦快捷鍵一覽

| 快捷鍵 | 功能 |
| --- | --- |
| `Space` | 即時播放／暫停（附零爆音微淡變） |
| `Shift + Space` | 平順淡出暫停（預設 2 秒，可於設定自訂） |
| `←` / `→` | 快退／快進（預設 5 秒，可於設定自訂） |
| `Shift + ←` / `→` | 細調快退／快進（預設 1 秒，可於設定自訂） |
| `0`（主鍵盤上方數字列） | 回到目前曲目開頭（或已設定的入點位置） |
| `↑` / `↓` | 在歌單中上下預覽曲目（不中斷目前播放） |
| `Enter` | 切換播放目前預覽選中的曲目 |
| `M` | 靜音／解除靜音主輸出 |
| `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` | 復原／重做波形音量節點編輯 |
| `Esc` | 離開文字輸入框或取消拖曳，立即恢復現場快捷鍵控制 |

---

## 系統架構

| 模組 | 職責 |
| --- | --- |
| `core/`（`pp-core`） | 純邏輯領域引擎（嚴格零 IO）：`.pp` / `.ppfx` 模型、排序、播完規則、包絡線內插與 Undo、LUFS 增益與對數推桿數學、Transport 狀態機 |
| `audio/`（`pp-audio`） | 原生音訊引擎：唯讀解碼、sinc 重取樣、EBU R128 分析與波形快取、零配置即時 DSP 與三合一表頭、24-bit WAV 算圖、WASAPI / CoreAudio 與 Null 測試後端 |
| `apps/desktop/`（`pp-desktop`） | Tauri 2 + React 19 / TypeScript / Vite / Tailwind CSS 4 跨平台桌面程式 |
| `apps/cli/`（`pp-cli`） | 開發與音訊診斷命令列工具（裝置列舉、單檔 LUFS 分析與算圖驗證） |

## 本機開發與建置

```powershell
# 啟用 repo 內建 git hooks（Windows；macOS 請執行 bash scripts/setup-hooks.sh）
powershell -ExecutionPolicy Bypass -File scripts\setup-hooks.ps1

# 執行 Rust workspace 自動化測試（內建 Null 音訊後端，免實體音效卡即可全數執行）
cargo test --workspace

# 嚴格靜態檢查
cargo clippy --workspace --all-targets -- -D warnings

# 建置 Windows 單檔可執行檔（輸出於 target/release/professional-player.exe）
cd apps/desktop
npm ci
npx tauri build --no-bundle
```

## 文件導覽

- English README：[README.md](README.md)
- 變更紀錄：[CHANGELOG.md](CHANGELOG.md)
- Windows 使用指南：[docs/windows-setup.md](docs/windows-setup.md)
- macOS 使用指南：[docs/macos-setup.md](docs/macos-setup.md)
- 系統架構與執行緒模型：[docs/architecture.md](docs/architecture.md)
- 產品願景與路線圖：[docs/vision.md](docs/vision.md) · [docs/roadmap.md](docs/roadmap.md)
- UI 設計方向：[docs/design/ui-direction.md](docs/design/ui-direction.md)
- 技術決策紀錄（ADR）：[docs/adr/README.md](docs/adr/README.md)
- 開發與 Git 規範：[AGENTS.md](AGENTS.md) · [docs/conventions/git.md](docs/conventions/git.md) · [docs/conventions/coding.md](docs/conventions/coding.md)

## 第三方內容與授權

- 本專案採 **MIT License** 開源授權。
- `.agents/skills/unslop/`：[unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky（[@heydamir](https://x.com/heydamir)），採 CC BY 4.0 授權。
