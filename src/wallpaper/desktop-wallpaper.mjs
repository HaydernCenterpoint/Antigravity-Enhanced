import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { discoverSteamRoots, readActiveDesktopWallpaper } from './discovery.mjs';
import { getMimeType } from './vault.mjs';

export const DESKTOP_WALLPAPER_ID = '__desktop__';
export const DESKTOP_WALLPAPER_CACHE_TTL_MS = 5000;
const MAX_DESKTOP_WALLPAPER_BYTES = 64 * 1024 * 1024; // 64 MiB safety cap
const REG_QUERY_TIMEOUT_MS = 1500;

let cachedResolution = {
  ts: 0,
  result: null,
};

export function clearDesktopWallpaperCache() {
  cachedResolution = { ts: 0, result: null };
}

export function isDesktopWallpaperActiveId(activeId) {
  return !activeId || activeId === DESKTOP_WALLPAPER_ID;
}

/**
 * Pure-JS image magic-byte detector. Handles extensionless files such as Windows
 * `TranscodedWallpaper` reliably across JPEG, PNG, WebP, BMP, GIF, and AVIF.
 */
export function detectImageMimeFromBytes(buf) {
  if (!buf || typeof buf.length !== 'number' || buf.length < 2) return '';

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 (optional full 8-byte signature 0D 0A 1A 0A)
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }

  // GIF: GIF87a / GIF89a
  if (buf.length >= 4 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return 'image/gif';
  }

  // BMP: BM
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return 'image/bmp';
  }

  // AVIF: ....ftypavif / ....ftypavis
  if (
    buf.length >= 12 &&
    buf[4] === 0x66 &&
    buf[5] === 0x74 &&
    buf[6] === 0x79 &&
    buf[7] === 0x70 &&
    buf[8] === 0x61 &&
    buf[9] === 0x76 &&
    buf[10] === 0x69 &&
    (buf[11] === 0x66 || buf[11] === 0x73)
  ) {
    return 'image/avif';
  }

  return '';
}

export function detectImageMimeFromFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(32);
    const bytesRead = fs.readSync(fd, head, 0, head.length, 0);
    if (bytesRead > 0) {
      const detected = detectImageMimeFromBytes(head.subarray(0, bytesRead));
      if (detected) return detected;
    }
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
  const byExt = getMimeType(filePath);
  return byExt.startsWith('image/') ? byExt : '';
}

function expandWindowsEnvVars(rawPath, env = process.env) {
  if (typeof rawPath !== 'string') return '';
  return rawPath.replace(/%([^%]+)%/g, (match, varName) => {
    if (!env || typeof env !== 'object') return match;
    if (Object.prototype.hasOwnProperty.call(env, varName) && env[varName]) {
      return String(env[varName]);
    }
    const lower = varName.toLowerCase();
    for (const [k, v] of Object.entries(env)) {
      if (k.toLowerCase() === lower && v) return String(v);
    }
    return match;
  });
}

export function parseRegistryWallpaperOutput(rawOutput, env = process.env) {
  const text = String(rawOutput || '');
  const match = /^\s*WallPaper\s+REG_(?:SZ|EXPAND_SZ)\s+(.+)$/im.exec(text);
  if (!match) return '';
  const value = match[1].trim().replace(/^"+|"+$/g, '');
  if (!value) return '';
  return expandWindowsEnvVars(value, env).trim();
}

