import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { resolveDataDir } from '../config/paths.mjs';
import { atomicWriteFile } from '../config/store.mjs';
import {
  disableLinuxAutostart,
  disableMacAutostart,
  enableLinuxAutostart,
  enableMacAutostart,
  ensureUnixLauncherFiles,
  getLinuxAutostartStatus,
  getMacAutostartStatus,
} from './unix-autostart.mjs';

export {
  buildLinuxSystemdUnit,
  buildLinuxXdgAutostartEntry,
  buildMacLaunchAgentPlist,
  buildPatchedDesktopContent,
  buildSilentShContent,
  ensureUnixLauncherFiles,
  parseDesktopEntry,
  tokenizeDesktopExec,
} from './unix-autostart.mjs';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..', '..');

export const DEFAULT_REGISTRY_PATH = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
export const DEFAULT_REGISTRY_VALUE_NAME = 'AntigravityAtelier';
export const DEFAULT_STARTUP_SHORTCUT_NAME = 'AntigravityAtelier.lnk';
export const CDP_ARG_FLAG = '--remote-debugging-port=0';
const CDP_ARG_RE = /(?:^|\s)--remote-debugging-port(?:=(\d+)|\s+(\d+))?(?=\s|$)/i;
const LOCK_FRESH_MS = 5000;

function normalizePathKey(p) {
  return path.resolve(String(p || '')).toLowerCase();
}

export function hasRemoteDebuggingFlag(argsText) {
  return CDP_ARG_RE.test(String(argsText || ''));
}

export function hasCustomNonZeroCdpPort(argsText) {
  const m = CDP_ARG_RE.exec(String(argsText || ''));
  if (!m) return false;
  const port = Number(m[1] ?? m[2] ?? 0);
  return Number.isInteger(port) && port > 0;
}

export function ensureCdpArgument(argsText) {
  const raw = String(argsText || '').trim();
  if (hasRemoteDebuggingFlag(raw)) {
    return { arguments: raw, changed: false };
  }
  return {
    arguments: raw ? `${raw} ${CDP_ARG_FLAG}` : CDP_ARG_FLAG,
    changed: true,
  };
}

export function getLockFilePath(dataDir) {
  return path.join(path.resolve(dataDir), 'atelier.lock');
}

export function getShortcutBackupPath(dataDir) {
  return path.join(path.resolve(dataDir), 'backups', 'autostart-shortcuts.json');
}

export function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

export function readDaemonLock(dataDir) {
  const lockPath = getLockFilePath(dataDir);
  if (!fs.existsSync(lockPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const pid = Number(raw.pid);
    const port = Number(raw.port);
    return {
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
      port: Number.isInteger(port) && port > 0 ? port : null,
      studioUrl: typeof raw.studioUrl === 'string' ? raw.studioUrl : null,
      startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
      lockPath,
    };
  } catch {
    return null;
  }
}

export function isDaemonLockActive(dataDir) {
  const lock = readDaemonLock(dataDir);
  return Boolean(lock && lock.pid && isPidAlive(lock.pid));
}

export function acquireDaemonLock({ dataDir, port, studioUrl, pid = process.pid }) {
  const lockPath = getLockFilePath(dataDir);
  const payload = {
    pid,
    port: Number(port) || null,
    studioUrl: studioUrl || (port ? `http://127.0.0.1:${port}` : null),
    startedAt: new Date().toISOString(),
  };
  atomicWriteFile(lockPath, `${JSON.stringify(payload, null, 2)}\n`);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseDaemonLock(dataDir, pid);
  };
}

