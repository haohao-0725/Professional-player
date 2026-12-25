---
name: log-research
description: Keep a lab-notebook entry in docs/research/ for audio backend benchmarks, WASAPI/CoreAudio latency measurements, LUFS accuracy checks, or library evaluations in the PA Player project.
---

# Log research

1. Copy `docs/research/_template.md` to `docs/research/YYYY-MM-DD-<kebab-slug>.md` (today's date). Write in Traditional Chinese.
2. Fill the environment table before running anything: OS, audio interface / driver (WASAPI / CoreAudio), sample rate, buffer size, tool versions.
3. Record steps as you go so the benchmark or experiment can be repeated. Put scripts in `tools/` (reusable) or `experiments/` (throwaway) and link them.
4. Paste raw measurements and observations in the Observations section. Keep large test audio files out of git (put them in `.local/` or `sample_audio/`).
5. Conclusions must be tagged `[已驗證]` or `[推測]`. Failed experiments are still valuable; record why they failed.
6. Update relevant ADRs, architecture docs, or `docs/roadmap.md` with links to this entry.
7. Add a row to the index in `docs/research/README.md` and set `status` (`concluded` / `abandoned` / `open`).
8. Commit: `docs(research): <what was learned>` (plus `exp(tools): ...` for scripts in a separate commit).
