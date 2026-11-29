import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractSteamLibraryPaths } from './vdf-parser.mjs';

export const WALLPAPER_ENGINE_APP_ID = '431960';

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp']);

export const WINDOWS_STEAM_DRIVE_SUBPATHS = Object.freeze([
  'Steam',
  'SteamLibrary',
  path.win32.join('Program Files (x86)', 'Steam'),
  path.win32.join('Program Files', 'Steam'),
  path.win32.join('Games', 'Steam'),
  path.win32.join('Games', 'SteamLibrary'),
]);

export const WINDOWS_STANDALONE_WE_SUBPATHS = Object.freeze([
  'Wallpaper Engine',
  'wallpaper_engine',
  path.win32.join('Games', 'Wallpaper Engine'),
  path.win32.join('Games', 'wallpaper_engine'),
  path.win32.join('Program Files', 'wallpaper_engine'),
  path.win32.join('Program Files (x86)', 'wallpaper_engine'),
  path.win32.join('Program Files', 'Wallpaper Engine'),
  path.win32.join('Program Files (x86)', 'Wallpaper Engine'),
]);

const DEFAULT_WINDOWS_PROBE_TIMEOUT_MS = 1500;
const DEFAULT_WINDOWS_PROBE_TTL_MS = 30_000;

let cachedWindowsProbe = null;
let cachedWindowsProbeTs = 0;

/**
 * Clears any in-memory Windows host probe cache (used for on-demand refresh and tests).
 */
export function clearDiscoveryCache() {
  cachedWindowsProbe = null;
  cachedWindowsProbeTs = 0;
}

/**
 * Verifies that targetPath resolves inside parentDir (anti-path-traversal).
 */
export function isPathInside(parentDir, targetPath) {
  const parentResolved = path.resolve(parentDir);
  const childResolved = path.resolve(targetPath);
  const rel = path.relative(parentResolved, childResolved);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isWindowsStylePath(rawPath) {
  return /^[A-Za-z]:[\\/]/.test(rawPath) || /^\\\\[^\\]+[\\/][^\\]+/.test(rawPath);
}

/**
 * Normalizes a filesystem path string cleanly for display and cross-platform consistency.
 */
export function normalizeDiscoveryPath(rawPath, platform = process.platform) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let cleaned = rawPath.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleaned) return '';

  const useWin = platform === 'win32' || isWindowsStylePath(cleaned);
  if (useWin) {
    cleaned = cleaned.replace(/\//g, '\\');
    let normalized = path.win32.normalize(cleaned);
    if (/^[a-z]:/.test(normalized)) {
      normalized = normalized[0].toUpperCase() + normalized.slice(1);
    }
    if (normalized.length > 3 && normalized.endsWith('\\')) {
      normalized = normalized.replace(/\\+$/, '');
    }
    return normalized;
  }

  let normalized = path.posix.normalize(cleaned);
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.replace(/\/+$/, '');
  }
  return normalized;
}

/**
 * Computes a deduplication key for a path (case-insensitive on Windows).
 */
export function normalizePathKey(rawPath, platform = process.platform) {
  const normalized = normalizeDiscoveryPath(rawPath, platform);
  if (!normalized) return '';
  const useWin = platform === 'win32' || isWindowsStylePath(normalized);
  return useWin ? normalized.toLowerCase() : normalized;
}

/**
 * Infers a Steam library root if a path lives under steamapps/common/wallpaper_engine
 * or steamapps/workshop/content/431960.
 */
export function inferSteamRootFromPath(rawPath, platform = process.platform) {
  const normalized = normalizeDiscoveryPath(rawPath, platform);
  if (!normalized) return '';

  const commonMatch = normalized.match(/^(.*)[\\/]steamapps[\\/]common[\\/]wallpaper_engine(?:[\\/].*)?$/i);
  if (commonMatch && commonMatch[1]) {
    return normalizeDiscoveryPath(commonMatch[1], platform);
  }

  const workshopMatch = normalized.match(
    new RegExp(`^(.*)[\\\\/]steamapps[\\\\/]workshop[\\\\/]content[\\\\/]${WALLPAPER_ENGINE_APP_ID}(?:[\\\\/].*)?$`, 'i')
  );
  if (workshopMatch && workshopMatch[1]) {
    return normalizeDiscoveryPath(workshopMatch[1], platform);
  }

  return '';
}

/**
 * Checks whether dirPath looks like a Wallpaper Engine installation directory
 * (Steam or standalone/portable).
 */
export function isWallpaperEngineInstallDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return false;

    for (const fileMarker of ['wallpaper64.exe', 'wallpaper32.exe', 'config.json']) {
      const candidate = path.join(resolved, fileMarker);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return true;
      }
    }

    for (const dirMarker of [path.join('projects', 'defaultprojects'), path.join('projects', 'myprojects')]) {
      const candidate = path.join(resolved, dirMarker);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function isWorkshop431960Dir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const base = path.basename(dirPath.replace(/[\\/]+$/, ''));
  return base === WALLPAPER_ENGINE_APP_ID;
}

function extractCleanRegistryPath(rawVal) {
  if (!rawVal || typeof rawVal !== 'string') return { path: '', isExe: false, exeName: '' };
  let val = rawVal.trim();
  if (!val) return { path: '', isExe: false, exeName: '' };

  // Reject URLs and URI schemes
  if (/^(?:https?|steam|file):\/\//i.test(val)) {
    return { path: '', isExe: false, exeName: '' };
  }

  // Handle quoted command lines like: "C:\Path With Spaces\wallpaper64.exe" -silent
  const quotedLead = val.match(/^"([^"]+)"/);
  if (quotedLead) {
    val = quotedLead[1].trim();
  } else {
    // Strip trailing icon index like ",0" or ",-1"
    val = val.replace(/,\s*-?\d+\s*$/, '').trim();
    // Strip trailing arguments after .exe
    const exeArgs = val.match(/^(.+?\.exe)(?:\s+.*)?$/i);
    if (exeArgs) {
      val = exeArgs[1].trim();
    }
  }

  val = val.replace(/^["']+|["']+$/g, '').trim();
  if (!val) return { path: '', isExe: false, exeName: '' };

  // Must look like an absolute Windows drive path, UNC path, or POSIX path
  if (!isWindowsStylePath(val) && !val.startsWith('/')) {
    return { path: '', isExe: false, exeName: '' };
  }

  const useWin = isWindowsStylePath(val);
  const pathMod = useWin ? path.win32 : path.posix;
  const normalized = normalizeDiscoveryPath(val, useWin ? 'win32' : 'posix');
  const lower = normalized.toLowerCase();

  if (/\.(?:exe|json|vdf|ico|bat|cmd)$/i.test(lower)) {
    const exeName = pathMod.basename(normalized).toLowerCase();
    const dir = normalizeDiscoveryPath(pathMod.dirname(normalized), useWin ? 'win32' : 'posix');
    return {
      path: dir,
      isExe: lower.endsWith('.exe'),
      exeName,
    };
  }

  return { path: normalized, isExe: false, exeName: '' };
}

function classifyRegistrySection(rawSection) {
  const s = String(rawSection || '').trim().toUpperCase().replace(/\//g, '\\');
  if (!s) return '';
  if (s === 'HKCU_STEAM' || s.endsWith('\\SOFTWARE\\VALVE\\STEAM') && s.includes('CURRENT_USER')) return 'HKCU_STEAM';
  if (s === 'HKLM_STEAM32' || s.includes('\\WOW6432NODE\\VALVE\\STEAM')) return 'HKLM_STEAM32';
  if (s === 'HKLM_STEAM64' || (s.endsWith('\\SOFTWARE\\VALVE\\STEAM') && s.includes('LOCAL_MACHINE'))) return 'HKLM_STEAM64';
  if (s === 'UNINSTALL_431960' || s.includes('\\UNINSTALL\\STEAM APP 431960')) return 'UNINSTALL_431960';
  if (s === 'HKCU_WE' || s.includes('\\SOFTWARE\\WALLPAPERENGINE')) return 'HKCU_WE';
  return '';
}

/**
 * Pure parser for Windows Registry + Running Process probe output.
 * Supports:
 * - Compact TSV lines from our single PowerShell probe (`REG\t<section>\t<name>\t<value>` & `PROC\t<name>\t<exePath>`)
 * - Standard `reg.exe query` output blocks
 * - Structured JSON probe output (`{ registry, processes }`)
 */
export function parseWindowsProbeOutput(rawText) {
  const steamMap = new Map();
  const weMap = new Map();
  const procMap = new Map();
  const registryHits = [];

  const addPath = (map, candidate) => {
    if (!candidate || typeof candidate !== 'string') return;
    const plat = isWindowsStylePath(candidate) ? 'win32' : 'posix';
    const norm = normalizeDiscoveryPath(candidate, plat);
    if (!norm) return;
    const key = normalizePathKey(norm, plat);
    if (!key) return;
    if (!map.has(key)) {
      map.set(key, norm);
    } else if (plat === 'win32') {
      // Prefer mixed/proper casing over all-lowercase HKCU SteamPath when keys match
      const existing = map.get(key);
      const existingTail = existing.slice(2);
      const normTail = norm.slice(2);
      if (existingTail === existingTail.toLowerCase() && normTail !== normTail.toLowerCase()) {
        map.set(key, norm);
      }
    }
  };

  const handleRegistryEntry = (section, rawName, rawValue) => {
    const sec = classifyRegistrySection(section);
    if (!sec) return;
    const name = String(rawName || '').trim();
    const nameLower = name.toLowerCase();
    const valStr = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (!valStr) return;

    if (sec === 'HKCU_STEAM') {
      if (nameLower === 'steampath' || nameLower === 'steamexe') {
        const extracted = extractCleanRegistryPath(valStr);
        if (extracted.path) {
          addPath(steamMap, extracted.path);
          registryHits.push({ key: sec, name, value: extracted.path, kind: 'steam' });
        }
      }
      return;
    }

    if (sec === 'HKLM_STEAM32' || sec === 'HKLM_STEAM64') {
      if (nameLower === 'installpath') {
        const extracted = extractCleanRegistryPath(valStr);
        if (extracted.path) {
          addPath(steamMap, extracted.path);
          registryHits.push({ key: sec, name, value: extracted.path, kind: 'steam' });
        }
      }
      return;
    }

    if (sec === 'UNINSTALL_431960') {
      if (nameLower === 'installlocation') {
        const extracted = extractCleanRegistryPath(valStr);
        if (extracted.path) {
          const plat = isWindowsStylePath(extracted.path) ? 'win32' : 'posix';
          addPath(weMap, extracted.path);
          registryHits.push({ key: sec, name, value: extracted.path, kind: 'wallpaper_engine' });
          const inferred = inferSteamRootFromPath(extracted.path, plat);
          if (inferred) addPath(steamMap, inferred);
        }
      } else if (nameLower === 'displayicon') {
        const extracted = extractCleanRegistryPath(valStr);
        if (extracted.path) {
          const plat = isWindowsStylePath(extracted.path) ? 'win32' : 'posix';
          const steamGamesMatch = extracted.path.match(/^(.*)[\\/]steam[\\/]games$/i);
          if (extracted.exeName === 'steam.exe') {
            addPath(steamMap, extracted.path);
            registryHits.push({ key: sec, name, value: extracted.path, kind: 'steam' });
          } else if (steamGamesMatch && steamGamesMatch[1]) {
            const steamRoot = normalizeDiscoveryPath(steamGamesMatch[1], plat);
            addPath(steamMap, steamRoot);
            registryHits.push({ key: sec, name, value: steamRoot, kind: 'steam' });
          } else if (extracted.isExe) {
            addPath(weMap, extracted.path);
            registryHits.push({ key: sec, name, value: extracted.path, kind: 'wallpaper_engine' });
            const inferred = inferSteamRootFromPath(extracted.path, plat);
            if (inferred) addPath(steamMap, inferred);
          }
        }
      } else if (nameLower === 'uninstallstring') {
        const extracted = extractCleanRegistryPath(valStr);
        if (extracted.path && extracted.exeName === 'steam.exe') {
          addPath(steamMap, extracted.path);
          registryHits.push({ key: sec, name, value: extracted.path, kind: 'steam' });
        }
      }
      return;
    }

    if (sec === 'HKCU_WE') {
      const extracted = extractCleanRegistryPath(valStr);
      if (extracted.path) {
        const plat = isWindowsStylePath(extracted.path) ? 'win32' : 'posix';
        addPath(weMap, extracted.path);
        registryHits.push({ key: sec, name, value: extracted.path, kind: 'wallpaper_engine' });
        const inferred = inferSteamRootFromPath(extracted.path, plat);
        if (inferred) addPath(steamMap, inferred);
      }
    }
  };

  const handleProcessPath = (rawExePath) => {
    if (!rawExePath || typeof rawExePath !== 'string') return;
    const plat = isWindowsStylePath(rawExePath) ? 'win32' : 'posix';
    const normExe = normalizeDiscoveryPath(rawExePath, plat);
    if (!normExe) return;
    const procKey = normalizePathKey(normExe, plat);
    if (procKey && !procMap.has(procKey)) {
      procMap.set(procKey, normExe);
    }
    const extracted = extractCleanRegistryPath(normExe);
    if (extracted.path) {
      addPath(weMap, extracted.path);
      const inferred = inferSteamRootFromPath(extracted.path, plat);
      if (inferred) addPath(steamMap, inferred);
    }
  };

  if (rawText && typeof rawText === 'object') {
    if (Array.isArray(rawText.steamRoots)) {
      for (const p of rawText.steamRoots) addPath(steamMap, p);
    }
    if (Array.isArray(rawText.wallpaperEngineDirs)) {
      for (const p of rawText.wallpaperEngineDirs) {
        addPath(weMap, p);
        const plat = isWindowsStylePath(String(p || '')) ? 'win32' : 'posix';
        const inferred = inferSteamRootFromPath(p, plat);
        if (inferred) addPath(steamMap, inferred);
      }
    }
    if (Array.isArray(rawText.runningProcesses)) {
      for (const p of rawText.runningProcesses) handleProcessPath(p);
    }
    if (Array.isArray(rawText.processes)) {
      for (const p of rawText.processes) handleProcessPath(p);
    }
    if (rawText.registry && typeof rawText.registry === 'object') {
      for (const [sec, values] of Object.entries(rawText.registry)) {
        if (values && typeof values === 'object') {
          for (const [k, v] of Object.entries(values)) {
            handleRegistryEntry(sec, k, v);
          }
        }
      }
    }
    return {
      steamRoots: [...steamMap.values()],
      wallpaperEngineDirs: [...weMap.values()],
      runningProcesses: [...procMap.values()],
      registryHits,
    };
  }

  const text = String(rawText || '').trim();
  if (!text) {
    return {
      steamRoots: [],
      wallpaperEngineDirs: [],
      runningProcesses: [],
      registryHits: [],
    };
  }

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      return parseWindowsProbeOutput(parsed);
    } catch {
      // Fall through to line-based parser
    }
  }

  let currentSection = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;

    // 1. Compact TSV from PowerShell probe
    if (line.startsWith('REG\t')) {
      const parts = line.split('\t');
      if (parts.length >= 4) {
        handleRegistryEntry(parts[1], parts[2], parts.slice(3).join('\t'));
      }
      continue;
    }
    if (line.startsWith('PROC\t')) {
      const parts = line.split('\t');
      if (parts.length >= 3) {
        handleProcessPath(parts.slice(2).join('\t'));
      }
      continue;
    }

    // 2. Section headers from `reg.exe query` or custom markers
    const trimmed = line.trim();
    const markerMatch = trimmed.match(/^===([A-Z0-9_]+)===$/);
    if (markerMatch) {
      currentSection = markerMatch[1];
      continue;
    }
    if (/^HKEY_/i.test(trimmed)) {
      currentSection = trimmed;
      continue;
    }

    // 3. Value rows from `reg.exe query`:  "    SteamPath    REG_SZ    C:/Steam"
    const regRow = line.match(/^\s+(.+?)\s+REG_(?:SZ|EXPAND_SZ)\s+(.+)$/i);
    if (regRow && currentSection) {
      handleRegistryEntry(currentSection, regRow[1], regRow[2]);
    }
  }

  return {
    steamRoots: [...steamMap.values()],
    wallpaperEngineDirs: [...weMap.values()],
    runningProcesses: [...procMap.values()],
    registryHits,
  };
}

