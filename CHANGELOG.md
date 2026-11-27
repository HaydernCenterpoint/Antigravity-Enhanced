# Changelog

All notable changes to **Antigravity Enhanced** are documented in this file.

## [1.2.0] - 2026-11-28

### Added
- **Dual-Path Zero-Friction Installers (`install.ps1`, `install.cmd`, `uninstall.ps1`, `uninstall.cmd`, `INSTALL_AGENT.md`, `cli/install-plugin.mjs`)**:
  - **One-Click Windows User Installer**: PowerShell 5.1-compatible `install.ps1` supporting both remote 1-liner (`irm https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.ps1 | iex`) with zero-git GitHub ZIP fallback and local double-click `install.cmd`. Checks Node.js (`>= 18`, `22+` LTS recommended) with `winget` assist, builds `dist\Antigravity Enhanced.exe`, creates Desktop/Start Menu shortcuts, runs Wallpaper Engine auto-discovery, backs up & wraps Antigravity `.lnk` shortcuts for Auto-Start, starts the silent daemon, and auto-applies immediately.
  - **1-Click Reversible Uninstaller**: `uninstall.ps1` & `uninstall.cmd` remove injected CSS/runtime via CDP, restore exact original Antigravity `.lnk` shortcuts, stop the Studio daemon and Desktop App cleanly, remove shortcuts/plugin bundles, and support `-PurgeData` for full removal of `%LOCALAPPDATA%\AntigravityEnhanced`.
  - **AI Agent Installation Mode**: Added deterministic `INSTALL_AGENT.md` runbook and upgraded `cli/install-plugin.mjs` with `--agent`, `--json`, `--dry-run` (strictly read-only, zero side effects), `--no-launch`, `--no-autostart`, `--no-shortcuts`, `--data-dir`, and `--install-dir` flags, plus updated `skills/atelier/SKILL.md` and `plugin.json`.
- **16 Designer-Grade Theme Presets (`src/themes/presets.mjs`, `src/config/schema.mjs`, `studio/app.js`, `src/runtime/in-app-runtime.js`)**:
  - Expanded from 6 to **16 WCAG AA verified presets** (12 Dark: `Midnight Glass`, `Obsidian Slate`, `Tokyo Night`, `Sakura`, `Crimson`, `Catppuccin Mocha`, `Dracula`, `Rosé Pine`, `Gruvbox Dark`, `Cyberpunk`, `Emerald Forest`, `Amethyst`; 4 Light: `Frosted Daylight`, `Warm Paper`, `Nord Snow`, `Sakura Dawn`).
  - Added Material 3 Expressive filterable gallery (`All / Dark / Light`), live Dynamic Color accent sync, and scrollable Quick Panel preset grid.
- **Local Image & Video Wallpaper Upload (`studio/wallpaper-ui.js`, `src/server/http-server.mjs`)**:
  - Added M3 Expressive drag-and-drop and multi-file upload dropzone supporting local images & videos up to **512 MB** (`POST /api/wallpapers/upload`) with XHR determinate progress tracking and an **Apply immediately** switch.
- **Supercharged Automatic Wallpaper Engine Discovery (`src/wallpaper/discovery.mjs`)**:
  - Added Windows Registry probing (Steam & Wallpaper Engine keys), multi-drive Steam/Workshop `431960` and standalone Wallpaper Engine directory scanning, running process discovery, and `config.json` path detection with normalized deduplication.

### Changed & Improved
- **Frameless Google Sans M3 Expressive Native Desktop App (`src/desktop/`, `studio/`)**:
  - Migrated Config Studio typography to `Google Sans` / `Google Sans Code`, replaced framed logo chrome with the bare 4-color Prismatic **A** + crisp white `Enhanced` brand mark, added Material 3 Light & Dark modes, and hardened single-instance Win32 activation and `dist/Antigravity Enhanced.exe` publishing.
- **Instant Swarm UI Theming & Smooth Browser Side Panel (`src/cdp/`, `sidecars/daemon/main.mjs`, `src/themes/compiler.mjs`, `src/runtime/in-app-runtime.js`)**:
  - Added passive `Target.setDiscoverTargets` CDP watching with persistent session-scoped Swarm guards so recreated/reloaded Swarm iframes theme instantly (`<500ms`) with zero flash.
  - Started the wallpaper layer cleanly below the top menu bar (`--atelier-wp-top`) with synchronized browser-hole cutout coordinate offsets and smooth Browser Side Panel transitions.

