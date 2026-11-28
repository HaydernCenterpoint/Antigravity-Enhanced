---
name: atelier
description: Install, configure, and troubleshoot Antigravity Enhanced on Windows, macOS, and Linux (16 frosted-glass presets incl. Sakura & Crimson, local image/video wallpaper upload up to 512 MB, Desktop Wallpaper Acrylic mode, automatic Wallpaper Engine discovery, standalone Desktop App, Eco Video Converter, and silent Auto-Start). Use when installing Antigravity Enhanced, launching Config Studio, switching presets, scanning or uploading wallpapers, or toggling CDP/Auto-Start.
---

# Antigravity Enhanced

Zero-ASAR UI customization suite for **Antigravity** (`https://github.com/HaydernCenterpoint/Antigravity-Enhanced`). Never modifies `app.asar`, Antigravity host databases, or `~/.gemini/config/config.json`. Requires zero external npm packages (Node.js built-ins only).

## Installation (AI Agent Mode)

Follow [`INSTALL_AGENT.md`](../../INSTALL_AGENT.md) for the full deterministic runbook. To run the idempotent non-interactive installer directly from a cloned repo:

```bash
node cli/install-plugin.mjs --agent --json
```

Preview actions with zero filesystem, registry, shortcut, or process side effects:

```bash
node cli/install-plugin.mjs --agent --json --dry-run
```

## Capabilities

- **16 Designer Presets (12 Dark + 4 Light)** with live Material 3 Dynamic Color & 6-language UI (`VI`, `EN`, `ZH`, `ES`, `FR`, `HI`):
  - Dark: `midnight-glass`, `obsidian-slate`, `tokyo-night`, `sakura`, `crimson`, `catppuccin-mocha`, `dracula`, `rose-pine`, `gruvbox`, `cyberpunk`, `emerald`, `amethyst`
  - Light: `frosted-daylight`, `warm-paper`, `nord-snow`, `sakura-day`
- **Local Image & Video Upload**: drag-and-drop or browse local media up to **512 MB** (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp`, `.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv`) via `POST /api/wallpapers/upload`.
- **Automatic Wallpaper Engine Discovery**: scans Windows Registry & drives, macOS `/Volumes/*` & Steam, Linux native/Flatpak/Snap Steam & mounts, `libraryfolders.vdf`, standalone WE folders, and active WE `config.json`.
- **Hardware Resource Advisor & Eco Video Converter**: detects CPU/RAM/GPU VRAM across Windows (CIM/Registry), macOS (`system_profiler` + Apple Silicon Unified Memory), and Linux (`nvidia-smi` / DRM sysfs / `lspci`) (`GET /api/advisor`), and converts heavy media into hardware-decoded H.264 MP4 (`eco-720p24` / `balanced-1080p30` / `high-1440p30`) with lossless 1-click revert.
- **Cross-Platform Standalone Desktop App**: Windows C# WebView2 host (`dist/Antigravity Enhanced.exe`), macOS Cocoa `WKWebView` / `.app` bundle (`dist/Antigravity Enhanced.app`), and Linux launcher + `.desktop` entry (`dist/antigravity-enhanced`).
- **Instant Swarm UI & Smooth Browser Side Panel**: `Target.setDiscoverTargets` live Swarm theming, top-bar wallpaper framing, and lag-free `xterm` isolation.

## Common CLI Commands

- **Build or launch the standalone Desktop App (`.exe` / `.app` / Linux launcher):**
  ```bash
  node cli/desktop-app.mjs --build-only
  node cli/desktop-app.mjs --shortcut
  npm run app
  ```
- **Start Config Studio daemon (`http://127.0.0.1:19420`):**
  ```bash
  npm run studio -- --open
  ```
- **Manage reversible Auto-Start (Windows `.lnk`, macOS `LaunchAgent` + wrapper `.app`, Linux `systemd --user`/XDG + `.desktop`):**
  ```bash
  node cli/autostart.mjs enable
  node cli/autostart.mjs status --json
  node cli/autostart.mjs disable
  ```
- **Inject / Watch / Remove via CDP directly:**
  ```bash
  node cli/inject.mjs
  node cli/inject.mjs --watch
  node cli/remove.mjs
  ```

## Local Studio API (`http://127.0.0.1:19420`)

- Health & telemetry: `GET /api/health`, `GET /api/perf`, `GET /api/advisor`, `GET /api/studio/desktop-status`
- Theme & config: `GET /api/config`, `PUT /api/config`, `PUT /api/custom-css`, `POST /api/config/reset`
- Wallpapers & upload: `GET /api/wallpapers`, `POST /api/wallpapers/upload?apply=1`, `POST /api/wallpapers/:id/apply`, `POST /api/wallpapers/:id/convert-video`, `DELETE /api/wallpapers/:id`
- Wallpaper Engine: `GET /api/we/scan`, `POST /api/we/install`, `POST /api/we/lookup`
- Desktop, CDP & Auto-Start: `POST /api/studio/open`, `POST /api/cdp/reconnect`, `POST /api/cdp/remove`, `GET /api/autostart/status`, `POST /api/autostart/enable`, `POST /api/autostart/disable`