const WINDOWS_PROBE_PS_SCRIPT = [
  '$ProgressPreference = "SilentlyContinue"',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$o = New-Object System.Text.StringBuilder',
  '$tab = [char]9',
  '$rk = @(',
  "  @('HKCU_STEAM','CurrentUser','Software\\Valve\\Steam',$false),",
  "  @('HKLM_STEAM32','LocalMachine','SOFTWARE\\WOW6432Node\\Valve\\Steam',$false),",
  "  @('HKLM_STEAM64','LocalMachine','SOFTWARE\\Valve\\Steam',$false),",
  "  @('UNINSTALL_431960','LocalMachine','SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 431960',$false),",
  "  @('UNINSTALL_431960','LocalMachine','SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 431960',$false),",
  "  @('HKCU_WE','CurrentUser','Software\\WallpaperEngine',$true)",
  ')',
  'foreach ($e in $rk) {',
  "  $hive = if ($e[1] -eq 'CurrentUser') { [Microsoft.Win32.Registry]::CurrentUser } else { [Microsoft.Win32.Registry]::LocalMachine }",
  '  try {',
  '    $k = $hive.OpenSubKey($e[2])',
  '    if ($k) {',
  '      foreach ($n in $k.GetValueNames()) {',
  '        $v = $k.GetValue($n)',
  '        if ($v -is [string] -and $v.Trim()) { [void]$o.AppendLine("REG" + $tab + $e[0] + $tab + $n + $tab + $v) }',
  '      }',
  '      if ($e[3]) {',
  '        foreach ($sn in $k.GetSubKeyNames()) {',
  '          $sk = $k.OpenSubKey($sn)',
  '          if ($sk) {',
  '            foreach ($n in $sk.GetValueNames()) {',
  '              $v = $sk.GetValue($n)',
  '              if ($v -is [string] -and $v.Trim()) { [void]$o.AppendLine("REG" + $tab + $e[0] + $tab + ($sn + "/" + $n) + $tab + $v) }',
  '            }',
  '            $sk.Close()',
  '          }',
  '        }',
  '      }',
  '      $k.Close()',
  '    }',
  '  } catch {}',
  '}',
  "foreach ($pn in @('wallpaper64','wallpaper32')) {",
  '  try {',
  '    foreach ($p in [System.Diagnostics.Process]::GetProcessesByName($pn)) {',
  '      try {',
  '        $fp = $p.MainModule.FileName',
  '        if ($fp) { [void]$o.AppendLine("PROC" + $tab + $pn + $tab + $fp) }',
  '      } catch {} finally { $p.Dispose() }',
  '    }',
  '  } catch {}',
  '}',
  '[Console]::Out.Write($o.ToString())',
].join('\n');

const WINDOWS_PROBE_PS_ENCODED = Buffer.from(WINDOWS_PROBE_PS_SCRIPT, 'utf16le').toString('base64');

const WINDOWS_REG_FALLBACK_CMD = [
  'echo ===HKCU_STEAM===',
  'reg query "HKCU\\Software\\Valve\\Steam" 2>nul',
  'echo ===HKLM_STEAM32===',
  'reg query "HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam" 2>nul',
  'echo ===HKLM_STEAM64===',
  'reg query "HKLM\\SOFTWARE\\Valve\\Steam" 2>nul',
  'echo ===UNINSTALL_431960===',
  'reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 431960" 2>nul',
  'reg query "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 431960" 2>nul',
  'echo ===HKCU_WE===',
  'reg query "HKCU\\Software\\WallpaperEngine" /s 2>nul',
  'exit /b 0',
].join(' & ');

/**
 * Runs a single guarded Windows probe (Registry + running wallpaper32/wallpaper64 processes).
 * Gracefully skipped on non-Windows platforms, cached in memory for fast repeat scans,
 * and completely mockable via `windowsProbe` or `execImpl` for unit tests.
 */
