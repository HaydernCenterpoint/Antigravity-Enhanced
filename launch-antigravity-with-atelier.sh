#!/usr/bin/env bash
# Antigravity Enhanced - Silent Dual Launcher (Atelier Daemon + Antigravity) for macOS & Linux
# Starts or wakes the Atelier daemon silently, then launches Antigravity with --remote-debugging-port=0.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SILENT_SH="$SCRIPT_DIR/start-atelier-silent.sh"

if [ -x "$SILENT_SH" ] || [ -f "$SILENT_SH" ]; then
  bash "$SILENT_SH" >/dev/null 2>&1 || true
fi

TARGET_EXE=""
TARGET_APP=""
HAS_CDP=0
PASS_ARGS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --exe)
      if [ $# -ge 2 ]; then
        TARGET_EXE="$2"
        shift 2
        continue
      fi
      ;;
    --app)
      if [ $# -ge 2 ]; then
        TARGET_APP="$2"
        shift 2
        continue
      fi
      ;;
    --remote-debugging-port|--remote-debugging-port=*)
      HAS_CDP=1
      PASS_ARGS+=("$1")
      shift
      continue
      ;;
  esac
  PASS_ARGS+=("$1")
  shift
done

if [ "$HAS_CDP" -eq 0 ]; then
  PASS_ARGS+=("--remote-debugging-port=0")
fi

OS_NAME="$(uname -s 2>/dev/null || echo unknown)"

if [ "$OS_NAME" = "Darwin" ]; then
  if [ -z "$TARGET_APP" ] && [ -n "$TARGET_EXE" ] && [[ "$TARGET_EXE" == *.app ]]; then
    TARGET_APP="$TARGET_EXE"
    TARGET_EXE=""
  fi
  if [ -n "$TARGET_EXE" ] && [ -x "$TARGET_EXE" ]; then
    nohup "$TARGET_EXE" "${PASS_ARGS[@]}" >/dev/null 2>&1 </dev/null &
    disown 2>/dev/null || true
    exit 0
  fi
  if [ -z "$TARGET_APP" ]; then
    for cand in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
      if [ -d "$cand" ]; then
        TARGET_APP="$cand"
        break
      fi
    done
  fi
  if [ -n "$TARGET_APP" ] && [ -d "$TARGET_APP" ]; then
    open -a "$TARGET_APP" --args "${PASS_ARGS[@]}"
    exit 0
  fi
  open -a "Antigravity" --args "${PASS_ARGS[@]}"
  exit 0
fi

# Linux launch path
if [ -z "$TARGET_EXE" ]; then
  if command -v antigravity >/dev/null 2>&1; then
    TARGET_EXE="$(command -v antigravity)"
  else
    for cand in \
      /usr/bin/antigravity \
      /usr/local/bin/antigravity \
      /opt/Antigravity/antigravity \
      /opt/antigravity/antigravity \
      "$HOME/.local/bin/antigravity"; do
      if [ -x "$cand" ]; then
        TARGET_EXE="$cand"
        break
      fi
    done
  fi
fi

if [ -n "$TARGET_EXE" ]; then
  nohup "$TARGET_EXE" "${PASS_ARGS[@]}" >/dev/null 2>&1 </dev/null &
  disown 2>/dev/null || true
  exit 0
fi

exit 1
