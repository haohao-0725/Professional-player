# Professional Player（PP）

專為現場音響系統（PA / FOH）工程師設計的跨平台（Windows / macOS）專業音樂播放軟體：以純 Rust 打造低延遲、零爆音、非破壞性的原生音訊引擎，搭配 Tauri 2 桌面介面，讓演前音檔整備與現場即時控場都能直覺、穩定完成。

## 核心特色

- **防失焦現場快捷鍵**：`Space` 即時播放／暫停、`Shift + Space` 平順淡出暫停、`←` / `→` 快退快進、`↑` / `↓` 選曲、`M` 靜音；滑鼠點擊任何按鈕、拉桿或波形都不會搶走鍵盤控制權。
- **非破壞性 EBU R128 LUFS 對齊**：自動量測每首音檔的 Integrated LUFS 與 True Peak，可於設定自由調整目標 LUFS、True Peak 上限與保護模式，全程 32-bit 浮點即時運算不破壞原檔。
- **詳細可縮放波形＋節點音量包絡線**：高解析雙層（Peak / RMS）波形搭配縮放與總覽捲軸，直接拖曳節點平滑壓低過大聲區段，即時預覽調整後輪廓。
- **多模式專業電平表頭**：像母帶效果器一樣自由切換 **dBFS / True Peak**、**LUFS（M / S / I）**、**類比跳動指針 VU（Analog VU）** 或全覽模式。
- **多專案（`.pp`）與本機資料夾核對**：單一副檔名 `.pp` 專案檔預設存於音樂目錄之外（可在設定自訂路徑），連結本機音樂資料夾快速核對就緒／新檔／缺檔狀態，自由拖曳排序且不更動原檔名。
- **播完自動切換下一首**：曲畢介面自動跳至下一首並歸零待命，依逐曲或專案設定決定「播完暫停待命」或「自動接續播放」（另支援單曲循環）。
- **可控的專業輸出與選用算圖**：鎖定 Windows WASAPI / macOS CoreAudio 輸出介面與多聲道聲道對、顯示取樣率與位元格式、拔除斷線防呆；並可於設定選擇將調整後音檔「另建新檔（歌單自動隱藏原檔、原檔路徑不變）」或「覆蓋原檔」。

## 文件導覽

- 給 agent 的入口與硬規則：[AGENTS.md](AGENTS.md)
- 產品願景：[docs/vision.md](docs/vision.md)
- 系統架構與執行緒模型：[docs/architecture.md](docs/architecture.md)
- 開發路線圖：[docs/roadmap.md](docs/roadmap.md)
- UI 設計方向（基於 unslop）：[docs/design/ui-direction.md](docs/design/ui-direction.md)
- 開發規範：[Git](docs/conventions/git.md) · [Coding](docs/conventions/coding.md) · [Docs](docs/conventions/docs.md)
- 使用指南：[Windows 使用指南](docs/windows-setup.md) · [macOS 使用指南](docs/macos-setup.md)
- 技術決策紀錄（ADR）：[docs/adr/README.md](docs/adr/README.md)

## 本機開發

### 1. 啟用 Git Hooks

Windows（PowerShell）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-hooks.ps1
```

macOS（Bash / Zsh）：

```bash
bash scripts/setup-hooks.sh
```

### 2. 測試與建置

```powershell
# 執行純邏輯與原生音訊引擎自動化測試（免實體音效卡）
cargo test --workspace

# 建置 Windows 可攜式桌面執行檔
cd apps/desktop
npm install
npm run tauri build -- --no-bundle
```

## 第三方內容

- `.agents/skills/unslop/`：[unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky（[@heydamir](https://x.com/heydamir)），CC BY 4.0。
