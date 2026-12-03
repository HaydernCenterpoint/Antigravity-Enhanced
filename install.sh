#!/usr/bin/env bash
# Antigravity Enhanced - One-Click macOS & Linux Installer (Zero npm dependencies, Zero-ASAR)
# Remote 1-liner:
#   curl -fsSL https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.sh | bash
# Local run:
#   ./install.sh --local-dir "/path/to/Antigravity-Enhanced"
set -euo pipefail

REPO_OWNER="HaydernCenterpoint"
REPO_NAME="Antigravity-Enhanced"
REPO_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}"
BRANCH="main"
STUDIO_PORT="19420"
STUDIO_URL="http://127.0.0.1:${STUDIO_PORT}"

INSTALL_DIR=""
LOCAL_DIR=""
NO_LAUNCH=0
NO_AUTOSTART=0
SILENT=0

usage() {
  cat <<'EOF'
Antigravity Enhanced - macOS & Linux Installer

Usage:
  ./install.sh [options]

Options:
  --install-dir <path>  Override target installation directory
  --local-dir <path>    Install from an existing local repository checkout
  --branch <name>       GitHub branch to fetch (default: main)
  --no-launch           Do not open Config Studio after installation
  --no-autostart        Skip LaunchAgent / systemd / .desktop auto-start setup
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
    --branch)
      BRANCH="${2:-main}"
      shift 2
      ;;
    --branch=*)
      BRANCH="${1#*=}"
      shift
      ;;
    --no-launch)
      NO_LAUNCH=1
      shift
      ;;
    --no-autostart)
      NO_AUTOSTART=1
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
    echo "[ERROR] Unsupported OS: ${OS_NAME}. Use install.ps1 on Windows." >&2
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
log_fail() { printf '  [ERROR] %s\n' "$1" >&2; }

find_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  for cand in \
    /opt/homebrew/bin/node \
    /usr/local/bin/node \
    /usr/bin/node \
    "${HOME}/.nvm/current/bin/node" \
    "${HOME}/.volta/bin/node" \
    "${HOME}/.asdf/shims/node" \
    "${HOME}/.fnm/current/bin/node"; do
    if [ -x "$cand" ]; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

is_valid_project_dir() {
  local dir="$1"
  [ -n "$dir" ] && [ -f "${dir}/package.json" ] && [ -f "${dir}/cli/install-plugin.mjs" ]
}

copy_project_tree() {
  local src="$1"
  local dest="$2"
  mkdir -p "$dest"
  local item name
  for item in "${src}"/* "${src}"/.[!.]* "${src}"/..?*; do
    [ -e "$item" ] || continue
    name="$(basename "$item")"
    case "$name" in
      .git|node_modules|.atelier-data|dist)
        continue
        ;;
    esac
    rm -rf "${dest:?}/${name}"
    cp -R "$item" "${dest}/${name}"
  done
}

install_from_tarball() {
  local dest="$1"
  local archive_url="https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/heads/${BRANCH}.tar.gz"
  local tmp_root
  tmp_root="$(mktemp -d "${TMPDIR:-/tmp}/ag-enhanced.XXXXXX")"
  trap 'rm -rf "$tmp_root"' RETURN

  local tar_path="${tmp_root}/archive.tar.gz"
  local extract_dir="${tmp_root}/extracted"
  mkdir -p "$extract_dir"

  log_info "  Downloading archive: ${archive_url}"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$archive_url" -o "$tar_path"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$tar_path" "$archive_url"
  else
    log_fail "Neither curl nor wget is available to download Antigravity Enhanced."
    exit 1
  fi

  tar -xzf "$tar_path" -C "$extract_dir"
  local sub_dir=""
  for cand in "${extract_dir}"/*; do
    if [ -d "$cand" ] && is_valid_project_dir "$cand"; then
      sub_dir="$cand"
      break
    fi
  done

  if [ -n "$sub_dir" ]; then
    copy_project_tree "$sub_dir" "$dest"
  elif is_valid_project_dir "$extract_dir"; then
    copy_project_tree "$extract_dir" "$dest"
  else
    log_fail "Downloaded archive did not contain a valid Antigravity Enhanced layout."
    exit 1
  fi
}

write_installed_commit_file() {
  local dest="$1"
  local commit_url="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/commits/${BRANCH}"
  local raw=""
  if command -v curl >/dev/null 2>&1; then
    raw="$(curl -fsSL --max-time 5 -H "User-Agent: Antigravity-Enhanced" -H "Accept: application/vnd.github+json" "$commit_url" 2>/dev/null || true)"
  elif command -v wget >/dev/null 2>&1; then
    raw="$(wget -qO- --timeout=5 --header="User-Agent: Antigravity-Enhanced" --header="Accept: application/vnd.github+json" "$commit_url" 2>/dev/null || true)"
  fi
  local sha=""
  sha="$(printf '%s' "$raw" | sed -nE 's/.*"sha"[[:space:]]*:[[:space:]]*"([0-9a-fA-F]{7,40})".*/\1/p' | head -n 1 || true)"
  if [ -n "$sha" ]; then
    mkdir -p "${dest}/.atelier-data"
    printf '%s\n' "$sha" > "${dest}/.atelier-data/installed-commit.txt"
  fi
}

