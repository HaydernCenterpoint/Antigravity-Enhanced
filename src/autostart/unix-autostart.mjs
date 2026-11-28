import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWriteFile } from '../config/store.mjs';

const execFileAsync = promisify(execFile);

export const MAC_LAUNCH_AGENT_LABEL = 'com.antigravity.enhanced.daemon';
export const MAC_LAUNCHER_APP_NAME = 'Antigravity (Enhanced).app';
export const LINUX_SYSTEMD_SERVICE_NAME = 'antigravity-enhanced.service';
export const LINUX_XDG_AUTOSTART_NAME = 'antigravity-enhanced.desktop';

const CDP_ARG_FLAG = '--remote-debugging-port=0';
const CDP_ARG_RE = /(?:^|\s)--remote-debugging-port(?:=(\d+)|\s+(\d+))?(?=\s|$)/i;
const DESKTOP_FIELD_CODES = new Set(['%f', '%F', '%u', '%U', '%i', '%c', '%k']);

function hasRemoteDebuggingFlag(text) {
  return CDP_ARG_RE.test(String(text || ''));
}

function hasCustomNonZeroCdpPort(text) {
  const m = CDP_ARG_RE.exec(String(text || ''));
  if (!m) return false;
  const port = Number(m[1] ?? m[2] ?? 0);
  return Number.isInteger(port) && port > 0;
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function shellQuote(arg) {
  const s = String(arg ?? '');
  if (!s) return "''";
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function desktopExecQuote(arg) {
  const s = String(arg ?? '');
  if (!s) return '""';
  if (!/[\s"'\\$`<>|&;()*?#~]/.test(s)) return s;
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`')}"`;
}

/**
 * Tokenizes a FreeDesktop .desktop Exec= value cleanly, preserving quoted arguments.
 */
export function tokenizeDesktopExec(execLine) {
  const tokens = [];
  const raw = String(execLine || '').trim();
  let cur = '';
  let quote = '';
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

/**
 * Parses key fields of a FreeDesktop .desktop file ([Desktop Entry] section).
 */
export function parseDesktopEntry(text) {
  const lines = String(text || '').split(/\r?\n/);
  let inMain = false;
  const entry = {
    name: '',
    exec: '',
    icon: '',
    type: '',
    noDisplay: false,
    hidden: false,
    execLineIndex: -1,
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      inMain = trimmed === '[Desktop Entry]';
      continue;
    }
    if (!inMain) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key === 'Name' && !entry.name) entry.name = val;
    else if (key === 'Exec' && entry.execLineIndex < 0) {
      entry.exec = val;
      entry.execLineIndex = i;
    } else if (key === 'Icon' && !entry.icon) entry.icon = val;
    else if (key === 'Type' && !entry.type) entry.type = val;
    else if (key === 'NoDisplay') entry.noDisplay = val.toLowerCase() === 'true';
    else if (key === 'Hidden') entry.hidden = val.toLowerCase() === 'true';
  }

  return entry;
}

function isAntigravityDesktopEntry(filePath, parsed) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (!base.endsWith('.desktop')) return false;
  if (base.includes('antigravity-enhanced') || base.includes('antigravity-atelier')) return false;
  if (parsed.type && parsed.type.toLowerCase() !== 'application') return false;
  const execLower = String(parsed.exec || '').toLowerCase();
  const nameLower = String(parsed.name || '').toLowerCase();
  if (execLower.includes('cli/desktop-app.mjs') || execLower.includes('start-atelier-silent.sh')) {
    return false;
  }
  if (execLower.includes('launch-antigravity-with-atelier.sh')) {
    return true;
  }
  if (/^antigravity(?:[-_.]|$)/.test(base)) {
    return Boolean(parsed.exec);
  }
  if (/\bantigravity\b/.test(nameLower) && !nameLower.includes('enhanced') && !nameLower.includes('atelier')) {
    return Boolean(parsed.exec);
  }
  if (/(?:^|\/)antigravity(?:\s|$|"|')/.test(execLower)) {
    return true;
  }
  return false;
}

function extractEffectiveLinuxTarget(execLine) {
  const tokens = tokenizeDesktopExec(execLine);
  if (tokens.length === 0) return { wrapped: false, targetBin: '', extraArgs: [], fieldCodes: [] };

  const wrappedIdx = tokens.findIndex((tok) => tok.includes('launch-antigravity-with-atelier.sh'));
  if (wrappedIdx >= 0) {
    let targetBin = '';
    const extraArgs = [];
    const fieldCodes = [];
    for (let i = wrappedIdx + 1; i < tokens.length; i++) {
      if (tokens[i] === '--exe' && i + 1 < tokens.length) {
        targetBin = tokens[++i];
      } else if (DESKTOP_FIELD_CODES.has(tokens[i])) {
        fieldCodes.push(tokens[i]);
      } else {
        extraArgs.push(tokens[i]);
      }
    }
    return { wrapped: true, targetBin, extraArgs, fieldCodes };
  }

  let startIdx = 0;
  // Unwrap leading `env KEY=VAL ...` prefix cleanly if present
  if (path.basename(tokens[0]) === 'env') {
    startIdx = 1;
    while (startIdx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[startIdx])) {
      startIdx++;
    }
  }
  const targetBin = tokens[startIdx] || tokens[0] || '';
  const extraArgs = [];
  const fieldCodes = [];
  for (let i = startIdx + 1; i < tokens.length; i++) {
    if (DESKTOP_FIELD_CODES.has(tokens[i])) {
      fieldCodes.push(tokens[i]);
    } else {
      extraArgs.push(tokens[i]);
    }
  }
  return { wrapped: false, targetBin, extraArgs, fieldCodes };
}

/**
 * Rewrites the [Desktop Entry] Exec= line to invoke launch-antigravity-with-atelier.sh
 * with --exe <targetBin>, preserving original arguments and desktop field codes (%F/%U).
 */
export function buildPatchedDesktopContent(originalText, dualLauncherShPath) {
  const lines = String(originalText || '').split(/\r?\n/);
  const parsed = parseDesktopEntry(originalText);
  if (parsed.execLineIndex < 0 || !parsed.exec) {
    return { content: originalText, changed: false, targetBin: '' };
  }

  const info = extractEffectiveLinuxTarget(parsed.exec);
  if (!info.targetBin) {
    return { content: originalText, changed: false, targetBin: '' };
  }

  const cleanedArgs = info.extraArgs.filter((a) => !CDP_ARG_RE.test(a));
  const cdpArg = hasCustomNonZeroCdpPort(parsed.exec)
    ? info.extraArgs.find((a) => CDP_ARG_RE.test(a)) || CDP_ARG_FLAG
    : CDP_ARG_FLAG;

  const execTokens = [
    desktopExecQuote(path.resolve(dualLauncherShPath)),
    '--exe',
    desktopExecQuote(info.targetBin),
    ...cleanedArgs.map(desktopExecQuote),
    cdpArg,
    ...info.fieldCodes,
  ];
  lines[parsed.execLineIndex] = `Exec=${execTokens.join(' ')}`;

  const next = lines.join('\n').replace(/\n*$/, '\n');
  return {
    content: next,
    changed: next !== originalText,
    targetBin: info.targetBin,
  };
}

/**
 * Builds the POSIX silent daemon launcher script content.
 */
export function buildSilentShContent(options = {}) {
  const preferredNode = options.nodeExe ? String(options.nodeExe) : '';
  const preferredCheck = preferredNode
    ? `  if [ -x ${shellQuote(preferredNode)} ]; then printf '%s\\n' ${shellQuote(preferredNode)}; return 0; fi\n`
    : '';
  return [
    '#!/usr/bin/env bash',
    '# Antigravity Enhanced - Silent Background Daemon Launcher (macOS & Linux)',
    'set -euo pipefail',
    '',
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'STUDIO_SCRIPT="$SCRIPT_DIR/cli/studio.mjs"',
    '',
    'find_node() {',
    preferredCheck ? preferredCheck.trimEnd() : null,
    '  if command -v node >/dev/null 2>&1; then command -v node; return 0; fi',
    '  for c in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node "$HOME/.nvm/current/bin/node" "$HOME/.volta/bin/node"; do',
    '    if [ -x "$c" ]; then printf \'%s\\n\' "$c"; return 0; fi',
    '  done',
    '  return 1',
    '}',
    '',
    'NODE_BIN="$(find_node || true)"',
    '[ -n "$NODE_BIN" ] || exit 1',
    'cd "$SCRIPT_DIR"',
    'nohup "$NODE_BIN" "$STUDIO_SCRIPT" "$@" >/dev/null 2>&1 </dev/null &',
    'disown 2>/dev/null || true',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/**
 * Ensures Unix shell helper scripts exist and are executable (0755 on POSIX).
 */
export function ensureUnixLauncherFiles(options = {}) {
  const repoRoot = path.resolve(options.repoRoot);
  const silentShPath = path.join(repoRoot, 'start-atelier-silent.sh');
  const dualShPath = path.join(repoRoot, 'launch-antigravity-with-atelier.sh');

  if (!fs.existsSync(silentShPath) || options.nodeExe) {
    const content = buildSilentShContent({ nodeExe: options.nodeExe });
    let existing = '';
    try {
      if (fs.existsSync(silentShPath)) existing = fs.readFileSync(silentShPath, 'utf8');
    } catch {
      existing = '';
    }
    if (existing !== content) {
      atomicWriteFile(silentShPath, content);
    }
  }

  for (const p of [silentShPath, dualShPath]) {
    if (fs.existsSync(p) && process.platform !== 'win32') {
      try {
        fs.chmodSync(p, 0o755);
      } catch {
        // Non-fatal
      }
    }
  }
  return { silentShPath, dualShPath, repoRoot };
}

/**
 * Builds the macOS LaunchAgent .plist XML for silent background daemon auto-start.
 */
export function buildMacLaunchAgentPlist(options = {}) {
  const label = options.label || MAC_LAUNCH_AGENT_LABEL;
  const nodePath = options.nodePath || process.execPath;
  const daemonScript = path.resolve(options.daemonScript || path.join(options.repoRoot, 'sidecars', 'daemon', 'main.mjs'));
  const repoRoot = path.resolve(options.repoRoot);
  const dataDir = path.resolve(options.dataDir);
  const logDir = path.join(dataDir, 'logs');
  const port = Number(options.port || 0);

  const progArgs = [nodePath, daemonScript, '--data-dir', dataDir];
  if (Number.isInteger(port) && port > 0) {
    progArgs.push('--port', String(port));
  }

  const argXml = progArgs.map((a) => `    <string>${escapeXml(a)}</string>`).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${escapeXml(label)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    argXml,
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  <string>${escapeXml(repoRoot)}</string>`,
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <dict>',
    '    <key>SuccessfulExit</key>',
    '    <false/>',
    '  </dict>',
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    '    <key>PATH</key>',
    '    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>',
    '  </dict>',
    '  <key>StandardOutPath</key>',
    `  <string>${escapeXml(path.join(logDir, 'daemon.out.log'))}</string>`,
    '  <key>StandardErrorPath</key>',
    `  <string>${escapeXml(path.join(logDir, 'daemon.err.log'))}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/**
 * Builds the Linux systemd --user service unit for silent background daemon auto-start.
 */
export function buildLinuxSystemdUnit(options = {}) {
  const nodePath = options.nodePath || process.execPath;
  const daemonScript = path.resolve(options.daemonScript || path.join(options.repoRoot, 'sidecars', 'daemon', 'main.mjs'));
  const repoRoot = path.resolve(options.repoRoot);
  const dataDir = path.resolve(options.dataDir);
  const port = Number(options.port || 0);

  const execParts = [
    desktopExecQuote(nodePath),
    desktopExecQuote(daemonScript),
    '--data-dir',
    desktopExecQuote(dataDir),
  ];
  if (Number.isInteger(port) && port > 0) {
    execParts.push('--port', String(port));
  }

  return [
    '[Unit]',
    'Description=Antigravity Enhanced Background Daemon',
    'After=graphical-session.target',
    '',
    '[Service]',
    'Type=simple',
    `WorkingDirectory=${repoRoot}`,
    `ExecStart=${execParts.join(' ')}`,
    'Restart=on-failure',
    'RestartSec=3',
    'Environment=PATH=/usr/local/bin:/usr/bin:/bin',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

/**
 * Builds the Linux XDG Autostart .desktop file (used when systemd --user is unavailable).
 */
export function buildLinuxXdgAutostartEntry(options = {}) {
  const silentShPath = path.resolve(options.silentShPath || path.join(options.repoRoot, 'start-atelier-silent.sh'));
  const dataDir = path.resolve(options.dataDir);
  const port = Number(options.port || 0);
  const args = [desktopExecQuote(silentShPath), '--data-dir', desktopExecQuote(dataDir)];
  if (Number.isInteger(port) && port > 0) {
    args.push('--port', String(port));
  }
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Antigravity Enhanced Daemon',
    'Comment=Background theme and wallpaper daemon for Antigravity',
    `Exec=${args.join(' ')}`,
    'Terminal=false',
    'Hidden=false',
    'NoDisplay=true',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

function getBackupFilePath(dataDir) {
  return path.join(path.resolve(dataDir), 'backups', 'autostart-shortcuts.json');
}

function readBackup(dataDir) {
  const p = getBackupFilePath(dataDir);
  if (!fs.existsSync(p)) return { version: 1, updatedAt: null, shortcuts: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.shortcuts && typeof parsed.shortcuts === 'object') {
      return {
        version: Number(parsed.version) || 1,
        updatedAt: parsed.updatedAt || null,
        shortcuts: { ...parsed.shortcuts },
      };
    }
  } catch {
    // Fallback
  }
  return { version: 1, updatedAt: null, shortcuts: {} };
}

function writeBackup(dataDir, backup) {
  const p = getBackupFilePath(dataDir);
  const remaining = Object.keys(backup.shortcuts || {}).length;
  if (remaining === 0) {
    if (fs.existsSync(p)) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        // Non-fatal
      }
    }
    return;
  }
  atomicWriteFile(
    p,
    `${JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), shortcuts: backup.shortcuts }, null, 2)}\n`
  );
}

async function runCmdSafe(cmd, args, options = {}) {
  const runner = options.execFileImpl || execFileAsync;
  try {
    const res = await runner(cmd, args, {
      encoding: 'utf8',
      timeout: options.timeoutMs ?? 8000,
    });
    return { ok: true, stdout: String(res?.stdout || ''), stderr: String(res?.stderr || '') };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || ''),
      error: err?.message || String(err),
    };
  }
}

// ============================================================================
// macOS (darwin) Auto-Start: LaunchAgent + Apple-Safe Dual-Launcher .app
// ============================================================================

function findMacAntigravityApp(options = {}) {
  const env = options.env || process.env;
  const home = env.HOME || os.homedir();
  const dirs = Array.isArray(options.appSearchDirs)
    ? options.appSearchDirs
    : ['/Applications', path.join(home, 'Applications')];

  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of ['Antigravity.app', 'Antigravity']) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        // Ignore
      }
    }
  }
  return null;
}