export function probeWindowsWallpaperEngineHost(options = {}) {
  const {
    platform = process.platform,
    forceRefresh = false,
    cacheTtlMs = DEFAULT_WINDOWS_PROBE_TTL_MS,
    timeoutMs = DEFAULT_WINDOWS_PROBE_TIMEOUT_MS,
    windowsProbe = null,
    execImpl = null,
  } = options;

  if (windowsProbe === false) {
    return {
      steamRoots: [],
      wallpaperEngineDirs: [],
      runningProcesses: [],
      registryHits: [],
      cached: false,
      probeSource: 'disabled',
    };
  }

  if (typeof windowsProbe === 'function') {
    try {
      const raw = windowsProbe();
      return { ...parseWindowsProbeOutput(raw), cached: false, probeSource: 'mock' };
    } catch {
      return {
        steamRoots: [],
        wallpaperEngineDirs: [],
        runningProcesses: [],
        registryHits: [],
        cached: false,
        probeSource: 'mock-error',
      };
    }
  }

  if (windowsProbe && typeof windowsProbe === 'object') {
    return { ...parseWindowsProbeOutput(windowsProbe), cached: false, probeSource: 'mock' };
  }

  if (platform !== 'win32' && typeof execImpl !== 'function') {
    return {
      steamRoots: [],
      wallpaperEngineDirs: [],
      runningProcesses: [],
      registryHits: [],
      cached: false,
      probeSource: 'non-windows',
    };
  }

  const useCache = typeof execImpl !== 'function' && cacheTtlMs > 0;
  const now = Date.now();
  if (useCache && !forceRefresh && cachedWindowsProbe && now - cachedWindowsProbeTs < cacheTtlMs) {
    return {
      steamRoots: [...cachedWindowsProbe.steamRoots],
      wallpaperEngineDirs: [...cachedWindowsProbe.wallpaperEngineDirs],
      runningProcesses: [...cachedWindowsProbe.runningProcesses],
      registryHits: [...cachedWindowsProbe.registryHits],
      cached: true,
      probeSource: cachedWindowsProbe.probeSource,
    };
  }

  const runner = typeof execImpl === 'function' ? execImpl : execFileSync;
  let parsed = null;
  let probeSource = 'unavailable';

  // Primary: 1 single fast PowerShell .NET probe (reads all 5 registry locations + running WE process path)
  try {
    const out = runner(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', WINDOWS_PROBE_PS_ENCODED],
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 512 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );
    parsed = parseWindowsProbeOutput(out);
    probeSource = 'powershell';
  } catch {
    // Fallback: single cmd.exe batch running `reg query` (graceful when PowerShell is unavailable/blocked)
    try {
      const out = runner('cmd.exe', ['/d', '/s', '/c', `"${WINDOWS_REG_FALLBACK_CMD}"`], {
        encoding: 'utf8',
        timeout: Math.min(timeoutMs, 1500),
        windowsHide: true,
        windowsVerbatimArguments: true,
        maxBuffer: 512 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      parsed = parseWindowsProbeOutput(out);
      probeSource = 'reg';
    } catch {
      parsed = {
        steamRoots: [],
        wallpaperEngineDirs: [],
        runningProcesses: [],
        registryHits: [],
      };
      probeSource = 'unavailable';
    }
  }

  const result = {
    ...parsed,
    cached: false,
    probeSource,
  };

  if (useCache) {
    cachedWindowsProbe = {
      steamRoots: [...result.steamRoots],
      wallpaperEngineDirs: [...result.wallpaperEngineDirs],
      runningProcesses: [...result.runningProcesses],
      registryHits: [...result.registryHits],
      probeSource: result.probeSource,
    };
    cachedWindowsProbeTs = now;
  }

  return result;
}

/**
 * Probes mounted Windows logical drive letters C:\ through Z:\ via fast existsSync checks.
 */
export function getMountedWindowsDrives(options = {}) {
  const { existsSync = fs.existsSync, driveLetters = null } = options;
  const drives = [];
  const letters = Array.isArray(driveLetters)
    ? driveLetters
    : Array.from({ length: 24 }, (_, idx) => String.fromCharCode(67 + idx)); // C..Z

  for (const rawLetter of letters) {
    const letter = String(rawLetter || '').trim().replace(/[:\\/]+$/, '').toUpperCase();
    if (!/^[A-Z]$/.test(letter)) continue;
    const driveRoot = `${letter}:\\`;
    try {
      if (existsSync(driveRoot)) {
        drives.push(driveRoot);
      }
    } catch {
      // Ignore unmounted/inaccessible drives
    }
  }
  return drives;
}

/**
 * Pure helper generating candidate Steam & Standalone Wallpaper Engine paths across drives/roots.
 */
export function buildMultiDriveCandidates(drives = [], platform = process.platform) {
  const steamCandidates = [];
  const standaloneWeCandidates = [];

  for (const drive of drives) {
    if (!drive || typeof drive !== 'string') continue;
    const useWin = platform === 'win32' || isWindowsStylePath(drive);
    const joinFn = useWin ? path.win32.join : path.join;

    for (const sub of WINDOWS_STEAM_DRIVE_SUBPATHS) {
      const normalizedSub = useWin ? sub : sub.replace(/\\/g, '/');
      steamCandidates.push(joinFn(drive, normalizedSub));
    }
    for (const sub of WINDOWS_STANDALONE_WE_SUBPATHS) {
      const normalizedSub = useWin ? sub : sub.replace(/\\/g, '/');
      standaloneWeCandidates.push(joinFn(drive, normalizedSub));
    }
  }

  return { steamCandidates, standaloneWeCandidates };
}

function getDefaultSteamCandidates(platform = process.platform, env = process.env) {
  const list = [];

  if (platform === 'win32') {
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = env.ProgramFiles || 'C:\\Program Files';
    list.push(path.win32.join(pf86, 'Steam'), path.win32.join(pf, 'Steam'));
  } else if (platform === 'darwin') {
    const home = env.HOME || os.homedir();
    list.push(path.join(home, 'Library', 'Application Support', 'Steam'));
  } else {
    const home = env.HOME || os.homedir();
    const xdgData = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    list.push(
      path.join(xdgData, 'Steam'),
      path.join(home, '.local', 'share', 'Steam'),
      path.join(home, '.steam', 'steam'),
      path.join(home, '.steam', 'root'),
      path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
      path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'steam'),
      path.join(home, 'snap', 'steam', 'common', '.local', 'share', 'Steam')
    );
  }
  return list;
}

/**
 * Discovers secondary mounted volume roots on macOS (/Volumes/*) and Linux (/mnt/*, /media/<user>/*, /run/media/<user>/*)
 * without deep recursive crawls (supports external drives & Steam Deck SD cards).
 */
export function getMountedUnixVolumes(platform = process.platform, env = process.env) {
  const roots = [];
  const parents = [];
  if (platform === 'darwin') {
    parents.push('/Volumes');
  } else if (platform === 'linux') {
    const user = env.USER || env.LOGNAME || '';
    parents.push('/mnt');
    if (user) {
      parents.push(`/run/media/${user}`, `/media/${user}`);
    }
    parents.push('/media');
  } else {
    return roots;
  }

  for (const parent of parents) {
    try {
      if (!fs.existsSync(parent)) continue;
      for (const ent of fs.readdirSync(parent, { withFileTypes: true })) {
        if (ent.isDirectory() && !ent.name.startsWith('.')) {
          roots.push(path.join(parent, ent.name));
        }
      }
    } catch {
      // Ignore inaccessible mount dirs
    }
  }
  return roots;
}

function getEnvDiscoveryCandidates(env = process.env) {
  const steamCandidates = [];
  const weCandidates = [];

  if (env.STEAM_PATH && typeof env.STEAM_PATH === 'string') {
    steamCandidates.push(env.STEAM_PATH);
  }
  for (const key of ['WALLPAPER_ENGINE_PATH', 'WALLPAPER_ENGINE_DIR']) {
    if (env[key] && typeof env[key] === 'string') {
      weCandidates.push(env[key]);
    }
  }

  return { steamCandidates, weCandidates };
}

function resolveExistingDir(candidate, platform = process.platform) {
  if (!candidate || typeof candidate !== 'string') return '';
  const trimmed = candidate.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!trimmed) return '';
  try {
    const resolved = path.resolve(trimmed);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return normalizeDiscoveryPath(resolved, platform);
    }
  } catch {
    // Ignore inaccessible paths
  }
  return '';
}

function extractDirFromConfigFileRef(fileRef, platform = process.platform) {
  if (!fileRef || typeof fileRef !== 'string') return '';
  const cleaned = fileRef.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleaned || /^(?:https?|steam):\/\//i.test(cleaned)) return '';
  const useWin = platform === 'win32' || isWindowsStylePath(cleaned);
  if (!useWin && !cleaned.startsWith('/')) return '';

  const pathMod = useWin ? path.win32 : path.posix;
  const normalized = normalizeDiscoveryPath(cleaned, useWin ? 'win32' : 'posix');
  if (/\.(?:json|mp4|webm|mov|m4v|mkv|html?|pkg|gif|png|jpe?g|webp|exe)$/i.test(normalized)) {
    return normalizeDiscoveryPath(pathMod.dirname(normalized), useWin ? 'win32' : 'posix');
  }
  return normalized;
}

/**
 * Pure parser for Wallpaper Engine's `config.json`.
 * Extracts active desktop wallpaper IDs/paths, `?installdirectory`, playlist/custom project dirs,
 * and any inferred Steam library roots referenced in wallpaper paths.
 */
export function parseWallpaperEngineConfig(parsed, platform = process.platform) {
  const activeIds = new Set();
  const activePaths = new Set();
  const installDirMap = new Map();
  const playlistPathMap = new Map();
  const projectDirMap = new Map();
  const inferredSteamMap = new Map();

  if (!parsed || typeof parsed !== 'object') {
    return {
      activeIds,
      activePaths,
      installDirectories: [],
      playlistPaths: [],
      projectDirs: [],
      inferredSteamRoots: [],
    };
  }

  const addUnique = (map, rawPath) => {
    const norm = normalizeDiscoveryPath(rawPath, platform);
    if (!norm) return;
    const key = normalizePathKey(norm, platform);
    if (key && !map.has(key)) map.set(key, norm);
  };

  const recordPathRefs = (rawRef, { isActive = false, isPlaylist = false } = {}) => {
    if (!rawRef || typeof rawRef !== 'string') return;
    const trimmed = rawRef.trim();
    if (!trimmed) return;

    if (isActive) {
      activePaths.add(path.normalize(trimmed).toLowerCase());
      const wsMatches = trimmed.matchAll(/431960[\\/]+(\d{5,15})/g);
      for (const m of wsMatches) activeIds.add(m[1]);
    }

    if (isPlaylist) {
      addUnique(playlistPathMap, trimmed);
    }

    const inferredSteam = inferSteamRootFromPath(trimmed, platform);
    if (inferredSteam) {
      addUnique(inferredSteamMap, inferredSteam);
    }

    const projDir = extractDirFromConfigFileRef(trimmed, platform);
    if (projDir) {
      addUnique(projectDirMap, projDir);
    }
  };

  // Top-level ?installdirectory
  if (typeof parsed['?installdirectory'] === 'string' && parsed['?installdirectory'].trim()) {
    const dir = normalizeDiscoveryPath(parsed['?installdirectory'], platform);
    if (dir) {
      addUnique(installDirMap, dir);
      const inferred = inferSteamRootFromPath(dir, platform);
      if (inferred) addUnique(inferredSteamMap, inferred);
    }
  }

  let foundSelectedWallpapers = false;
  const fallbackFiles = [];

  const walk = (node, context = {}) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (typeof item === 'string') {
          if (context.inPlaylistItems || context.inRecentFiles || context.inFolders) {
            recordPathRefs(item, { isPlaylist: Boolean(context.inPlaylistItems) });
          }
        } else if (item && typeof item === 'object') {
          walk(item, context);
        }
      }
      return;
    }

    for (const [key, val] of Object.entries(node)) {
      const keyLower = key.toLowerCase();

      if (keyLower === 'selectedwallpapers' && val && typeof val === 'object') {
        foundSelectedWallpapers = true;
        walk(val, { ...context, inSelectedWallpapers: true });
        continue;
      }

      if (keyLower === 'playlists' && val && typeof val === 'object') {
        walk(val, { ...context, inPlaylists: true });
        continue;
      }

      if (context.inPlaylists && keyLower === 'items' && Array.isArray(val)) {
        walk(val, { ...context, inPlaylistItems: true });
        continue;
      }

      if (keyLower === 'recentfiles' && Array.isArray(val)) {
        walk(val, { ...context, inRecentFiles: true });
        continue;
      }

      if (keyLower === 'folders' && val && typeof val === 'object') {
        walk(val, { ...context, inFolders: true });
        continue;
      }

      if (keyLower === 'wproperties' && val && typeof val === 'object' && !Array.isArray(val)) {
        for (const propPath of Object.keys(val)) {
          recordPathRefs(propPath);
        }
        continue;
      }

      if (context.inFolders && keyLower === 'items' && val && typeof val === 'object' && !Array.isArray(val)) {
        for (const folderItemPath of Object.keys(val)) {
          recordPathRefs(folderItemPath);
        }
        continue;
      }

      if (keyLower === 'file' && typeof val === 'string' && val.trim()) {
        if (context.inSelectedWallpapers) {
          recordPathRefs(val, { isActive: true });
        } else {
          fallbackFiles.push(val);
          recordPathRefs(val);
        }
        continue;
      }

      if (context.inFolders && (keyLower === 'path' || keyLower === 'dir' || keyLower === 'folder') && typeof val === 'string') {
        recordPathRefs(val);
        continue;
      }

      if (val && typeof val === 'object') {
        walk(val, context);
      }
    }
  };

  walk(parsed);

  // Backward-compatible fallback when a minimal/legacy config.json lacks `selectedwallpapers`
  if (!foundSelectedWallpapers) {
    for (const f of fallbackFiles) {
      recordPathRefs(f, { isActive: true });
    }
    const textDump = JSON.stringify(parsed);
    const idMatches = textDump.matchAll(/431960[\\/]+(\d{5,15})/g);
    for (const match of idMatches) {
      activeIds.add(match[1]);
    }
  }

  return {
    activeIds,
    activePaths,
    installDirectories: [...installDirMap.values()],
    playlistPaths: [...playlistPathMap.values()],
    projectDirs: [...projectDirMap.values()],
    inferredSteamRoots: [...inferredSteamMap.values()],
  };
}

/**
 * Reads and parses Wallpaper Engine's `config.json` (read-only) from an install directory.
 */
export function readWallpaperEngineConfig(weInstallDir, platform = process.platform) {
  const empty = {
    activeIds: new Set(),
    activePaths: new Set(),
    installDirectories: [],
    playlistPaths: [],
    projectDirs: [],
    inferredSteamRoots: [],
  };
  if (!weInstallDir || typeof weInstallDir !== 'string') return empty;

  const cfgPath = path.join(weInstallDir, 'config.json');
  try {
    if (!fs.existsSync(cfgPath)) return empty;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return parseWallpaperEngineConfig(parsed, platform);
  } catch {
    // Non-fatal: config.json format can vary across WE versions
    return empty;
  }
}

