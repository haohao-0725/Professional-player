# audio/

原生音訊引擎與 DSP 層（crate：`pp-audio`）。負責音訊解碼、離線分析、即時訊號處理、無損算圖匯出及作業系統音訊裝置互動。

## 模組職責

- **解碼與重取樣（`decoder.rs`）**：`symphonia` 唯讀串流解碼（WAV / FLAC / MP3 / AAC / M4A / OGG / AIFF / ALAC）＋ `rubato` 高品質重取樣至目標介面取樣率
- **離線分析（`analyzer.rs`）**：背景計算標準 EBU R128 Integrated LUFS、True Peak（dBTP）與高解析雙層波形（Peak + RMS，最高 4000 區間＋左右聲道摘要）
- **即時 DSP 與表頭（`dsp.rs`、`meter.rs`）**：逐取樣套用 LUFS Trim + 單曲 Trim + Volume Envelope + 零爆音微淡變 + 平順淡出暫停 + True Peak 安全限幅器 + 對數主音量與靜音；同步即時計算 dBFS Peak/Hold/RMS、Momentary/Short-Term LUFS 與 IEC 60268-17 類比 VU 指針物理阻尼
- **音訊算圖匯出（`renderer.rs`）**：將 LUFS、單曲 Trim、包絡線與安全限幅離線渲染為無損 24-bit WAV（支援另建新檔或原子安全覆蓋 WAV 原檔）
- **跨平台輸出與測試後端（`output.rs`、`engine.rs`）**：Windows WASAPI（Shared / Exclusive）與 macOS CoreAudio 輸出、多聲道對選擇、裝置斷線偵測、測試音產生器，以及無需實體音效卡的 **Null / Offline 後端**

## 硬規則

- Audio callback thread 內嚴禁 heap allocation、mutex blocking、檔案 IO 或日誌刷版。

## 測試

```powershell
cargo test -p pp-audio
```
