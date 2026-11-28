#!/usr/bin/env bash
# Antigravity Enhanced - One-Click Reversible Uninstaller for macOS & Linux
# Restores original Antigravity launchers, removes injected CSS/runtime, stops daemon,
# removes shortcuts & plugin files, and optionally purges saved data.
set -euo pipefail

STUDIO_PORT="19420"
STUDIO_URL="http://127.0.0.1:${STUDIO_PORT}"
INSTALL_DIR=""
LOCAL_DIR=""
PURGE_DATA=0
SILENT=0

usage() {
  cat <<'EOF'
Antigravity Enhanced - macOS & Linux Uninstaller

Usage:
  ./uninstall.sh [options]

Options:
  --install-dir <path>  Override target installation directory
  --local-dir <path>    Also clean a local repository checkout
  --purge-data          Also delete saved themes, uploaded wallpapers, and install directory
  --silent              Suppress non-error output
  -h, --help            Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --install-dir)
      INSTALL_DIR="${2:-}"
      shift 2
      ;;
    --install-dir=*)
      INSTALL_DIR="${1#*=}"
      shift
      ;;
    --local-dir)
      LOCAL_DIR="${2:-}"
      shift 2
      ;;
    --local-dir=*)
      LOCAL_DIR="${1#*=}"
      shift
      ;;
    --purge-data)
      PURGE_DATA=1
      shift
      ;;
    --silent)
      SILENT=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      shift
      ;;
  esac
done

OS_NAME="$(uname -s 2>/dev/null || echo unknown)"
case "$OS_NAME" in
  Darwin)
    PLATFORM="darwin"
    DEFAULT_INSTALL_DIR="${HOME}/Library/Application Support/AntigravityEnhanced"
    ;;
  Linux)
    PLATFORM="linux"
    DEFAULT_INSTALL_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/antigravity-enhanced"
    ;;
  *)
    echo "[ERROR] Unsupported OS: ${OS_NAME}. Use uninstall.ps1 on Windows." >&2
    exit 1
    ;;
esac

if [ -z "$INSTALL_DIR" ]; then
  INSTALL_DIR="$DEFAULT_INSTALL_DIR"
fi

log_info() { [ "$SILENT" -eq 0 ] && printf '%s\n' "$1" || true; }
log_step() { [ "$SILENT" -eq 0 ] && printf '\n[%s] %s\n' "$1" "$2" || true; }
log_ok()   { [ "$SILENT" -eq 0 ] && printf '  [OK] %s\n' "$1" || true; }
log_warn() { [ "$SILENT" -eq 0 ] && printf '  [WARN] %s\n' "$1" || true; }

find_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  for cand in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
    if [ -x "$cand" ]; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

stop_pid_from_json() {
  local file_path="$1"
  local label="$2"
  [ -f "$file_path" ] || return 0
  local pid
  pid="$(sed -nE 's/.*"pid"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' "$file_path" | head -n 1 || true)"
  if [ -n "$pid" ] && [ "$pid" -gt 1 ] 2>/dev/null; then
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      sleep 0.2
      kill -9 "$pid" 2>/dev/null || true
      log_ok "Stopped ${label} (PID ${pid})."
    fi
  fi
  rm -f "$file_path" 2>/dev/null || true
}

SCRIPT_SOURCE_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

REPO_DIRS=()
for cand in "$LOCAL_DIR" "$INSTALL_DIR" "$SCRIPT_SOURCE_DIR"; do
  [ -n "$cand" ] && [ -d "$cand" ] || continue
  abs="$(cd "$cand" && pwd)"
  duplicate=0
  for existing in "${REPO_DIRS[@]:-}"; do
    if [ "$existing" = "$abs" ]; then
      duplicate=1
      break
    fi
  done
  [ "$duplicate" -eq 0 ] && REPO_DIRS+=("$abs")
done

NODE_BIN="$(find_node || true)"

if [ "$SILENT" -eq 0 ]; then
  echo ""
  echo "================================================================"
  echo "  Antigravity Enhanced - ${OS_NAME} Uninstaller"
  echo "  Restoring original launchers & removing injected runtime"
  echo "================================================================"
fi

# ------------------------------------------------------------------
# Step 1: Remove injected CSS/runtime from running Antigravity
# ------------------------------------------------------------------
log_step "1/5" "Removing injected CSS/runtime from running Antigravity"
REMOVED_LIVE=0
if command -v curl >/dev/null 2>&1; then
  if curl -fsS -X POST --max-time 3 "${STUDIO_URL}/api/cdp/remove" >/dev/null 2>&1; then
    REMOVED_LIVE=1
    log_ok "Cleanly removed injected styles and runtime via Studio API."
  fi
fi

if [ "$REMOVED_LIVE" -eq 0 ] && [ -n "$NODE_BIN" ]; then
  for dir in "${REPO_DIRS[@]:-}"; do
    if [ -f "${dir}/cli/remove.mjs" ]; then
      if "$NODE_BIN" "${dir}/cli/remove.mjs" >/dev/null 2>&1; then
        REMOVED_LIVE=1
        log_ok "Cleanly removed injected styles and runtime via CDP CLI."
        break
      fi
    fi
  done
fi

if [ "$REMOVED_LIVE" -eq 0 ]; then
  log_info "  No active Antigravity CDP session found (already clean or Antigravity is closed)."