/**
 * Reads Wallpaper Engine's config.json (read-only) to find currently active desktop wallpaper IDs/paths
 * (as well as playlist/project paths and install directories).
 */
export function readActiveDesktopWallpaper(weInstallDir) {
  return readWallpaperEngineConfig(weInstallDir);
}

/**
 * Discovers Steam library roots, standalone Wallpaper Engine installations, Workshop 431960 folders,
 * and config-referenced project folders from customPaths, Windows Registry, running processes,
 * multi-drive scan, libraryfolders.vdf, and OS defaults.
 */
export function discoverSteamRoots(options = {}) {
  const {
    autoDiscover = true,
    customPaths = [],
    defaultRoots = null,
    platform = process.platform,
    env = process.env,
    forceRefresh = false,
    refresh = false,
    windowsProbe = null,
    drives = null,
    probeTimeoutMs = DEFAULT_WINDOWS_PROBE_TIMEOUT_MS,
  } = options;

  const shouldRefresh = Boolean(forceRefresh || refresh);
  const hasExplicitDefaultRoots = Array.isArray(defaultRoots);

  const steamMap = new Map();
  const weDirMap = new Map();
  const workshopMap = new Map();
  const configProjectMap = new Map();
  const extraCustomMap = new Map();
  const detectedRootsMap = new Map();

  const sourceSets = {
    custom: new Map(),
    env: new Map(),
    registry: new Map(),
    process: new Map(),
    vdf: new Map(),
    driveScan: new Map(),
    defaultPaths: new Map(),
    config: new Map(),
  };

  const recordSource = (bucket, resolvedPath) => {
    const key = normalizePathKey(resolvedPath, platform);
    if (!key) return;
    const map = sourceSets[bucket];
    if (map && !map.has(key)) {
      map.set(key, resolvedPath);
    }
  };

  const recordDetectedRoot = (resolvedPath, kind, sourceLabel) => {
    const key = `${kind}:${normalizePathKey(resolvedPath, platform)}`;
    const existing = detectedRootsMap.get(key);
    if (existing) {
      if (!existing.sources.includes(sourceLabel)) {
        existing.sources.push(sourceLabel);
      }
      return;
    }
    detectedRootsMap.set(key, {
      path: resolvedPath,
      kind,
      source: sourceLabel,
      sources: [sourceLabel],
    });
  };

  const addSteamRoot = (candidate, sourceBucket, sourceLabel) => {
    const resolved = resolveExistingDir(candidate, platform);
    if (!resolved) return '';
    const key = normalizePathKey(resolved, platform);
    if (!steamMap.has(key)) {
      steamMap.set(key, resolved);
    }
    recordSource(sourceBucket, steamMap.get(key));
    recordDetectedRoot(steamMap.get(key), 'steam', sourceLabel);
    return steamMap.get(key);
  };

  const addWeDir = (candidate, sourceBucket, sourceLabel, { requireMarker = false } = {}) => {
    const resolved = resolveExistingDir(candidate, platform);
    if (!resolved) return '';
    if (requireMarker && !isWallpaperEngineInstallDir(resolved)) return '';
    const key = normalizePathKey(resolved, platform);
    if (!weDirMap.has(key)) {
      weDirMap.set(key, resolved);
    }
    recordSource(sourceBucket, weDirMap.get(key));
    recordDetectedRoot(weDirMap.get(key), 'wallpaper_engine', sourceLabel);
    return weDirMap.get(key);
  };

  const addWorkshopDir = (candidate, sourceBucket, sourceLabel) => {
    const resolved = resolveExistingDir(candidate, platform);
    if (!resolved) return '';
    const key = normalizePathKey(resolved, platform);
    if (!workshopMap.has(key)) {
      workshopMap.set(key, resolved);
    }
    recordSource(sourceBucket, workshopMap.get(key));
    recordDetectedRoot(workshopMap.get(key), 'workshop', sourceLabel);
    return workshopMap.get(key);
  };

  const addConfigProjectDir = (candidate) => {
    const resolved = resolveExistingDir(candidate, platform);
    if (!resolved) return '';
    const key = normalizePathKey(resolved, platform);
    if (!configProjectMap.has(key)) {
      configProjectMap.set(key, resolved);
    }
    recordSource('config', configProjectMap.get(key));
    recordDetectedRoot(configProjectMap.get(key), 'config_project', 'config');
    return configProjectMap.get(key);
  };

  // 1. User customPaths FIRST to guarantee customPaths priority in all outputs & deduplication
  for (const raw of customPaths) {
    const resolved = resolveExistingDir(raw, platform);
    if (!resolved) continue;

    if (fs.existsSync(path.join(resolved, 'steamapps'))) {
      addSteamRoot(resolved, 'custom', 'custom');
    } else {
      const key = normalizePathKey(resolved, platform);
      if (!extraCustomMap.has(key)) {
        extraCustomMap.set(key, resolved);
      }
      recordSource('custom', resolved);
      recordDetectedRoot(resolved, 'custom', 'custom');

      if (isWallpaperEngineInstallDir(resolved)) {
        addWeDir(resolved, 'custom', 'custom');
      } else if (isWorkshop431960Dir(resolved)) {
        addWorkshopDir(resolved, 'custom', 'custom');
      }
    }
  }

  let runningProcesses = [];

  // 2. Automatic discovery (Registry + running process + multi-drive scan + env + OS defaults)
  if (autoDiscover) {
    if (hasExplicitDefaultRoots) {
      for (const root of defaultRoots) {
        addSteamRoot(root, 'defaultPaths', 'default');
      }
    } else {
      // 2a. Environment hints (STEAM_PATH, WALLPAPER_ENGINE_PATH, WALLPAPER_ENGINE_DIR)
      const envHints = getEnvDiscoveryCandidates(env);
      for (const p of envHints.steamCandidates) {
        addSteamRoot(p, 'env', 'env');
      }
      for (const p of envHints.weCandidates) {
        addWeDir(p, 'env', 'env', { requireMarker: true });
      }

      // 2b. OS default paths (Steam)
      for (const p of getDefaultSteamCandidates(platform, env)) {
        addSteamRoot(p, 'defaultPaths', 'default');
      }
    }

    // 2c. Windows Registry & Running Process probe
    // Skipped automatically when caller passed explicit defaultRoots (isolated test fixture),
    // unless caller also injected a mock `windowsProbe`.
    const shouldRunWindowsProbe =
      windowsProbe !== false &&
      (windowsProbe !== null || (!hasExplicitDefaultRoots && platform === 'win32'));

    if (shouldRunWindowsProbe) {
      const probe = probeWindowsWallpaperEngineHost({
        platform,
        forceRefresh: shouldRefresh,
        timeoutMs: probeTimeoutMs,
        windowsProbe,
      });

      runningProcesses = probe.runningProcesses || [];

      const procDirKeys = new Set();
      for (const procExe of runningProcesses) {
        const procDir = extractCleanRegistryPath(procExe).path;
        if (procDir) {
          const added = addWeDir(procDir, 'process', 'process');
          if (added) procDirKeys.add(normalizePathKey(added, platform));
          const inferredSteam = inferSteamRootFromPath(procDir, platform);
          if (inferredSteam) addSteamRoot(inferredSteam, 'process', 'process');
        }
      }

      for (const regSteam of probe.steamRoots || []) {
        addSteamRoot(regSteam, 'registry', 'registry');
      }

      for (const regWe of probe.wallpaperEngineDirs || []) {
        const key = normalizePathKey(regWe, platform);
        if (procDirKeys.has(key)) {
          // Still record registry confirmation if it came from registry hits
          const hadRegHit = (probe.registryHits || []).some(
            (h) => normalizePathKey(h.value, platform) === key
          );
          if (hadRegHit) addWeDir(regWe, 'registry', 'registry', { requireMarker: true });
        } else {
          addWeDir(regWe, 'registry', 'registry', { requireMarker: true });
        }
      }
    }

    // 2d. Multi-drive / external-volume Steam & Standalone Wallpaper Engine scan
    //     (C:\ through Z:\ on Windows, /Volumes/* on macOS, /mnt + /run/media on Linux, or injected `drives`)
    const shouldScanDrives =
      Array.isArray(drives) ||
      (!hasExplicitDefaultRoots && (platform === 'win32' || platform === 'darwin' || platform === 'linux'));

    if (shouldScanDrives) {
      const targetDrives = Array.isArray(drives)
        ? drives
        : platform === 'win32'
          ? getMountedWindowsDrives()
          : getMountedUnixVolumes(platform, env);
      const { steamCandidates, standaloneWeCandidates } = buildMultiDriveCandidates(targetDrives, platform);

      for (const candidate of steamCandidates) {
        // Require steamapps directory OR libraryfolders.vdf for multi-drive Steam root candidates
        const resolved = resolveExistingDir(candidate, platform);
        if (!resolved) continue;
        if (
          fs.existsSync(path.join(resolved, 'steamapps')) ||
          fs.existsSync(path.join(resolved, 'SteamApps')) ||
          fs.existsSync(path.join(resolved, 'config', 'libraryfolders.vdf'))
        ) {
          addSteamRoot(resolved, 'driveScan', 'drive_scan');
        }
      }

      for (const candidate of standaloneWeCandidates) {
        addWeDir(candidate, 'driveScan', 'drive_scan', { requireMarker: true });
      }
    }
  }

  // 3. Parse libraryfolders.vdf iteratively across all discovered Steam roots
  const visitedVdfRoots = new Set();
  const parseSteamVdfs = () => {
    let addedAny = false;
    for (const root of [...steamMap.values()]) {
      const rootKey = normalizePathKey(root, platform);
      if (visitedVdfRoots.has(rootKey)) continue;
      visitedVdfRoots.add(rootKey);

      const vdfCandidates = [
        path.join(root, 'steamapps', 'libraryfolders.vdf'),
        path.join(root, 'config', 'libraryfolders.vdf'),
      ];
      for (const vdfPath of vdfCandidates) {
        try {
          if (!fs.existsSync(vdfPath)) continue;
          const vdfText = fs.readFileSync(vdfPath, 'utf8');
          const extraRoots = extractSteamLibraryPaths(vdfText);
          for (const extra of extraRoots) {
            const before = steamMap.size;
            addSteamRoot(extra, 'vdf', 'vdf');
            if (steamMap.size > before) addedAny = true;
          }
        } catch {
          // Ignore malformed or unreadable VDF
        }
      }
    }
    return addedAny;
  };

  while (parseSteamVdfs()) {
    // Continue until all chained libraryfolders.vdf roots are resolved
  }

  // 4. Derive Steam-based WE install dirs & Workshop 431960 dirs, then inspect WE config.json
  const steamWeDirKeys = new Set();
  const collectFromSteamRoots = () => {
    for (const root of [...steamMap.values()]) {
      const wsDir = path.join(root, 'steamapps', 'workshop', 'content', WALLPAPER_ENGINE_APP_ID);
      if (fs.existsSync(wsDir)) {
        const rootEntry = detectedRootsMap.get(`steam:${normalizePathKey(root, platform)}`);
        const srcLabel = rootEntry ? rootEntry.source : 'default';
        const srcBucket = srcLabel === 'drive_scan' ? 'driveScan' : srcLabel === 'default' ? 'defaultPaths' : srcLabel;
        addWorkshopDir(wsDir, sourceSets[srcBucket] ? srcBucket : 'defaultPaths', srcLabel);
      }

      const weInstallDir = path.join(root, 'steamapps', 'common', 'wallpaper_engine');
      if (fs.existsSync(weInstallDir)) {
        const rootEntry = detectedRootsMap.get(`steam:${normalizePathKey(root, platform)}`);
        const srcLabel = rootEntry ? rootEntry.source : 'default';
        const srcBucket = srcLabel === 'drive_scan' ? 'driveScan' : srcLabel === 'default' ? 'defaultPaths' : srcLabel;
        const added = addWeDir(weInstallDir, sourceSets[srcBucket] ? srcBucket : 'defaultPaths', srcLabel);
        if (added) steamWeDirKeys.add(normalizePathKey(added, platform));
      }
    }
  };

  collectFromSteamRoots();

  // 5. Inspect config.json from every discovered WE install dir to pick up:
  //    - active desktop wallpaper IDs/paths (reused by scanWallpaperEngineLibrary to avoid double reads)
  //    - ?installdirectory
  //    - inferred Steam library roots (if config references a workshop drive we didn't have yet)
  //    - custom project / playlist paths
  const activeWallpaperIds = new Set();
  const activeWallpaperPaths = new Set();
  const visitedConfigDirs = new Set();
  let configPassAddedSteam = true;
  while (configPassAddedSteam) {
    configPassAddedSteam = false;
    for (const weDir of [...weDirMap.values()]) {
      const weKey = normalizePathKey(weDir, platform);
      if (visitedConfigDirs.has(weKey)) continue;
      visitedConfigDirs.add(weKey);

      const cfg = readWallpaperEngineConfig(weDir, platform);
      for (const id of cfg.activeIds) activeWallpaperIds.add(id);
      for (const p of cfg.activePaths) activeWallpaperPaths.add(p);
      for (const instDir of cfg.installDirectories) {
        addWeDir(instDir, 'config', 'config', { requireMarker: true });
      }
      for (const inferredSteam of cfg.inferredSteamRoots) {
        const resolvedSteam = resolveExistingDir(inferredSteam, platform);
        if (resolvedSteam && fs.existsSync(path.join(resolvedSteam, 'steamapps'))) {
          const before = steamMap.size;
          addSteamRoot(resolvedSteam, 'config', 'config');
          if (steamMap.size > before) {
            configPassAddedSteam = true;
          }
        }
      }
      for (const projDir of cfg.projectDirs) {
        // Only surface external/custom project dirs that actually contain project.json
        const resolvedProj = resolveExistingDir(projDir, platform);
        if (resolvedProj && fs.existsSync(path.join(resolvedProj, 'project.json'))) {
          const isInsideWorkshop = Boolean(inferSteamRootFromPath(resolvedProj, platform));
          const isInsideKnownWeProjects = [...weDirMap.values()].some((w) =>
            isPathInside(path.join(w, 'projects'), resolvedProj)
          );
          if (!isInsideWorkshop && !isInsideKnownWeProjects) {
            addConfigProjectDir(resolvedProj);
          }
        }
      }
    }

    if (configPassAddedSteam) {
      while (parseSteamVdfs()) {
        // Resolve any VDFs in newly inferred Steam roots
      }
      collectFromSteamRoots();
    }
  }

  const steamRoots = [...steamMap.values()];
  const wallpaperEngineDirs = [...weDirMap.values()];
  const standaloneWeDirs = wallpaperEngineDirs.filter(
    (dir) => !steamWeDirKeys.has(normalizePathKey(dir, platform)) && !inferSteamRootFromPath(dir, platform)
  );
  const workshopDirs = [...workshopMap.values()];
  const configProjectDirs = [...configProjectMap.values()];
  const extraCustomDirs = [...extraCustomMap.values()];
  const detectedRoots = [...detectedRootsMap.values()];

  const sources = {
    custom: [...sourceSets.custom.values()],
    env: [...sourceSets.env.values()],
    registry: [...sourceSets.registry.values()],
    process: [...sourceSets.process.values()],
    vdf: [...sourceSets.vdf.values()],
    driveScan: [...sourceSets.driveScan.values()],
    defaultPaths: [...sourceSets.defaultPaths.values()],
    config: [...sourceSets.config.values()],
  };

  return {
    steamRoots,
    extraCustomDirs,
    wallpaperEngineDirs,
    standaloneWeDirs,
    workshopDirs,
    configProjectDirs,
    runningProcesses,
    activeWallpaperIds: [...activeWallpaperIds],
    activeWallpaperPaths: [...activeWallpaperPaths],
    detectedRoots,
    sources,
  };
}

