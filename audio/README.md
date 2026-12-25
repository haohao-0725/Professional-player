# audio/

原生音訊引擎與 DSP 層（預計 crate：`pa-audio`）。負責所有與音訊解碼、離線分析、即時訊號處理及作業系統音訊裝置互動的工作。

## 預計職責

- **解碼與重取樣**：多格式解碼（WAV / FLAC / MP3 / AAC / M4A / OGG / AIFF / ALAC）與高品質重取樣，確保 44.1 kHz / 48 kHz / 96 kHz 音檔都能精準匹配 PA 介面取樣率
- **離線分析管線**：背景多執行緒計算 EBU R128 Integrated LUFS、True Peak（dBTP）與多解析度雙層波形金字塔（Peak + RMS）
- **即時播放管線**：背景解碼執行緒 → 無鎖環狀緩衝區（Lock-free Ring Buffer）→ 高優先權音訊輸出執行緒
- **即時 DSP**：逐取樣套用 LUFS Trim + Volume Envelope + Master Volume、零爆音微淡入淡出（de-zippering / micro-fade）、True Peak 安全限幅器、即時立體聲電平與短期 LUFS 量測
- **輸出後端抽象**：Windows WASAPI（Shared / Exclusive）、macOS CoreAudio、多聲道介面輸出聲道對選擇、裝置斷線偵測，以及可供 CI 與自動化測試使用的 **Null / Offline 後端**

## 硬規則

- Audio callback thread 內嚴禁 heap allocation、mutex blocking、檔案 IO 或日誌刷版。

狀態：規劃中（待 ADR-0003 確認後建立 Cargo crate）。