function resolveMacAutostartPaths(options = {}) {
  const env = options.env || process.env;
  const home = env.HOME || os.homedir();
  const launchAgentsDir = options.launchAgentsDir
    ? path.resolve(options.launchAgentsDir)
    : options.startupDir
      ? path.resolve(options.startupDir)
      : path.join(home, 'Library', 'LaunchAgents');
  const plistPath = options.launchAgentPath
    ? path.resolve(options.launchAgentPath)
    : path.join(launchAgentsDir, `${MAC_LAUNCH_AGENT_LABEL}.plist`);
  const userAppsDir = options.userApplicationsDir
    ? path.resolve(options.userApplicationsDir)
    : Array.isArray(options.shortcutDirs) && options.shortcutDirs.length > 0
      ? path.resolve(options.shortcutDirs[0])
      : path.join(home, 'Applications');
  const wrapperAppPath = options.wrapperAppPath
    ? path.resolve(options.wrapperAppPath)
    : path.join(userAppsDir, MAC_LAUNCHER_APP_NAME);

  return { launchAgentsDir, plistPath, userAppsDir, wrapperAppPath };
}

function writeMacDualLauncherApp(wrapperAppPath, dualShPath, antigravityApp) {
  const contentsDir = path.join(wrapperAppPath, 'Contents');
  const macOsDir = path.join(contentsDir, 'MacOS');
  const resDir = path.join(contentsDir, 'Resources');
  fs.mkdirSync(macOsDir, { recursive: true });
  fs.mkdirSync(resDir, { recursive: true });

  // Copy Antigravity's native .icns icon if available so Spotlight/Dock matches cleanly
  let iconFileName = '';
  if (antigravityApp && fs.existsSync(path.join(antigravityApp, 'Contents', 'Resources'))) {
    try {
      const entries = fs.readdirSync(path.join(antigravityApp, 'Contents', 'Resources'));
      const icns = entries.find((f) => f.toLowerCase().endsWith('.icns'));
      if (icns) {
        fs.copyFileSync(
          path.join(antigravityApp, 'Contents', 'Resources', icns),
          path.join(resDir, icns)
        );
        iconFileName = icns;
      }
    } catch {
      // Non-fatal
    }
  }

  const infoPlist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>CFBundleDevelopmentRegion</key>',
    '  <string>en</string>',
    '  <key>CFBundleDisplayName</key>',
    '  <string>Antigravity (Enhanced)</string>',
    '  <key>CFBundleExecutable</key>',
    '  <string>AntigravityEnhancedLauncher</string>',
    '  <key>CFBundleIdentifier</key>',
    '  <string>com.antigravity.enhanced.launcher</string>',
    '  <key>CFBundleInfoDictionaryVersion</key>',
    '  <string>6.0</string>',
    '  <key>CFBundleName</key>',
    '  <string>Antigravity (Enhanced)</string>',
    '  <key>CFBundlePackageType</key>',
    '  <string>APPL</string>',
    '  <key>CFBundleShortVersionString</key>',
    '  <string>1.2.0</string>',
    '  <key>LSUIElement</key>',
    '  <true/>',
    iconFileName ? `  <key>CFBundleIconFile</key>\n  <string>${escapeXml(iconFileName)}</string>` : null,
    '</dict>',
    '</plist>',
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');

  const execScript = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    antigravityApp
      ? `exec bash ${shellQuote(path.resolve(dualShPath))} --app ${shellQuote(antigravityApp)} "$@"`
      : `exec bash ${shellQuote(path.resolve(dualShPath))} "$@"`,
    '',
  ].join('\n');

  const execPath = path.join(macOsDir, 'AntigravityEnhancedLauncher');
  fs.writeFileSync(path.join(contentsDir, 'Info.plist'), infoPlist, 'utf8');
  fs.writeFileSync(path.join(contentsDir, 'PkgInfo'), 'APPL????', 'utf8');
  fs.writeFileSync(execPath, execScript, 'utf8');
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(execPath, 0o755);
    } catch {
      // Non-fatal
    }
  }
  return { wrapperAppPath, execPath };
}

