# PA Player（暫名）

專為現場音響系統（PA / FOH）工程師設計的跨平台（Windows / macOS）專業音樂播放軟體：以純 Rust 打造低延遲、零爆音的原生音訊引擎，搭配 Tauri 2 桌面介面，讓演前音檔整備與現場即時播放都能直覺、穩定完成。

> 目前處於 **Phase 0（工作區準備與架構確認）**，待確認開發計畫與 ADR 後正式進入 Phase 1 實作。

## 核心設計目標

- **現場盲操友善**：空白鍵即時播放／暫停、方向鍵快進後退、清晰的剩餘時間與狀態顯示。
- **LUFS 響度對齊**：內建 EBU R128 / ITU-R BS.1770-4 量測與自動增益對齊，並具 True Peak 防破音保護。
- **波形與節點音量自動化**：顯示高解析雙層（Peak / RMS）音訊波形，直接透過節點非破壞性壓低過大聲區段。
- **多專案與本地資料夾同步**：建立多場演出專案直接連結本地資料夾，快速核對新增、缺失或異常音檔。
- **演出級歌單控制**：自由拖曳排序（不更動原始檔名），每首歌可獨立或批次決定「播完暫停待命」或「自動接續下一首」。
- **可控的專業輸出品質**：指定實體音訊介面與聲道對（Windows WASAPI / macOS CoreAudio）、顯示取樣率與位元格式、即時立體聲電平與欠載警示、對數刻度主音量控制。

## 文件導覽

- 給 agent 的入口與硬規則：[AGENTS.md](AGENTS.md)
- 產品願景：[docs/vision.md](docs/vision.md)
- 系統架構與執行緒模型：[docs/architecture.md](docs/architecture.md)
- 開發路線圖：[docs/roadmap.md](docs/roadmap.md)
- UI 設計方向（基於 unslop）：[docs/design/ui-direction.md](docs/design/ui-direction.md)
- 開發規範：[Git](docs/conventions/git.md) · [Coding](docs/conventions/coding.md) · [Docs](docs/conventions/docs.md)
- 技術決策紀錄（ADR）：[docs/adr/README.md](docs/adr/README.md)

## 本機開發環境設定

### Windows（PowerShell）

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-hooks.ps1
```

### macOS（Bash / Zsh）

```bash
bash scripts/setup-hooks.sh
```

## 第三方內容

- `.agents/skills/unslop/`：[unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky（[@heydamir](https://x.com/heydamir)），CC BY 4.0。
