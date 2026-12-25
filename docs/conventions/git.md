# Git 規範

本規範旨在保持歷史乾淨、可回溯，並確保在長時間多回合由 agent 協助開發時，不會破壞 `main` 分支或誤把大型音檔送進版控。

## 一次性設定

### Windows（PowerShell）

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-hooks.ps1
```

### macOS / Linux（Bash）

```bash
bash scripts/setup-hooks.sh
```

這會設定：

| 設定 | 值 | 作用 |
| --- | --- | --- |
| `core.hooksPath` | `.githooks` | 使用 repo 內版本控管的 hooks |
| `merge.ff` | `false` | 合併一律產生 merge commit，保留功能分支脈絡 |
| `pull.rebase` | `false` | 維持穩定合併行為 |

## 分支策略

| 分支 | 用途 |
| --- | --- |
| `main` | 永遠保持可編譯、測試通過的穩定狀態。只接受分支合併，禁止直接 commit |
| `<type>/<topic>` | 工作分支，例如 `feat/lufs-analyzer`、`feat/waveform-envelope`、`fix/wasapi-reconnect`、`docs/spec-phase1` |

- `<type>` 與 commit type 一致；`<topic>` 使用小寫 kebab-case。
- 一個分支只完成一件明確任務；合併回 `main` 後刪除：`git branch -d <branch>`。
- 合併前必須通過對應模組測試並經使用者確認。
- 僅限初始建置或極瑣碎錯字修正，才可使用 `ALLOW_MAIN=1` 直接提交到 `main`（PowerShell：`$env:ALLOW_MAIN=1; git commit ...; Remove-Item Env:ALLOW_MAIN`）。

## Commit 訊息

採用 [Conventional Commits](https://www.conventionalcommits.org/)，由 `.githooks/commit-msg` 自動檢查：

```text
<type>(<scope>): <summary>

<body：說明為什麼這樣改、做了哪些取捨，可使用繁體中文>

Refs: SPEC-0001, ADR-0003
```

- **summary**：英文、祈使句、小寫開頭、結尾不加句號、總長 ≤ 72 字元。
- **body**：選填，說明「為什麼」而非重述 diff；新增第三方套件時必須於 body 說明理由。
- **footer**：關聯的 `SPEC-NNNN`、`ADR-NNNN` 或研究紀錄；破壞性變更須加 `BREAKING CHANGE:` 或在 type 後加 `!`。

### type

| type | 用途 |
| --- | --- |
| `feat` | 新功能 |
| `fix` | 修復 bug |
| `docs` | 只改文件 |
| `refactor` | 不改外部行為的重構 |
| `perf` | 效能與延遲優化 |
| `test` | 只改測試 |
| `build` | build 系統、相依套件、打包流程 |
| `chore` | 雜項維護（repo 設定、hooks、腳本） |
| `style` | 純格式調整（不影響語意） |
| `revert` | 還原先前提交 |
| `exp` | `experiments/` 或 `tools/` 內的探索性驗證程式 |

### scope（建議值）

`core`、`audio`、`dsp`、`desktop`、`ui`、`cli`、`project`、`tools`、`docs`、`design`、`agents`、`repo`、`release`

### 範例

```text
feat(audio): implement EBU R128 integrated LUFS and true peak analyzer
feat(core): add node-based volume envelope interpolation and undo stack
fix(audio): apply 8ms micro-fade on seek to eliminate PA speaker pop
docs(adr): accept ADR-0003 tech stack and native audio engine
chore(repo): configure cross-platform git hooks
```

## Commit 粒度與衛生

- 一個 commit 對應一個可獨立理解與 revert 的變更；重構與新功能拆開提交。
- commit 前務必執行 `git status` 與 `git diff --staged`，確認沒有夾帶無關檔案或測試音檔。
- 避免盲目使用 `git add -A` / `git add .`。

## 禁止事項

- 禁止 `git commit --no-verify`
- 禁止改寫 `main` 歷史（`rebase`、`reset --hard`、`commit --amend` 已合併提交）
- 禁止 `git push --force`
- 禁止將超過 5 MiB 的檔案（特別是 WAV / FLAC / MP3 測試音檔）、密鑰或 `.env` 送入 git

## 版本與 Tag

- 每完成一個 roadmap Phase：將 `CHANGELOG.md` 的 `[Unreleased]` 整理為版本號並打 annotated tag：`git tag -a v0.X.0 -m "..."`。
- 1.0 之前採 `0.<phase>.<patch>`（例如 Phase 1 完成為 `v0.1.0`）。

## Hooks 一覽

| Hook | 檢查內容 |
| --- | --- |
| `commit-msg` | Conventional Commits 格式、總長 ≤ 72 字元、結尾無句號 |
| `pre-commit` | 禁止在 `main` 直接 commit、單檔 ≤ 5 MiB、禁止密鑰檔、禁止殘留 conflict markers |
