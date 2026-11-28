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
 * Decodes file:// URIs, strips surrounding quotes, and expands leading ~/ cleanly.
 */
export function decodeFileUriToPath(rawInput, env = process.env) {
  if (typeof rawInput !== 'string') return '';
  let val = rawInput.trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!val) return '';

  if (/^file:\/\//i.test(val)) {
    try {
      const parsed = new URL(val);
      val = decodeURIComponent(parsed.pathname || '');
      // Strip leading slash before Windows drive letter if tested on win32
      if (/^\/[A-Za-z]:\//.test(val)) {
        val = val.slice(1);
      }
    } catch {
      val = val.replace(/^file:\/\//i, '');
      try {
        val = decodeURIComponent(val);
      } catch {
        // Keep raw decoded fallback
      }
    }
  }

  if (val.startsWith('~/') && env?.HOME) {
    val = path.join(String(env.HOME), val.slice(2));
  }
  return val.trim();
}

function extractFileUrlsFromBinaryOrText(rawStr) {
  const results = [];
  const text = String(rawStr || '');
  const re = /file:\/\/\/[^\s"'<>\\\x00-\x1f]+/gi;
  for (const m of text.matchAll(re)) {
    const cleaned = m[0].replace(/[,;)\]]+$/, '');
    if (cleaned) results.push(cleaned);
  }
  return results;
}

/**
 * Pure parser for macOS Sonoma/Sequoia `com.apple.wallpaper/Store/Index.plist` (converted to JSON via plutil).
 */