export async function getMacAutostartStatus(cfg, options = {}) {
  const { plistPath, wrapperAppPath } = resolveMacAutostartPaths(options);
  const antigravityApp = findMacAntigravityApp(options);
  const plistExists = fs.existsSync(plistPath);
  let plistMatches = false;
  if (plistExists) {
    try {
      const raw = fs.readFileSync(plistPath, 'utf8');
      plistMatches = raw.includes(MAC_LAUNCH_AGENT_LABEL) && raw.includes('main.mjs');
    } catch {
      plistMatches = false;
    }
  }

  const wrapperExec = path.join(wrapperAppPath, 'Contents', 'MacOS', 'AntigravityEnhancedLauncher');
  const wrapperExists = fs.existsSync(wrapperExec);
  const backup = readBackup(cfg.dataDir);
  const shortcuts = [];

  if (wrapperExists) {
    let hasDualLauncher = false;
    try {
      hasDualLauncher = fs.readFileSync(wrapperExec, 'utf8').includes('launch-antigravity-with-atelier.sh');
    } catch {
      hasDualLauncher = false;
    }
    shortcuts.push({
      name: MAC_LAUNCHER_APP_NAME,
      path: wrapperAppPath,
      hasCdpFlag: hasDualLauncher,
      hasDualLauncher,
      backedUp: Boolean(backup.shortcuts[wrapperAppPath]),
    });
  } else if (antigravityApp) {
    shortcuts.push({
      name: path.basename(antigravityApp),
      path: antigravityApp,
      hasCdpFlag: false,
      hasDualLauncher: false,
      backedUp: false,
    });
  }

  const patchedShortcuts = shortcuts.filter((s) => s.hasCdpFlag).length;
  const notes = [];
  if (plistMatches && wrapperExists) {
    notes.push(
      `macOS LaunchAgent is active and "${MAC_LAUNCHER_APP_NAME}" is ready in ${path.dirname(wrapperAppPath)}. Launch Antigravity via "${MAC_LAUNCHER_APP_NAME}" to activate Enhanced automatically (original Antigravity.app code signature untouched).`
    );
  } else if (plistMatches) {
    notes.push('macOS LaunchAgent is registered. Re-enable auto-start to create the Antigravity (Enhanced).app launcher.');
  } else {
    notes.push('macOS LaunchAgent is not enabled yet. Original Antigravity.app bundle is never modified.');
  }

  return {
    ok: true,
    supported: true,
    platform: 'darwin',
    enabled: plistMatches,
    startupRegistered: plistMatches,
    startupMethod: 'launchd-agent',
    launchAgentPath: plistPath,
    shortcutCount: shortcuts.length,
    patchedShortcuts,
    shortcuts,
    daemonLockActive: cfg.daemonLockActive,
    antigravityExe: antigravityApp,
    pluginHookSupported: cfg.pluginHookSupported,
    notes,
  };
}