function classifyProjectType(project, folderDir, safeFileAbs, safePreviewAbs) {
  const declared = String(project.type || '').trim().toLowerCase();
  const fileExt = safeFileAbs ? path.extname(safeFileAbs).toLowerCase() : '';
  const previewExt = safePreviewAbs ? path.extname(safePreviewAbs).toLowerCase() : '';

  if (declared === 'video' || VIDEO_EXTS.has(fileExt)) {
    return 'video';
  }
  if (declared === 'web' || fileExt === '.html' || fileExt === '.htm') {
    if (safeFileAbs && fs.existsSync(safeFileAbs)) return 'web';
  }
  if (declared === 'scene' || fileExt === '.json' || fileExt === '.pkg') {
    return 'scene';
  }
  if (IMAGE_EXTS.has(fileExt)) {
    return 'image';
  }
  if (IMAGE_EXTS.has(previewExt)) {
    return 'scene';
  }
  // Fallback: check if index.html exists
  if (fs.existsSync(path.join(folderDir, 'index.html'))) {
    return 'web';
  }
  return 'other';
}

function resolveSafeChild(folderDir, relName) {
  if (!relName || typeof relName !== 'string') return '';
  const cleaned = relName.trim().replace(/^[/\\]+/, '');
  if (!cleaned) return '';
  const candidate = path.resolve(folderDir, cleaned);
  if (!isPathInside(folderDir, candidate)) return '';
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  } catch {
    return '';
  }
  return '';
}

function findFallbackPreview(folderDir) {
  for (const name of ['preview.gif', 'preview.jpg', 'preview.jpeg', 'preview.png', 'preview.webp']) {
    const p = path.join(folderDir, name);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

const DEFAULT_AUDIO_ACCENT_COLORS = Object.freeze(['#7C9BFF', '#A855F7']);

const MEDIA_INTEGRATION_TITLE_RE = /media[\s_-]*integration/i;
const MEDIA_PROP_KEY_RE = /(?:albumcover|mediaintegration|songtitle|spotify|mediathumbnail|musicinfo)/i;
const SHADER_AUDIO_BARS_FILE_RE = /(?:simple_audio_bars|audio_?bars?)\/effect\.json$/i;
const SHADER_AUDIO_RING_FILE_RE = /(?:audio_?ring)\/effect\.json$/i;
const SHADER_AUDIO_LINE_FILE_RE = /(?:audioline|audio_?wave)\/effect\.json$/i;
const SHADER_HUAN_FILE_RE = /(?:^|\/)huan\/effect\.json$/i;
const SHADER_GENERIC_AUDIO_VIS_FILE_RE = /(?:audio[\s_-]*visualiz|audio[\s_-]*spectrum|sound[\s_-]*bar)\/effect\.json$/i;
const AUDIO_SCRIPT_CALL_RE = /\b(?:registerAudioBuffers|registerAudioListener)\b/;
const SCENE_MOTION_FX_RE =
  /(?:shake|swing|waterwaves|waterripple|waterflow|reflection|cursorripple|foliagesway|scroll|pulse|glitter|shimmer|fire|godrays|lightshafts|shine|spin|twirl|depthparallax|filmgrain|vhs|cloudmotion|clouds|iris|blur|tint|perspective|chromatic|bloom|wavegfx|rotate|caustics|glitch|crt_screen)/i;

/**
 * Converts a Wallpaper Engine RGB color (`"0.15 0.5 1"`, `"255 128 0"`, `[r,g,b]`, or `#RRGGBB`)
 * safely into an uppercase `#RRGGBB` hex string. Returns `''` for invalid input.
 */
export function weColorToHex(rawColor) {
  let val = rawColor;
  if (val && typeof val === 'object' && !Array.isArray(val) && 'value' in val) {
    val = val.value;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    const hex6 = /^#([0-9a-f]{6})$/i.exec(trimmed);
    if (hex6) return `#${hex6[1].toUpperCase()}`;
    const hex3 = /^#([0-9a-f]{3})$/i.exec(trimmed);
    if (hex3) {
      const [a, b, c] = hex3[1].toUpperCase();
      return `#${a}${a}${b}${b}${c}${c}`;
    }
    const parts = trimmed.split(/[\s,]+/).map(Number);
    if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) return '';
    val = parts.slice(0, 3);
  }
  if (Array.isArray(val) && val.length >= 3) {
    const nums = val.slice(0, 3).map(Number);
    if (!nums.every(Number.isFinite)) return '';
    const scale255 = nums.some((n) => n > 1.01);
    const bytes = nums.map((n) => {
      const unit = scale255 ? n / 255 : n;
      const clamped = Math.min(1, Math.max(0, unit));
      return Math.round(clamped * 255)
        .toString(16)
        .padStart(2, '0')
        .toUpperCase();
    });
    return `#${bytes[0]}${bytes[1]}${bytes[2]}`;
  }
  return '';
}

function isNearBlackHex(hex) {
  if (typeof hex !== 'string' || !/^#[0-9A-F]{6}$/i.test(hex)) return true;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return r + g + b < 28;
}

function pushUniqueHex(list, hex) {
  if (!hex || typeof hex !== 'string') return;
  const upper = hex.toUpperCase();
  if (!list.includes(upper)) list.push(upper);
}

function evalDiscoveryAtomicCondition(atom, propMap) {
  const trimmed = atom.trim();
  if (!trimmed) return true;
  const eqMatch = /^([a-zA-Z0-9_]+)\.value\s*(==|!=)\s*['"]?([^'"\s&|]+)['"]?$/.exec(trimmed);
  if (eqMatch) {
    const [, propName, op, rhs] = eqMatch;
    const def = propMap.get(propName);
    if (!def) return true;
    const lhs = String(def.value);
    return op === '==' ? lhs === rhs : lhs !== rhs;
  }
  const boolMatch = /^(!?)([a-zA-Z0-9_]+)\.value$/.exec(trimmed);
  if (boolMatch) {
    const [, neg, propName] = boolMatch;
    const def = propMap.get(propName);
    if (!def) return true;
    const val = Boolean(def.value && def.value !== 'false' && def.value !== '0');
    return neg ? !val : val;
  }
  return true;
}

function evalDiscoveryPropCondition(condExpr, propMap) {
  if (!condExpr || typeof condExpr !== 'string') return true;
  const trimmed = condExpr.trim();
  if (!trimmed) return true;
  for (const branch of trimmed.split('||')) {
    let ok = true;
    for (const atom of branch.split('&&')) {
      if (!evalDiscoveryAtomicCondition(atom, propMap)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function evalDiscoveryVisible(rawVis, propMap) {
  if (rawVis === undefined || rawVis === null || rawVis === true) return true;
  if (rawVis === false) return false;
  if (typeof rawVis === 'object') {
    if (typeof rawVis.user === 'string') {
      const def = propMap.get(rawVis.user);
      if (def) {
        if (!evalDiscoveryPropCondition(def.condition, propMap)) return false;
        if (typeof def.value === 'boolean') return def.value;
        return Boolean(def.value && def.value !== '0' && def.value !== 'false');
      }
      return rawVis.value !== false;
    }
    if (rawVis.user && typeof rawVis.user === 'object' && typeof rawVis.user.name === 'string') {
      const def = propMap.get(rawVis.user.name);
      if (def) {
        if (!evalDiscoveryPropCondition(def.condition, propMap)) return false;
        if (rawVis.user.condition !== undefined && rawVis.user.condition !== '') {
          return String(def.value) === String(rawVis.user.condition);
        }
        return Boolean(def.value && def.value !== '0' && def.value !== 'false');
      }
      return rawVis.value !== false;
    }
    if ('value' in rawVis) return rawVis.value !== false;
  }
  return true;
}

function resolveDiscoveryPropValue(raw, propMap, fallback) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const uk =
      typeof raw.user === 'string'
        ? raw.user
        : raw.user && typeof raw.user === 'object' && typeof raw.user.name === 'string'
          ? raw.user.name
          : '';
    if (uk && propMap.has(uk)) {
      const v = propMap.get(uk).value;
      if (v !== undefined && v !== null) return v;
    }
    if ('value' in raw) return raw.value;
  }
  return raw;
}

function isSceneObjectVisible(obj, objectsById, propMap) {
  const seen = new Set();
  let cur = obj;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    if (!evalDiscoveryVisible(cur.visible, propMap)) return false;
    if (cur.parent !== undefined && cur.parent !== null && objectsById.has(cur.parent)) {
      cur = objectsById.get(cur.parent);
    } else {
      break;
    }
  }
  return true;
}

function resolveSceneObjectWorldY(obj, objectsById, propMap) {
  const seen = new Set();
  let y = 0;
  let cur = obj;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const rawOrigin = resolveDiscoveryPropValue(cur.origin, propMap, '');
    if (typeof rawOrigin === 'string') {
      const oy = Number(rawOrigin.trim().split(/\s+/)[1]);
      if (Number.isFinite(oy)) y += oy;
    } else if (Array.isArray(rawOrigin) && Number.isFinite(Number(rawOrigin[1]))) {
      y += Number(rawOrigin[1]);
    }
    if (cur.parent !== undefined && cur.parent !== null && objectsById.has(cur.parent)) {
      cur = objectsById.get(cur.parent);
    } else {
      break;
    }
  }
  return y;
}

function parseNumericScalar(raw, fallback = 0) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const n = Number(raw.trim().split(/[\s,]+/)[0]);
    if (Number.isFinite(n)) return n;
  }
  if (raw && typeof raw === 'object' && 'value' in raw) {
    return parseNumericScalar(raw.value, fallback);
  }
  return fallback;
}

