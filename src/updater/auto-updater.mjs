import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { resolveDataDir } from '../config/paths.mjs';
import { atomicWriteFile } from '../config/store.mjs';
import { buildNativeStudioBinary } from '../desktop/native-app.mjs';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..', '..');

export const REPO_SLUG = 'HaydernCenterpoint/Antigravity-Enhanced';
export const DEFAULT_BRANCH = 'main';
export const USER_AGENT = 'Antigravity-Enhanced';
export const CHECK_CACHE_TTL_MS = 15 * 60 * 1000; // 15 min
export const INITIAL_CHECK_DELAY_MS = 12 * 1000; // 12 s
export const DEFAULT_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 h
export const FETCH_TIMEOUT_MS = 6000; // 6 s
export const DOWNLOAD_TIMEOUT_MS = 60 * 1000; // 60 s
export const RESTART_DELAY_MS = 700;

export const UPDATE_STATES = Object.freeze([
  'idle',
  'checking',
  'available',
  'downloading',
  'applying',
  'restarting',
  'up-to-date',
  'error',
]);

export const PRESERVED_TOP_LEVEL_ENTRIES = Object.freeze(
  new Set(['.atelier-data', '.git', 'node_modules'])
);

const SHA_RE = /^[0-9a-f]{7,40}$/i;
const SAFE_BRANCH_RE = /^(?!-)[A-Za-z0-9._/-]+$/;
const SEMVER_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i;

function sanitizeBranch(branch) {
  const value = String(branch || DEFAULT_BRANCH).trim();
  if (!value || value.includes('..') || !SAFE_BRANCH_RE.test(value)) {
    return DEFAULT_BRANCH;
  }
  return value;
}

function normalizeSha(raw) {
  const trimmed = String(raw || '').trim();
  return SHA_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

function sanitizeErrorMessage(err) {
  const raw =
    (err && typeof err === 'object' && (err.stderr || err.message)) ||
    String(err || 'Unknown update error');
  const firstLine = String(raw)
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  return (firstLine || 'Unknown update error').slice(0, 280);
}

/**
 * Parses a SemVer string (e.g. "v1.2.3", "1.2.3", "1.2.3-beta.1").
 * Returns null if input is not a valid semver string.
 */
export function parseSemver(input) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const raw = String(input).trim();
  if (!raw) return null;
  const match = SEMVER_RE.exec(raw);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = match[2] !== undefined ? Number(match[2]) : 0;
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : [];
  return {
    major,
    minor,
    patch,
    prerelease,
    normalized: `${major}.${minor}.${patch}${prerelease.length ? `-${prerelease.join('.')}` : ''}`,
  };
}

/**
 * Compares two SemVer strings, returning -1 (a < b), 0 (a === b), or 1 (a > b).
 * Supports optional leading "v"/"V" and prerelease identifiers.
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff > 0 ? 1 : -1;
      continue;
    }
    if (aNum) return -1;
    if (bNum) return 1;
    return ai > bi ? 1 : -1;
  }
  return 0;
}

/**
 * Parses `git status --porcelain` output and returns tracked dirty file paths,
 * ignoring untracked (`??`) and ignored (`!!`) entries.
 */
export function parseDirtyTrackedFiles(porcelainOutput) {
  const lines = String(porcelainOutput || '')
    .split(/\r?\n/)
    .filter((line) => line.length >= 3);
  const dirty = [];
  for (const line of lines) {
    const statusCode = line.slice(0, 2);
    if (statusCode === '??' || statusCode === '!!') continue;
    const filePath = line.slice(3).trim();
    if (filePath) dirty.push(filePath);
  }
  return dirty;
}

/**
 * Discovers the Antigravity desktop executable across standard install paths.
 */
export function resolveAntigravityExecutable({ platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32') {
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
        // Ignore inaccessible paths
      }
    }
    return null;
  }

  if (platform === 'darwin') {
    const candidates = [
      '/Applications/Antigravity.app',
      path.join(os.homedir(), 'Applications', 'Antigravity.app'),
    ];
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        // Ignore
      }
    }
    return null;
  }

  const linuxCandidates = [
    '/usr/bin/antigravity',
    '/usr/local/bin/antigravity',
    '/opt/Antigravity/antigravity',
    '/opt/antigravity/antigravity',
    path.join(os.homedir(), '.local', 'bin', 'antigravity'),
  ];
  for (const candidate of linuxCandidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore
    }
  }
  return null;
}

