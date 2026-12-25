# AGENTS.md

> 所有 agent 在這個 repo 做任何事之前，先讀完這份檔案。
> 這裡是 repo 的入口地圖，以及不能違反的規則。細節都在連結的文件裡，需要時再讀。

## 專案一句話

專為現場音響系統（PA / FOH）工程師打造的跨平台（Windows / macOS）專業音樂播放軟體。
核心目標是讓 PA 能夠**直覺、零失誤、零爆音**地操作演出音檔：

1. **演前整備**：多專案對應本地資料夾、快速掃描核對音檔、自由排序、自動量測 EBU R128 LUFS 對齊響度、在波形上以節點非破壞性修整過大聲片段。
2. **現場控場**：空白鍵即時播放／暫停、方向鍵快進後退、逐曲設定播完暫停或自動接續、獨立高穩定原生音訊輸出並清楚鎖定輸出介面與音質規格、直覺主音量控制。

完整願景見 [docs/vision.md](docs/vision.md)。

## 目前狀態

- **階段**：Phase 0 工作區準備與架構確認中（見 [docs/roadmap.md](docs/roadmap.md)）
- **預計技術棧**：**Rust core + 原生 Rust audio 引擎 + Tauri 2 + Web 前端（React / TypeScript / Vite / Tailwind CSS）**，詳見 [ADR-0003](docs/adr/0003-tech-stack-and-audio-engine.md)（`proposed`，待使用者確認）

## Repo 地圖

| 路徑 | 用途 | 先讀 |
| --- | --- | --- |
| `AGENTS.md` | 本檔，agent 入口 | — |
| `.agents/skills/` | 本專案的 agent skills（`write-spec`、`record-decision`、`finish-task`、`log-research`、`unslop`） | 各 `SKILL.md` |
| `.githooks/` | 版本控管中的 git hooks（Conventional Commits、禁止直接 commit 到 `main`、擋大檔與密鑰） | [docs/conventions/git.md](docs/conventions/git.md) |
| `docs/` | 所有文件：願景、路線圖、架構、規範、spec、ADR、設計方向、研究紀錄 | [docs/README.md](docs/README.md) |
| `core/` | 純邏輯引擎：專案／歌單狀態機、排序、播完規則、音量包絡線數學計算、LUFS 增益換算、時間碼。**零 IO** | [core/README.md](core/README.md) |
| `audio/` | 音訊解碼、EBU R128 LUFS 分析、波形金字塔提取、重取樣、即時 DSP（微淡入淡出／包絡線／安全限幅器）、跨平台音訊輸出（WASAPI / CoreAudio）與模擬後端 | [audio/README.md](audio/README.md) |
| `apps/` | 使用者介面：`desktop`（Tauri 2 + React/TS/Tailwind）、`cli`（選用診斷工具） | [apps/AGENTS.md](apps/AGENTS.md) |
| `tools/` | 開發與音訊診斷腳本（裝置列舉、延遲與 LUFS 驗證） | [tools/README.md](tools/README.md) |
| `experiments/` | 可丟棄的 spike，不得被正式程式碼引用 | [experiments/AGENTS.md](experiments/AGENTS.md) |
| `scripts/` | repo 維護腳本（Windows / macOS 安裝 git hooks） | [scripts/README.md](scripts/README.md) |
| `.local/` | 個人暫存區，已被 gitignore，agent 可自由使用（測試音檔可放此處或 `sample_audio/`） | — |

**進入任何子資料夾工作前，先讀該資料夾的 `AGENTS.md`（若有）與 `README.md`。**

## 去哪裡找什麼

| 我想知道… | 讀這裡 |
| --- | --- |
| 現在該做什麼 | [docs/roadmap.md](docs/roadmap.md) |
| 某功能的需求與驗收條件 | [docs/specs/](docs/specs/README.md) |
| 為什麼做了某個技術決定 | [docs/adr/](docs/adr/README.md) |
| 系統分層、執行緒模型與模組邊界 | [docs/architecture.md](docs/architecture.md) |
| 專業音訊術語（LUFS、dBTP、WASAPI、CoreAudio…） | [docs/glossary.md](docs/glossary.md) |
| UI 長什麼樣、哪些不能做 | [docs/design/ui-direction.md](docs/design/ui-direction.md) |
| 過去做過哪些音訊實驗、量測結果 | [docs/research/](docs/research/README.md) |
| git / 程式碼 / 文件規範 | [docs/conventions/](docs/conventions/) |