export function particleJsonHasAudioProcessing(pJson) {
  if (!pJson || typeof pJson !== 'object') return false;
  for (const listKey of ['emitter', 'initializer', 'operator']) {
    const arr = Array.isArray(pJson[listKey]) ? pJson[listKey] : [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      if (Number(item.audioprocessingmode) > 0) return true;
      if (typeof item.name === 'string' && item.name.toLowerCase().includes('audio')) return true;
    }
  }
  return false;
}

function passHasExplicitAudioProcessing(pass, propMap) {
  if (!pass || typeof pass !== 'object') return false;
  const combos = pass.combos && typeof pass.combos === 'object' ? pass.combos : null;
  if (combos && Number(combos.AUDIOPROCESSING) > 0) return true;
  const csv = pass.constantshadervalues && typeof pass.constantshadervalues === 'object' ? pass.constantshadervalues : null;
  if (!csv) return false;
  for (const [ck, cv] of Object.entries(csv)) {
    const ckLower = ck.toLowerCase();
    if (ckLower === 'audioamount') {
      const amt = parseNumericScalar(resolveDiscoveryPropValue(cv, propMap, cv), 0);
      if (amt > 0) return true;
    }
    if (cv && typeof cv === 'object' && typeof cv.script === 'string' && AUDIO_SCRIPT_CALL_RE.test(cv.script)) {
      return true;
    }
  }
  return false;
}

function classifyAudioVisualizerEffect(ef, propMap) {
  if (!ef || typeof ef !== 'object') return null;
  const efFile = String(ef.file || '').replace(/\\/g, '/').toLowerCase();
  if (!efFile) return null;
  const passes = Array.isArray(ef.passes) ? ef.passes : [];
  const firstPass = passes[0] || {};
  const combos = firstPass?.combos && typeof firstPass.combos === 'object' ? firstPass.combos : {};

  if (SHADER_AUDIO_BARS_FILE_RE.test(efFile)) {
    const rawShape = Number.isInteger(Number(combos.SHAPE)) ? Number(combos.SHAPE) : 0;
    const smoothCurve = Number(combos.A_SMOOTH_CURVE ?? combos.SMOOTH_CURVE ?? 0) === 1;
    const style = smoothCurve ? 'wave' : rawShape === 4 || rawShape === 5 ? 'ring' : 'bars';
    return { kind: 'simple-audio-bars', style, rawShape, smoothCurve };
  }
  if (SHADER_AUDIO_RING_FILE_RE.test(efFile)) {
    return { kind: 'audio-ring', style: 'ring', rawShape: 4, smoothCurve: false };
  }
  if (SHADER_AUDIO_LINE_FILE_RE.test(efFile)) {
    return { kind: 'audioline', style: 'wave', rawShape: 7, smoothCurve: true };
  }
  if (SHADER_HUAN_FILE_RE.test(efFile)) {
    if (passes.some((p) => passHasExplicitAudioProcessing(p, propMap))) {
      return { kind: 'audio-ring', style: 'ring', rawShape: 4, smoothCurve: false };
    }
    return null;
  }
  if (SHADER_GENERIC_AUDIO_VIS_FILE_RE.test(efFile)) {
    return { kind: 'simple-audio-bars', style: 'bars', rawShape: 0, smoothCurve: false };
  }
  return null;
}

function isScriptedAudioBarObject(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (!obj.image || obj.particle || obj.sound || obj.text) return false;
  const scaleScript = typeof obj.scale === 'object' && typeof obj.scale?.script === 'string' ? obj.scale.script : '';
  return Boolean(scaleScript && AUDIO_SCRIPT_CALL_RE.test(scaleScript));
}

function objectHasAudioScript(obj) {
  if (!obj || typeof obj !== 'object' || obj.sound) return false;
  for (const field of ['scale', 'origin', 'angles', 'alpha', 'color', 'visible']) {
    const v = obj[field];
    if (v && typeof v === 'object' && typeof v.script === 'string' && AUDIO_SCRIPT_CALL_RE.test(v.script)) {
      return true;
    }
  }
  if (obj.instanceoverride && typeof obj.instanceoverride === 'object') {
    for (const v of Object.values(obj.instanceoverride)) {
      if (v && typeof v === 'object' && typeof v.script === 'string' && AUDIO_SCRIPT_CALL_RE.test(v.script)) {
        return true;
      }
    }
  }
  return false;
}

function detectWebWallpaperAudioSupport(folderDir, project) {
  if (project?.general?.supportsaudioprocessing === true) return true;
  if (!folderDir || typeof folderDir !== 'string') return false;
  const entryCandidates = [];
  if (typeof project?.file === 'string' && project.file.trim()) {
    const resolved = resolveSafeChild(folderDir, project.file);
    if (resolved) entryCandidates.push(resolved);
  }
  const indexHtml = resolveSafeChild(folderDir, 'index.html');
  if (indexHtml && !entryCandidates.includes(indexHtml)) entryCandidates.push(indexHtml);

  const visited = new Set();
  const queue = [...entryCandidates];
  let inspected = 0;
  while (queue.length > 0 && inspected < 16) {
    const filePath = queue.shift();
    if (!filePath || visited.has(filePath) || !isPathInside(folderDir, filePath)) continue;
    visited.add(filePath);
    inspected++;
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile() || st.size <= 0 || st.size > 512 * 1024) continue;
      const content = fs.readFileSync(filePath, 'utf8');
      if (content.includes('wallpaperRegisterAudioListener')) return true;

      if (/\.html?$/i.test(filePath)) {
        const scriptRe = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
        let match;
        while ((match = scriptRe.exec(content)) !== null) {
          const src = match[1].trim().split(/[?#]/)[0];
          if (!src || /^(?:https?:|data:|\/\/)/i.test(src)) continue;
          const absJs = path.resolve(path.dirname(filePath), src);
          if (isPathInside(folderDir, absJs) && !visited.has(absJs)) {
            queue.push(absJs);
          }
        }
      }
    } catch {
      // Ignore unreadable web files
    }
  }
  return false;
}

/**
 * Lightweight, zero-copy-style reader that peeks ONLY `scene.json` (and small referenced
 * particle JSONs for `audioprocessingmode` checks) from a scene folder or `scene.pkg` header table
 * without reading large `.tex` binary payloads (<1ms per item).
 */
export function peekSceneJsonFromFolder(folderDir) {
  if (!folderDir || typeof folderDir !== 'string') return null;

  const loosePath = path.join(folderDir, 'scene.json');
  try {
    if (fs.existsSync(loosePath)) {
      const st = fs.statSync(loosePath);
      if (st.isFile() && st.size > 0 && st.size <= 8 * 1024 * 1024) {
        const rawText = fs.readFileSync(loosePath, 'utf8');
        const sceneJson = JSON.parse(rawText);
        const audioParticles = new Set();
        const checked = new Set();
        for (const obj of Array.isArray(sceneJson?.objects) ? sceneJson.objects : []) {
          if (!obj?.particle || typeof obj.particle !== 'string') continue;
          const norm = obj.particle.replace(/\\/g, '/').replace(/^\/+/, '');
          const key = norm.toLowerCase();
          if (checked.has(key) || checked.size >= 24) continue;
          checked.add(key);
          const pAbs = resolveSafeChild(folderDir, norm);
          if (!pAbs) continue;
          try {
            const pst = fs.statSync(pAbs);
            if (pst.isFile() && pst.size > 0 && pst.size <= 256 * 1024) {
              const pJson = JSON.parse(fs.readFileSync(pAbs, 'utf8'));
              if (particleJsonHasAudioProcessing(pJson)) audioParticles.add(key);
            }
          } catch {
            // Ignore malformed particle JSON
          }
        }
        return { sceneJson, rawText, isGifScene: false, audioParticles };
      }
    }
  } catch {
    // Fall through to scene.pkg
  }

  const pkgPath = path.join(folderDir, 'scene.pkg');
  if (!fs.existsSync(pkgPath)) {
    const gifPath = path.join(folderDir, 'gifscene.pkg');
    if (fs.existsSync(gifPath)) {
      return { sceneJson: null, rawText: '', isGifScene: true, audioParticles: new Set() };
    }
    return null;
  }

  let fd = null;
  try {
    const st = fs.statSync(pkgPath);
    if (!st.isFile() || st.size < 24 || st.size > 256 * 1024 * 1024) return null;

    fd = fs.openSync(pkgPath, 'r');
    const initLen = Math.min(st.size, 128 * 1024);
    let hdrBuf = Buffer.allocUnsafe(initLen);
    fs.readSync(fd, hdrBuf, 0, initLen, 0);

    const magicLen = hdrBuf.readInt32LE(0);
    if (magicLen < 4 || magicLen > 16 || 4 + magicLen + 4 > hdrBuf.length) return null;
    const magic = hdrBuf.subarray(4, 4 + magicLen).toString('utf8');
    if (!magic.startsWith('PKGV')) return null;

    let off = 4 + magicLen;
    const count = hdrBuf.readInt32LE(off);
    off += 4;
    if (count <= 0 || count > 5000) return null;

    const ensureBytes = (neededEnd) => {
      if (neededEnd <= hdrBuf.length) return true;
      const target = Math.min(st.size, Math.max(neededEnd, hdrBuf.length * 2));
      if (target > 4 * 1024 * 1024 || target < neededEnd) return false;
      const grown = Buffer.allocUnsafe(target);
      hdrBuf.copy(grown, 0, 0, hdrBuf.length);
      fs.readSync(fd, grown, hdrBuf.length, target - hdrBuf.length, hdrBuf.length);
      hdrBuf = grown;
      return true;
    };

    let sceneEntry = null;
    const particleEntries = new Map();
    for (let i = 0; i < count; i++) {
      if (!ensureBytes(off + 4)) return null;
      const nLen = hdrBuf.readInt32LE(off);
      off += 4;
      if (nLen <= 0 || nLen > 1024 || !ensureBytes(off + nLen + 8)) return null;
      const name = hdrBuf.subarray(off, off + nLen).toString('utf8');
      off += nLen;
      const eOff = hdrBuf.readInt32LE(off);
      const eLen = hdrBuf.readInt32LE(off + 4);
      off += 8;
      const normKey = name.replace(/\\/g, '/').toLowerCase();
      if (normKey === 'scene.json') {
        sceneEntry = { eOff, eLen };
      } else if (normKey.startsWith('particles/') && normKey.endsWith('.json') && eOff >= 0 && eLen > 0 && eLen <= 256 * 1024) {
        particleEntries.set(normKey, { eOff, eLen });
      }
    }

    const dataStart = off;
    if (!sceneEntry || sceneEntry.eOff < 0 || sceneEntry.eLen <= 0 || sceneEntry.eLen > 8 * 1024 * 1024) {
      return { sceneJson: null, rawText: '', isGifScene: false, audioParticles: new Set() };
    }
    if (dataStart + sceneEntry.eOff + sceneEntry.eLen > st.size) return null;

    const sceneBuf = Buffer.allocUnsafe(sceneEntry.eLen);
    fs.readSync(fd, sceneBuf, 0, sceneEntry.eLen, dataStart + sceneEntry.eOff);
    const rawText = sceneBuf.toString('utf8');
    const sceneJson = JSON.parse(rawText);

    const audioParticles = new Set();
    if (particleEntries.size > 0 && Array.isArray(sceneJson?.objects)) {
      const checked = new Set();
      for (const obj of sceneJson.objects) {
        if (!obj?.particle || typeof obj.particle !== 'string') continue;
        const pKey = obj.particle.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
        if (checked.has(pKey) || checked.size >= 24) continue;
        checked.add(pKey);
        const pe = particleEntries.get(pKey);
        if (!pe || dataStart + pe.eOff + pe.eLen > st.size) continue;
        try {
          const pBuf = Buffer.allocUnsafe(pe.eLen);
          fs.readSync(fd, pBuf, 0, pe.eLen, dataStart + pe.eOff);
          const pText = pBuf.toString('utf8');
          if (/audio/i.test(pText) && particleJsonHasAudioProcessing(JSON.parse(pText))) {
            audioParticles.add(pKey);
          }
        } catch {
          // Ignore malformed particle JSON
        }
      }
    }

    return { sceneJson, rawText, isGifScene: false, audioParticles };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }
}