export function releaseDaemonLock(dataDir, pid = process.pid) {
  const lockPath = getLockFilePath(dataDir);
  if (!fs.existsSync(lockPath)) return false;
  const current = readDaemonLock(dataDir);
  if (current && current.pid && pid && current.pid !== pid) {
    return false;
  }
  try {
    fs.rmSync(lockPath, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function checkDaemonHealth(port, options = {}) {
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || numericPort <= 0 || numericPort > 65535) {
    return { healthy: false, port: null, studioUrl: null };
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 600;
  const baseUrl = `http://127.0.0.1:${numericPort}`;
  try {
    const res = await fetchImpl(`${baseUrl}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { healthy: false, port: numericPort, studioUrl: baseUrl };
    const data = await res.json();
    if (data && data.ok === true) {
      return {
        healthy: true,
        port: numericPort,
        studioUrl: data.studioUrl || baseUrl,
        data,
      };
    }
    return { healthy: false, port: numericPort, studioUrl: baseUrl };
  } catch {
    return { healthy: false, port: numericPort, studioUrl: baseUrl };
  }
}

/**
 * Wakes an already-running Atelier daemon into a 60ms fast-attach CDP burst before
 * Antigravity finishes spawning. Non-fatal and fast-timeout so launcher exit stays instant.
 */
export async function triggerDaemonBurst(portOrUrl, options = {}) {
  let baseUrl = '';
  if (typeof portOrUrl === 'string' && /^https?:\/\//i.test(portOrUrl)) {
    baseUrl = portOrUrl.replace(/\/+$/, '');
  } else {
    const numericPort = Number(portOrUrl);
    if (!Number.isInteger(numericPort) || numericPort <= 0 || numericPort > 65535) {
      return { ok: false, triggered: false };
    }
    baseUrl = `http://127.0.0.1:${numericPort}`;
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 350;
  try {
    const res = await fetchImpl(`${baseUrl}/api/cdp/burst`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        durationMs: options.durationMs ?? 5000,
        reason: options.reason || 'launcher-wake',
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, triggered: false, status: res.status };
    const data = await res.json().catch(() => ({}));
    return { ok: true, triggered: true, data };
  } catch {
    return { ok: false, triggered: false };
  }
}

/**
 * Checks whether an Atelier daemon is already running (via lock file and/or healthy HTTP endpoint).
 * Cleans up stale lock files automatically when their PID is no longer alive.
 */
export async function checkExistingInstance(options = {}) {
  const dataDir = resolveDataDir(options);
  const requestedPort = Number(options.port || 0);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 500;
  const selfPid = options.selfPid ?? process.pid;

  const lock = readDaemonLock(dataDir);
  if (lock) {
    const alive = lock.pid ? isPidAlive(lock.pid) : false;
    if (!alive) {
      // Stale lock from an unclean exit — remove cleanly
      try {
        fs.rmSync(lock.lockPath, { force: true });
      } catch {
        // Non-fatal
      }
    } else if (lock.pid !== selfPid) {
      const candidatePort = lock.port || requestedPort;
      if (candidatePort > 0) {
        const health = await checkDaemonHealth(candidatePort, { fetchImpl, timeoutMs });
        if (health.healthy) {
          return {
            running: true,
            reason: 'healthy-locked',
            pid: lock.pid,
            port: health.port,
            studioUrl: health.studioUrl,
          };
        }
      }
      const startedMs = lock.startedAt ? Date.parse(lock.startedAt) : 0;
      const isStartingUp = Number.isFinite(startedMs) && startedMs > 0 && Date.now() - startedMs < LOCK_FRESH_MS;
      if (isStartingUp && (requestedPort === 0 || !lock.port || lock.port === requestedPort)) {
        return {
          running: true,
          reason: 'lock-pid-alive',
          pid: lock.pid,
          port: lock.port || requestedPort || null,
          studioUrl: lock.studioUrl || (requestedPort ? `http://127.0.0.1:${requestedPort}` : null),
        };
      }
    }
  }

  if (requestedPort > 0) {
    const health = await checkDaemonHealth(requestedPort, { fetchImpl, timeoutMs });
    if (health.healthy) {
      return {
        running: true,
        reason: 'healthy-http',
        pid: lock && lock.pid && isPidAlive(lock.pid) ? lock.pid : null,
        port: health.port,
        studioUrl: health.studioUrl,
      };
    }
  }

  return { running: false, reason: 'not-running', pid: null, port: null, studioUrl: null };
}

function escapeVbsString(value) {
  return String(value || '').replace(/"/g, '""');
}

/**
 * Builds the zero-window VBScript launcher that starts Atelier silently in WinSta0\Default.
 */
export function buildSilentVbsContent(options = {}) {
  const defaultNode = 'C:\\Program Files\\nodejs\\node.exe';
  const preferredNode =
    options.nodeExe ||
    (process.platform === 'win32' && /node\.exe$/i.test(process.execPath)
      ? process.execPath
      : defaultNode);
  const escapedNode = escapeVbsString(preferredNode);
  const nodeLookupLines =
    preferredNode.toLowerCase() === defaultNode.toLowerCase()
      ? [
          `If fso.FileExists("${escapedNode}") Then`,
          `  nodeExe = "${escapedNode}"`,
          'End If',
        ]
      : [
          `If fso.FileExists("${escapedNode}") Then`,
          `  nodeExe = "${escapedNode}"`,
          `ElseIf fso.FileExists("${defaultNode}") Then`,
          `  nodeExe = "${defaultNode}"`,
          'End If',
        ];

  return [
    "' Antigravity Atelier - Silent Interactive Desktop Launcher",
    "' Launches the background daemon & Config Studio with zero flashing console window.",
    'Option Explicit',
    'Dim shell, fso, repoDir, studioScript, nodeExe, cmd, arg, extraArgs',
    'Set shell = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    '',
    'repoDir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'studioScript = fso.BuildPath(repoDir, "cli\\studio.mjs")',
    '',
    'nodeExe = "node.exe"',
    ...nodeLookupLines,
    '',
    'extraArgs = ""',
    'For Each arg In WScript.Arguments',
    '  extraArgs = extraArgs & " " & Chr(34) & Replace(arg, Chr(34), Chr(34) & Chr(34)) & Chr(34)',
    'Next',
    '',
    'shell.CurrentDirectory = repoDir',
    'cmd = Chr(34) & nodeExe & Chr(34) & " " & Chr(34) & studioScript & Chr(34) & extraArgs',
    "' Window style 0 = completely hidden, False = do not block caller",
    'shell.Run cmd, 0, False',
    '',
  ].join('\r\n');
}

export function getWscriptPath(env = process.env) {
  const sysRoot = env.SystemRoot || env.WINDIR || 'C:\\Windows';
  return path.join(sysRoot, 'System32', 'wscript.exe');
}

export function buildStartupCommand(vbsPath, env = process.env) {
  const wscript = getWscriptPath(env);
  return `"${wscript}" //B //NoLogo "${path.resolve(vbsPath)}"`;
}

/**
 * Builds the zero-window dual-launcher VBScript used by patched Antigravity shortcuts.
 * Starts the Atelier daemon silently in the user's interactive desktop session (or wakes the
 * already-running daemon into a 60ms fast-attach burst), then immediately launches Antigravity.exe
 * with --remote-debugging-port=0 and all forwarded arguments with zero delay.
 */
export function buildDualLaunchVbsContent() {
  return [
    "' Antigravity Atelier - Silent Dual Launcher (Atelier Daemon + Antigravity)",
    "' Starts or wakes Atelier silently in the interactive desktop session, then immediately launches Antigravity with CDP enabled.",
    'Option Explicit',
    'Dim shell, fso, repoDir, silentVbs, wscriptExe, targetExe, arg, i, passArgs, hasCdp, appCmd',
    'Set shell = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    '',
    'repoDir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'silentVbs = fso.BuildPath(repoDir, "start-atelier-silent.vbs")',
    'wscriptExe = shell.ExpandEnvironmentStrings("%SystemRoot%\\System32\\wscript.exe")',
    'If Not fso.FileExists(wscriptExe) Then wscriptExe = "wscript.exe"',
    '',
    'If fso.FileExists(silentVbs) Then',
    '  shell.Run Chr(34) & wscriptExe & Chr(34) & " //B //NoLogo " & Chr(34) & silentVbs & Chr(34), 0, False',
    'End If',
    '',
    'targetExe = ""',
    'passArgs = ""',
    'hasCdp = False',
    'i = 0',
    'Do While i < WScript.Arguments.Count',
    '  arg = WScript.Arguments(i)',
    '  If LCase(arg) = "--exe" And (i + 1) < WScript.Arguments.Count Then',
    '    targetExe = WScript.Arguments(i + 1)',
    '    i = i + 2',
    '  Else',
    '    If InStr(1, LCase(arg), "--remote-debugging-port", vbTextCompare) > 0 Then hasCdp = True',
    '    If arg = "" Or InStr(1, arg, " ") > 0 Or InStr(1, arg, Chr(34)) > 0 Then',
    '      passArgs = passArgs & " " & Chr(34) & Replace(arg, Chr(34), "\\" & Chr(34)) & Chr(34)',
    '    Else',
    '      passArgs = passArgs & " " & arg',
    '    End If',
    '    i = i + 1',
    '  End If',
    'Loop',
    '',
    'If Not hasCdp Then',
    '  passArgs = passArgs & " --remote-debugging-port=0"',
    'End If',
    '',
    'If targetExe = "" Or Not fso.FileExists(targetExe) Then',
    '  targetExe = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\\Programs\\antigravity\\Antigravity.exe")',
    'End If',
    '',
    'If fso.FileExists(targetExe) Then',
    '  appCmd = Chr(34) & targetExe & Chr(34) & passArgs',
    '  shell.Run appCmd, 1, False',
    'End If',
    '',
  ].join('\r\n');
}

function extractAppArgsFromDualArgs(argsStr) {
  const m = /--exe\s+"[^"]+"\s*(.*)$/i.exec(String(argsStr || '').trim());
  if (!m) return '';
  return m[1].replace(CDP_ARG_RE, ' ').trim();
}

export function buildDualLaunchShortcutArgs(dualVbsPath, targetExePath, appArgs) {
  const trimmedArgs = String(appArgs || '').trim();
  const base = `//B //NoLogo "${path.resolve(dualVbsPath)}" --exe "${targetExePath}"`;
  return trimmedArgs ? `${base} ${trimmedArgs}` : base;
}

export function ensureSilentLauncherFiles(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const vbsPath = path.join(repoRoot, 'start-atelier-silent.vbs');
  const dualVbsPath = path.join(repoRoot, 'launch-antigravity-with-atelier.vbs');
  const content = buildSilentVbsContent({ nodeExe: options.nodeExe });
  const dualContent = buildDualLaunchVbsContent();

  for (const [filePath, nextText] of [
    [vbsPath, content],
    [dualVbsPath, dualContent],
  ]) {
    let existing = '';
    try {
      if (fs.existsSync(filePath)) {
        existing = fs.readFileSync(filePath, 'utf8');
      }
    } catch {
      existing = '';
    }
    if (existing !== nextText) {
      atomicWriteFile(filePath, nextText);
    }
  }
  return { vbsPath, dualVbsPath, repoRoot };
}

export function readShortcutBackup(dataDir) {
  const backupPath = getShortcutBackupPath(dataDir);
  if (!fs.existsSync(backupPath)) {
    return { version: 1, updatedAt: null, shortcuts: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.shortcuts && typeof parsed.shortcuts === 'object') {
      return {
        version: Number(parsed.version) || 1,
        updatedAt: parsed.updatedAt || null,
        shortcuts: { ...parsed.shortcuts },
      };
    }
  } catch {
    // Fall back to empty structure
  }
  return { version: 1, updatedAt: null, shortcuts: {} };
}

function writeShortcutBackup(dataDir, backup) {
  const backupPath = getShortcutBackupPath(dataDir);
  const next = {
    version: 1,
    updatedAt: new Date().toISOString(),
    shortcuts: backup.shortcuts || {},
  };
  atomicWriteFile(backupPath, `${JSON.stringify(next, null, 2)}\n`);
  return backupPath;
}

function normalizeArray(value) {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined) return [];
  return [value];
}

function resolveDefaultAntigravityExe(env = process.env) {
  const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const programFiles = env.ProgramFiles || 'C:\\Program Files';
  const candidates = [
    path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
    path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
    path.join(localAppData, 'Antigravity', 'Antigravity.exe'),
    path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore inaccessible locations
    }
  }
  return null;
}

async function runPowerShellJson(scriptBody, payload = {}, options = {}) {
  if (typeof options.psRunner === 'function') {
    return options.psRunner(scriptBody, payload);
  }
  const fullScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$ProgressPreference = "SilentlyContinue"',
    '$ErrorActionPreference = "Stop"',
    '$inputObj = $null',
    'if ($env:ATELIER_PS_INPUT) { $inputObj = $env:ATELIER_PS_INPUT | ConvertFrom-Json }',
    scriptBody,
  ].join('\n');

  const encoded = Buffer.from(fullScript, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      windowsHide: true,
      timeout: options.timeoutMs ?? 12000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env,
        ATELIER_PS_INPUT: JSON.stringify(payload),
      },
    }
  );
  const trimmed = String(stdout || '').trim();
  if (!trimmed) return {};
  return JSON.parse(trimmed);
}

