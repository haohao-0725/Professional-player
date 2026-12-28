<div align="center">

# Professional Player (PP)

**Cross-Platform Live PA / FOH Music & Cue Playback Software**

*專為現場音響（PA / FOH）工程師打造的跨平台免費開源音樂播放軟體 — 零爆音、非破壞性 EBU R128 LUFS 對齊、波形節點音量自動化與專業表頭*

[![Latest Release](https://img.shields.io/github/v/release/haohao-0725/Professional-player?color=38bdf8&label=Release)](https://github.com/haohao-0725/Professional-player/releases)
[![Platforms](https://img.shields.io/badge/Platform-Windows%2064--bit%20%7C%20macOS%20Universal-20242b)](https://github.com/haohao-0725/Professional-player/releases)
[![Built With](https://img.shields.io/badge/Built%20With-Rust%20%2B%20Tauri%202-4cc38a)](https://github.com/haohao-0725/Professional-player)
[![License: MIT](https://img.shields.io/badge/License-MIT-eceff4)](LICENSE)

**English** | **[繁體中文 (Traditional Chinese)](README.zh-TW.md)**

</div>

---

**Professional Player (PP)** is a dedicated live-sound music playback application built in **pure Rust + Tauri 2** for **PA / FOH sound engineers**, event operators, theaters, schools, conferences, and houses of worship on **Windows and macOS**.

Instead of relying on consumer media players that pop on large PA systems, lose keyboard focus after a mouse click, or jump wildly in loudness between client-supplied tracks, PP gives live operators **intuitive, zero-mistake, click-free, non-destructive audio playback**.

## Why Professional Player?

- **Built for real live-show pressure**: Click any slider, dropdown, or waveform — `Space` (Play/Pause), `Shift + Space` (Smooth Fade-Out Pause), arrow seek keys, and `0` (Return to Start/In-Point) **never lose focus**.
- **Never modifies your original client audio files**: All loudness matching, volume envelope automation, In/Out trim points, cue ordering, and show notes are stored non-destructively in single-extension `.pp` project files outside your music folders.
- **Tame sudden loud sections in seconds**: Draw piecewise volume automation nodes directly on a zoomable HiDPI waveform (or drop in a 1-click 4-point dip) without opening a DAW.
- **No accidental laptop-speaker disasters**: Dedicated hardware output lock displays your exact WASAPI / CoreAudio device, channel pair, sample rate, bit format, latency, and xrun count — and **automatically pauses and alerts** if an external audio interface disconnects instead of silently routing audio to built-in speakers.
- **Free, open-source, portable**: Single standalone `.exe` on Windows (no installer required) and Universal `.dmg` (Apple Silicon + Intel) on macOS.

---

## Key Features

### Live-Safe Pure Rust Native Audio Engine
- **Read-only multi-format streaming decoder** (`symphonia`): WAV, FLAC, MP3, M4A, AAC, OGG, AIFF, ALAC, and Opus.
- **High-precision resampling**: 16-tap Blackman-Harris windowed-sinc stereo resampler matches any source file cleanly to your interface's native sample rate.
- **Real-time audio thread safety**: Lock-free ring buffer with **zero heap allocations, zero mutex locks, and zero file I/O** on the audio callback thread.
- **Click-free transitions**: Configurable micro-fade (de-zippering) on play, pause, seek, mute, and track switches prevents DC pops on high-power PA speakers.
- **Smooth Fade-Out Pause (`Shift + Space`)**: Configurable fade duration (default 2.0 s) for graceful live exits.

### Multi-Project (`.pp`) & Local Folder Verification
- Create separate **`.pp` show projects** stored outside your audio directories (customizable in Settings), each linked to a local music folder.
- **Instant folder verification**: Detects ready tracks, missing files (with 1-click relocate), newly added audio files (1-click append), and auto-ignored originals.
- **Smooth drag-and-drop cue reordering** (plus up/down micro-adjust buttons) and inline show notes without renaming files on disk.
- **Single-click preview / Double-click play**: Inspect waveforms, adjust volume envelopes, or check trim points on upcoming tracks **without interrupting the song currently playing on the PA**.
- **Flexible end-of-track behavior**: Automatically advances the UI & waveform to the next prepared cue on track end — choose per track or globally between **Pause & Cue Next**, **Auto-Continue (BGM mode)**, or **Loop**.

### High-Resolution Waveform, Volume Envelopes & In/Out Trim
- **3,600-bucket dual-layer HiDPI waveform** (Peak + RMS) with local fingerprint caching and **1x–16x zoom** + horizontal scroll minimap.
- Visualizes both the subtle original ghost waveform and the real-time post-LUFS / post-envelope effective amplitude (highlighting potential overdrive in red).
- **Non-destructive node automation**: Double-click to add nodes, drag time & gain with magnetic `0.0 dB` snap, 1-click **4-point dip**, right-click to delete, full Undo/Redo (`Ctrl/Cmd + Z`), envelope bypass toggle, and `.ppfx` single-track FX sidecar import/export.
- **Non-destructive In / Out Points**: Trim dead silence from track intros or outros cleanly while leaving source files untouched.

### Configurable EBU R128 LUFS Alignment & 1-Click Lossless Baking
- Background **EBU R128 Integrated LUFS & True Peak (dBTP)** loudness analysis.
- Freely configurable **target loudness** (`-30` to `-6` LUFS, presets `-14 / -16 / -18 / -23`), **True Peak ceiling** (`-6.0` to `0.0` dBTP), and protection strategy (**True Peak Safety Limiter** / **Ceiling Cap Only** / **Off**).
- **Optional offline 24-bit lossless WAV rendering (single track or 1-click batch render entire playlist)**:
  - *Recommended mode*: Creates a new lossless WAV file (e.g., `Track [PP].wav`), keeps the original file untouched on disk, and automatically hides the original from PP's playlist (reversible with 1 click).
  - *Advanced mode*: Atomic overwrite for existing lossless WAV files (blocks destructive overwrites on lossy formats like MP3/AAC).

### Switchable Professional Meters, Hardware Lock & UI Scaling
- **4-mode Meter Rack**: Switch instantaneously between **All-in-One**, **dBFS / True Peak + Limiter GR**, **LUFS (Momentary / Short-Term / Integrated)**, and **Stereo Analog VU Needles** (IEC 60268-17 ballistic model with selectable `0 VU = -12 / -14 / -18 / -20 dBFS` calibration).
- **Console Logarithmic Master Fader**: Pixel-aligned `0 dB` Unity Gain notch, 1-click `0 dB` reset, and `M` mute toggle.
- **Hardware Output Assurance**: Direct **WASAPI** (Windows) & **CoreAudio** (macOS) device and stereo channel-pair routing (`Out 1-2`, `Out 3-4`, ...), live sample-rate/format/latency/xrun telemetry, and built-in **`1 kHz -20 dBFS` line-check test tone** (`L` / `R` / `L+R`).
- **Live UI Scaling (`90%`–`135%`)**: Built-in zoom selector with real-time preview and anti-squish responsive console layout for 14" laptops and external displays.

---

## Download & Quick Start

Download the latest release from **[GitHub Releases](https://github.com/haohao-0725/Professional-player/releases)**:

### Windows (64-bit, Windows 10 1903+ / Windows 11)
1. Download **`professional-player.exe`** (standalone portable executable — uses built-in WebView2 and native WASAPI audio).
2. Double-click to launch, select your audio interface and channel pair in the top bar, and click **建立專案 (Create Project)** to link a local music folder.
3. Detailed guide (zh-TW): [docs/windows-setup.md](docs/windows-setup.md)

### macOS (Universal: Apple Silicon M1–M4 & Intel, macOS 11.0+)
1. Download **`Professional.Player_<version>_universal.dmg`** and drag **Professional Player.app** into **Applications** (uses native CoreAudio output).
2. Because builds are not yet Apple-notarized, if macOS Gatekeeper blocks first launch, either go to **System Settings → Privacy & Security → Open Anyway**, or run:
   ```bash
   xattr -cr "/Applications/Professional Player.app"
   ```
3. Detailed guide (zh-TW): [docs/macos-setup.md](docs/macos-setup.md)

---

## Focus-Proof Live Shortcuts

Shortcuts work globally regardless of which button, slider, dropdown, or canvas you clicked last (paused only while typing in text inputs; press `Esc` to immediately return to live control):

| Shortcut | Action |
| --- | --- |
| `Space` | Instant Play / Pause (with click-free micro-fade) |
| `Shift + Space` | Smooth Fade-Out & Pause (customizable duration, default 2 s) |
| `←` / `→` | Seek backward / forward (default 5 s, configurable) |
| `Shift + ←` / `→` | Fine seek backward / forward (default 1 s, configurable) |
| `0` (top number row) | Return to track start (or configured In-Point) |
| `↑` / `↓` | Preview previous / next track in playlist (does not stop playback) |
| `Enter` | Switch playback to the currently previewed track |
| `M` | Mute / Unmute master output |
| `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` | Undo / Redo volume envelope edits |
| `Esc` | Exit text input or cancel drag and restore live shortcuts |

---

## Architecture

```mermaid
flowchart LR
  UI["apps/desktop (Tauri 2 + React / TS)"] -->|IPC Commands & 30Hz Telemetry| Core["core/ (pp-core · Pure Logic · Zero I/O)"]
  UI -->|Control & Preview| Audio["audio/ (pp-audio · Pure Rust DSP)"]
  Audio -->|Read-only Decode & Cache| Disk[("Local Audio Files (Read-Only)")]
  Audio -->|Zero-Alloc Lock-Free Callback| Out["WASAPI (Windows) / CoreAudio (macOS)"]
```

| Crate / Path | Responsibility |
| --- | --- |
| `core/` (`pp-core`) | Pure domain logic with **strict zero I/O**: `.pp` / `.ppfx` schemas, track ordering, end-action state machine, envelope interpolation & Undo/Redo, LUFS gain & True Peak math, console fader curve, settings model |
| `audio/` (`pp-audio`) | Native Rust audio engine: `symphonia` read-only decoder, windowed-sinc resampler, lock-free ring buffer, zero-alloc real-time DSP & 3-in-1 meters, EBU R128 analyzer & waveform cache, 24-bit WAV offline renderer, `cpal` WASAPI/CoreAudio + Null test backend |
| `apps/desktop/` (`pp-desktop`) | Tauri 2 + React 19 / TypeScript / Vite / Tailwind CSS 4 desktop console UI |
| `apps/cli/` (`pp-cli`) | Diagnostic CLI for device listing, LUFS/waveform analysis, and offline render verification |

---

## Build from Source

### Prerequisites
- **Rust** (stable toolchain, 1.80+)
- **Node.js** (20+) & npm
- On Windows: Microsoft Edge WebView2 Runtime (pre-installed on Windows 10/11) and MSVC Build Tools
- On macOS: Xcode Command Line Tools (`xcode-select --install`)

### Commands
```bash
# Run all unit & DSP tests (uses built-in Null audio backend — no hardware soundcard required)
cargo test --workspace

# Run strict linter
cargo clippy --workspace --all-targets -- -D warnings

# Build desktop app
cd apps/desktop
npm ci

# Windows portable .exe (output: target/release/professional-player.exe)
npx tauri build --no-bundle

# macOS Universal .dmg (requires rustup target add aarch64-apple-darwin x86_64-apple-darwin)
npx tauri build --target universal-apple-darwin --bundles dmg
```

---

## Documentation & Contributing

- Traditional Chinese README: [README.zh-TW.md](README.zh-TW.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- System Architecture: [docs/architecture.md](docs/architecture.md)
- Product Vision & Roadmap: [docs/vision.md](docs/vision.md) · [docs/roadmap.md](docs/roadmap.md)
- UI Design Direction: [docs/design/ui-direction.md](docs/design/ui-direction.md)
- Architecture Decision Records (ADRs): [docs/adr/README.md](docs/adr/README.md)
- Git & Coding Conventions: [AGENTS.md](AGENTS.md) · [docs/conventions/git.md](docs/conventions/git.md) · [docs/conventions/coding.md](docs/conventions/coding.md)

## Third-Party Credits & License

- Released under the **MIT License**.
- `.agents/skills/unslop/`: [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed under CC BY 4.0.
