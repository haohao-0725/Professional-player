# macOS 安裝與使用指南

## 系統需求

- macOS 11.0（Big Sur）以上，支援 Apple Silicon（M1–M4）與 Intel（Universal Binary）
- 任何支援 CoreAudio 的音訊介面（外接 USB Audio Interface、數位混音台、Dante Virtual Soundcard 或內建耳機孔／喇叭）

## 安裝與首次開啟

1. 下載 `Professional Player_<版本>_universal.dmg`，將 **Professional Player.app** 拖入「應用程式」資料夾。
2. 若版本尚未經 Apple 公證簽章，首次開啟遭 Gatekeeper 提示時，請擇一執行：
   - 到「系統設定 → 隱私權與安全性」點選「仍要打開」；或
   - 於終端機執行：
     ```bash
     xattr -cr "/Applications/Professional Player.app"
     ```
3. 開啟軟體後，於頂部輸出列確認目標 **CoreAudio** 裝置、聲道對與取樣率即可開始使用。

## 現場快捷鍵一覽

與 Windows 相同，復原／重做亦支援 `Cmd + Z` / `Cmd + Shift + Z`。