wait_studio_health() {
  local deadline=$(( $(date +%s) + ${1:-8} ))
  while [ "$(date +%s)" -le "$deadline" ]; do
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS --max-time 2 "${STUDIO_URL}/api/health" 2>/dev/null | grep -q '"ok"[[:space:]]*:[[:space:]]*true'; then
        return 0
      fi
    fi
    sleep 0.25
  done
  return 1
}

if [ "$SILENT" -eq 0 ]; then
  echo ""
  echo "================================================================"
  echo "  Antigravity Enhanced - One-Click ${OS_NAME} Installer"
  echo "  Zero-ASAR | Zero npm dependencies | 100% Reversible"
  echo "  Repo: ${REPO_URL}"
  echo "================================================================"
fi

# ------------------------------------------------------------------
# Step 1: Check Node.js (>= 18 required, 22+ LTS recommended)
# ------------------------------------------------------------------
log_step "1/4" "Checking Node.js runtime"
NODE_BIN="$(find_node || true)"
NODE_MAJOR=0
NODE_RAW=""
if [ -n "$NODE_BIN" ]; then
  NODE_RAW="$("$NODE_BIN" -v 2>/dev/null || true)"
  NODE_MAJOR="$(printf '%s' "$NODE_RAW" | sed -E 's/^v?([0-9]+)\..*/\1/' || echo 0)"
fi

if [ -z "$NODE_BIN" ] || ! printf '%s' "$NODE_MAJOR" | grep -Eq '^[0-9]+$' || [ "$NODE_MAJOR" -lt 18 ]; then
  log_fail "Node.js >= 18 (Node.js 22+ LTS recommended) is required (found: ${NODE_RAW:-not installed})."
  if [ "$PLATFORM" = "darwin" ]; then
    echo "  Install with Homebrew: brew install node" >&2
  else
    echo "  Install via your package manager or nvm: https://nodejs.org/" >&2
  fi
  exit 1
fi

log_ok "Using Node.js ${NODE_RAW} (${NODE_BIN})"
if [ "$NODE_MAJOR" -lt 22 ]; then
  log_warn "Node.js 22+ LTS is recommended for built-in WebSocket/CDP live theming."
fi

# ------------------------------------------------------------------
# Step 2: Sync repository files into target install directory
# ------------------------------------------------------------------
log_step "2/4" "Installing files into ${INSTALL_DIR}"
SCRIPT_SOURCE_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

RESOLVED_DIR="$INSTALL_DIR"
if [ -n "$LOCAL_DIR" ] && is_valid_project_dir "$LOCAL_DIR"; then
  SRC_ABS="$(cd "$LOCAL_DIR" && pwd)"
  mkdir -p "$INSTALL_DIR"
  DEST_ABS="$(cd "$INSTALL_DIR" && pwd)"
  if [ "$SRC_ABS" != "$DEST_ABS" ]; then
    copy_project_tree "$SRC_ABS" "$DEST_ABS"
  fi
  RESOLVED_DIR="$DEST_ABS"
  log_ok "Synced from local directory: ${SRC_ABS}"