/**
 * Analyzes `project.json` (and optional `scene.json`) to produce strictly truthful audio-sync,
 * media-integration, motion, and visualizer style/color/layout metadata for discovery and vault records.
 */
export function analyzeWallpaperAudioAndMotion(input = {}) {
  const {
    folderDir = '',
    type = 'scene',
    previewPath = '',
    peekScene = true,
  } = input;

  let project = input.project || null;
  if (!project && folderDir) {
    try {
      const pjPath = path.join(folderDir, 'project.json');
      if (fs.existsSync(pjPath)) {
        project = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
      }
    } catch {
      project = null;
    }
  }

  const normalizedType = String(type || 'scene').toLowerCase();
  const isSceneType =
    !normalizedType ||
    normalizedType === 'scene' ||
    normalizedType === 'scene-live' ||
    normalizedType === 'scene-image' ||
    normalizedType === 'scene-spritesheet' ||
    normalizedType === 'scene-preview' ||
    normalizedType === 'scene-bundle';

  let sceneJson = input.sceneJson || null;
  let rawSceneText = typeof input.rawSceneText === 'string' ? input.rawSceneText : '';
  let isGifScene = false;
  let audioParticles = input.audioParticles instanceof Set ? input.audioParticles : null;

  if (!sceneJson && peekScene && folderDir && isSceneType) {
    const peeked = peekSceneJsonFromFolder(folderDir);
    if (peeked) {
      sceneJson = peeked.sceneJson;
      rawSceneText = peeked.rawText || '';
      isGifScene = Boolean(peeked.isGifScene);
      if (!audioParticles && peeked.audioParticles instanceof Set) {
        audioParticles = peeked.audioParticles;
      }
    }
  }

  const general = project?.general && typeof project.general === 'object' ? project.general : {};
  const props = general.properties && typeof general.properties === 'object' ? general.properties : {};
  const title = typeof project?.title === 'string' ? project.title.trim() : '';

  const propMap = new Map();
  const schemeColors = [];
  let hasMediaProp = false;

  for (const [key, def] of Object.entries(props)) {
    if (!def || typeof def !== 'object') continue;
    propMap.set(key, { value: def.value, type: def.type, condition: def.condition || '' });
    const keyLower = key.toLowerCase();
    if (keyLower === 'schemecolor') {
      const hex = weColorToHex(def.value);
      if (hex) pushUniqueHex(schemeColors, hex);
    }
    if (MEDIA_PROP_KEY_RE.test(keyLower)) {
      hasMediaProp = true;
    }
  }

  const barColors = [];
  const audioColors = [];
  let sceneHasBarsWidget = false;
  let sceneHasRingWidget = false;
  let sceneHasWaveWidget = false;
  let shaderWidgetCount = 0;
  let scriptedBarCount = 0;
  let sceneHasAudioEffects = false;
  let sceneHasAudioParticles = false;
  let sceneHasAudioScripts = false;
  let sceneHasMediaRef = false;
  let sceneHasMotion = isGifScene;
  let detectedBarCount = 0;
  let detectedPosition = '';

  if (isSceneType && sceneJson && typeof sceneJson === 'object') {
    const sGen = sceneJson.general || {};
    const orthoH = Math.max(64, Number(sGen?.orthogonalprojection?.height) || 1080);

    const resolveBool = (raw) => {
      if (raw === true) return true;
      if (raw && typeof raw === 'object') {
        const uk = typeof raw.user === 'string' ? raw.user : raw.user?.name;
        if (uk && props[uk] !== undefined) return Boolean(props[uk]?.value);
        return raw.value === true;
      }
      return false;
    };

    if (resolveBool(sGen.cameraparallax) || resolveBool(sGen.camerashake)) {
      sceneHasMotion = true;
    }

    const rawText = rawSceneText || '';
    if (
      rawText &&
      (rawText.includes('$mediaThumbnail') ||
        rawText.includes('mediaStatusChanged') ||
        rawText.includes('mediaPropertiesChanged') ||
        rawText.includes('mediaTimelineChanged'))
    ) {
      sceneHasMediaRef = true;
    }

    const objects = Array.isArray(sceneJson.objects) ? sceneJson.objects : [];
    const objectsById = new Map();
    for (const obj of objects) {
      if (obj && typeof obj === 'object' && obj.id !== undefined) {
        objectsById.set(obj.id, obj);
      }
    }

    for (const obj of objects) {
      if (!obj || typeof obj !== 'object') continue;
      if (obj.particle) sceneHasMotion = true;
      if (Array.isArray(obj.animationlayers) && obj.animationlayers.length > 0) sceneHasMotion = true;

      // Embedded .mp3/.wav/.ogg sound objects are background audio playback, NOT audio reactivity
      if (obj.sound) continue;

      const objVisible = isSceneObjectVisible(obj, objectsById, propMap);
      const effects = Array.isArray(obj.effects) ? obj.effects : [];

      for (const ef of effects) {
        if (!ef || typeof ef !== 'object') continue;
        const efFile = String(ef.file || '').toLowerCase();
        const efName = String(ef.name || '').toLowerCase();
        if (SCENE_MOTION_FX_RE.test(efFile) || SCENE_MOTION_FX_RE.test(efName)) {
          sceneHasMotion = true;
        }

        const passes = Array.isArray(ef.passes) ? ef.passes : [];
        for (const pass of passes) {
          if (Array.isArray(pass?.usertextures)) {
            for (const ut of pass.usertextures) {
              const uName = String(ut?.name || '');
              if (uName === '$mediaThumbnail' || uName === '$mediaPreviousThumbnail') {
                sceneHasMediaRef = true;
              }
            }
          }
        }

        if (!objVisible || !evalDiscoveryVisible(ef.visible, propMap)) continue;

        const vizClass = classifyAudioVisualizerEffect(ef, propMap);
        if (vizClass) {
          shaderWidgetCount++;
          sceneHasMotion = true;
          if (vizClass.style === 'wave') sceneHasWaveWidget = true;
          else if (vizClass.style === 'ring') sceneHasRingWidget = true;
          else sceneHasBarsWidget = true;

          if (vizClass.style === 'ring') {
            if (!detectedPosition) detectedPosition = 'center';
          } else {
            const worldY = resolveSceneObjectWorldY(obj, objectsById, propMap);
            const normY = worldY / orthoH;
            if (normY >= 0.35 && normY <= 0.65 && !detectedPosition) detectedPosition = 'center';
            else if (normY < 0.35) detectedPosition = 'bottom';
          }

          for (const pass of passes) {
            const csv = pass?.constantshadervalues;
            if (!csv || typeof csv !== 'object') continue;
            for (const [ck, cv] of Object.entries(csv)) {
              const ckLower = ck.toLowerCase();
              if (ckLower === 'bar count' || ckLower === 'barcount') {
                const countVal = parseNumericScalar(resolveDiscoveryPropValue(cv, propMap, cv), 0);
                if (Number.isFinite(countVal) && countVal >= 1) {
                  detectedBarCount = Math.max(detectedBarCount, Math.min(200, Math.round(countVal)));
                }
              }
              if (/(?:bar\s*color|color\s*1|频谱颜色|曲线颜色|圆环颜色)/i.test(ck)) {
                const resolvedColor = resolveDiscoveryPropValue(cv, propMap, cv);
                const hex = weColorToHex(resolvedColor);
                if (hex) pushUniqueHex(barColors, hex);
              }
            }
          }
          continue;
        }

        // Check for genuine audio-reactive shader effects (AUDIOPROCESSING > 0, audioamount > 0, or audio script)
        let efHasAudio = false;
        for (const pass of passes) {
          if (passHasExplicitAudioProcessing(pass, propMap)) {
            efHasAudio = true;
            const csv = pass?.constantshadervalues || {};
            for (const [ck, cv] of Object.entries(csv)) {
              if (/tinthigh/i.test(ck)) {
                const hex = weColorToHex(resolveDiscoveryPropValue(cv, propMap, cv));
                if (hex) pushUniqueHex(audioColors, hex);
              }
            }
          }
        }
        if (efHasAudio) {
          sceneHasAudioEffects = true;
          sceneHasMotion = true;
        }
      }

      if (!objVisible) continue;

      if (isScriptedAudioBarObject(obj)) {
        scriptedBarCount++;
        sceneHasMotion = true;
        const hex = weColorToHex(resolveDiscoveryPropValue(obj.color, propMap, obj.color));
        if (hex) pushUniqueHex(barColors, hex);
      } else if (objectHasAudioScript(obj)) {
        sceneHasAudioScripts = true;
        sceneHasMotion = true;
      }

      if (obj.particle && typeof obj.particle === 'string') {
        const pKey = obj.particle.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
        if (audioParticles?.has(pKey)) {
          sceneHasAudioParticles = true;
        }
      }
    }
  }

  const supportsMediaIntegration = Boolean(
    general.supportsmediaintegration === true ||
    MEDIA_INTEGRATION_TITLE_RE.test(title) ||
    hasMediaProp ||
    sceneHasMediaRef
  );

  let supportsAudioSync = false;
  let style = 'none';
  let visualizerType = 'none';
  let widgetCount = 0;

  if (normalizedType === 'web') {
    supportsAudioSync = detectWebWallpaperAudioSupport(folderDir, project);
    if (supportsAudioSync) {
      style = 'web-audio';
      visualizerType = 'pulse';
    }
  } else if (isSceneType) {
    if (sceneJson && typeof sceneJson === 'object') {
      widgetCount = shaderWidgetCount + (scriptedBarCount > 0 ? 1 : 0);
      supportsAudioSync = Boolean(
        widgetCount > 0 || sceneHasAudioEffects || sceneHasAudioParticles || sceneHasAudioScripts
      );
      if (supportsAudioSync) {
        if (widgetCount > 0) {
          if (sceneHasBarsWidget) {
            style = 'bars';
            visualizerType = 'bars';
          } else if (sceneHasWaveWidget) {
            style = 'wave';
            visualizerType = 'bars';
          } else if (sceneHasRingWidget) {
            style = 'ring';
            visualizerType = 'ring';
          } else if (scriptedBarCount > 0) {
            style = 'scripted-bars';
            visualizerType = 'bars';
          }
        } else {
          style = 'effects-only';
          visualizerType = 'pulse';
        }
      }
    } else {
      // Scene JSON not peeked/available yet: trust ONLY project.general.supportsaudioprocessing === true
      supportsAudioSync = general.supportsaudioprocessing === true;
      if (supportsAudioSync) {
        style = 'effects-only';
        visualizerType = 'pulse';
      }
    }
  }

  const colors = [];
  if (supportsAudioSync) {
    for (const hex of barColors) {
      if (!isNearBlackHex(hex)) pushUniqueHex(colors, hex);
    }
    for (const hex of audioColors) {
      if (!isNearBlackHex(hex)) pushUniqueHex(colors, hex);
    }
    for (const hex of schemeColors) {
      if (!isNearBlackHex(hex)) pushUniqueHex(colors, hex);
    }
    if (colors.length === 0) {
      for (const fallbackHex of DEFAULT_AUDIO_ACCENT_COLORS) {
        pushUniqueHex(colors, fallbackHex);
      }
    }
  }

  let barCount = 0;
  let position = 'bottom';
  if (supportsAudioSync) {
    if (style === 'scripted-bars') {
      barCount = scriptedBarCount;
      position = detectedPosition || 'bottom';
    } else if (style === 'ring') {
      barCount = detectedBarCount > 0 ? Math.min(200, Math.max(8, detectedBarCount)) : 64;
      position = 'center';
    } else if (style === 'bars' || style === 'wave') {
      barCount = detectedBarCount > 0 ? Math.min(200, Math.max(1, detectedBarCount)) : 48;
      position = detectedPosition || 'bottom';
    } else {
      barCount = 0;
      position = 'edges';
    }
  }

  const previewIsGif = typeof previewPath === 'string' && /\.gif$/i.test(previewPath);
  const hasMotion = Boolean(
    normalizedType === 'video' ||
    normalizedType === 'web' ||
    normalizedType === 'scene-live' ||
    normalizedType === 'scene-spritesheet' ||
    (isSceneType && (sceneHasMotion || supportsAudioSync || previewIsGif))
  );

  return {
    supportsAudioSync,
    supportsMediaIntegration,
    hasMotion,
    audioMeta: {
      supported: supportsAudioSync,
      style,
      visualizerType,
      widgetCount,
      colors,
      barCount,
      position,
    },
  };
}