export function parseMacWallpaperIndexJson(indexObj, env = process.env) {
  if (!indexObj || typeof indexObj !== 'object') return [];
  const out = [];
  const seen = new Set();

  const pushPath = (raw) => {
    const decoded = decodeFileUriToPath(raw, env);
    if (!decoded || seen.has(decoded)) return;
    seen.add(decoded);
    out.push(decoded);
  };

  const visit = (node, depth = 0) => {
    if (!node || depth > 12) return;
    if (typeof node === 'string') {
      if (/^file:\/\//i.test(node.trim())) {
        pushPath(node);
        return;
      }
      if (node.startsWith('/') && /\.(?:png|jpe?g|webp|gif|avif|bmp|heic|tiff?)$/i.test(node)) {
        pushPath(node);
        return;
      }
      // macOS stores Configuration blobs as base64-encoded binary/XML plists containing file:/// URLs
      if (node.length >= 24 && /^[A-Za-z0-9+/=\r\n]+$/.test(node.trim())) {
        try {
          const decodedText = Buffer.from(node.trim(), 'base64').toString('latin1');
          for (const url of extractFileUrlsFromBinaryOrText(decodedText)) {
            pushPath(url);
          }
        } catch {
          // Ignore non-base64 strings
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      // Prioritize active desktop buckets first
      const priorityKeys = ['AllSpacesAndDisplays', 'SystemDefault', 'Desktop', 'Content', 'Choices', 'Files', 'Configuration', 'relative'];
      for (const k of priorityKeys) {
        if (Object.prototype.hasOwnProperty.call(node, k)) {
          visit(node[k], depth + 1);
        }
      }
      for (const [k, v] of Object.entries(node)) {
        if (!priorityKeys.includes(k)) visit(v, depth + 1);
      }
    }
  };

  visit(indexObj, 0);
  return out;
}

/**
 * Pure parser for GNOME / Cinnamon / MATE `gsettings get` wallpaper output.
 */
export function parseGsettingsWallpaperOutput(rawOutput, env = process.env) {
  const line = String(rawOutput || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  if (!line || /^['"]?(?:none|''|"")['"]?$/i.test(line)) return '';
  return decodeFileUriToPath(line, env);
}

/**
 * Pure parser for KDE Plasma 5/6 `~/.config/plasma-org.kde.plasma.desktop-appletsrc`.
 */
export function parseKdePlasmaAppletsRc(text, env = process.env) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  let inWallpaperGeneral = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      inWallpaperGeneral = /\[Wallpaper\]\[org\.kde\.image\]\[General\]$/i.test(line);
      continue;
    }
    if (!inWallpaperGeneral) continue;
    const m = /^Image\s*=\s*(.+)$/i.exec(line);
    if (m && m[1]) {
      const p = decodeFileUriToPath(m[1], env);
      if (p) out.push(p);
    }
  }
  return out;
}

/**
 * Pure parser for XFCE `~/.config/xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml`.
 */
export function parseXfceDesktopXml(text, env = process.env) {
  const out = [];
  const re = /<property\b[^>]*name=["'](?:last-image|image-path)["'][^>]*value=["']([^"']+)["']/gi;
  for (const m of String(text || '').matchAll(re)) {
    const p = decodeFileUriToPath(m[1], env);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Pure parser for Hyprland `~/.config/hypr/hyprpaper.conf`.
 */
export function parseHyprpaperConfig(text, env = process.env) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const wpMatch = /^wallpaper\s*=\s*[^,]*,\s*(.+)$/i.exec(line);
    if (wpMatch && wpMatch[1]) {
      const p = decodeFileUriToPath(wpMatch[1].replace(/^(?:contain|cover|tile):/i, ''), env);
      if (p) out.push(p);
      continue;
    }
    const preloadMatch = /^preload\s*=\s*(.+)$/i.exec(line);
    if (preloadMatch && preloadMatch[1]) {
      const p = decodeFileUriToPath(preloadMatch[1], env);
      if (p) out.push(p);
    }
  }
  return out;
}

/**
 * Pure parser for `~/.fehbg` wallpaper script.
 */
export function parseFehBgScript(text, env = process.env) {
  const out = [];
  const re = /['"]((?:\/|~\/)[^'"]+\.(?:png|jpe?g|webp|gif|avif|bmp))['"]/gi;
  for (const m of String(text || '').matchAll(re)) {
    const p = decodeFileUriToPath(m[1], env);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Pure parser for Nitrogen `~/.config/nitrogen/bg-saved.cfg`.
 */
export function parseNitrogenConfig(text, env = process.env) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const m = /^file\s*=\s*(.+)$/i.exec(rawLine.trim());
    if (m && m[1]) {
      const p = decodeFileUriToPath(m[1], env);
      if (p) out.push(p);
    }
  }
  return out;
}

function queryMacDesktopWallpaperCandidates(options = {}) {
  const env = options.env || process.env;
  const home = env.HOME || '';
  const execRunner = options.execFileSyncImpl || execFileSync;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : REG_QUERY_TIMEOUT_MS;
  const candidates = [];

  // 1. macOS Sonoma 14+ / Sequoia 15+ Index.plist
  if (home) {
    const indexPlist = path.join(home, 'Library', 'Application Support', 'com.apple.wallpaper', 'Store', 'Index.plist');
    if (fs.existsSync(indexPlist) || typeof options.execFileSyncImpl === 'function') {
      try {
        const jsonOut = String(
          execRunner('plutil', ['-convert', 'json', '-o', '-', indexPlist], {
            encoding: 'utf8',
            timeout: timeoutMs,
            stdio: ['ignore', 'pipe', 'ignore'],
          }) || ''
        ).trim();
        if (jsonOut) {
          const parsed = JSON.parse(jsonOut);
          for (const p of parseMacWallpaperIndexJson(parsed, env)) {
            candidates.push({ filePath: p, source: 'macos-wallpaper-store' });
          }
        }
      } catch {
        // Fallback to Finder AppleScript / Dock DB
      }
    }
  }

  // 2. macOS Finder AppleScript fallback (Ventura & earlier, plus static wallpapers on Sonoma+)
  if (candidates.length === 0) {
    try {
      const out = String(
        execRunner(
          'osascript',
          ['-e', 'tell application "Finder" to get POSIX path of (desktop picture as alias)'],
          {
            encoding: 'utf8',
            timeout: timeoutMs,
            stdio: ['ignore', 'pipe', 'ignore'],
          }
        ) || ''
      ).trim();
      const decoded = decodeFileUriToPath(out, env);
      if (decoded) {
        candidates.push({ filePath: decoded, source: 'macos-finder' });
      }
    } catch {
      // Fallback to Dock desktoppicture.db
    }
  }

  // 3. Legacy Dock SQLite database fallback
  if (candidates.length === 0 && home) {
    const dockDb = path.join(home, 'Library', 'Application Support', 'Dock', 'desktoppicture.db');
    if (fs.existsSync(dockDb)) {
      try {
        const out = String(
          execRunner('sqlite3', [dockDb, 'SELECT value FROM data ORDER BY rowid DESC LIMIT 6;'], {
            encoding: 'utf8',
            timeout: timeoutMs,
            stdio: ['ignore', 'pipe', 'ignore'],
          }) || ''
        );
        for (const line of out.split(/\r?\n/)) {
          const p = decodeFileUriToPath(line, env);
          if (p) candidates.push({ filePath: p, source: 'macos-dock-db' });
        }
      } catch {
        // Ignore
      }
    }
  }

  return candidates;
}

function queryLinuxDesktopWallpaperCandidates(options = {}) {
  const env = options.env || process.env;
  const home = env.HOME || '';
  const xdgConfig = env.XDG_CONFIG_HOME || (home ? path.join(home, '.config') : '');
  const desktopEnv = `${env.XDG_CURRENT_DESKTOP || ''} ${env.DESKTOP_SESSION || ''}`.toLowerCase();
  const hasExecMock = typeof options.execFileSyncImpl === 'function';
  const execRunner = options.execFileSyncImpl || execFileSync;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : REG_QUERY_TIMEOUT_MS;

  if (!home && !xdgConfig && !desktopEnv.trim() && !hasExecMock) {
    return [];
  }

  const candidates = [];
  const runSafe = (cmd, args) => {
    try {
      return String(
        execRunner(cmd, args, {
          encoding: 'utf8',
          timeout: timeoutMs,
          stdio: ['ignore', 'pipe', 'ignore'],
        }) || ''
      ).trim();
    } catch {
      return '';
    }
  };

  // 1. GNOME / Ubuntu / Pop!_OS / Budgie / Cinnamon / MATE (gsettings)
  const looksGnome = /gnome|ubuntu|unity|budgie|pop|pantheon|zorin/.test(desktopEnv);
  const looksCinnamon = desktopEnv.includes('cinnamon');
  const looksMate = desktopEnv.includes('mate');

  if (looksGnome || hasExecMock) {
    const colorScheme = runSafe('gsettings', ['get', 'org.gnome.desktop.interface', 'color-scheme']).toLowerCase();
    const keys = colorScheme.includes('prefer-dark')
      ? ['picture-uri-dark', 'picture-uri']
      : ['picture-uri', 'picture-uri-dark'];
    for (const key of keys) {
      const p = parseGsettingsWallpaperOutput(runSafe('gsettings', ['get', 'org.gnome.desktop.background', key]), env);
      if (p) candidates.push({ filePath: p, source: 'linux-gnome' });
    }
  }

  if (looksCinnamon) {
    const p = parseGsettingsWallpaperOutput(
      runSafe('gsettings', ['get', 'org.cinnamon.desktop.background', 'picture-uri']),
      env
    );
    if (p) candidates.push({ filePath: p, source: 'linux-cinnamon' });
  }

  if (looksMate) {
    const p = parseGsettingsWallpaperOutput(
      runSafe('gsettings', ['get', 'org.mate.background', 'picture-filename']),
      env
    );
    if (p) candidates.push({ filePath: p, source: 'linux-mate' });
  }

  // 2. KDE Plasma 5 & 6 config file (zero subprocess)
  if (xdgConfig) {
    const kdeRc = path.join(xdgConfig, 'plasma-org.kde.plasma.desktop-appletsrc');
    if (fs.existsSync(kdeRc)) {
      try {
        for (const p of parseKdePlasmaAppletsRc(fs.readFileSync(kdeRc, 'utf8'), env)) {
          candidates.push({ filePath: p, source: 'linux-kde' });
        }
      } catch {
        // Ignore
      }
    }

    // 3. XFCE XML config file (zero subprocess)
    const xfceXml = path.join(xdgConfig, 'xfce4', 'xfconf', 'xfce-perchannel-xml', 'xfce4-desktop.xml');
    if (fs.existsSync(xfceXml)) {
      try {
        for (const p of parseXfceDesktopXml(fs.readFileSync(xfceXml, 'utf8'), env)) {
          candidates.push({ filePath: p, source: 'linux-xfce' });
        }
      } catch {
        // Ignore
      }
    }

    // 4. Hyprland hyprpaper config
    const hyprConf = path.join(xdgConfig, 'hypr', 'hyprpaper.conf');
    if (fs.existsSync(hyprConf)) {
      try {
        for (const p of parseHyprpaperConfig(fs.readFileSync(hyprConf, 'utf8'), env)) {
          candidates.push({ filePath: p, source: 'linux-hyprpaper' });
        }
      } catch {
        // Ignore
      }
    }

    // 5. Nitrogen config
    const nitroCfg = path.join(xdgConfig, 'nitrogen', 'bg-saved.cfg');
    if (fs.existsSync(nitroCfg)) {
      try {
        for (const p of parseNitrogenConfig(fs.readFileSync(nitroCfg, 'utf8'), env)) {
          candidates.push({ filePath: p, source: 'linux-nitrogen' });
        }
      } catch {
        // Ignore
      }
    }
  }

  // 6. feh ~/.fehbg
  if (home) {
    const fehBg = path.join(home, '.fehbg');
    if (fs.existsSync(fehBg)) {
      try {
        for (const p of parseFehBgScript(fs.readFileSync(fehBg, 'utf8'), env)) {
          candidates.push({ filePath: p, source: 'linux-feh' });
        }
      } catch {
        // Ignore
      }
    }
  }

  return candidates;
}

/**
 * Resolves the user's current Desktop Wallpaper across Windows (Registry + TranscodedWallpaper),
 * macOS (Wallpaper Store Index.plist + Finder + Dock DB), and Linux (GNOME, KDE, XFCE, Hyprpaper,
 * feh, nitrogen), with optional Wallpaper Engine preview fallback.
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

  const candidates = [];

  if (platform === 'darwin') {
    candidates.push(...queryMacDesktopWallpaperCandidates({ ...options, env }));
  } else if (platform === 'linux') {
    candidates.push(...queryLinuxDesktopWallpaperCandidates({ ...options, env }));
  } else if (platform !== 'win32' && options.registryPath === undefined && options.transcodedPath === undefined) {
    return emptyDesktopWallpaper();
  } else {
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