export async function enableMacAutostart(cfg, options = {}) {
  const { launchAgentsDir, plistPath, wrapperAppPath } = resolveMacAutostartPaths(options);
  const { dualShPath } = ensureUnixLauncherFiles({ repoRoot: cfg.repoRoot, nodeExe: cfg.nodeExe });
  const antigravityApp = findMacAntigravityApp(options);
  const notes = [];

  fs.mkdirSync(launchAgentsDir, { recursive: true });
  fs.mkdirSync(path.join(cfg.dataDir, 'logs'), { recursive: true });

  const plistXml = buildMacLaunchAgentPlist({
    label: MAC_LAUNCH_AGENT_LABEL,
    nodePath: cfg.nodeExe || process.execPath,
    repoRoot: cfg.repoRoot,
    dataDir: cfg.dataDir,
    port: cfg.port,
  });
  atomicWriteFile(plistPath, plistXml);

  // Register LaunchAgent with launchctl when running on real macOS (or mocked execFileImpl)
  if (process.platform === 'darwin' || typeof options.execFileImpl === 'function') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    await runCmdSafe('launchctl', ['bootout', `gui/${uid}/${MAC_LAUNCH_AGENT_LABEL}`], options);
    const boot = await runCmdSafe('launchctl', ['bootstrap', `gui/${uid}`, plistPath], options);
    if (!boot.ok) {
      const legacy = await runCmdSafe('launchctl', ['load', '-w', plistPath], options);
      if (!legacy.ok) {
        notes.push(`LaunchAgent written to ${plistPath}; launchctl registration note: ${boot.error || legacy.error}`);
      }
    }
  }

  // Create Apple-safe dual-launcher .app wrapper (never modifies /Applications/Antigravity.app signature)
  writeMacDualLauncherApp(wrapperAppPath, dualShPath, antigravityApp);

  const backup = readBackup(cfg.dataDir);
  if (!backup.shortcuts[wrapperAppPath]) {
    backup.shortcuts[wrapperAppPath] = {
      platform: 'darwin',
      kind: 'macos-wrapper-app',
      path: wrapperAppPath,
      name: MAC_LAUNCHER_APP_NAME,
      targetPath: antigravityApp || '/Applications/Antigravity.app',
      createdWrapper: true,
      backedUpAt: new Date().toISOString(),
    };
    writeBackup(cfg.dataDir, backup);
  }

  const status = await getMacAutostartStatus(cfg, options);
  return { ...status, notes: [...notes, ...status.notes] };
}