function readWallpaperEntry(folderDir, sourceKind, activeDesktop, installedSourceKeys) {
  const projectPath = path.join(folderDir, 'project.json');
  if (!fs.existsSync(projectPath)) return null;

  let project;
  try {
    project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  } catch {
    return null;
  }
  if (!project || typeof project !== 'object') return null;

  const folderName = path.basename(folderDir);
  const parentName = path.basename(path.dirname(folderDir));
  const isWorkshopNumeric =
    (sourceKind === 'workshop' || parentName === WALLPAPER_ENGINE_APP_ID) && /^\d{1,15}$/.test(folderName);
  const workshopId = isWorkshopNumeric
    ? folderName
    : typeof project.workshopid === 'string' && /^\d{1,15}$/.test(project.workshopid)
      ? project.workshopid
      : '';

  const safeFileAbs = resolveSafeChild(folderDir, project.file);
  const safePreviewAbs = resolveSafeChild(folderDir, project.preview) || findFallbackPreview(folderDir);
  const type = classifyProjectType(project, folderDir, safeFileAbs, safePreviewAbs);

  let sizeBytes = 0;
  try {
    if (safeFileAbs) sizeBytes = fs.statSync(safeFileAbs).size;
    else if (safePreviewAbs) sizeBytes = fs.statSync(safePreviewAbs).size;
  } catch {
    sizeBytes = 0;
  }

  const sourceKey = workshopId ? `we-ws-${workshopId}` : `we-${sourceKind}-${folderName}`;
  const normalizedProjectPath = path.normalize(projectPath).toLowerCase();
  const activeOnDesktop =
    (workshopId && activeDesktop.activeIds.has(workshopId)) ||
    activeDesktop.activePaths.has(normalizedProjectPath);

  const tags = Array.isArray(project.tags)
    ? project.tags.filter((t) => typeof t === 'string').slice(0, 10)
    : [];

  const audioMotion = analyzeWallpaperAudioAndMotion({
    project,
    folderDir,
    type,
    previewPath: safePreviewAbs,
    peekScene: type === 'scene',
  });

  return {
    id: sourceKey,
    sourceKey,
    workshopId,
    sourceKind,
    title: typeof project.title === 'string' && project.title.trim() ? project.title.trim() : folderName,
    description: typeof project.description === 'string' ? project.description.trim().slice(0, 400) : '',
    type,
    declaredType: String(project.type || type).toLowerCase(),
    tags,
    contentRating: typeof project.contentrating === 'string' ? project.contentrating : 'Everyone',
    folderDir,
    filePath: safeFileAbs,
    fileName: safeFileAbs ? path.basename(safeFileAbs) : '',
    previewPath: safePreviewAbs,
    sizeBytes,
    activeOnDesktop,
    installedInVault: installedSourceKeys.has(sourceKey),
    installable: Boolean(safeFileAbs || safePreviewAbs),
    supportsAudioSync: audioMotion.supportsAudioSync,
    supportsMediaIntegration: audioMotion.supportsMediaIntegration,
    hasMotion: audioMotion.hasMotion,
    audioMeta: audioMotion.audioMeta,
  };
}

function collectSubdirs(parentDir) {
  const dirs = [];
  try {
    if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) return dirs;
    const entries = fs.readdirSync(parentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        dirs.push(path.join(parentDir, entry.name));
      }
    }
  } catch {
    // Ignore unreadable dirs
  }
  return dirs;
}

/**
 * Scans Steam Workshop 431960, Wallpaper Engine defaultprojects/myprojects (Steam & standalone),
 * WE config.json custom/playlist projects, and user custom folders.
 */
export function scanWallpaperEngineLibrary(options = {}) {
  const {
    autoDiscover = true,
    customPaths = [],
    defaultRoots = null,
    installedSourceKeys = new Set(),
    platform = process.platform,
    env = process.env,
    forceRefresh = false,
    refresh = false,
    windowsProbe = null,
    drives = null,
    probeTimeoutMs = DEFAULT_WINDOWS_PROBE_TIMEOUT_MS,
  } = options;

  const discovery = discoverSteamRoots({
    autoDiscover,
    customPaths,
    defaultRoots,
    platform,
    env,
    forceRefresh,
    refresh,
    windowsProbe,
    drives,
    probeTimeoutMs,
  });

  const {
    steamRoots,
    extraCustomDirs,
    wallpaperEngineDirs,
    standaloneWeDirs,
    workshopDirs,
    configProjectDirs,
    runningProcesses,
    activeWallpaperIds,
    activeWallpaperPaths,
    detectedRoots,
    sources,
  } = discovery;

  const activeDesktop = {
    activeIds: new Set(activeWallpaperIds || []),
    activePaths: new Set(activeWallpaperPaths || []),
  };
  const scanTargets = [];
  const warnings = [];

  // 2. Custom paths FIRST (preserves customPaths priority)
  for (const customDir of extraCustomDirs) {
    if (fs.existsSync(path.join(customDir, 'project.json'))) {
      scanTargets.push({ dir: customDir, sourceKind: 'custom' });
    } else if (isWorkshop431960Dir(customDir)) {
      for (const itemDir of collectSubdirs(customDir)) {
        scanTargets.push({ dir: itemDir, sourceKind: 'workshop' });
      }
    } else if (isWallpaperEngineInstallDir(customDir)) {
      for (const sub of ['defaultprojects', 'myprojects']) {
        const projDir = path.join(customDir, 'projects', sub);
        for (const itemDir of collectSubdirs(projDir)) {
          scanTargets.push({ dir: itemDir, sourceKind: sub === 'defaultprojects' ? 'default' : 'myproject' });
        }
      }
      for (const itemDir of collectSubdirs(customDir)) {
        if (fs.existsSync(path.join(itemDir, 'project.json'))) {
          scanTargets.push({ dir: itemDir, sourceKind: 'custom' });
        }
      }
    } else {
      for (const itemDir of collectSubdirs(customDir)) {
        scanTargets.push({ dir: itemDir, sourceKind: 'custom' });
      }
    }
  }

  // 3. Steam Workshop 431960 directories (all drives, VDFs, registry, custom Steam roots)
  for (const wsDir of workshopDirs) {
    for (const itemDir of collectSubdirs(wsDir)) {
      scanTargets.push({ dir: itemDir, sourceKind: 'workshop' });
    }
  }

  // 4. Wallpaper Engine install dirs (Steam common/wallpaper_engine + standalone WE installs)
  for (const weInstallDir of wallpaperEngineDirs) {
    for (const sub of ['defaultprojects', 'myprojects']) {
      const projDir = path.join(weInstallDir, 'projects', sub);
      for (const itemDir of collectSubdirs(projDir)) {
        scanTargets.push({ dir: itemDir, sourceKind: sub === 'defaultprojects' ? 'default' : 'myproject' });
      }
    }
  }

  // 5. External project / playlist folders referenced by Wallpaper Engine's config.json
  for (const cfgProjDir of configProjectDirs) {
    scanTargets.push({ dir: cfgProjDir, sourceKind: 'config' });
  }

  const seenDirs = new Set();
  const items = [];
  for (const target of scanTargets) {
    const resolvedDir = path.resolve(target.dir);
    const dirKey = normalizePathKey(resolvedDir, platform);
    if (!dirKey || seenDirs.has(dirKey)) continue;
    seenDirs.add(dirKey);
    const entry = readWallpaperEntry(resolvedDir, target.sourceKind, activeDesktop, installedSourceKeys);
    if (entry) items.push(entry);
  }

  // Sort: desktop-active first, then installed, then videos/web, then alphabetical title
  const typeWeight = { video: 0, web: 1, image: 2, scene: 3, other: 4 };
  items.sort((a, b) => {
    if (a.activeOnDesktop !== b.activeOnDesktop) return a.activeOnDesktop ? -1 : 1;
    if (a.installedInVault !== b.installedInVault) return a.installedInVault ? -1 : 1;
    const tw = (typeWeight[a.type] ?? 9) - (typeWeight[b.type] ?? 9);
    if (tw !== 0) return tw;
    return a.title.localeCompare(b.title);
  });

  if (
    steamRoots.length === 0 &&
    wallpaperEngineDirs.length === 0 &&
    workshopDirs.length === 0 &&
    extraCustomDirs.length === 0
  ) {
    warnings.push('No Steam or Wallpaper Engine directories discovered automatically.');
  }

  const stats = {
    total: items.length,
    video: items.filter((i) => i.type === 'video').length,
    web: items.filter((i) => i.type === 'web').length,
    scene: items.filter((i) => i.type === 'scene').length,
    image: items.filter((i) => i.type === 'image').length,
    installed: items.filter((i) => i.installedInVault).length,
    audioSync: items.filter((i) => i.supportsAudioSync).length,
  };

  return {
    steamRoots,
    workshopDirs,
    extraCustomDirs,
    wallpaperEngineDirs,
    standaloneWeDirs,
    configProjectDirs,
    runningProcesses,
    detectedRoots,
    sources,
    items,
    stats,
    warnings,
  };
}