export function queryWindowsRegistryWallpaper(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return '';

  const execImpl = typeof options.execFileSyncImpl === 'function' ? options.execFileSyncImpl : execFileSync;
  const env = options.env || process.env;
  const timeout = Number.isFinite(options.timeoutMs) ? options.timeoutMs : REG_QUERY_TIMEOUT_MS;

  try {
    const out = execImpl('reg.exe', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = parseRegistryWallpaperOutput(out, env);
    if (parsed) return parsed;
  } catch {
    // Fallback to guarded PowerShell registry read below
  }

  try {
    const psOut = execImpl(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "(Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name WallPaper -ErrorAction SilentlyContinue).WallPaper",
      ],
      {
        encoding: 'utf8',
        timeout,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );
    const trimmed = String(psOut || '').trim().replace(/^"+|"+$/g, '');
    if (trimmed) return expandWindowsEnvVars(trimmed, env).trim();
  } catch {
    // Non-fatal: fallback to TranscodedWallpaper
  }

  return '';
}

function normalizePathKey(filePath, platform = process.platform) {
  const resolved = path.resolve(String(filePath || ''));
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function buildVersionKey(filePath, sizeBytes, mtimeMs) {
  const pathDigest = crypto
    .createHash('sha1')
    .update(String(filePath || '').toLowerCase())
    .digest('hex')
    .slice(0, 8);
  return `${Math.trunc(Number(mtimeMs) || 0)}-${Math.trunc(Number(sizeBytes) || 0)}-${pathDigest}`;
}

const SOURCE_PRIORITY = {
  transcoded: 3,
  registry: 2,
  cached: 1,
  'wallpaper-engine': 0,
};

function emptyDesktopWallpaper() {
  return {
    available: false,
    filePath: '',
    mimeType: '',
    sizeBytes: 0,
    mtimeMs: 0,
    versionKey: '',
  };
}

/**
 * Pure testable candidate selector.
 * Accepts an array of candidate file path strings or candidate descriptors
 * `{ filePath, source?, exists?, sizeBytes?, mtimeMs?, mimeType? }`.
 * Prefers whichever valid existing image candidate is newest (`mtimeMs`), breaking ties
 * by source priority (`transcoded` > `registry` > `cached` > `wallpaper-engine`).
 */
export function pickBestDesktopWallpaperCandidate(candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return emptyDesktopWallpaper();
  }

  const platform = options.platform ?? process.platform;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : MAX_DESKTOP_WALLPAPER_BYTES;
  const seen = new Set();
  const valid = [];

  for (const raw of candidates) {
    const item = typeof raw === 'string' ? { filePath: raw, source: 'registry' } : raw;
    if (!item || typeof item.filePath !== 'string') continue;
    const rawPath = item.filePath.trim();
    if (!rawPath) continue;

    const resolvedPath = path.resolve(rawPath);
    const dedupKey = normalizePathKey(resolvedPath, platform);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const hasPreProbed =
      typeof item.sizeBytes === 'number' &&
      typeof item.mtimeMs === 'number' &&
      typeof item.mimeType === 'string';

    let sizeBytes = 0;
    let mtimeMs = 0;
    let mimeType = '';

    if (hasPreProbed) {
      if (item.exists === false) continue;
      sizeBytes = item.sizeBytes;
      mtimeMs = item.mtimeMs;
      mimeType = item.mimeType;
    } else {
      let stat;
      try {
        stat = fs.statSync(resolvedPath);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      sizeBytes = stat.size;
      mtimeMs = stat.mtimeMs;
      mimeType = item.mimeType || detectImageMimeFromFile(resolvedPath);
    }

    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) continue;
    if (!mimeType || !mimeType.startsWith('image/')) continue;

    const safeMtime = Number.isFinite(mtimeMs) ? mtimeMs : 0;
    valid.push({
      available: true,
      filePath: resolvedPath,
      mimeType,
      sizeBytes,
      mtimeMs: safeMtime,
      versionKey: buildVersionKey(resolvedPath, sizeBytes, safeMtime),
      source: typeof item.source === 'string' ? item.source : 'registry',
    });
  }

  if (valid.length === 0) {
    return emptyDesktopWallpaper();
  }

  valid.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    const prioDiff = (SOURCE_PRIORITY[b.source] ?? 0) - (SOURCE_PRIORITY[a.source] ?? 0);
    if (prioDiff !== 0) return prioDiff;
    return b.sizeBytes - a.sizeBytes;
  });

  const winner = valid[0];
  return {
    available: true,
    filePath: winner.filePath,
    mimeType: winner.mimeType,
    sizeBytes: winner.sizeBytes,
    mtimeMs: winner.mtimeMs,
    versionKey: winner.versionKey,
  };
}

function collectCachedThemeWallpapers(env = process.env) {
  const appData = env?.APPDATA;
  if (!appData) return [];
  const cachedDir = path.join(appData, 'Microsoft', 'Windows', 'Themes', 'CachedFiles');
  try {
    if (!fs.existsSync(cachedDir)) return [];
    return fs
      .readdirSync(cachedDir, { withFileTypes: true })
      .filter((ent) => ent.isFile())
      .map((ent) => ({
        filePath: path.join(cachedDir, ent.name),
        source: 'cached',
      }));
  } catch {
    return [];
  }
}