export async function disableMacAutostart(cfg, options = {}) {
  const { plistPath, wrapperAppPath } = resolveMacAutostartPaths(options);
  const notes = [];

  if (process.platform === 'darwin' || typeof options.execFileImpl === 'function') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    const bootout = await runCmdSafe('launchctl', ['bootout', `gui/${uid}/${MAC_LAUNCH_AGENT_LABEL}`], options);
    if (!bootout.ok && fs.existsSync(plistPath)) {
      await runCmdSafe('launchctl', ['unload', '-w', plistPath], options);
    }
  }

  if (fs.existsSync(plistPath)) {
    try {
      fs.rmSync(plistPath, { force: true });
    } catch (err) {
      notes.push(`Could not remove LaunchAgent plist: ${err.message}`);
    }
  }

  const backup = readBackup(cfg.dataDir);
  const wrapperPathsToRemove = new Set([wrapperAppPath]);
  for (const [key, entry] of Object.entries(backup.shortcuts || {})) {
    if (entry?.platform === 'darwin' && entry?.createdWrapper && entry?.path) {
      wrapperPathsToRemove.add(entry.path);
      delete backup.shortcuts[key];
    }
  }
  for (const appPath of wrapperPathsToRemove) {
    if (fs.existsSync(appPath)) {
      try {
        fs.rmSync(appPath, { recursive: true, force: true });
      } catch (err) {
        notes.push(`Could not remove launcher app ${appPath}: ${err.message}`);
      }
    }
  }
  writeBackup(cfg.dataDir, backup);

  const status = await getMacAutostartStatus(cfg, options);
  return { ...status, notes: [...notes, ...status.notes] };
}