---

## [1.1.0] - 2026-11-28

### Added
- **Left Sidebar Desktop Studio Redesign (`studio/`)**:
  - Replaced the top-tabbed single-column form with a full-viewport 2-pane workstation shell (`236px` `#0b0d12` navigation sidebar + flat obsidian workspace, responsive `64px` icon rail below `820px`, `Alt+1..4` keyboard shortcuts, contextual headers, quiet `CDP` target indicator, compact 6-language switcher menu, and hover-only `Reset`).
  - Removed the redundant `Native App` pill badge; kept external-browser-only `Open Desktop App` quietly in the sidebar footer.
  - Added live daemon/runtime telemetry (`GET /api/perf`) in the **Status & Backup** pane.
- **6-Language Internationalization & Live Two-Way Sync (`src/config/schema.mjs`, `studio/i18n.js`, `src/runtime/in-app-runtime.js`)**:
  - Added full 100%-key-parity translations for **6 languages**: Vietnamese (`VI · Tiếng Việt`), English (`EN · English`), Chinese (`ZH · 中文`), Spanish (`ES · Español`), French (`FR · Français`), and Hindi (`HI · हिन्दी`).
  - Replaced the binary `EN/VI` toggle with a compact dropdown menu showing each language's 2-letter abbreviation and native name in both the in-app Quick Panel and Desktop Studio, syncing live in both directions via `/api/config` + SSE `/api/events`.
- **Native Windows WebView2 Desktop App (`src/desktop/`, `cli/desktop-app.mjs`, `launch-studio-app.vbs`)**:
  - Zero-dependency C# WebView2 desktop host compiled on demand with hash caching, Windows 11 DWM dark titlebar aligned to `#0b0d12`, single-instance window activation, persistent window bounds, and pure-JS multi-size PNG-in-ICO prismatic icon generation (`16/32/48/256px`).
  - Added `npm run app` / `npm run desktop` and CLI flags `--build-only`, `--status`, `--shortcut`, and `--force`.
- **Hardware-Aware Wallpaper Resource Advisor & Universal Eco Video Converter (`src/wallpaper/resource-advisor.mjs`, `src/wallpaper/video-optimizer.mjs`)**:
  - Automatic hardware tier detection (`low`, `mid`, `high`, `workstation`) reading CPU cores, RAM, discrete/integrated GPU + 64-bit VRAM (`qwMemorySize`), and display resolution/refresh rate, exposed via `GET /api/advisor`.
  - Pure-JS header & animation inspection for PNG/APNG, JPEG, GIF, and WebP, exact RGBA VRAM accounting for `scene-spritesheet` atlases, cached `ffprobe` metadata for videos, and 10 bilingual (EN/VI) resource risk checks.
  - Non-destructive 1-click Eco video conversion (`POST /api/wallpapers/:id/convert-video`, with `/optimize-eco` alias) supporting `eco-720p24`, `balanced-1080p30`, and `high-1440p30` profiles (`-an` audio strip, `libx264`, `yuv420p`, `+faststart`) across heavy videos, `scene-spritesheet` tile grids, animated images, and WE scenes — with lossless 1-click **Revert**.
- **Eco Animated Wallpaper Streaming & Zero-Leak GPU/VRAM Lifecycle**:
  - True HTTP `206 Partial Content` Range streaming (`Accept-Ranges: bytes`, suffix ranges, `416`, `HEAD`), immutable `Cache-Control` + `ETag`/`304`, and lazy 480px JPEG thumbnail caching (`?thumb=1`, ~99.8% smaller Studio card payloads).
  - `wallpaper.ecoMode` (enabled by default): pauses `<video>`, spritesheet frame timers, and all CSS animations (`html[data-ag-atelier-hidden="1"]` + Quick Panel Shadow DOM) whenever Antigravity is hidden or minimized.
  - Strict `disposeVideoElement` VRAM teardown (`pause`, `removeAttribute('src')`, `load`, blob revoke, node removal), `<video preload="metadata">`, disabled PiP/remote playback, and native-FPS timer pacing for spritesheets.