function escapePsSingle(value) {
  return String(value ?? '').replace(/'/g, "''");
}

function escapeShSingle(value) {
  return `'${String(value ?? '').replace(/'/g, "'\\''")}'`;
}

/**
 * Generates a self-cleaning detached Windows PowerShell restart script.
 * Waits briefly so the HTTP response returns cleanly, then restarts the Studio daemon
 * and (optionally) gracefully closes and relaunches Antigravity with CDP enabled.
 */
export function buildWindowsRestartScript({
  repoRoot,
  nodeExe = process.execPath,
  oldDaemonPid = process.pid,
  restartDaemon = true,
  restartAntigravity = true,
  antigravityExe = null,
  delayMs = RESTART_DELAY_MS,
  env = process.env,
} = {}) {
  const resolvedRoot = path.resolve(repoRoot || DEFAULT_REPO_ROOT);
  const silentVbs = path.join(resolvedRoot, 'start-atelier-silent.vbs');
  const dualVbs = path.join(resolvedRoot, 'launch-antigravity-with-atelier.vbs');
  const studioScript = path.join(resolvedRoot, 'cli', 'studio.mjs');
  const sysRoot = env.SystemRoot || env.WINDIR || 'C:\\Windows';
  const wscriptExe = path.join(sysRoot, 'System32', 'wscript.exe');
  const safeDelay = Math.max(100, Math.min(10000, Number(delayMs) || RESTART_DELAY_MS));
  const safePid = Number.isInteger(Number(oldDaemonPid)) && Number(oldDaemonPid) > 0 ? Number(oldDaemonPid) : 0;

  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `Start-Sleep -Milliseconds ${safeDelay}`,
    `$repoRoot = '${escapePsSingle(resolvedRoot)}'`,
    `$nodeExe = '${escapePsSingle(nodeExe)}'`,
    `$studioScript = '${escapePsSingle(studioScript)}'`,
    `$silentVbs = '${escapePsSingle(silentVbs)}'`,
    `$dualVbs = '${escapePsSingle(dualVbs)}'`,
    `$wscriptExe = '${escapePsSingle(wscriptExe)}'`,
    `$fallbackAgExe = '${escapePsSingle(antigravityExe || '')}'`,
    `$oldDaemonPid = ${safePid}`,
    `$doRestartDaemon = ${restartDaemon ? '$true' : '$false'}`,
    `$doRestartAg = ${restartAntigravity ? '$true' : '$false'}`,
    '',
    '$discoveredAgExe = $fallbackAgExe',
    'if ($doRestartAg) {',
    '  try {',
    "    $agProcs = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)",
    '    if ($agProcs.Count -gt 0) {',
    '      try {',
    "        $cim = Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath } | Select-Object -First 1",
    '        if ($cim -and $cim.ExecutablePath -and (Test-Path -LiteralPath $cim.ExecutablePath)) {',
    '          $discoveredAgExe = $cim.ExecutablePath',
    '        }',
    '      } catch {}',
    '      if (-not $discoveredAgExe) {',
    '        foreach ($p in $agProcs) {',
    '          try {',
    '            if ($p.MainModule -and $p.MainModule.FileName -and (Test-Path -LiteralPath $p.MainModule.FileName)) {',
    '              $discoveredAgExe = $p.MainModule.FileName',
    '              break',
    '            }',
    '          } catch {}',
    '        }',
    '      }',
    '      foreach ($p in $agProcs) {',
    '        try { if ($p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow() } } catch {}',
    '      }',
    '      $deadline = (Get-Date).AddMilliseconds(4000)',
    '      while ((Get-Date) -lt $deadline) {',
    "        $remaining = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)",
    '        if ($remaining.Count -eq 0) { break }',
    '        Start-Sleep -Milliseconds 200',
    '      }',
    "      $stillRunning = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)",
    '      if ($stillRunning.Count -gt 0) {',
    '        foreach ($p in $stillRunning) {',
    '          try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}',
    '        }',
    '        Start-Sleep -Milliseconds 400',
    '      }',
    '    }',
    '  } catch {}',
    '}',
    '',
    'if ($doRestartDaemon) {',
    '  if ($oldDaemonPid -gt 0 -and $oldDaemonPid -ne $PID) {',
    '    try {',
    '      $oldProc = Get-Process -Id $oldDaemonPid -ErrorAction SilentlyContinue',
    '      if ($oldProc) {',
    '        Stop-Process -Id $oldDaemonPid -Force -ErrorAction SilentlyContinue',
    '        Start-Sleep -Milliseconds 350',
    '      }',
    '    } catch {}',
    '  }',
    '  if ((Test-Path -LiteralPath $silentVbs) -and (Test-Path -LiteralPath $wscriptExe)) {',
    "    Start-Process -FilePath $wscriptExe -ArgumentList @('//B', '//NoLogo', $silentVbs) -WorkingDirectory $repoRoot -WindowStyle Hidden",
    '  } elseif (Test-Path -LiteralPath $studioScript) {',
    '    Start-Process -FilePath $nodeExe -ArgumentList @($studioScript) -WorkingDirectory $repoRoot -WindowStyle Hidden',
    '  }',
    '  if ($doRestartAg) {',
    '    Start-Sleep -Milliseconds 500',
    '  }',
    '}',
    '',
    'if ($doRestartAg) {',
    '  if (-not $discoveredAgExe -or -not (Test-Path -LiteralPath $discoveredAgExe)) {',
    "    $defaultCandidate = Join-Path $env:LOCALAPPDATA 'Programs\\antigravity\\Antigravity.exe'",
    '    if (Test-Path -LiteralPath $defaultCandidate) { $discoveredAgExe = $defaultCandidate }',
    '  }',
    '  if ((Test-Path -LiteralPath $dualVbs) -and (Test-Path -LiteralPath $wscriptExe)) {',
    '    if ($discoveredAgExe -and (Test-Path -LiteralPath $discoveredAgExe)) {',
    "      Start-Process -FilePath $wscriptExe -ArgumentList @('//B', '//NoLogo', $dualVbs, '--exe', $discoveredAgExe) -WorkingDirectory $repoRoot -WindowStyle Hidden",
    '    } else {',
    "      Start-Process -FilePath $wscriptExe -ArgumentList @('//B', '//NoLogo', $dualVbs) -WorkingDirectory $repoRoot -WindowStyle Hidden",
    '    }',
    '  } elseif ($discoveredAgExe -and (Test-Path -LiteralPath $discoveredAgExe)) {',
    "    Start-Process -FilePath $discoveredAgExe -ArgumentList @('--remote-debugging-port=0') -WorkingDirectory $repoRoot",
    '  }',
    '}',
    '',
    'if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {',
    '  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
    '}',
    '',
  ].join('\r\n');
}

/**
 * Generates a self-cleaning detached POSIX shell restart script for macOS/Linux.
 */