const PS_INSPECT_SCRIPT = `
$shell = New-Object -ComObject WScript.Shell
$targetExe = if ($inputObj.targetExeName) { [string]$inputObj.targetExeName } else { 'Antigravity.exe' }

$dirSpecs = New-Object System.Collections.ArrayList
if ($inputObj.customDirs -and @($inputObj.customDirs).Count -gt 0) {
  foreach ($d in @($inputObj.customDirs)) {
    if ($d) { [void]$dirSpecs.Add(@{ Path = [string]$d; Depth = 2 }) }
  }
} else {
  $knownDesktop = [Environment]::GetFolderPath('Desktop')
  $knownPrograms = [Environment]::GetFolderPath('Programs')
  $candidates = @(
    @{ Path = $knownDesktop; Depth = 0 },
    @{ Path = (Join-Path $env:USERPROFILE 'Desktop'); Depth = 0 },
    @{ Path = (Join-Path $env:USERPROFILE 'OneDrive\\Desktop'); Depth = 0 },
    @{ Path = $knownPrograms; Depth = 2 },
    @{ Path = (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'); Depth = 2 },
    @{ Path = (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar'); Depth = 0 }
  )
  foreach ($c in $candidates) {
    if ($c.Path) { [void]$dirSpecs.Add($c) }
  }
}

$seenDirs = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$seenFiles = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$shortcuts = New-Object System.Collections.ArrayList

foreach ($spec in $dirSpecs) {
  $dirPath = [string]$spec.Path
  if (-not $dirPath -or -not (Test-Path -LiteralPath $dirPath)) { continue }
  try {
    $resolvedDir = (Resolve-Path -LiteralPath $dirPath).Path
  } catch {
    $resolvedDir = $dirPath
  }
  if (-not $seenDirs.Add($resolvedDir)) { continue }

  $files = @()
  try {
    if ([int]$spec.Depth -le 0) {
      $files = Get-ChildItem -LiteralPath $resolvedDir -Filter '*.lnk' -File -ErrorAction SilentlyContinue
    } else {
      $files = Get-ChildItem -LiteralPath $resolvedDir -Filter '*.lnk' -File -Recurse -Depth ([int]$spec.Depth) -ErrorAction SilentlyContinue
    }
  } catch {
    $files = @()
  }

  foreach ($f in @($files)) {
    if (-not $f -or -not $f.FullName) { continue }
    if (-not $seenFiles.Add($f.FullName)) { continue }
    try {
      $sc = $shell.CreateShortcut($f.FullName)
      $tp = [string]$sc.TargetPath
      if (-not $tp) { continue }
      $leaf = [System.IO.Path]::GetFileName($tp)
      $argsStr = [string]$sc.Arguments
      $isDualWrapper = ($leaf -ieq 'wscript.exe') -and ($argsStr -imatch 'launch-antigravity-with-atelier\\.vbs')
      if (($leaf -ine $targetExe) -and (-not $isDualWrapper)) { continue }
      $effectiveTarget = $tp
      if ($isDualWrapper -and ($argsStr -imatch '--exe\\s+"([^"]+)"')) {
        $effectiveTarget = $Matches[1]
      }
      $isReadOnly = (($f.Attributes -band [System.IO.FileAttributes]::ReadOnly) -ne 0)
      [void]$shortcuts.Add([PSCustomObject]@{
        name = $f.Name
        path = $f.FullName
        targetPath = $tp
        effectiveTargetPath = $effectiveTarget
        wrapped = $isDualWrapper
        arguments = $argsStr
        workingDirectory = [string]$sc.WorkingDirectory
        iconLocation = [string]$sc.IconLocation
        readOnly = $isReadOnly
      })
    } catch {
      # Skip unreadable shortcut cleanly
    }
  }
}

$regValue = $null
if ($inputObj.startupMethod -eq 'hkcu-run' -and $inputObj.registryPath -and $inputObj.registryValueName) {
  try {
    $item = Get-ItemProperty -Path $inputObj.registryPath -Name $inputObj.registryValueName -ErrorAction SilentlyContinue
    if ($item) {
      $regValue = [string]$item.($inputObj.registryValueName)
    }
  } catch {
    $regValue = $null
  }
}

$startupLnkTarget = $null
$startupLnkArgs = $null
if ($inputObj.startupShortcutPath -and (Test-Path -LiteralPath $inputObj.startupShortcutPath)) {
  try {
    $ssc = $shell.CreateShortcut($inputObj.startupShortcutPath)
    $startupLnkTarget = [string]$ssc.TargetPath
    $startupLnkArgs = [string]$ssc.Arguments
  } catch {
    $startupLnkTarget = $null
  }
}

$result = [PSCustomObject]@{
  registryValue = $regValue
  startupShortcutExists = [bool]($inputObj.startupShortcutPath -and (Test-Path -LiteralPath $inputObj.startupShortcutPath))
  startupShortcutTarget = $startupLnkTarget
  startupShortcutArgs = $startupLnkArgs
  shortcuts = @($shortcuts)
}
$result | ConvertTo-Json -Depth 5 -Compress
`;

