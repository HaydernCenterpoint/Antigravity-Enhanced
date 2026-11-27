# Antigravity Atelier — Architecture & Design Spec

**Date:** 2026-11-27  
**Package:** `antigravity-atelier` (MIT, Node.js `>=22.0.0`, zero runtime dependencies)

## 1. Overview
Antigravity Atelier is a non-invasive UI customization plugin for Antigravity. It avoids modifying `app.asar`, host SQLite databases, or `~/.gemini/config/config.json`. Instead, it injects scoped styles, a backdrop wallpaper layer, composer footer enhancements, and a Shadow DOM quick drawer into eligible Antigravity Electron targets via Chrome DevTools Protocol (CDP), while serving a full bilingual (`vi` / `en`) **Config Studio** and **Live Preview Sandbox** on `127.0.0.1`.

## 2. Layered Architecture (`L0 → L3`)
- **L0 (`src/config/`, `src/themes/`):** Data paths, strict config schema/sanitizer, atomic Windows-safe persistence (`config.json`, `custom.css`), 6 curated presets (3 Dark: `midnight-glass`, `obsidian-slate`, `tokyo-night`; 3 Light: `frosted-daylight`, `warm-paper`, `nord-snow`), model brand detector (`src/themes/model-brands.mjs`), and deterministic CSS compiler.
- **L1 (`src/wallpaper/`, `src/cdp/`, `src/runtime/`):**
  - Valve `.vdf` parser, multi-drive Steam library & AppID `431960` scanner (`video`, `web`, `scene`, `image`), Steam Workshop metadata lookup, and local Vault manager (`wallpapers/` + `vault.json`).
  - CDP target discovery (`DevToolsActivePort`, `--port`, `ANTIGRAVITY_CDP_PORT`), strict CDP method allowlist (`Page.addScriptToEvaluateOnNewDocument`, `Page.removeScriptToEvaluateOnNewDocument`, `Runtime.evaluate`), and self-contained browser runtime (`window.__AG_ATELIER__`).
- **L2 (`src/server/`, `studio/`):** Loopback-only (`127.0.0.1`) HTTP/SSE server with `Host`/`Origin` guards, HTTP `206` Range media streaming, read-only `/api/context` transcript estimator, and a two-column Config Studio + isolated `preview.html` iframe.
- **L3 (`sidecars/daemon/`, `cli/`, `test/`):** Background sidecar daemon, CLI tools (`studio`, `inject`, `remove`, `install-plugin`), and `node:test` suites with mock CDP & Steam fixtures.

## 3. Composer Context Meter & Model Brand Logos
- **Model Brand Logos:** `src/runtime/in-app-runtime.js` detects model families (`gemini`, `claude`, `openai`, `deepseek`, `qwen`, `llama`, `grok`, `mistral`) on the composer trigger (`[data-testid="model-selector-trigger"]` etc.) and open model picker options. Leading role prefixes (e.g., `"Orchestrator "`) are preserved intact by inserting `<span class="ag-atelier-model-logo">` directly before the model name text.
- **Context Meter:** `#ag-atelier-context-meter` mounts inside `[data-testid="composer-footer"]` in `pill`, `ring`, or `bar` style, querying `GET /api/context?conversationId=...` (with path-containment validation) or estimating live DOM conversation tokens against the model's context window (or user `contextMaxTokensOverride`).

## 4. Wallpaper Engine Integration
- Discovers `libraryfolders.vdf` across drives and merges user-configured `customPaths`.
- Scans `workshop/content/431960/*`, `defaultprojects/*`, `myprojects/*`, and custom folders; optionally reads `wallpaper_engine/config.json` to flag desktop-active items.
- Handles `video` (direct streaming + pause on blur), `web` (sandboxed local iframe), `scene` (installs preview image/gif as `scene-preview` with optional user-supplied `.mp4`/`.webm` override), and Workshop URL/ID lookup (`steam://` subscribe + auto-watch).

## 5. Security & Reliability
- Zero `innerHTML` with dynamic data (`createElement` / `createElementNS` + `textContent` only).
- Canonical path containment checks on all Wallpaper Engine, Vault media, and transcript context paths.
- Hardcoded Steam API endpoint (`GetPublishedFileDetails/v1/`) with `^\d{1,15}$` ID validation.
- Clean teardown removes `#ag-atelier-theme-css`, `#ag-atelier-wallpaper-root`, `#ag-atelier-panel-host`, `#ag-atelier-context-meter`, `.ag-atelier-model-logo`, `data-ag-atelier*` attributes, and persistent CDP document scripts.
