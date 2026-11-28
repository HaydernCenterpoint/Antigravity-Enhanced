# Antigravity Enhanced — AI Agent Installation Runbook

Deterministic, non-interactive installation procedure for **Antigravity AI Agents** installing [Antigravity Enhanced](https://github.com/HaydernCenterpoint/Antigravity-Enhanced) on **Windows, macOS, and Linux**.

## Safety Guarantees

- **Zero-ASAR**: Never edits `app.asar`, Antigravity binaries, macOS `.app` code signatures, host databases, or `~/.gemini/config/config.json`.
- **Zero npm dependencies**: Uses Node.js built-ins only (`npm install` is unnecessary).
- **Reversible launchers & shortcuts**:
  - **Windows**: Original `.lnk` shortcuts are backed up to `.atelier-data/backups/autostart-shortcuts.json` and restored via `uninstall.ps1` or `node cli/autostart.mjs disable`.
  - **macOS**: Creates an Apple-safe `~/Applications/Antigravity (Enhanced).app` wrapper and `~/Library/LaunchAgents/com.antigravity.enhanced.daemon.plist` without modifying `/Applications/Antigravity.app`; cleanly removed via `./uninstall.sh` or `node cli/autostart.mjs disable`.
  - **Linux**: Creates a `systemd --user` unit (or XDG autostart fallback) and user-level `.desktop` overrides in `~/.local/share/applications/` (exact originals backed up); cleanly restored via `./uninstall.sh` or `node cli/autostart.mjs disable`.
- **Dry-run safe**: `node cli/install-plugin.mjs --agent --json --dry-run` performs read-only probes with zero disk, registry, shortcut, or process side effects.

---

## Step 1 — Verify Node.js

Run:

```bash
node -v
```

- **Done when**: Major version is `>= 18` (`>= 22` recommended for built-in WebSocket/CDP live theming).
- **If missing**: Stop and inform the user to install Node.js LTS (`winget install --id OpenJS.NodeJS.LTS -e --source winget` on Windows, `brew install node` on macOS, or distro package / `https://nodejs.org/` on Linux).

---

## Step 2 — Clone or Update Repository

Default target directories:
- **Windows**: `$env:LOCALAPPDATA\AntigravityEnhanced`
- **macOS**: `$HOME/Library/Application Support/AntigravityEnhanced`
- **Linux**: `${XDG_DATA_HOME:-$HOME/.local/share}/antigravity-enhanced`

**Windows (PowerShell):**

```powershell
$TargetDir = Join-Path $env:LOCALAPPDATA 'AntigravityEnhanced'
if (Test-Path (Join-Path $TargetDir '.git')) {
  git -C $TargetDir pull --ff-only
} elseif (Get-Command git -ErrorAction SilentlyContinue) {
  git clone --depth 1 https://github.com/HaydernCenterpoint/Antigravity-Enhanced.git $TargetDir
} else {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $tmpZip = Join-Path $env:TEMP 'Antigravity-Enhanced.zip'
  $tmpExt = Join-Path $env:TEMP 'Antigravity-Enhanced-extract'
  Invoke-WebRequest -Uri 'https://github.com/HaydernCenterpoint/Antigravity-Enhanced/archive/refs/heads/main.zip' -OutFile $tmpZip -UseBasicParsing
  Expand-Archive -LiteralPath $tmpZip -DestinationPath $tmpExt -Force
  New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
  Copy-Item -Path (Join-Path $tmpExt 'Antigravity-Enhanced-main\*') -Destination $TargetDir -Recurse -Force
  Remove-Item $tmpZip, $tmpExt -Recurse -Force -ErrorAction SilentlyContinue
}
Set-Location $TargetDir
```

**macOS & Linux (bash):**

```bash
if [ "$(uname -s)" = "Darwin" ]; then
  TARGET_DIR="$HOME/Library/Application Support/AntigravityEnhanced"
else
  TARGET_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/antigravity-enhanced"
fi
if [ -d "$TARGET_DIR/.git" ]; then
  git -C "$TARGET_DIR" pull --ff-only
else
  git clone --depth 1 https://github.com/HaydernCenterpoint/Antigravity-Enhanced.git "$TARGET_DIR"
fi
cd "$TARGET_DIR"
chmod +x install.sh uninstall.sh start-atelier-silent.sh launch-antigravity-with-atelier.sh launch-studio-app.sh
```

- **Done when**: `cli/install-plugin.mjs`, `cli/desktop-app.mjs`, and `cli/autostart.mjs` exist in the target directory.

---

## Step 3 — Run the Non-Interactive Agent Installer

Run inside the target directory (identical command on Windows, macOS, and Linux):

```bash
node cli/install-plugin.mjs --agent --json
```

This single idempotent command performs all setup stages automatically:

1. Registers/updates the self-contained plugin, `skills/atelier/SKILL.md`, and `hooks.json` in `~/.gemini/config/plugins/antigravity-enhanced` (never touching `~/.gemini/config/config.json`).
2. Builds the standalone Desktop App (`dist/Antigravity Enhanced.exe` on Windows, `dist/Antigravity Enhanced.app` on macOS, `dist/antigravity-enhanced` on Linux) and creates menu/Applications shortcuts.
3. Executes read-only Wallpaper Engine auto-discovery (Steam Registry/drives on Windows, `/Volumes/*` & Steam on macOS, native/Flatpak/Snap Steam & mounts on Linux).
4. Backs up existing launchers and enables silent OS Auto-Start (`HKCU\Run` + `.lnk` on Windows, `LaunchAgent` + `Antigravity (Enhanced).app` on macOS, `systemd --user`/XDG + `.desktop` on Linux).
5. Starts/verifies the Studio background daemon on `http://127.0.0.1:19420` and immediately injects into any running Antigravity CDP target.
6. Prints a single JSON payload to `stdout`.

Optional flags:

| Flag | Purpose |
| --- | --- |
| `--dry-run` | Read-only environment & plan probe with zero side effects |
| `--no-autostart` | Skip Windows Auto-Start and `.lnk` shortcut wrapping |
| `--no-shortcuts` | Skip Desktop & Start Menu `Antigravity Enhanced.lnk` creation |
| `--no-launch` | Keep execution headless (default in `--agent` mode) |
| `--data-dir <path>` | Override persistent `.atelier-data` path |
| `--install-dir <path>` | Override target plugin installation directory |
| `--port <n>` | Override Studio HTTP port (default `19420`) |

- **Done when**: Command exits `0` and `stdout` parses as valid JSON with `"ok": true`.

---

## Step 4 — Verify Health, Wallpaper Engine Discovery, and Desktop Binary

Verify live daemon health:

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:19420/api/health' | ConvertTo-Json -Depth 4
```

Verify the standalone executable exists:

```powershell
Test-Path (Join-Path $TargetDir 'dist\Antigravity Enhanced.exe')
```

- **Done when**:
  1. `GET http://127.0.0.1:19420/api/health` returns `ok: true`.
  2. `dist/Antigravity Enhanced.exe` exists on disk (or fallback mode is recorded in `steps.desktopApp`).
  3. `steps.wallpaperEngine.detectedFolders` and `steps.wallpaperEngine.stats.total` are captured from the Step 3 JSON.

---

## Step 5 — Report Exact Summary to the User

Return a concise summary built directly from the Step 3 JSON output and Step 4 health check:

- **Status**: Installed version & safety status (`Zero-ASAR`, host config untouched, shortcuts backed up).
- **Config Studio**: `http://127.0.0.1:19420` (`daemonHealthy: true/false`).
- **Native Desktop App**: exact `summary.desktopExe` path (`dist\Antigravity Enhanced.exe`) + Start Menu/Desktop shortcuts.
- **Wallpaper Engine**: `summary.wallpaperEngineFolders` count + `summary.wallpaperEngineItems` discovered (note that Local Image & Video Upload up to 512 MB works even without Wallpaper Engine).
- **Live Theme Status**:
  - If `summary.injectedTargets > 0`: confirm theming is already live inside Antigravity (`Ctrl+Shift+Alt+T` or bottom-right white gear icon opens Quick Panel).
  - If `summary.restartAntigravityRequired === true`: instruct the user to close and reopen Antigravity **once** via their Desktop or Start Menu shortcut so the dual-launcher activates CDP and attaches Enhanced automatically.
- **Uninstall**: `.\uninstall.cmd` or `powershell -ExecutionPolicy Bypass -File uninstall.ps1` (add `-PurgeData` to remove `%LOCALAPPDATA%\AntigravityEnhanced`).

---

## Rollback / Uninstall (Reference)

**Windows:**

```powershell
Set-Location (Join-Path $env:LOCALAPPDATA 'AntigravityEnhanced')
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -Silent
```

**macOS & Linux:**

```bash
./uninstall.sh --silent
# Add --purge-data to also delete saved themes, uploaded wallpapers, and the install directory
```

Add `-PurgeData` to remove saved themes, wallpapers, and the `%LOCALAPPDATA%\AntigravityEnhanced` directory as well.

## Troubleshooting Notes

- **Non-interactive agent shell (`NON_INTERACTIVE_DESKTOP`)**: Agents running in a hidden Windows session cannot spawn visible GUI windows directly; this is expected. Report the `dist\Antigravity Enhanced.exe` path so the user can double-click it (or use the Desktop/Start Menu shortcut) on their desktop.
- **Antigravity already open without CDP**: `injection.cdpPort` will be `null` until Antigravity is restarted once via its newly wrapped shortcut.