const PS_APPLY_SCRIPT = `
$shell = New-Object -ComObject WScript.Shell
$errors = New-Object System.Collections.ArrayList
$updated = New-Object System.Collections.ArrayList

if ($inputObj.regAction -eq 'set' -and $inputObj.registryPath -and $inputObj.registryValueName) {
  if (-not (Test-Path -Path $inputObj.registryPath)) {
    New-Item -Path $inputObj.registryPath -Force | Out-Null
  }
  Set-ItemProperty -Path $inputObj.registryPath -Name $inputObj.registryValueName -Value ([string]$inputObj.registryValue) -Type String
} elseif ($inputObj.regAction -eq 'delete' -and $inputObj.registryPath -and $inputObj.registryValueName) {
  try {
    $existing = Get-ItemProperty -Path $inputObj.registryPath -Name $inputObj.registryValueName -ErrorAction SilentlyContinue
    if ($existing) {
      Remove-ItemProperty -Path $inputObj.registryPath -Name $inputObj.registryValueName -ErrorAction Stop
    }
  } catch {
    [void]$errors.Add("Failed to remove startup registry entry: $($_.Exception.Message)")
  }
}

if ($inputObj.startupLnkAction -eq 'set' -and $inputObj.startupShortcutPath) {
  $parentDir = Split-Path -Parent $inputObj.startupShortcutPath
  if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  $ssc = $shell.CreateShortcut($inputObj.startupShortcutPath)
  $ssc.TargetPath = [string]$inputObj.startupTargetPath
  $ssc.Arguments = [string]$inputObj.startupArguments
  $ssc.WorkingDirectory = [string]$inputObj.startupWorkingDirectory
  $ssc.WindowStyle = 7
  $ssc.Description = 'Antigravity Atelier Background Daemon (Silent)'
  $ssc.Save()
} elseif ($inputObj.startupLnkAction -eq 'delete' -and $inputObj.startupShortcutPath) {
  if (Test-Path -LiteralPath $inputObj.startupShortcutPath) {
    try {
      Remove-Item -LiteralPath $inputObj.startupShortcutPath -Force -ErrorAction Stop
    } catch {
      [void]$errors.Add("Failed to remove startup shortcut: $($_.Exception.Message)")
    }
  }
}

foreach ($op in @($inputObj.shortcutOps)) {
  if (-not $op -or -not $op.path) { continue }
  $lnkPath = [string]$op.path
  if (-not (Test-Path -LiteralPath $lnkPath)) { continue }
  try {
    $fi = Get-Item -LiteralPath $lnkPath -ErrorAction Stop
    if (($fi.Attributes -band [System.IO.FileAttributes]::ReadOnly) -ne 0) {
      [void]$errors.Add("Skipped read-only shortcut: $lnkPath")
      continue
    }
    $sc = $shell.CreateShortcut($lnkPath)
    if ($null -ne $op.targetPath -and [string]$op.targetPath -ne '') {
      $sc.TargetPath = [string]$op.targetPath
    }
    if ($null -ne $op.arguments) {
      $sc.Arguments = [string]$op.arguments
    }
    if ($null -ne $op.workingDirectory) {
      $sc.WorkingDirectory = [string]$op.workingDirectory
    }
    if ($null -ne $op.iconLocation -and [string]$op.iconLocation -ne '') {
      $sc.IconLocation = [string]$op.iconLocation
    }
    $sc.Save()
    [void]$updated.Add($lnkPath)
  } catch {
    [void]$errors.Add(('Could not update shortcut ' + $lnkPath + ': ' + $_.Exception.Message))
  }
}

[PSCustomObject]@{
  updated = @($updated)
  errors = @($errors)
} | ConvertTo-Json -Depth 4 -Compress
`;