- **v5 Multi-Layer & MDL-Puppet Wallpaper Engine Compositor (`src/wallpaper/scene-pkg-extractor.mjs`)**:
  - Added multi-layer `scene.pkg` compositing (background + foreground alpha, additive blending, conditional visibility, opacity masks, TEXS frame-0 extraction, and puppet skinning) with automatic `v4 -> v5` scene upgrade.

### Changed & Improved
- **Adaptive CDP Backoff & Terminal Lag Elimination**:
  - Added calm steady-state CDP polling backoff (`60ms` fast-attach burst -> `6s` connected -> `15s` steady-state, `-60%` steady-state wakeups) that wakes immediately on config, vault, or `DevToolsActivePort` events.
  - Isolated active Side Panel terminals (`[data-ag-atelier-has-terminal="1"]`) from nested `backdrop-filter` repaints, excluded `.xterm` DOM churn from MutationObserver rescans, and preserved crisp `.xterm` input/rendering.
- **In-App Quick Panel & White Settings Gear FAB**:
  - Replaced the bottom-right launcher icon with a crisp white rotating Settings Gear (`⚙`) inside a frosted hairline circle (removed rainbow outer border ring), and branded the Quick Panel header with the 4-color prismatic **A** logo + crisp white **`Enhanced`** title.
  - Locked the Quick Panel to a consistent fixed height (`min(444px, calc(100vh - 96px))`) across `Theme`, `Wallpaper`, and `Bar` tabs with `0px` clipping and a pinned footer launching the Desktop Studio via `POST /api/studio/open`.
- **Unified Frosted Glass UI Polish**:
  - Frosted full-pane **Automations** (`/sidecars`) and **Customizations** (`/customizations` Marketplace & Installed) views flush edge-to-edge (`0px` outer margins/corners, transparent seamless sticky header with zero dark band), translucent cards, hidden scrollbars, crisp white typography, and bright sidebar nav links.
  - Frosted all modal **dialogs & alerts** (`.agy-dialog`, `[role="dialog"]`, `[role="alertdialog"]` such as Delete Project) and all hover **tooltips and info cards** (`[role="tooltip"]`, `.compact-tooltip`, Radix/Base UI poppers) with crisp `#FFFFFF` text and shortcut labels.
  - Unified Left Sidebar **Projects** with a single continuous seamless frosted glass surface (zero horizontal seam above `Projects`, saving a GPU blur pass), frameless soft-tinted active conversation rows (`0px` borders), transparent hover action buttons (`Archive` / `Pin` / `More`) with pure-alpha text fade mask (zero black patch), clean non-bold bright-white project folder headers (`font-weight: 400`), and an animated 4-color Antigravity 4-dot working/loading spinner.
  - Refined composer telemetry: crisp **white Context Ring**, crisp **red `Turbo`** indicator, visually collapsed native **`View Usage`** row keeping live account quota sync active, and mathematically seamless 1-period (`200%` tile, zero-stutter) animated 4-color Antigravity gradient effort text shown **only at each model's highest effort tier** (both inside the slider and on the collapsed model trigger pill).

---

## [1.0.0] - 2026-11-27

### Added
- Initial **Zero-ASAR** release of **Antigravity Enhanced** built strictly on Node.js 22+ built-ins (`0` external npm dependencies, `0` `innerHTML` sinks).
- Full-app frosted glass theme engine (`src/themes/`) with 6 curated Dark & Light presets (`Midnight Glass`, `Obsidian Slate`, `Tokyo Night`, `Frosted Daylight`, `Warm Paper`, `Nord Snow`), custom typography/accent/blur/opacity controls, and hot-reloaded Custom CSS.
- Enhanced Model Selector with provider SVG logos, inline downward `Orchestrator` drawer, Reasoning Effort slider, real account quota sync (`Gemini` & `Claude · GPT`), and Context Window popover.
- Frosted **Swarm** sidecar iframe styling with flush `0px` edges, hidden scrollbars, and orbiting 4-color active borders.
- **Steam Wallpaper Engine Connector** (`src/wallpaper/`) scanning `libraryfolders.vdf` across drives, Workshop URL/ID lookup, native `video`/`web`/`scene-spritesheet`/`scene.pkg` playback, `Capture Exact (WE)`, Frame-0 boot cache, and RAM hot-cache.
- Silent instant Windows Auto-Start (`src/autostart/`) with event-driven `DevToolsActivePort` watching, single-instance lock, `HKCU\Run` launcher, and reversible dual-launcher Antigravity shortcuts.