export function buildUnixRestartScript({
  repoRoot,
  nodeExe = process.execPath,
  oldDaemonPid = process.pid,
  restartDaemon = true,
  restartAntigravity = true,
  antigravityExe = null,
  delayMs = RESTART_DELAY_MS,
} = {}) {
  const resolvedRoot = path.resolve(repoRoot || DEFAULT_REPO_ROOT);
  const silentSh = path.join(resolvedRoot, 'start-atelier-silent.sh');
  const dualSh = path.join(resolvedRoot, 'launch-antigravity-with-atelier.sh');
  const studioScript = path.join(resolvedRoot, 'cli', 'studio.mjs');
  const sleepSec = (Math.max(100, Math.min(10000, Number(delayMs) || RESTART_DELAY_MS)) / 1000).toFixed(2);
  const safePid = Number.isInteger(Number(oldDaemonPid)) && Number(oldDaemonPid) > 0 ? Number(oldDaemonPid) : 0;

  return [
    '#!/usr/bin/env sh',
    `sleep ${sleepSec}`,
    `REPO_ROOT=${escapeShSingle(resolvedRoot)}`,
    `NODE_EXE=${escapeShSingle(nodeExe)}`,
    `STUDIO_SCRIPT=${escapeShSingle(studioScript)}`,
    `SILENT_SH=${escapeShSingle(silentSh)}`,
    `DUAL_SH=${escapeShSingle(dualSh)}`,
    `AG_EXE=${escapeShSingle(antigravityExe || '')}`,
    `OLD_PID=${safePid}`,
    `DO_DAEMON=${restartDaemon ? '1' : '0'}`,
    `DO_AG=${restartAntigravity ? '1' : '0'}`,
    'if [ "$DO_AG" = "1" ]; then',
    '  pkill -TERM -i antigravity >/dev/null 2>&1 || true',
    '  sleep 1',
    'fi',
    'if [ "$DO_DAEMON" = "1" ]; then',
    '  if [ "$OLD_PID" -gt 0 ]; then',
    '    kill -TERM "$OLD_PID" >/dev/null 2>&1 || true',
    '    sleep 0.4',
    '  fi',
    '  if [ -f "$SILENT_SH" ]; then',
    '    sh "$SILENT_SH" >/dev/null 2>&1 || true',
    '  elif [ -f "$STUDIO_SCRIPT" ]; then',
    '    cd "$REPO_ROOT" && nohup "$NODE_EXE" "$STUDIO_SCRIPT" >/dev/null 2>&1 </dev/null &',
    '  fi',
    'fi',
    'if [ "$DO_AG" = "1" ]; then',
    '  sleep 0.5',
    '  if [ -f "$DUAL_SH" ]; then',
    '    if [ -n "$AG_EXE" ]; then',
    '      sh "$DUAL_SH" --exe "$AG_EXE" >/dev/null 2>&1 || true',
    '    else',
    '      sh "$DUAL_SH" >/dev/null 2>&1 || true',
    '    fi',
    '  elif [ -n "$AG_EXE" ] && [ -x "$AG_EXE" ]; then',
    '    nohup "$AG_EXE" --remote-debugging-port=0 >/dev/null 2>&1 </dev/null &',
    '  fi',
    'fi',
    'rm -f "$0" >/dev/null 2>&1 || true',
    '',
  ].join('\n');
}