function resolveAutostartConfig(options = {}) {
  const platform = options.platform ?? process.platform;
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const dataDir = resolveDataDir(options);
  const startupMethod =
    options.startupMethod || (options.startupDir ? 'startup-folder' : 'hkcu-run');
  const registryPath = options.registryPath || DEFAULT_REGISTRY_PATH;
  const registryValueName = options.registryValueName || DEFAULT_REGISTRY_VALUE_NAME;
  const defaultStartupDir = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup'
  );
  const startupDir = options.startupDir ? path.resolve(options.startupDir) : defaultStartupDir;
  const startupShortcutPath = path.join(
    startupDir,
    options.startupShortcutName || DEFAULT_STARTUP_SHORTCUT_NAME
  );
  const vbsPath = path.join(repoRoot, 'start-atelier-silent.vbs');
  const pluginHookSupported = fs.existsSync(path.join(repoRoot, 'hooks.json'));

  return {
    platform,
    repoRoot,
    dataDir,
    startupMethod,
    registryPath,
    registryValueName,
    startupDir,
    startupShortcutPath,
    vbsPath,
    pluginHookSupported,
    customDirs: Array.isArray(options.shortcutDirs) ? options.shortcutDirs.map((d) => path.resolve(d)) : null,
    targetExeName: options.targetExeName || 'Antigravity.exe',
    nodeExe: options.nodeExe || null,
    psRunner: options.psRunner || null,
    timeoutMs: options.timeoutMs ?? 12000,
    port: options.port ?? null,
    assumeDaemonActive: options.assumeDaemonActive === true,
  };
}

function buildUnsupportedStatus(cfg, extraNotes = []) {
  return {
    ok: true,
    supported: false,
    platform: cfg.platform,
    enabled: false,
    startupRegistered: false,
    startupMethod: 'unsupported',
    shortcutCount: 0,
    patchedShortcuts: 0,
    shortcuts: [],
    daemonLockActive: cfg.assumeDaemonActive || isDaemonLockActive(cfg.dataDir),
    antigravityExe: null,
    pluginHookSupported: cfg.pluginHookSupported,
    notes: [`Auto-start is supported on Windows, macOS, and Linux (current platform: ${cfg.platform}).`, ...extraNotes],
  };
}

function isStartupEntryMatching(inspectData, cfg) {
  const vbsLower = cfg.vbsPath.toLowerCase();
  if (cfg.startupMethod === 'startup-folder') {
    if (!inspectData.startupShortcutExists) return false;
    const args = String(inspectData.startupShortcutArgs || '').toLowerCase();
    return args.includes('start-atelier-silent.vbs') || args.includes(vbsLower);
  }
  const regVal = String(inspectData.registryValue || '').toLowerCase();
  if (!regVal) return false;
  return regVal.includes('start-atelier-silent.vbs') || regVal.includes(vbsLower);
}