fi

# ------------------------------------------------------------------
# Step 2: Restore original launchers & disable Auto-Start
# ------------------------------------------------------------------
log_step "2/5" "Restoring original launchers & disabling Auto-Start"
if [ -n "$NODE_BIN" ]; then
  for dir in "${REPO_DIRS[@]:-}"; do
    if [ -f "${dir}/cli/autostart.mjs" ]; then
      (
        cd "$dir"
        "$NODE_BIN" "${dir}/cli/autostart.mjs" disable --json >/dev/null 2>&1 || true
      )
      log_ok "Disabled Auto-Start and restored launcher backups (${dir})."
    fi
  done
fi

if [ "$PLATFORM" = "darwin" ]; then
  PLIST="${HOME}/Library/LaunchAgents/com.antigravity.enhanced.daemon.plist"
  if [ -f "$PLIST" ]; then
    UID_VAL="$(id -u)"
    launchctl bootout "gui/${UID_VAL}/com.antigravity.enhanced.daemon" >/dev/null 2>&1 || launchctl unload -w "$PLIST" >/dev/null 2>&1 || true
    rm -f "$PLIST" 2>/dev/null || true
    log_ok "Removed macOS LaunchAgent."
  fi
  rm -rf "${HOME}/Applications/Antigravity (Enhanced).app" 2>/dev/null || true
else
  XDG_CFG="${XDG_CONFIG_HOME:-${HOME}/.config}"
  UNIT="${XDG_CFG}/systemd/user/antigravity-enhanced.service"
  if [ -f "$UNIT" ]; then
    systemctl --user disable --now antigravity-enhanced.service >/dev/null 2>&1 || true
    rm -f "$UNIT" 2>/dev/null || true
    systemctl --user daemon-reload >/dev/null 2>&1 || true
    log_ok "Removed systemd --user service."
  fi
  XDG_AUTO="${XDG_CFG}/autostart/antigravity-enhanced.desktop"
  if [ -f "$XDG_AUTO" ]; then
    rm -f "$XDG_AUTO" 2>/dev/null || true
    log_ok "Removed XDG autostart entry."
  fi
fi

# ------------------------------------------------------------------
# Step 3: Stop running Studio daemon & Desktop App
# ------------------------------------------------------------------
log_step "3/5" "Stopping Studio daemon & Desktop App"
for dir in "${REPO_DIRS[@]:-}"; do
  stop_pid_from_json "${dir}/.atelier-data/atelier.lock" "Studio daemon"
  stop_pid_from_json "${dir}/.atelier-data/desktop-app.pid" "Desktop App"
done
stop_pid_from_json "${HOME}/.gemini/antigravity/sidecar_data/antigravity-atelier/data/atelier.lock" "Plugin Studio daemon"

# ------------------------------------------------------------------
# Step 4: Remove Antigravity Enhanced shortcuts & plugin bundle
# ------------------------------------------------------------------
log_step "4/5" "Removing shortcuts and Antigravity plugin bundle"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/antigravity-enhanced"
if [ -d "$PLUGIN_DIR" ]; then
  rm -rf "$PLUGIN_DIR"
  log_ok "Removed plugin bundle: ${PLUGIN_DIR}"
fi

if [ "$PLATFORM" = "darwin" ]; then
  if [ -d "${HOME}/Applications/Antigravity Enhanced.app" ]; then
    rm -rf "${HOME}/Applications/Antigravity Enhanced.app"
    log_ok "Removed ${HOME}/Applications/Antigravity Enhanced.app"
  fi
else
  XDG_DATA="${XDG_DATA_HOME:-${HOME}/.local/share}"
  for f in \
    "${XDG_DATA}/applications/antigravity-enhanced.desktop" \
    "${HOME}/Desktop/antigravity-enhanced.desktop" \
    "${XDG_DATA}/icons/hicolor/256x256/apps/antigravity-enhanced.png"; do
    if [ -e "$f" ]; then
      rm -f "$f"
      log_ok "Removed ${f}"
    fi
  done
  if command -v update-desktop-database >/dev/null 2>&1 && [ -d "${XDG_DATA}/applications" ]; then
    update-desktop-database "${XDG_DATA}/applications" >/dev/null 2>&1 || true
  fi
fi

# ------------------------------------------------------------------
# Step 5: Optional data purge
# ------------------------------------------------------------------
log_step "5/5" "Finalizing cleanup"
if [ "$PURGE_DATA" -eq 1 ]; then
  if [ -d "$INSTALL_DIR" ]; then
    rm -rf "$INSTALL_DIR"
    log_ok "Purged installation directory: ${INSTALL_DIR}"
  fi
  SIDECAR_DIR="${HOME}/.gemini/antigravity/sidecar_data/antigravity-atelier"
  if [ -d "$SIDECAR_DIR" ]; then
    rm -rf "$SIDECAR_DIR"
    log_ok "Purged sidecar data: ${SIDECAR_DIR}"
  fi
else
  log_info "  Preserved saved themes & uploaded wallpapers (pass --purge-data to remove them too)."
fi

if [ "$SILENT" -eq 0 ]; then
  echo ""
  echo "================================================================"
  echo "  Antigravity Enhanced has been cleanly uninstalled."
  echo "================================================================"
  echo ""
fi