function isPathInsideOrEqual(targetPath, baseDir) {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  if (process.platform === 'win32') {
    const t = resolvedTarget.toLowerCase();
    const b = resolvedBase.toLowerCase();
    return t === b || t.startsWith(b + path.sep);
  }
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function readGitHeadShaSync(repoRoot) {
  try {
    const dotGitPath = path.join(repoRoot, '.git');
    if (!fs.existsSync(dotGitPath)) return null;
    let gitDir = dotGitPath;
    const stat = fs.lstatSync(dotGitPath);
    if (stat.isFile()) {
      const pointer = fs.readFileSync(dotGitPath, 'utf8').trim();
      const m = /^gitdir:\s*(.+)$/i.exec(pointer);
      if (!m) return null;
      gitDir = path.resolve(repoRoot, m[1].trim());
    }
    const headPath = path.join(gitDir, 'HEAD');
    if (!fs.existsSync(headPath)) return null;
    const headContent = fs.readFileSync(headPath, 'utf8').trim();
    const directSha = normalizeSha(headContent);
    if (directSha) return directSha;
    const refMatch = /^ref:\s*(.+)$/i.exec(headContent);
    if (!refMatch) return null;
    const refName = refMatch[1].trim();
    const looseRefPath = path.join(gitDir, ...refName.split('/'));
    if (fs.existsSync(looseRefPath)) {
      return normalizeSha(fs.readFileSync(looseRefPath, 'utf8'));
    }
    const packedRefsPath = path.join(gitDir, 'packed-refs');
    if (fs.existsSync(packedRefsPath)) {
      const lines = fs.readFileSync(packedRefsPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 2 && parts[1] === refName) {
          return normalizeSha(parts[0]);
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

function readInstalledCommitFileSync(dataDir) {
  try {
    const commitFile = path.join(dataDir, 'installed-commit.txt');
    if (!fs.existsSync(commitFile)) return null;
    const firstLine = fs
      .readFileSync(commitFile, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return normalizeSha(firstLine);
  } catch {
    return null;
  }
}

function readPackageVersionSync(repoRoot) {
  try {
    const pkgPath = path.join(repoRoot, 'package.json');
    if (!fs.existsSync(pkgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
    return null;
  } catch {
    return null;
  }
}

function copyTreeSafely(srcRoot, destRoot, { skipTopLevel = PRESERVED_TOP_LEVEL_ENTRIES, skipDirPath = null } = {}) {
  const resolvedSrcRoot = path.resolve(srcRoot);
  const resolvedDestRoot = path.resolve(destRoot);
  const resolvedSkipDir = skipDirPath ? path.resolve(skipDirPath) : null;
  let copiedFiles = 0;
  const skippedLocked = [];

  const walk = (currentSrc, currentDest, depth) => {
    const entries = fs.readdirSync(currentSrc, { withFileTypes: true });
    for (const entry of entries) {
      if (depth === 0 && skipTopLevel.has(entry.name)) {
        continue;
      }
      const nextSrc = path.join(currentSrc, entry.name);
      const nextDest = path.join(currentDest, entry.name);

      // Guard against zip-slip / symlink escape outside destination or source roots
      if (!isPathInsideOrEqual(nextSrc, resolvedSrcRoot) || !isPathInsideOrEqual(nextDest, resolvedDestRoot)) {
        continue;
      }
      if (resolvedSkipDir && isPathInsideOrEqual(nextDest, resolvedSkipDir)) {
        continue;
      }

      const lstat = fs.lstatSync(nextSrc);
      if (lstat.isSymbolicLink()) {
        continue;
      }

      if (lstat.isDirectory()) {
        fs.mkdirSync(nextDest, { recursive: true });
        walk(nextSrc, nextDest, depth + 1);
      } else if (lstat.isFile()) {
        fs.mkdirSync(path.dirname(nextDest), { recursive: true });
        try {
          fs.copyFileSync(nextSrc, nextDest);
          copiedFiles++;
        } catch (err) {
          // If an executable in dist/ is currently locked in use, skip non-fatally;
          // all other files propagate errors cleanly.
          const relDest = path.relative(resolvedDestRoot, nextDest).replace(/\\/g, '/').toLowerCase();
          if (
            (err?.code === 'EBUSY' || err?.code === 'EPERM') &&
            relDest.startsWith('dist/') &&
            relDest.endsWith('.exe')
          ) {
            skippedLocked.push(relDest);
          } else {
            throw err;
          }
        }
      }
    }
  };

  walk(resolvedSrcRoot, resolvedDestRoot, 0);
  return { copiedFiles, skippedLocked };
}

export class AutoUpdater extends EventEmitter {
  static compareSemver(a, b) {
    return compareSemver(a, b);
  }

  compareSemver(a, b) {
    return compareSemver(a, b);
  }

  constructor({
    repoRoot = DEFAULT_REPO_ROOT,
    dataDir = null,
    branch = DEFAULT_BRANCH,
    repoSlug = REPO_SLUG,
    autoUpdate = true,
    checkIntervalMs = DEFAULT_CHECK_INTERVAL_MS,
    initialCheckDelayMs = INITIAL_CHECK_DELAY_MS,
    cacheTtlMs = CHECK_CACHE_TTL_MS,
    fetchTimeoutMs = FETCH_TIMEOUT_MS,
    downloadTimeoutMs = DOWNLOAD_TIMEOUT_MS,
    restartDelayMs = RESTART_DELAY_MS,
    fetchImpl = null,
    execImpl = null,
    spawnImpl = null,
    buildBinaryImpl = null,
    platform = process.platform,
    env = process.env,
    nowImpl = null,
  } = {}) {
    super();

    const resolvedRepoRoot = path.resolve(repoRoot || DEFAULT_REPO_ROOT);
    const isCustomRepoRoot =
      resolvedRepoRoot.toLowerCase() !== path.resolve(DEFAULT_REPO_ROOT).toLowerCase();

    this.repoRoot = resolvedRepoRoot;
    this.dataDir = dataDir
      ? path.resolve(dataDir)
      : isCustomRepoRoot
        ? path.join(resolvedRepoRoot, '.atelier-data')
        : resolveDataDir();
    this.branch = sanitizeBranch(branch);
    this.repoSlug = String(repoSlug || REPO_SLUG).trim() || REPO_SLUG;
    this.autoUpdate = Boolean(autoUpdate);

    const parsedInterval = Number(checkIntervalMs);
    this.checkIntervalMs =
      Number.isFinite(parsedInterval) && parsedInterval > 0
        ? parsedInterval
        : DEFAULT_CHECK_INTERVAL_MS;

    const parsedInitialDelay = Number(initialCheckDelayMs);
    this.initialCheckDelayMs =
      Number.isFinite(parsedInitialDelay) && parsedInitialDelay >= 0
        ? parsedInitialDelay
        : INITIAL_CHECK_DELAY_MS;

    const parsedCacheTtl = Number(cacheTtlMs);
    this.cacheTtlMs =
      Number.isFinite(parsedCacheTtl) && parsedCacheTtl >= 0 ? parsedCacheTtl : CHECK_CACHE_TTL_MS;

    const parsedFetchTimeout = Number(fetchTimeoutMs);
    this.fetchTimeoutMs =
      Number.isFinite(parsedFetchTimeout) && parsedFetchTimeout > 0
        ? parsedFetchTimeout
        : FETCH_TIMEOUT_MS;

    const parsedDownloadTimeout = Number(downloadTimeoutMs);
    this.downloadTimeoutMs =
      Number.isFinite(parsedDownloadTimeout) && parsedDownloadTimeout > 0
        ? parsedDownloadTimeout
        : DOWNLOAD_TIMEOUT_MS;

    const parsedRestartDelay = Number(restartDelayMs);
    this.restartDelayMs =
      Number.isFinite(parsedRestartDelay) && parsedRestartDelay >= 0
        ? parsedRestartDelay
        : RESTART_DELAY_MS;

    this._fetchImpl = typeof fetchImpl === 'function' ? fetchImpl : (...args) => globalThis.fetch(...args);
    this._execImpl = typeof execImpl === 'function' ? execImpl : null;
    this._spawnImpl = typeof spawnImpl === 'function' ? spawnImpl : spawn;
    this._buildBinaryImpl = typeof buildBinaryImpl === 'function' ? buildBinaryImpl : null;
    this.platform = platform || process.platform;
    this.env = env || process.env;
    this._now = typeof nowImpl === 'function' ? nowImpl : () => Date.now();

    this._lastCheckMs = 0;
    this._checkInFlight = null;
    this._applyInFlight = null;
    this._autoApplying = false;
    this._backgroundApplyPromise = null;
    this._autoApplyTimer = null;
    this._initialTimer = null;
    this._intervalTimer = null;
    this._periodicActive = false;
    this._stopped = false;

    const initialMode = this.detectInstallMode();
    const initialVersion = readPackageVersionSync(this.repoRoot);
    const initialSha =
      initialMode === 'git'
        ? readGitHeadShaSync(this.repoRoot) || readInstalledCommitFileSync(this.dataDir)
        : readInstalledCommitFileSync(this.dataDir);

    this._status = {
      currentVersion: initialVersion,
      currentSha: initialSha,
      latestVersion: null,
      latestSha: null,
      latestTag: null,
      releaseUrl: null,
      releaseNotes: null,
      publishedAt: null,
      updateAvailable: false,
      restartRequired: false,
      state: 'idle',
      progress: 0,
      error: null,
      lastCheckedAt: null,
      autoUpdate: this.autoUpdate,
      installMode: initialMode,
    };
  }

  detectInstallMode() {
    try {
      return fs.existsSync(path.join(this.repoRoot, '.git')) ? 'git' : 'zip';
    } catch {
      return 'zip';
    }
  }

  getStatus() {
    return {
      currentVersion: this._status.currentVersion,
      currentSha: this._status.currentSha,
      latestVersion: this._status.latestVersion,
      latestSha: this._status.latestSha,
      latestTag: this._status.latestTag,
      releaseUrl: this._status.releaseUrl,
      releaseNotes: this._status.releaseNotes,
      publishedAt: this._status.publishedAt,
      updateAvailable: this._status.updateAvailable,
      restartRequired: this._status.restartRequired,
      state: this._status.state,
      progress: this._status.progress,
      error: this._status.error,
      lastCheckedAt: this._status.lastCheckedAt,
      autoUpdate: this._status.autoUpdate,
      installMode: this._status.installMode,
    };
  }

  _updateStatus(patch, { emit = true } = {}) {
    let changed = false;
    for (const [key, value] of Object.entries(patch)) {
      if (Object.prototype.hasOwnProperty.call(this._status, key) && this._status[key] !== value) {
        this._status[key] = value;
        changed = true;
      }
    }
    if (emit && changed) {
      this.emit('status', this.getStatus());
    }
    return changed;
  }

  setAutoUpdate(enabled) {
    const next = Boolean(enabled);
    this.autoUpdate = next;
    const changed = this._updateStatus({ autoUpdate: next }, { emit: true });
    if (
      changed &&
      next &&
      this._status.updateAvailable &&
      !this._status.restartRequired &&
      !this._autoApplying &&
      !this._applyInFlight &&
      !this._stopped
    ) {
      this._scheduleBackgroundAutoApply();
    }
    return this.getStatus();
  }

  async _runExec(command, args = [], options = {}) {
    const execOptions = {
      windowsHide: true,
      timeout: options.timeout ?? 15000,
      maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
      cwd: options.cwd ?? this.repoRoot,
      env: options.env ?? this.env,
    };
    if (this._execImpl) {
      const res = await this._execImpl(command, args, execOptions);
      if (typeof res === 'string') return { stdout: res, stderr: '' };
      return {
        stdout: String(res?.stdout ?? ''),
        stderr: String(res?.stderr ?? ''),
      };
    }
    const res = await execFileAsync(command, args, execOptions);
    return {
      stdout: String(res?.stdout ?? ''),
      stderr: String(res?.stderr ?? ''),
    };
  }

  async _readLocalState() {
    const installMode = this.detectInstallMode();
    const currentVersion = readPackageVersionSync(this.repoRoot);
    let currentSha = null;

    if (installMode === 'git') {
      try {
        const { stdout } = await this._runExec(
          'git',
          ['-C', this.repoRoot, 'rev-parse', 'HEAD'],
          { timeout: 5000 }
        );
        currentSha = normalizeSha(stdout);
      } catch {
        currentSha = readGitHeadShaSync(this.repoRoot) || readInstalledCommitFileSync(this.dataDir);
      }
    } else {
      currentSha = readInstalledCommitFileSync(this.dataDir);
    }

    return { installMode, currentVersion, currentSha };
  }

  async _isCommitAncestorOfHead(sha) {
    const safeSha = normalizeSha(sha);
    if (!safeSha) return false;
    try {
      await this._runExec(
        'git',
        ['-C', this.repoRoot, 'merge-base', '--is-ancestor', safeSha, 'HEAD'],
        { timeout: 5000 }
      );
      return true;
    } catch {
      // Exit code 1 (not an ancestor) or 128 (commit object not present locally yet) => NOT an ancestor
      return false;
    }
  }

  async _getDirtyTrackedFiles() {
    const { stdout } = await this._runExec(
      'git',
      ['-C', this.repoRoot, 'status', '--porcelain'],
      { timeout: 6000 }
    );
    return parseDirtyTrackedFiles(stdout);
  }

  async _fetchJson(url, { accept = 'application/vnd.github+json', allow404 = false } = {}) {
    const res = await this._fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      signal: AbortSignal.timeout(this.fetchTimeoutMs),
    });
    if (allow404 && res.status === 404) {
      return { ok: true, notFound: true, data: null };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    const data = await res.json();
    return { ok: true, notFound: false, data };
  }

  async _fetchRemoteMetadata() {
    const encodedBranch = encodeURIComponent(this.branch);
    const releaseUrl = `https://api.github.com/repos/${this.repoSlug}/releases/latest`;
    const commitUrl = `https://api.github.com/repos/${this.repoSlug}/commits/${encodedBranch}`;
    const pkgUrl = `https://raw.githubusercontent.com/${this.repoSlug}/${encodedBranch}/package.json`;

    const [releaseRes, commitRes, pkgRes] = await Promise.allSettled([
      this._fetchJson(releaseUrl, { accept: 'application/vnd.github+json', allow404: true }),
      this._fetchJson(commitUrl, { accept: 'application/vnd.github+json' }),
      this._fetchJson(pkgUrl, { accept: 'application/json, text/plain' }),
    ]);

    const releaseData =
      releaseRes.status === 'fulfilled' && !releaseRes.value.notFound ? releaseRes.value.data : null;
    const commitData = commitRes.status === 'fulfilled' ? commitRes.value.data : null;
    const pkgData = pkgRes.status === 'fulfilled' ? pkgRes.value.data : null;

    const anySucceeded =
      (releaseRes.status === 'fulfilled' && !releaseRes.value.notFound) ||
      commitRes.status === 'fulfilled' ||
      pkgRes.status === 'fulfilled';

    if (!anySucceeded) {
      const firstErr =
        (commitRes.status === 'rejected' && commitRes.reason) ||
        (pkgRes.status === 'rejected' && pkgRes.reason) ||
        (releaseRes.status === 'rejected' && releaseRes.reason) ||
        new Error('Unable to reach GitHub update endpoints');
      throw firstErr;
    }

    const latestTag =
      releaseData && typeof releaseData.tag_name === 'string' && releaseData.tag_name.trim()
        ? releaseData.tag_name.trim()
        : null;

    const tagSemver = latestTag ? parseSemver(latestTag) : null;
    const pkgSemver =
      pkgData && typeof pkgData.version === 'string' ? parseSemver(pkgData.version) : null;

    let latestVersion = null;
    if (tagSemver && pkgSemver) {
      latestVersion =
        compareSemver(tagSemver.normalized, pkgSemver.normalized) >= 0
          ? tagSemver.normalized
          : pkgSemver.normalized;
    } else if (tagSemver) {
      latestVersion = tagSemver.normalized;
    } else if (pkgSemver) {
      latestVersion = pkgSemver.normalized;
    } else if (pkgData && typeof pkgData.version === 'string' && pkgData.version.trim()) {
      latestVersion = pkgData.version.trim();
    }

    const latestSha = normalizeSha(commitData?.sha);
    const htmlUrl =
      (typeof releaseData?.html_url === 'string' && releaseData.html_url) ||
      (typeof commitData?.html_url === 'string' && commitData.html_url) ||
      `https://github.com/${this.repoSlug}`;

    const releaseNotes =
      typeof releaseData?.body === 'string' && releaseData.body.trim()
        ? releaseData.body.trim().slice(0, 4000)
        : typeof commitData?.commit?.message === 'string' && commitData.commit.message.trim()
          ? commitData.commit.message.trim().slice(0, 1000)
          : null;

    const publishedAt =
      (typeof releaseData?.published_at === 'string' && releaseData.published_at) ||
      (typeof commitData?.commit?.committer?.date === 'string' && commitData.commit.committer.date) ||
      (typeof commitData?.commit?.author?.date === 'string' && commitData.commit.author.date) ||
      null;

    return {
      latestVersion,
      latestSha,
      latestTag,
      releaseUrl: htmlUrl,
      releaseNotes,
      publishedAt,
    };
  }

  _scheduleBackgroundAutoApply() {
    if (this._stopped || this._autoApplying || this._applyInFlight || this._autoApplyTimer) {
      return;
    }
    this._autoApplyTimer = setTimeout(() => {
      this._autoApplyTimer = null;
      if (this._stopped || !this.autoUpdate || !this._status.updateAvailable || this._autoApplying) {
        return;
      }
      this._backgroundApplyPromise = this._runBackgroundAutoApply().finally(() => {
        this._backgroundApplyPromise = null;
      });
    }, 0);
    this._autoApplyTimer.unref?.();
  }

  async _runBackgroundAutoApply() {
    if (this._stopped || !this.autoUpdate || !this._status.updateAvailable || this._autoApplying) {
      return null;
    }
    if (this._applyInFlight) return null;

    const installMode = this.detectInstallMode();
    if (installMode === 'git') {
      try {
        const dirtyFiles = await this._getDirtyTrackedFiles();
        if (dirtyFiles.length > 0) {
          // Never overwrite uncommitted developer work during background auto-apply
          return { ok: false, skipped: true, reason: 'DIRTY_WORKTREE', dirtyFiles };
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          return { ok: false, skipped: true, reason: 'GIT_STATUS_FAILED' };
        }
      }
    }

    this._autoApplying = true;
    try {
      return await this.applyUpdate({
        restartAntigravity: false,
        restartDaemon: false,
      });
    } catch {
      return null;
    } finally {
      this._autoApplying = false;
    }
  }

  async checkForUpdates({ force = false } = {}) {
    if (
      this._status.state === 'downloading' ||
      this._status.state === 'applying' ||
      this._status.state === 'restarting'
    ) {
      return this.getStatus();
    }

    if (this._checkInFlight) {
      return this._checkInFlight;
    }

    const nowMs = this._now();
    if (
      !force &&
      this._lastCheckMs > 0 &&
      nowMs - this._lastCheckMs < this.cacheTtlMs &&
      this._status.state !== 'idle' &&
      this._status.state !== 'error'
    ) {
      return this.getStatus();
    }

    const task = (async () => {
      const local = await this._readLocalState();
      this._updateStatus({
        installMode: local.installMode,
        currentVersion: local.currentVersion,
        currentSha: local.currentSha,
        state: 'checking',
        progress: 0,
        error: null,
      });

      try {
        const remote = await this._fetchRemoteMetadata();
        const semverAhead = Boolean(
          remote.latestVersion &&
            local.currentVersion &&
            compareSemver(remote.latestVersion, local.currentVersion) > 0
        );

        let shaAhead = false;
        if (
          !semverAhead &&
          remote.latestSha &&
          local.currentSha &&
          remote.latestSha.toLowerCase() !== local.currentSha.toLowerCase()
        ) {
          if (local.installMode === 'git') {
            const isAncestor = await this._isCommitAncestorOfHead(remote.latestSha);
            shaAhead = !isAncestor;
          } else {
            shaAhead = true;
          }
        }

        const updateAvailable = semverAhead || shaAhead;
        const checkedAt = new Date(this._now()).toISOString();
        this._lastCheckMs = this._now();

        this._updateStatus({
          installMode: local.installMode,
          currentVersion: local.currentVersion,
          currentSha: local.currentSha,
          latestVersion: remote.latestVersion ?? local.currentVersion,
          latestSha: remote.latestSha,
          latestTag: remote.latestTag,
          releaseUrl: remote.releaseUrl,
          releaseNotes: remote.releaseNotes,
          publishedAt: remote.publishedAt,
          updateAvailable,
          state: updateAvailable ? 'available' : 'up-to-date',
          progress: 0,
          error: null,
          lastCheckedAt: checkedAt,
        });

        if (this.autoUpdate && updateAvailable && !this._autoApplying && !this._stopped) {
          this._scheduleBackgroundAutoApply();
        }

        return this.getStatus();
      } catch (err) {
        const message = sanitizeErrorMessage(err);
        this._updateStatus({
          state: 'error',
          progress: 0,
          error: message,
          lastCheckedAt: new Date(this._now()).toISOString(),
        });
        return this.getStatus();
      }
    })();

    this._checkInFlight = task;
    try {
      return await task;
    } finally {
      if (this._checkInFlight === task) {
        this._checkInFlight = null;
      }
    }
  }

  async _applyViaGit({ force = false } = {}) {
    const dirtyFiles = await this._getDirtyTrackedFiles();
    if (dirtyFiles.length > 0 && !force) {
      const preview = dirtyFiles.slice(0, 3).join(', ');
      const suffix = dirtyFiles.length > 3 ? ` (+${dirtyFiles.length - 3} more)` : '';
      const errorMsg = `Local git repository has uncommitted tracked changes (${preview}${suffix}). Commit or stash them before updating.`;
      this._updateStatus({
        state: 'error',
        progress: 0,
        error: errorMsg,
      });
      return {
        ok: false,
        code: 'DIRTY_WORKTREE',
        error: errorMsg,
        dirtyFiles,
        installMode: 'git',
        status: this.getStatus(),
      };
    }

    this._updateStatus({ state: 'downloading', progress: 25, error: null });
    await this._runExec(
      'git',
      ['-C', this.repoRoot, 'fetch', 'origin', this.branch],
      { timeout: 30000 }
    );

    this._updateStatus({ state: 'applying', progress: 60 });
    try {
      await this._runExec(
        'git',
        ['-C', this.repoRoot, 'pull', '--ff-only', 'origin', this.branch],
        { timeout: 30000 }
      );
    } catch (err) {
      const errorMsg = `Git fast-forward pull failed: ${sanitizeErrorMessage(err)}`;
      this._updateStatus({ state: 'error', progress: 0, error: errorMsg });
      return {
        ok: false,
        code: 'GIT_FF_FAILED',
        error: errorMsg,
        installMode: 'git',
        status: this.getStatus(),
      };
    }

    const updated = await this._readLocalState();
    return {
      ok: true,
      installMode: 'git',
      updatedVersion: updated.currentVersion,
      updatedSha: updated.currentSha,
    };
  }

  async _extractZip(zipPath, extractDir) {
    fs.mkdirSync(extractDir, { recursive: true });
    if (this.platform === 'win32') {
      await this._runExec(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          'Expand-Archive -LiteralPath $env:AG_UPD_ZIP -DestinationPath $env:AG_UPD_DEST -Force',
        ],
        {
          timeout: 60000,
          env: {
            ...this.env,
            AG_UPD_ZIP: zipPath,
            AG_UPD_DEST: extractDir,
          },
        }
      );
      return;
    }

    try {
      await this._runExec('unzip', ['-oq', zipPath, '-d', extractDir], { timeout: 60000 });
    } catch (err) {
      if (err?.code === 'ENOENT') {
        await this._runExec('tar', ['-xf', zipPath, '-C', extractDir], { timeout: 60000 });
        return;
      }
      throw err;
    }
  }

  async _applyViaZip() {
    const encodedBranch = encodeURIComponent(this.branch);
    const zipUrl = `https://github.com/${this.repoSlug}/archive/refs/heads/${encodedBranch}.zip`;
    const tmpRoot = path.join(this.dataDir, '.tmp-update');
    const runDir = path.join(tmpRoot, `run-${process.pid}-${this._now()}`);
    const zipPath = path.join(runDir, 'update.zip');
    const extractDir = path.join(runDir, 'extracted');

    fs.mkdirSync(runDir, { recursive: true });

    try {
      this._updateStatus({ state: 'downloading', progress: 15, error: null });

      const res = await this._fetchImpl(zipUrl, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(this.downloadTimeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} downloading update archive`);
      }

      const rawBuf = Buffer.from(await res.arrayBuffer());
      if (rawBuf.length < 4 || rawBuf[0] !== 0x50 || rawBuf[1] !== 0x4b) {
        throw new Error('Downloaded update archive is empty or not a valid ZIP file');
      }
      fs.writeFileSync(zipPath, rawBuf);
      this._updateStatus({ progress: 45 });

      this._updateStatus({ state: 'applying', progress: 55 });
      await this._extractZip(zipPath, extractDir);

      const topEntries = fs.readdirSync(extractDir, { withFileTypes: true });
      const topDirs = topEntries.filter((e) => e.isDirectory());
      const sourceRoot =
        topEntries.length === 1 && topDirs.length === 1
          ? path.join(extractDir, topDirs[0].name)
          : extractDir;

      if (!fs.existsSync(path.join(sourceRoot, 'package.json'))) {
        throw new Error('Extracted update archive is missing package.json');
      }

      copyTreeSafely(sourceRoot, this.repoRoot, {
        skipTopLevel: PRESERVED_TOP_LEVEL_ENTRIES,
        skipDirPath: this.dataDir,
      });
      this._updateStatus({ progress: 80 });

      let targetSha = normalizeSha(this._status.latestSha);
      if (!targetSha) {
        try {
          const commitUrl = `https://api.github.com/repos/${this.repoSlug}/commits/${encodedBranch}`;
          const commitRes = await this._fetchJson(commitUrl, {
            accept: 'application/vnd.github+json',
          });
          targetSha = normalizeSha(commitRes?.data?.sha);
        } catch {
          // Non-fatal if commit lookup fails during direct ZIP apply
        }
      }

      if (targetSha) {
        fs.mkdirSync(this.dataDir, { recursive: true });
        atomicWriteFile(path.join(this.dataDir, 'installed-commit.txt'), `${targetSha}\n`);
      }

      const updatedVersion = readPackageVersionSync(this.repoRoot);
      const updatedSha = targetSha || readInstalledCommitFileSync(this.dataDir);
      return {
        ok: true,
        installMode: 'zip',
        updatedVersion,
        updatedSha,
      };
    } finally {
      try {
        fs.rmSync(runDir, { recursive: true, force: true });
        if (fs.existsSync(tmpRoot)) {
          const remaining = fs.readdirSync(tmpRoot);
          if (remaining.length === 0) {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
          }
        }
      } catch {
        // Non-fatal cleanup error
      }
    }
  }

  async _rebuildNativeBinaryBestEffort() {
    if (this.platform !== 'win32') return { rebuilt: false, skipped: true };

    if (this._buildBinaryImpl) {
      try {
        await this._buildBinaryImpl({
          dataDir: this.dataDir,
          repoRoot: this.repoRoot,
          platform: this.platform,
        });
        return { rebuilt: true };
      } catch {
        return { rebuilt: false };
      }
    }

    // Only auto-invoke real csc.exe build when updating the active workspace itself
    if (this.repoRoot.toLowerCase() !== path.resolve(DEFAULT_REPO_ROOT).toLowerCase()) {
      return { rebuilt: false, skipped: true };
    }

    try {
      const nativeAppPath = path.join(this.repoRoot, 'src', 'desktop', 'native-app.mjs');
      let buildFn = buildNativeStudioBinary;
      if (fs.existsSync(nativeAppPath)) {
        try {
          const freshMod = await import(`${pathToFileURL(nativeAppPath).href}?update=${this._now()}`);
          if (typeof freshMod?.buildNativeStudioBinary === 'function') {
            buildFn = freshMod.buildNativeStudioBinary;
          }
        } catch {
          buildFn = buildNativeStudioBinary;
        }
      }
      buildFn({ dataDir: this.dataDir, platform: this.platform });
      return { rebuilt: true };
    } catch {
      // Non-fatal if csc.exe is unavailable or exe is locked in use
      return { rebuilt: false };
    }
  }

  _spawnRestartHelper({ restartDaemon, restartAntigravity }) {
    const antigravityExe = restartAntigravity
      ? resolveAntigravityExecutable({ platform: this.platform, env: this.env })
      : null;

    const stamp = `${process.pid}-${this._now()}`;
    if (this.platform === 'win32') {
      const scriptPath = path.join(os.tmpdir(), `antigravity-enhanced-restart-${stamp}.ps1`);
      const scriptBody = buildWindowsRestartScript({
        repoRoot: this.repoRoot,
        nodeExe: process.execPath,
        oldDaemonPid: process.pid,
        restartDaemon,
        restartAntigravity,
        antigravityExe,
        delayMs: this.restartDelayMs,
        env: this.env,
      });
      // UTF-8 BOM ensures Windows PowerShell 5.1 reads Unicode paths properly
      fs.writeFileSync(scriptPath, `\uFEFF${scriptBody}`, 'utf8');
      const child = this._spawnImpl(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
        ],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          cwd: this.repoRoot,
        }
      );
      child?.unref?.();
      return { scriptPath, pid: child?.pid ?? null };
    }

    const scriptPath = path.join(os.tmpdir(), `antigravity-enhanced-restart-${stamp}.sh`);
    const scriptBody = buildUnixRestartScript({
      repoRoot: this.repoRoot,
      nodeExe: process.execPath,
      oldDaemonPid: process.pid,
      restartDaemon,
      restartAntigravity,
      antigravityExe,
      delayMs: this.restartDelayMs,
    });
    fs.writeFileSync(scriptPath, scriptBody, { encoding: 'utf8', mode: 0o700 });
    const child = this._spawnImpl('/bin/sh', [scriptPath], {
      detached: true,
      stdio: 'ignore',
      cwd: this.repoRoot,
    });
    child?.unref?.();
    return { scriptPath, pid: child?.pid ?? null };
  }

  async applyUpdate({
    restartAntigravity = true,
    restartDaemon = true,
    dryRun = false,
    force = false,
  } = {}) {
    if (this._applyInFlight && !dryRun) {
      return this._applyInFlight;
    }

    const installMode = this.detectInstallMode();
    if (dryRun) {
      let dirtyFiles = [];
      let cleanWorktree = true;
      if (installMode === 'git') {
        try {
          dirtyFiles = await this._getDirtyTrackedFiles();
          cleanWorktree = dirtyFiles.length === 0;
        } catch {
          cleanWorktree = true;
        }
      }
      this._updateStatus({ installMode }, { emit: false });
      return {
        ok: true,
        dryRun: true,
        installMode,
        cleanWorktree,
        dirtyFiles,
        wouldRestart: Boolean(restartDaemon || restartAntigravity),
        preservedEntries: Array.from(PRESERVED_TOP_LEVEL_ENTRIES),
        status: this.getStatus(),
      };
    }

    const task = (async () => {
      const restarting = Boolean(restartDaemon || restartAntigravity);

      // Fast path: background auto-update already applied the files on disk,
      // user now clicked Restart to apply cleanly without re-downloading.
      if (
        this._status.restartRequired &&
        !this._status.updateAvailable &&
        !force &&
        restarting
      ) {
        const local = await this._readLocalState();
        this._updateStatus({
          installMode: local.installMode,
          currentVersion: local.currentVersion,
          currentSha: local.currentSha,
          state: 'restarting',
          progress: 100,
          restartRequired: true,
          error: null,
        });
        this._spawnRestartHelper({ restartDaemon, restartAntigravity });
        return {
          ok: true,
          alreadyApplied: true,
          updatedVersion: local.currentVersion,
          updatedSha: local.currentSha,
          restarting: true,
          status: this.getStatus(),
        };
      }

      try {
        let applyResult = null;
        if (installMode === 'git') {
          try {
            applyResult = await this._applyViaGit({ force });
          } catch (err) {
            if (err?.code === 'ENOENT') {
              // Fallback to ZIP if .git folder exists but git executable is unavailable
              applyResult = await this._applyViaZip();
            } else {
              throw err;
            }
          }
        } else {
          applyResult = await this._applyViaZip();
        }

        if (!applyResult || !applyResult.ok) {
          return applyResult;
        }

        this._updateStatus({ progress: 90 });
        await this._rebuildNativeBinaryBestEffort();

        const updatedVersion = applyResult.updatedVersion ?? readPackageVersionSync(this.repoRoot);
        const updatedSha = applyResult.updatedSha ?? this._status.currentSha;

        this._updateStatus({
          installMode: applyResult.installMode || installMode,
          currentVersion: updatedVersion,
          currentSha: updatedSha,
          latestVersion: this._status.latestVersion || updatedVersion,
          latestSha: this._status.latestSha || updatedSha,
          updateAvailable: false,
          restartRequired: true,
          state: restarting ? 'restarting' : 'up-to-date',
          progress: 100,
          error: null,
        });

        if (restarting) {
          this._spawnRestartHelper({ restartDaemon, restartAntigravity });
        }

        return {
          ok: true,
          updatedVersion,
          updatedSha,
          restarting,
          status: this.getStatus(),
        };
      } catch (err) {
        const errorMsg = sanitizeErrorMessage(err);
        this._updateStatus({
          state: 'error',
          progress: 0,
          error: errorMsg,
        });
        return {
          ok: false,
          code: err?.code || 'APPLY_FAILED',
          error: errorMsg,
          installMode,
          status: this.getStatus(),
        };
      }
    })();

    this._applyInFlight = task;
    try {
      return await task;
    } finally {
      if (this._applyInFlight === task) {
        this._applyInFlight = null;
      }
    }
  }

  startPeriodicChecks() {
    if (this._periodicActive) return;
    this._stopped = false;
    this._periodicActive = true;

    this._initialTimer = setTimeout(() => {
      this._initialTimer = null;
      if (this._stopped) return;
      this.checkForUpdates({ force: false }).catch(() => {});
    }, this.initialCheckDelayMs);
    this._initialTimer.unref?.();

    this._intervalTimer = setInterval(() => {
      if (this._stopped) return;
      this.checkForUpdates({ force: false }).catch(() => {});
    }, this.checkIntervalMs);
    this._intervalTimer.unref?.();
  }

  stop() {
    this._stopped = true;
    this._periodicActive = false;
    if (this._initialTimer) {
      clearTimeout(this._initialTimer);
      this._initialTimer = null;
    }
    if (this._intervalTimer) {
      clearInterval(this._intervalTimer);
      this._intervalTimer = null;
    }
    if (this._autoApplyTimer) {
      clearTimeout(this._autoApplyTimer);
      this._autoApplyTimer = null;
    }
  }
}