async function inspectWindowsState(cfg) {
  return runPowerShellJson(
    PS_INSPECT_SCRIPT,
    {
      targetExeName: cfg.targetExeName,
      customDirs: cfg.customDirs || [],
      startupMethod: cfg.startupMethod,
      registryPath: cfg.registryPath,
      registryValueName: cfg.registryValueName,
      startupShortcutPath: cfg.startupShortcutPath,
    },
    { psRunner: cfg.psRunner, timeoutMs: cfg.timeoutMs }
  );
}

function formatStatusFromInspection(cfg, inspectData, backup, extraNotes = []) {
  const rawShortcuts = normalizeArray(inspectData.shortcuts);
  const backupMap = backup?.shortcuts || {};
  const notes = [...extraNotes];

  let antigravityExe = null;
  const shortcuts = rawShortcuts.map((item) => {
    const p = String(item.path || '');
    const key = normalizePathKey(p);
    const effectiveExe = String(item.effectiveTargetPath || item.targetPath || '');
    if (!antigravityExe && effectiveExe && fs.existsSync(effectiveExe)) {
      antigravityExe = effectiveExe;
    }
    return {
      name: String(item.name || path.basename(p)),
      path: p,
      hasCdpFlag: hasRemoteDebuggingFlag(item.arguments),
      hasDualLauncher: Boolean(item.wrapped),
      backedUp: Boolean(backupMap[key]),
    };
  });

  if (!antigravityExe && (rawShortcuts[0]?.effectiveTargetPath || rawShortcuts[0]?.targetPath)) {
    antigravityExe = String(rawShortcuts[0].effectiveTargetPath || rawShortcuts[0].targetPath);
  }
  if (!antigravityExe && !cfg.customDirs) {
    antigravityExe = resolveDefaultAntigravityExe();
  }

  const shortcutCount = shortcuts.length;
  const patchedShortcuts = shortcuts.filter((s) => s.hasCdpFlag).length;
  const startupEntryPresent = isStartupEntryMatching(inspectData, cfg);
  const vbsExists = fs.existsSync(cfg.vbsPath);
  const startupRegistered = startupEntryPresent && vbsExists;

  if (startupEntryPresent && !vbsExists) {
    notes.push('Startup entry exists, but start-atelier-silent.vbs is missing. Re-enable auto-start to regenerate it.');
  }
  if (shortcutCount === 0) {
    notes.push('No user-writable Antigravity shortcuts (.lnk) found on Desktop, Start Menu, or Taskbar.');
  } else if (startupRegistered && patchedShortcuts < shortcutCount) {
    notes.push(`${shortcutCount - patchedShortcuts} Antigravity shortcut(s) do not have --remote-debugging-port enabled yet.`);
  } else if (startupRegistered && patchedShortcuts === shortcutCount) {
    notes.push('Silent Windows Startup and Antigravity CDP shortcuts are active. Restart Antigravity once if it was opened before enabling.');
  }

  const daemonLockActive = cfg.assumeDaemonActive || isDaemonLockActive(cfg.dataDir);
  const enabled = startupRegistered;

  return {
    ok: true,
    supported: true,
    enabled,
    startupRegistered,
    startupMethod: cfg.startupMethod,
    shortcutCount,
    patchedShortcuts,
    shortcuts,
    daemonLockActive,
    antigravityExe,
    pluginHookSupported: cfg.pluginHookSupported,
    notes,
  };
}

/**
 * Queries current OS auto-start registration and Antigravity launcher CDP status (read-only).
 * Supports Windows (win32), macOS (darwin), and Linux (linux).
 */
export async function getAutostartStatus(options = {}) {
  const cfg = resolveAutostartConfig(options);
  const unixCfg = { ...cfg, daemonLockActive: cfg.assumeDaemonActive || isDaemonLockActive(cfg.dataDir) };
  if (cfg.platform === 'darwin') {
    return getMacAutostartStatus(unixCfg, options);
  }
  if (cfg.platform === 'linux') {
    return getLinuxAutostartStatus(unixCfg, options);
  }
  if (cfg.platform !== 'win32') {
    return buildUnsupportedStatus(cfg);
  }

  const backup = readShortcutBackup(cfg.dataDir);
  const inspectData = await inspectWindowsState(cfg);
  return formatStatusFromInspection(cfg, inspectData, backup);
}

/**
 * Enables silent user-level auto-start and safely backs up & configures Antigravity launchers
 * with --remote-debugging-port=0 on Windows, macOS, and Linux.
 */