function findWallpaperEnginePreviewFallback(options = {}) {
  if (options.enableWeFallback === false) return null;
  try {
    const roots = discoverSteamRoots({
      autoDiscover: true,
      platform: options.platform ?? process.platform,
      env: options.env || process.env,
    });
    const weDirs = Array.isArray(roots?.weInstallDirs) ? roots.weInstallDirs : [];
    for (const weDir of weDirs) {
      const activeCfg = readActiveDesktopWallpaper(weDir);
      const activePaths = Array.from(activeCfg?.activePaths || []);
      for (const activePath of activePaths) {
        const folderDir = fs.existsSync(activePath) && fs.statSync(activePath).isDirectory()
          ? activePath
          : path.dirname(activePath);
        if (!folderDir || !fs.existsSync(folderDir)) continue;
        const projPath = path.join(folderDir, 'project.json');
        let previewNames = ['preview.jpg', 'preview.png', 'preview.webp', 'preview.gif'];
        if (fs.existsSync(projPath)) {
          try {
            const proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
            if (typeof proj?.preview === 'string' && proj.preview.trim()) {
              previewNames = [proj.preview.trim(), ...previewNames];
            }
          } catch {
            // Ignore invalid project.json
          }
        }
        for (const name of previewNames) {
          const previewFile = path.resolve(folderDir, name);
          if (fs.existsSync(previewFile)) {
            return { filePath: previewFile, source: 'wallpaper-engine' };
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
}

/**
 * Strips host filesystem paths before exposing desktop wallpaper metadata to runtime/Studio payloads.
 */
export function toPublicDesktopWallpaperMeta(resolved) {
  if (!resolved || !resolved.available) {
    return {
      available: false,
      mimeType: '',
      sizeBytes: 0,
      versionKey: '',
    };
  }
  return {
    available: true,
    mimeType: String(resolved.mimeType || ''),
    sizeBytes: Math.max(0, Number(resolved.sizeBytes) || 0),
    versionKey: String(resolved.versionKey || ''),
  };
}

/**
 * Resolves the user's current Windows Desktop Wallpaper (Registry WallPaper + TranscodedWallpaper,
 * cached 5s, with optional Wallpaper Engine active preview fallback). Cross-platform safe.
 */
export function resolveDesktopWallpaper(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env || process.env;
  const forceRefresh = options.forceRefresh === true;
  const cacheTtlMs = Number.isFinite(options.cacheTtlMs) ? options.cacheTtlMs : DESKTOP_WALLPAPER_CACHE_TTL_MS;
  const hasCustomOverrides =
    options.platform !== undefined ||
    options.env !== undefined ||
    options.registryPath !== undefined ||
    options.transcodedPath !== undefined ||
    options.execFileSyncImpl !== undefined ||
    options.weFallbackProvider !== undefined;

  const now = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  if (!hasCustomOverrides && !forceRefresh && cachedResolution.result && now - cachedResolution.ts < cacheTtlMs) {
    return { ...cachedResolution.result };
  }

  if (platform !== 'win32' && options.registryPath === undefined && options.transcodedPath === undefined) {
    return emptyDesktopWallpaper();
  }

  const candidates = [];
  const regPath =
    options.registryPath !== undefined
      ? String(options.registryPath || '')
      : queryWindowsRegistryWallpaper({
          platform,
          env,
          execFileSyncImpl: options.execFileSyncImpl,
          timeoutMs: options.timeoutMs,
        });
  if (regPath) {
    candidates.push({ filePath: regPath, source: 'registry' });
  }

  const transcodedPath =
    options.transcodedPath !== undefined
      ? String(options.transcodedPath || '')
      : env?.APPDATA
        ? path.join(env.APPDATA, 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper')
        : '';
  if (transcodedPath) {
    candidates.push({ filePath: transcodedPath, source: 'transcoded' });
  }

  let resolved = pickBestDesktopWallpaperCandidate(candidates, { platform });

  if (!resolved.available && platform === 'win32' && options.transcodedPath === undefined) {
    const cachedFiles = collectCachedThemeWallpapers(env);
    if (cachedFiles.length > 0) {
      resolved = pickBestDesktopWallpaperCandidate(cachedFiles, { platform });
    }
  }

  if (!resolved.available) {
    const weCandidate =
      typeof options.weFallbackProvider === 'function'
        ? options.weFallbackProvider()
        : findWallpaperEnginePreviewFallback({ platform, env, enableWeFallback: options.enableWeFallback });
    if (weCandidate) {
      resolved = pickBestDesktopWallpaperCandidate([weCandidate], { platform });
    }
  }

  if (!hasCustomOverrides) {
    cachedResolution = { ts: now, result: resolved };
  }

  return { ...resolved };
}
