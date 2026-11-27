---
name: atelier
description: Manage Antigravity Atelier custom UI themes, CSS overrides, Config Studio, and Steam Wallpaper Engine backdrops. Use when the user wants to launch the visual theme studio, switch presets, scan or install Wallpaper Engine items, or inject/remove UI customizations.
---

# Antigravity Atelier

Antigravity Atelier customizes the Antigravity desktop UI without modifying `app.asar` or host databases. It pairs a **Config Studio** (`http://127.0.0.1:19420`), a **Steam Wallpaper Engine** connector & local Vault, an **In-App Quick Panel** (Shadow DOM), and a **CDP Injector**.

## Common Tasks

- **Launch Config Studio (foreground + browser):**
  ```bash
  npm run studio -- --open
  ```
- **Install as an Antigravity plugin:**
  ```bash
  npm run install:plugin
  ```
  Then guide the user to `[Antigravity Atelier](customization://antigravity-atelier)` to enable the plugin/sidecar.
- **Inject / Watch / Remove via CDP:**
  Antigravity must be started with `--remote-debugging-port=<port>` (or `0` for `DevToolsActivePort`).
  ```bash
  npm run inject -- --port 9222
  npm run watch -- --port 9222
  npm run remove -- --port 9222
  ```
- **API Endpoints (`127.0.0.1:19420`):**
  - `GET /api/config`, `PUT /api/config`, `PUT /api/custom-css`
  - `GET /api/we/scan`, `POST /api/we/install`, `POST /api/we/lookup`
  - `GET /api/wallpapers`, `POST /api/wallpapers/:id/apply`, `DELETE /api/wallpapers/:id`