export async function enableAutostart(options = {}) {
  const cfg = resolveAutostartConfig(options);
  const unixCfg = { ...cfg, daemonLockActive: cfg.assumeDaemonActive || isDaemonLockActive(cfg.dataDir) };
  if (cfg.platform === 'darwin') {
    return enableMacAutostart(unixCfg, options);
  }
  if (cfg.platform === 'linux') {
    return enableLinuxAutostart(unixCfg, options);
  }
  if (cfg.platform !== 'win32') {
    return buildUnsupportedStatus(cfg);
  }

  const { vbsPath, dualVbsPath } = ensureSilentLauncherFiles({
    repoRoot: cfg.repoRoot,
    nodeExe: cfg.nodeExe,
  });

  const inspectBefore = await inspectWindowsState(cfg);
  const rawShortcuts = normalizeArray(inspectBefore.shortcuts);
  const backup = readShortcutBackup(cfg.dataDir);
  const notes = [];
  const shortcutOps = [];
  let backupDirty = false;
  const wscriptPath = getWscriptPath();
  const dualVbsLower = dualVbsPath.toLowerCase();

  for (const sc of rawShortcuts) {
    const lnkPath = String(sc.path || '');
    if (!lnkPath) continue;
    const key = normalizePathKey(lnkPath);
    const currentArgs = String(sc.arguments || '');
    const existingBackup = backup.shortcuts[key];

    if (sc.wrapped && currentArgs.toLowerCase().includes(dualVbsLower) && hasRemoteDebuggingFlag(currentArgs)) {
      // Already wrapped with our current dual launcher + CDP flag
      continue;
    }

    if (!existingBackup && !sc.wrapped && hasCustomNonZeroCdpPort(currentArgs)) {
      // Preserve pre-existing user-configured custom non-zero CDP port (e.g. --remote-debugging-port=9222) untouched
      continue;
    }

    if (sc.readOnly) {
      notes.push(`Skipped read-only shortcut: ${lnkPath}`);
      continue;
    }

    // Check writable access in Node as well before attempting backup/patch
    try {
      fs.accessSync(lnkPath, fs.constants.W_OK);
    } catch {
      notes.push(`Skipped non-writable shortcut: ${lnkPath}`);
      continue;
    }

    // Save exact original metadata ONCE — NEVER overwrite an existing backup
    if (!existingBackup) {
      backup.shortcuts[key] = {
        path: lnkPath,
        name: String(sc.name || path.basename(lnkPath)),
        targetPath: String(sc.effectiveTargetPath || sc.targetPath || ''),
        arguments: sc.wrapped ? extractAppArgsFromDualArgs(currentArgs) : currentArgs,
        workingDirectory: String(sc.workingDirectory || ''),
        iconLocation: String(sc.iconLocation || ''),
        backedUpAt: new Date().toISOString(),
      };
      backupDirty = true;
    }

    const orig = backup.shortcuts[key];
    const origExe = String(orig.targetPath || sc.effectiveTargetPath || sc.targetPath || '');
    if (!origExe) continue;
    const origArgs = String(orig.arguments ?? '');
    const patchedAppArgs = ensureCdpArgument(origArgs).arguments;
    const origWorkDir = String(orig.workingDirectory || path.dirname(origExe));
    const origIcon =
      orig.iconLocation && orig.iconLocation !== ',0' ? String(orig.iconLocation) : `${origExe},0`;

    shortcutOps.push({
      path: lnkPath,
      targetPath: wscriptPath,
      arguments: buildDualLaunchShortcutArgs(dualVbsPath, origExe, patchedAppArgs),
      workingDirectory: origWorkDir,
      iconLocation: origIcon,
    });
  }

  if (backupDirty) {
    writeShortcutBackup(cfg.dataDir, backup);
  }

  const applyPayload = {
    regAction: cfg.startupMethod === 'hkcu-run' ? 'set' : 'none',
    registryPath: cfg.registryPath,
    registryValueName: cfg.registryValueName,
    registryValue: buildStartupCommand(vbsPath),
    startupLnkAction: cfg.startupMethod === 'startup-folder' ? 'set' : 'none',
    startupShortcutPath: cfg.startupShortcutPath,
    startupTargetPath: wscriptPath,
    startupArguments: `//B //NoLogo "${vbsPath}"`,
    startupWorkingDirectory: cfg.repoRoot,
    shortcutOps,
  };

  const applyRes = await runPowerShellJson(PS_APPLY_SCRIPT, applyPayload, {
    psRunner: cfg.psRunner,
    timeoutMs: cfg.timeoutMs,
  });
  for (const errMsg of normalizeArray(applyRes.errors)) {
    if (errMsg) notes.push(String(errMsg));
  }

  const inspectAfter = await inspectWindowsState(cfg);
  return formatStatusFromInspection(cfg, inspectAfter, backup, notes);
}

/**
 * Cleanly removes OS Startup registration and restores all backed-up Antigravity shortcuts/launchers
 * on Windows, macOS, and Linux.
 */
export async function disableAutostart(options = {}) {
  const cfg = resolveAutostartConfig(options);
  const unixCfg = { ...cfg, daemonLockActive: cfg.assumeDaemonActive || isDaemonLockActive(cfg.dataDir) };
  if (cfg.platform === 'darwin') {
    return disableMacAutostart(unixCfg, options);
  }
  if (cfg.platform === 'linux') {
    return disableLinuxAutostart(unixCfg, options);
  }
  if (cfg.platform !== 'win32') {
    return buildUnsupportedStatus(cfg);
  }

  const backup = readShortcutBackup(cfg.dataDir);
  const notes = [];
  const shortcutOps = [];
  const restoreKeysByPath = new Map();

  for (const [key, entry] of Object.entries(backup.shortcuts || {})) {
    if (!entry || !entry.path) continue;
    const lnkPath = String(entry.path);
    if (!fs.existsSync(lnkPath)) {
      // Shortcut was deleted by user; clean up stale backup record
      delete backup.shortcuts[key];
      continue;
    }
    shortcutOps.push({
      path: lnkPath,
      targetPath: String(entry.targetPath || ''),
      arguments: String(entry.arguments ?? ''),
      workingDirectory: String(entry.workingDirectory ?? ''),
      iconLocation: String(
        entry.iconLocation !== undefined && entry.iconLocation !== null && entry.iconLocation !== ''
          ? entry.iconLocation
          : entry.targetPath
            ? `${entry.targetPath},0`
            : ',0'
      ),
    });
    restoreKeysByPath.set(normalizePathKey(lnkPath), key);
  }

  const applyPayload = {
    regAction: cfg.startupMethod === 'hkcu-run' ? 'delete' : 'none',
    registryPath: cfg.registryPath,
    registryValueName: cfg.registryValueName,
    startupLnkAction: 'delete',
    startupShortcutPath: cfg.startupShortcutPath,
    shortcutOps,
  };

  const applyRes = await runPowerShellJson(PS_APPLY_SCRIPT, applyPayload, {
    psRunner: cfg.psRunner,
    timeoutMs: cfg.timeoutMs,
  });

  const restoredSet = new Set(normalizeArray(applyRes.updated).map(normalizePathKey));
  for (const [normPath, key] of restoreKeysByPath.entries()) {
    if (restoredSet.has(normPath)) {
      delete backup.shortcuts[key];
    }
  }
  for (const errMsg of normalizeArray(applyRes.errors)) {
    if (errMsg) notes.push(String(errMsg));
  }

  // Persist remaining backup entries (or remove backup file when everything is cleanly restored)
  const remainingCount = Object.keys(backup.shortcuts || {}).length;
  const backupPath = getShortcutBackupPath(cfg.dataDir);
  if (remainingCount === 0) {
    if (fs.existsSync(backupPath)) {
      try {
        fs.rmSync(backupPath, { force: true });
      } catch {
        // Non-fatal
      }
    }
  } else {
    writeShortcutBackup(cfg.dataDir, backup);
  }

  const inspectAfter = await inspectWindowsState(cfg);
  return formatStatusFromInspection(cfg, inspectAfter, backup, notes);
}