// ============================================================================
// Linux (linux) Auto-Start: systemd --user / XDG Autostart + .desktop Wrapping
// ============================================================================

function resolveLinuxAutostartPaths(options = {}) {
  const env = options.env || process.env;
  const home = env.HOME || os.homedir();
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const xdgData = env.XDG_DATA_HOME || path.join(home, '.local', 'share');

  const systemdUserDir = options.systemdUserDir
    ? path.resolve(options.systemdUserDir)
    : path.join(xdgConfig, 'systemd', 'user');
  const systemdUnitPath = path.join(systemdUserDir, LINUX_SYSTEMD_SERVICE_NAME);

  const xdgAutostartDir = options.xdgAutostartDir
    ? path.resolve(options.xdgAutostartDir)
    : options.startupDir
      ? path.resolve(options.startupDir)
      : path.join(xdgConfig, 'autostart');
  const xdgAutostartPath = path.join(xdgAutostartDir, LINUX_XDG_AUTOSTART_NAME);

  const userAppsDir = options.userApplicationsDir
    ? path.resolve(options.userApplicationsDir)
    : path.join(xdgData, 'applications');

  const desktopSearchDirs = Array.isArray(options.shortcutDirs)
    ? options.shortcutDirs.map((d) => path.resolve(d))
    : [
        userAppsDir,
        path.join(home, 'Desktop'),
        '/usr/share/applications',
        '/usr/local/share/applications',
        '/var/lib/flatpak/exports/share/applications',
        '/var/lib/snapd/desktop/applications',
      ];

  return {
    systemdUserDir,
    systemdUnitPath,
    xdgAutostartDir,
    xdgAutostartPath,
    userAppsDir,
    desktopSearchDirs,
  };
}

async function detectLinuxSystemdUserAvailable(options = {}) {
  if (options.startupMethod === 'xdg-autostart' || options.startupDir) return false;
  if (options.startupMethod === 'systemd-user') return true;
  if (typeof options.systemdAvailable === 'boolean') return options.systemdAvailable;
  if (process.platform !== 'linux' && typeof options.execFileImpl !== 'function') return false;
  const probe = await runCmdSafe('systemctl', ['--user', 'show-environment'], {
    ...options,
    timeoutMs: 2500,
  });
  return probe.ok;
}

