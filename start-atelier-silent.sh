#!/usr/bin/env bash
# Antigravity Enhanced - Silent Background Daemon Launcher (macOS & Linux)
# Launches the Atelier background daemon & Config Studio detached with zero terminal window.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STUDIO_SCRIPT="$SCRIPT_DIR/cli/studio.mjs"

find_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  for candidate in \
    /opt/homebrew/bin/node \
    /usr/local/bin/node \
    /usr/bin/node \
    "$HOME/.nvm/current/bin/node" \
    "$HOME/.volta/bin/node" \
    "$HOME/.asdf/shims/node" \
    "$HOME/.fnm/current/bin/node"; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

NODE_BIN="$(find_node || true)"
if [ -z "$NODE_BIN" ]; then
  exit 1
fi

cd "$SCRIPT_DIR"
nohup "$NODE_BIN" "$STUDIO_SCRIPT" "$@" >/dev/null 2>&1 </dev/null &
disown 2>/dev/null || true
