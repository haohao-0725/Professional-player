# 術語表（Glossary）

整理本專案涉及的現場音響（PA）與數位音訊專有名詞，確保文件與程式碼命名一致。

| 術語 | 說明 |
| --- | --- |
| **PA / FOH** | Public Address / Front of House，現場音響擴聲系統與前場主控調音席 |
| **LUFS** | Loudness Units relative to Full Scale，依據 ITU-R BS.1770-4 / EBU R128 標準量測的人耳感知響度單位。數值越接近 `0` 越響（常見現場對齊目標約 `-14` 至 `-18 LUFS`） |
| **Integrated LUFS** | 整首音檔的綜合平均響度（自動排除極靜音段落），用來計算跨曲目對齊增益 |
| **Momentary / Short-Term LUFS** | 分別以 `400 ms` 與 `3 s` 滑動視窗計算的即時響度，用於播放當下的現場監看 |
| **dBFS** | Decibels relative to Full Scale，數位滿刻度為 `0 dBFS`，一般訊號為負值 |
| **dBTP（True Peak）** | 真實峰值（以 4x 過取樣偵測取樣點之間的類比重建峰值），超過 `0 dBTP` 可能在 DAC 產生破音失真 |
| **Unity Gain（0 dB）** | 單位增益（倍率 `1.0`），代表不增不減、原封不動通過該級訊號 |
| **Volume Envelope（音量包絡線）** | 由時間與增益節點 `(time_ms, gain_db)` 構成的非破壞性音量自動化曲線，用於平順壓低過大聲段落或做淡入淡出 |
| **Trim（單曲補償）** | 套用於單一曲目的整體 dB 增益微調（與 LUFS 自動補償及包絡線疊加計算） |
| **Micro-fade / De-zippering** | 播放、暫停、跳轉、靜音或音量驟變時套用的極短平滑斜坡（約 `5–10 ms`），避免 PA 喇叭發出爆音（click / pop） |
| **True Peak Limiter** | 在訊號輸出前攔截超過上限（如 `-1.0 dBTP`）之突波的安全保護器，避免正向 LUFS 補償造成削波破音 |
| **WASAPI** | Windows Audio Session API，Windows 原生低延遲音訊介面；支援 Shared（共用混音）與 Exclusive（獨佔硬體、繞過系統混音器與強制重取樣）模式 |
| **CoreAudio** | macOS 原生低延遲音訊架構，支援高精準取樣率與多聲道介面直接存取 |
| **Underrun（xrun）** | 音訊輸出緩衝區來不及補滿資料所造成的短暫斷音或雜音；現場播放應力求為 `0` |
| **Pause & Cue Next** | 現場演出最常用的結束行為：本曲播完後自動載入下一首於 `00:00` 並保持暫停待命，等 PA 按空白鍵才播放 |
| **Auto-Continue** | 本曲播完後無縫接續自動播放下一首，適用於暖場或中場 BGM |
| **Waveform Pyramid** | 預先計算的多解析度 Peak / RMS 波形階層快取，讓縮放與重繪波形保持 60 fps 且不重新解碼音檔 |