/**
 * Checks whether any previously backed-up Windows Antigravity shortcut lost its CDP/dual-launcher
 * configuration (for example after an Antigravity Desktop self-update overwrote Start Menu .lnk),
 * and silently re-applies auto-start while keeping the original backup intact.
 */
export async function repairAutostartShortcutsIfNeeded(options = {}) {
  const cfg = resolveAutostartConfig(options);
  if (cfg.platform !== 'win32') {
    return { ok: true, checked: false, repaired: false, reason: 'unsupported-platform' };
  }

  const backupPath = getShortcutBackupPath(cfg.dataDir);
  if (!fs.existsSync(backupPath)) {
    return { ok: true, checked: false, repaired: false, reason: 'no-backup' };
  }
  const backup = readShortcutBackup(cfg.dataDir);
  if (!backup?.shortcuts || Object.keys(backup.shortcuts).length === 0) {
    return { ok: true, checked: false, repaired: false, reason: 'empty-backup' };
  }

  const statusBefore = await getAutostartStatus(options);
  if (!statusBefore.startupRegistered) {
    return {
      ok: true,
      checked: true,
      repaired: false,
      reason: 'autostart-disabled',
      beforePatched: statusBefore.patchedShortcuts,
      shortcutCount: statusBefore.shortcutCount,
      status: statusBefore,
    };
  }
  if (statusBefore.shortcutCount === 0 || statusBefore.patchedShortcuts >= statusBefore.shortcutCount) {
    return {
      ok: true,
      checked: true,
      repaired: false,
      reason: 'already-patched',
      beforePatched: statusBefore.patchedShortcuts,
      afterPatched: statusBefore.patchedShortcuts,
      shortcutCount: statusBefore.shortcutCount,
      status: statusBefore,
    };
  }

  const statusAfter = await enableAutostart(options);
  return {
    ok: Boolean(statusAfter.ok),
    checked: true,
    repaired: statusAfter.patchedShortcuts > statusBefore.patchedShortcuts,
    reason: 'repaired-overwritten-shortcuts',
    beforePatched: statusBefore.patchedShortcuts,
    afterPatched: statusAfter.patchedShortcuts,
    shortcutCount: statusAfter.shortcutCount,
    status: statusAfter,
  };
}

/**
 * Ensures the Atelier background daemon is running (non-blocking detached launch if needed).
 * Safe to call repeatedly from Antigravity SessionStart hooks thanks to single-instance protection.
 */
export async function ensureDaemonRunning(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const dataDir = resolveDataDir(options);
  const port = Number(options.port || 19420);

  const existing = await checkExistingInstance({
    dataDir,
    port,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? 250,
  });

  if (existing.running) {
    const studioUrl = existing.studioUrl || `http://127.0.0.1:${existing.port || port}`;
    let burstTriggered = false;
    if (options.triggerBurst !== false) {
      const burst = await triggerDaemonBurst(studioUrl, {
        fetchImpl: options.fetchImpl,
        timeoutMs: options.burstTimeoutMs ?? 300,
        durationMs: 5000,
        reason: 'ensure-running-wake',
      });
      burstTriggered = burst.triggered;
    }
    return {
      ok: true,
      started: false,
      alreadyRunning: true,
      burstTriggered,
      port: existing.port || port,
      studioUrl,
    };
  }

  const spawnImpl = options.spawnImpl || spawn;
  const platform = options.platform ?? process.platform;
  const vbsPath = path.join(repoRoot, 'start-atelier-silent.vbs');

  if (platform === 'win32' && fs.existsSync(vbsPath) && !options.forceNodeSpawn) {
    const wscript = getWscriptPath();
    const child = spawnImpl(wscript, ['//B', '//NoLogo', vbsPath], {
      cwd: repoRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child?.unref?.();
  } else {
    const daemonEntry = path.join(repoRoot, 'sidecars', 'daemon', 'main.mjs');
    const args = [daemonEntry];
    if (options.port) args.push('--port', String(options.port));
    if (options.dataDir) args.push('--data-dir', path.resolve(options.dataDir));
    const child = spawnImpl(process.execPath, args, {
      cwd: repoRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child?.unref?.();
  }

  return {
    ok: true,
    started: true,
    alreadyRunning: false,
    port,
    studioUrl: `http://127.0.0.1:${port}`,
  };
}