function discoverLinuxDesktopShortcuts(desktopSearchDirs, userAppsDir) {
  const results = [];
  const seenFiles = new Set();
  const seenBasenamesInUserApps = new Set();

  for (const dir of desktopSearchDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const isUserApps = path.resolve(dir) === path.resolve(userAppsDir);
    for (const ent of entries) {
      if (!ent.isFile() && !ent.isSymbolicLink()) continue;
      if (!ent.name.toLowerCase().endsWith('.desktop')) continue;
      const fullPath = path.join(dir, ent.name);
      const resolved = path.resolve(fullPath);
      if (seenFiles.has(resolved)) continue;
      seenFiles.add(resolved);

      // If a user override exists in ~/.local/share/applications/<name>, skip system duplicate
      if (!isUserApps && seenBasenamesInUserApps.has(ent.name.toLowerCase())) continue;

      let raw = '';
      try {
        raw = fs.readFileSync(resolved, 'utf8');
      } catch {
        continue;
      }
      const parsed = parseDesktopEntry(raw);
      if (!isAntigravityDesktopEntry(resolved, parsed)) continue;

      if (isUserApps) seenBasenamesInUserApps.add(ent.name.toLowerCase());

      const targetInfo = extractEffectiveLinuxTarget(parsed.exec);
      let writable = false;
      try {
        fs.accessSync(resolved, fs.constants.W_OK);
        writable = true;
      } catch {
        writable = false;
      }

      results.push({
        name: ent.name,
        path: resolved,
        dir: path.resolve(dir),
        raw,
        exec: parsed.exec,
        targetBin: targetInfo.targetBin,
        wrapped: targetInfo.wrapped,
        hasCdpFlag: hasRemoteDebuggingFlag(parsed.exec),
        writable,
        isSystemDir: !isUserApps && /^\/(?:usr|var|opt|snap)\b/.test(resolved.replace(/\\/g, '/')),
      });
    }
  }
  return results;
}

export async function getLinuxAutostartStatus(cfg, options = {}) {
  const paths = resolveLinuxAutostartPaths(options);
  const backup = readBackup(cfg.dataDir);
  const discovered = discoverLinuxDesktopShortcuts(paths.desktopSearchDirs, paths.userAppsDir);

  const systemdExists = fs.existsSync(paths.systemdUnitPath);
  const xdgExists = fs.existsSync(paths.xdgAutostartPath);

  let startupMethod = 'xdg-autostart';
  let startupRegistered = false;
  if (systemdExists) {
    startupMethod = 'systemd-user';
    try {
      startupRegistered = fs.readFileSync(paths.systemdUnitPath, 'utf8').includes('main.mjs');
    } catch {
      startupRegistered = false;
    }
  } else if (xdgExists) {
    startupMethod = 'xdg-autostart';
    try {
      startupRegistered = fs.readFileSync(paths.xdgAutostartPath, 'utf8').includes('start-atelier-silent.sh');
    } catch {
      startupRegistered = false;
    }
  } else {
    const hasSystemd = await detectLinuxSystemdUserAvailable(options);
    startupMethod = hasSystemd ? 'systemd-user' : 'xdg-autostart';
  }

  let antigravityExe = null;
  const shortcuts = discovered.map((sc) => {
    if (!antigravityExe && sc.targetBin) antigravityExe = sc.targetBin;
    return {
      name: sc.name,
      path: sc.path,
      hasCdpFlag: sc.hasCdpFlag,
      hasDualLauncher: sc.wrapped,
      backedUp: Boolean(backup.shortcuts[sc.path]),
    };
  });

  const shortcutCount = shortcuts.length;
  const patchedShortcuts = shortcuts.filter((s) => s.hasCdpFlag).length;
  const notes = [];
  if (shortcutCount === 0) {
    notes.push('No Antigravity .desktop launchers found. You can still launch Antigravity with --remote-debugging-port=0.');
  } else if (startupRegistered && patchedShortcuts === shortcutCount) {
    notes.push(
      `Linux auto-start (${startupMethod}) and Antigravity .desktop CDP launchers are active. Restart Antigravity once if it was opened before enabling.`
    );
  } else if (startupRegistered && patchedShortcuts < shortcutCount) {
    notes.push(`${shortcutCount - patchedShortcuts} Antigravity .desktop launcher(s) do not have --remote-debugging-port enabled yet.`);
  }

  return {
    ok: true,
    supported: true,
    platform: 'linux',
    enabled: startupRegistered,
    startupRegistered,
    startupMethod,
    shortcutCount,
    patchedShortcuts,
    shortcuts,
    daemonLockActive: cfg.daemonLockActive,
    antigravityExe,
    pluginHookSupported: cfg.pluginHookSupported,
    notes,
  };
}