## 標準工作流程

1. **定位**：從 [docs/roadmap.md](docs/roadmap.md) 找到任務；讀相關 spec、ADR 與架構文件。
2. **沒有 spec 的新功能**：用 `write-spec` skill 寫 spec（`status: draft`），請使用者確認後再實作。
3. **開分支**：`git switch -c <type>/<topic>`（`main` 上的直接 commit 會被 hook 擋下）。
4. **實作 + 測試**：遵守 [coding 規範](docs/conventions/coding.md)。
5. **重大或難以回頭的技術選擇**：用 `record-decision` skill 寫 ADR。
6. **音訊後端或效能實測**：用 `log-research` skill 在 `docs/research/` 留紀錄。
7. **收尾**：用 `finish-task` skill（檢查測試、更新 spec / roadmap / CHANGELOG、commit）。
8. **合併回 main**：使用者同意後，`git switch main && git merge --no-ff <branch>`。

## 硬規則

### 語言

- 與使用者溝通、撰寫文件：**繁體中文**；專有名詞（PA、LUFS、dBTP、WASAPI、CoreAudio、Tauri、Rust…）保留英文。
- 程式碼、識別字、程式註解、commit 訊息：**英文**。

### Git

- Commit 遵守 Conventional Commits，hook 會檢查。詳見 [docs/conventions/git.md](docs/conventions/git.md)。
- 不准 `--no-verify`、不准 `push --force`、不准改寫 `main` 的歷史。
- commit 前先看 `git status` 與 `git diff --staged`，只 stage 跟這個任務有關的檔案。
- 單檔超過 5 MiB 不進 git（hook 會擋）；測試用大型音檔（WAV/FLAC/MP3）請放 `.local/` 或 `sample_audio/`，切勿進版控。

### 現場音訊安全（PA Safety）

- **絕不破壞原始音檔**：LUFS 對齊、節點音量包絡線、排序與備註一律以非破壞性中繼資料儲存，永遠只讀使用者音檔。
- **零爆音（Click-free）**：播放、暫停、跳轉（seek）、靜音、切歌與參數大幅變動都必須套用極短平滑斜坡（de-zippering / micro-fade），避免在大型 PA 喇叭上產生直流爆音（DC pop）。
- **即時音訊執行緒零阻塞**：audio callback thread 內**禁止**記憶體配置（`malloc`/heap alloc）、互斥鎖阻塞（`Mutex::lock`）、檔案 IO 或 IPC。
- **誠實反映輸出裝置**：輸出介面名稱、取樣率、位元格式與斷線／欠載（underrun）必須如實呈現；外接介面拔除時必須明確警示，不得無聲無息改由筆電內建喇叭播放。
- **防爆表保護**：當 LUFS 正增益或包絡線推升超過滿刻度時，必須有明確的 True Peak 保護／限幅策略，並視覺標示是否觸發保護。

### 程式邊界

- `core/` 不得依賴任何 IO（音訊裝置、檔案系統、系統時鐘、UI 框架）。
- `audio/` 透過明確介面與 `core/` 協作，且必須提供可在無音效卡 CI 環境執行的 null / offline 後端。
- 正式程式碼不得 import `experiments/` 的任何東西。
- 單位不可混用：時間內部一律帶單位（`ms` / `frames`），音量內部一律明確區分線性倍率（`linear_gain`）與分貝（`gain_db`）。

### UI

- 任何 UI 工作前先讀 [docs/design/ui-direction.md](docs/design/ui-direction.md)，並使用 `unslop` skill 自我審查。
- 現場操作優先：空白鍵播放／暫停、方向鍵快進後退、目前輸出裝置與主音量永遠可見且可即時操控；UI 重繪波形不得影響音訊播放穩定度。

### 結構變更

- 新增頂層資料夾、或改變模組邊界，要寫 ADR，並更新本檔的 Repo 地圖。

## 本專案的 skills

| Skill | 什麼時候用 |
| --- | --- |
| `write-spec` | 要開始一個新功能或模組，還沒有 spec |
| `record-decision` | 做了技術選擇（語言、框架、音訊函式庫、檔案格式、架構） |
| `log-research` | 做音訊延遲量測、WASAPI / CoreAudio 實測、LUFS 準確度驗證或套件評估 |
| `finish-task` | 一個任務做完，準備 commit / 合併 |
| `unslop` | 任何 UI 設計或實作（第三方，CC BY 4.0，作者 Damir Sokolovsky） |