elif [ -n "$SCRIPT_SOURCE_DIR" ] && is_valid_project_dir "$SCRIPT_SOURCE_DIR"; then
  mkdir -p "$INSTALL_DIR"
  DEST_ABS="$(cd "$INSTALL_DIR" && pwd)"
  if [ "$SCRIPT_SOURCE_DIR" != "$DEST_ABS" ]; then
    copy_project_tree "$SCRIPT_SOURCE_DIR" "$DEST_ABS"
  fi
  RESOLVED_DIR="$DEST_ABS"
  log_ok "Synced from local checkout: ${SCRIPT_SOURCE_DIR}"
elif [ -d "${INSTALL_DIR}/.git" ] && command -v git >/dev/null 2>&1; then
  if git -C "$INSTALL_DIR" pull --ff-only >/dev/null 2>&1; then
    log_ok "Updated existing git clone at ${INSTALL_DIR}"
  else
    install_from_tarball "$INSTALL_DIR"
    write_installed_commit_file "$INSTALL_DIR" || true
    log_ok "Updated files from GitHub archive at ${INSTALL_DIR}"
  fi
elif command -v git >/dev/null 2>&1 && [ ! -e "$INSTALL_DIR" ]; then
  git clone --depth 1 --branch "$BRANCH" "${REPO_URL}.git" "$INSTALL_DIR" >/dev/null 2>&1
  log_ok "Cloned repository to ${INSTALL_DIR}"
else
  install_from_tarball "$INSTALL_DIR"
  write_installed_commit_file "$INSTALL_DIR" || true
  log_ok "Downloaded and extracted archive to ${INSTALL_DIR}"
fi

# Ensure shell helpers are executable
for sh_file in \
  "${RESOLVED_DIR}/install.sh" \
  "${RESOLVED_DIR}/uninstall.sh" \
  "${RESOLVED_DIR}/start-atelier-silent.sh" \
  "${RESOLVED_DIR}/launch-antigravity-with-atelier.sh" \
  "${RESOLVED_DIR}/launch-studio-app.sh"; do
  [ -f "$sh_file" ] && chmod +x "$sh_file" 2>/dev/null || true
done

# ------------------------------------------------------------------
# Step 3: Run idempotent plugin, Desktop App, Auto-Start & Daemon setup
# ------------------------------------------------------------------
log_step "3/4" "Registering plugin, building Desktop App & configuring Auto-Start"
INSTALL_ARGS=("${RESOLVED_DIR}/cli/install-plugin.mjs" "--agent")
if [ "$NO_AUTOSTART" -eq 1 ]; then
  INSTALL_ARGS+=("--no-autostart")
fi
if [ "$NO_LAUNCH" -eq 1 ] || [ "$SILENT" -eq 1 ]; then
  INSTALL_ARGS+=("--no-launch")
else
  INSTALL_ARGS+=("--launch")
fi

(
  cd "$RESOLVED_DIR"
  "$NODE_BIN" "${INSTALL_ARGS[@]}"
)

# ------------------------------------------------------------------
# Step 4: Verify Studio daemon health
# ------------------------------------------------------------------
log_step "4/4" "Verifying Config Studio daemon health"
if wait_studio_health 8; then
  log_ok "Config Studio daemon is live at ${STUDIO_URL}"
else
  log_warn "Studio daemon did not respond on ${STUDIO_URL} within 8s. Run 'npm run app' in ${RESOLVED_DIR}."
fi

if [ "$SILENT" -eq 0 ]; then
  echo ""
  echo "================================================================"
  echo "  Antigravity Enhanced is installed and ready on ${OS_NAME}!"
  echo "================================================================"
  echo "  Install Dir  : ${RESOLVED_DIR}"
  echo "  Studio URL   : ${STUDIO_URL}"
  if [ "$PLATFORM" = "darwin" ]; then
    echo "  Studio App   : ${HOME}/Applications/Antigravity Enhanced.app"
    echo "  Antigravity  : Launch via ${HOME}/Applications/Antigravity (Enhanced).app"
  else
    echo "  Studio App   : ${RESOLVED_DIR}/dist/antigravity-enhanced"
    echo "  Antigravity  : Restart Antigravity once from your app menu"
  fi
  echo "  Quick Panel  : Ctrl+Shift+Alt+T or bottom-right white gear icon"
  echo "  Uninstall    : ${RESOLVED_DIR}/uninstall.sh"
  echo ""
fi