export async function enableLinuxAutostart(cfg, options = {}) {
  const paths = resolveLinuxAutostartPaths(options);
  const { silentShPath, dualShPath } = ensureUnixLauncherFiles({
    repoRoot: cfg.repoRoot,
    nodeExe: cfg.nodeExe,
  });
  const notes = [];

  const useSystemd = await detectLinuxSystemdUserAvailable(options);
  if (useSystemd) {
    fs.mkdirSync(paths.systemdUserDir, { recursive: true });
    const unit = buildLinuxSystemdUnit({
      nodePath: cfg.nodeExe || process.execPath,
      repoRoot: cfg.repoRoot,
      dataDir: cfg.dataDir,
      port: cfg.port,
    });
    atomicWriteFile(paths.systemdUnitPath, unit);
    if (process.platform === 'linux' || typeof options.execFileImpl === 'function') {
      await runCmdSafe('systemctl', ['--user', 'daemon-reload'], options);
      const en = await runCmdSafe('systemctl', ['--user', 'enable', '--now', LINUX_SYSTEMD_SERVICE_NAME], options);
      if (!en.ok) {
        notes.push(`systemd user unit written to ${paths.systemdUnitPath}; systemctl enable note: ${en.error}`);
      }
    }
  } else {
    fs.mkdirSync(paths.xdgAutostartDir, { recursive: true });
    const xdgEntry = buildLinuxXdgAutostartEntry({
      silentShPath,
      repoRoot: cfg.repoRoot,
      dataDir: cfg.dataDir,
      port: cfg.port,
    });
    atomicWriteFile(paths.xdgAutostartPath, xdgEntry);
  }

  // Backup and wrap discovered Antigravity .desktop entries safely without requiring root
  const discovered = discoverLinuxDesktopShortcuts(paths.desktopSearchDirs, paths.userAppsDir);
  const backup = readBackup(cfg.dataDir);
  let backupDirty = false;

  for (const sc of discovered) {
    if (sc.wrapped && sc.hasCdpFlag) continue;
    if (!backup.shortcuts[sc.path] && !sc.wrapped && hasCustomNonZeroCdpPort(sc.exec)) {
      continue;
    }

    const writeTargetPath = sc.isSystemDir || !sc.writable
      ? path.join(paths.userAppsDir, sc.name)
      : sc.path;
    const isNewOverride = writeTargetPath !== sc.path && !fs.existsSync(writeTargetPath);

    if (!backup.shortcuts[writeTargetPath]) {
      backup.shortcuts[writeTargetPath] = {
        platform: 'linux',
        kind: 'linux-desktop-entry',
        path: writeTargetPath,
        name: sc.name,
        targetPath: sc.targetBin,
        originalContent: isNewOverride ? null : sc.raw,
        createdOverride: isNewOverride,
        originalSystemPath: isNewOverride ? sc.path : null,
        backedUpAt: new Date().toISOString(),
      };
      backupDirty = true;
    }

    const patched = buildPatchedDesktopContent(sc.raw, dualShPath);
    if (patched.content) {
      fs.mkdirSync(path.dirname(writeTargetPath), { recursive: true });
      atomicWriteFile(writeTargetPath, patched.content);
    }
  }

  if (backupDirty) {
    writeBackup(cfg.dataDir, backup);
  }

  if (process.platform === 'linux' && fs.existsSync(paths.userAppsDir)) {
    await runCmdSafe('update-desktop-database', [paths.userAppsDir], options);
  }

  const status = await getLinuxAutostartStatus(cfg, options);
  return { ...status, notes: [...notes, ...status.notes] };
}

export async function disableLinuxAutostart(cfg, options = {}) {
  const paths = resolveLinuxAutostartPaths(options);
  const notes = [];

  if (fs.existsSync(paths.systemdUnitPath)) {
    if (process.platform === 'linux' || typeof options.execFileImpl === 'function') {
      await runCmdSafe('systemctl', ['--user', 'disable', '--now', LINUX_SYSTEMD_SERVICE_NAME], options);
    }
    try {
      fs.rmSync(paths.systemdUnitPath, { force: true });
    } catch (err) {
      notes.push(`Could not remove systemd unit: ${err.message}`);
    }
    if (process.platform === 'linux' || typeof options.execFileImpl === 'function') {
      await runCmdSafe('systemctl', ['--user', 'daemon-reload'], options);
    }
  }

  if (fs.existsSync(paths.xdgAutostartPath)) {
    try {
      fs.rmSync(paths.xdgAutostartPath, { force: true });
    } catch (err) {
      notes.push(`Could not remove XDG autostart entry: ${err.message}`);
    }
  }

  const backup = readBackup(cfg.dataDir);
  for (const [key, entry] of Object.entries(backup.shortcuts || {})) {
    if (entry?.platform !== 'linux' || !entry?.path) continue;
    try {
      if (entry.createdOverride) {
        if (fs.existsSync(entry.path)) fs.rmSync(entry.path, { force: true });
      } else if (typeof entry.originalContent === 'string') {
        if (fs.existsSync(entry.path)) {
          atomicWriteFile(entry.path, entry.originalContent);
        }
      }
      delete backup.shortcuts[key];
    } catch (err) {
      notes.push(`Could not restore ${entry.path}: ${err.message}`);
    }
  }
  writeBackup(cfg.dataDir, backup);

  if (process.platform === 'linux' && fs.existsSync(paths.userAppsDir)) {
    await runCmdSafe('update-desktop-database', [paths.userAppsDir], options);
  }

  const status = await getLinuxAutostartStatus(cfg, options);
  return { ...status, notes: [...notes, ...status.notes] };
}
