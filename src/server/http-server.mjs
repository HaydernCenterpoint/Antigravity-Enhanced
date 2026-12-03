import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  disableAutostart,
  enableAutostart,
  getAutostartStatus,
} from '../autostart/windows-autostart.mjs';
import { UsageStatsCollector } from '../analytics/usage-stats.mjs';
import {
  getDesktopPaths,
  getDesktopStatus,
  launchNativeDesktopStudio,
} from '../desktop/native-app.mjs';
import * as themeCompiler from '../themes/compiler.mjs';
import { detectModelBrand, estimateTokensFromText } from '../themes/model-brands.mjs';
import { listPresets } from '../themes/presets.mjs';
import { isPathInside, scanWallpaperEngineLibrary } from '../wallpaper/discovery.mjs';
import {
  DESKTOP_WALLPAPER_ID,
  isDesktopWallpaperActiveId,
  resolveDesktopWallpaper,
  toPublicDesktopWallpaperMeta,
} from '../wallpaper/desktop-wallpaper.mjs';
import {
  VIDEO_PROFILES,
  analyzeVaultWallpapers,
  detectHardwareProfile,
  invalidateProbeCacheForPath,
  resolveVideoProfile,
} from '../wallpaper/resource-advisor.mjs';
import {
  MAX_UPLOAD_BYTES,
  getMimeType,
  validateUploadFilename,
} from '../wallpaper/vault.mjs';
import { THUMB_THRESHOLD_BYTES, findFfmpegPath, generateThumbnailFile } from '../wallpaper/video-optimizer.mjs';
import { detectCaptureTools, getCaptureStatus } from '../wallpaper/we-capture.mjs';
import { fetchWorkshopMetadata, parseWorkshopInput } from '../wallpaper/workshop-lookup.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const STUDIO_DIR = path.join(REPO_ROOT, 'studio');
const ASSETS_DIR = path.join(REPO_ROOT, 'assets');
const REPO_PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version) return pkg.version;
  } catch {
    // Fallback to plugin.json
  }
  try {
    const plug = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
    if (typeof plug?.version === 'string' && plug.version) return plug.version;
  } catch {
    // Fallback
  }
  return '1.2.0';
})();

const ALLOWED_HOST_RE = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const ALLOWED_ORIGIN_RE = /^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?|app:\/\/.*|vscode-file:\/\/.*|file:\/\/.*|null)$/i;

const MAX_JSON_BODY = 1024 * 1024; // 1 MiB
export const MAX_MEDIA_UPLOAD_BODY = MAX_UPLOAD_BYTES; // 512 MiB
const MAX_JSON_UPLOAD_BODY = 64 * 1024 * 1024; // 64 MiB for legacy JSON base64 payloads
const MAX_HOT_MEDIA_CACHE_BYTES = 20 * 1024 * 1024; // 20 MiB RAM hot cache for active wallpaper
const WE_AUDIO_SHIM_SCRIPT =
  '<script data-ag-we-audio-shim="1">(function(){if(window.__AG_WE_AUDIO_SHIM__)return;window.__AG_WE_AUDIO_SHIM__=1;var ls=[];window.wallpaperRegisterAudioListener=function(fn){if(typeof fn==="function"&&ls.indexOf(fn)<0)ls.push(fn);};window.addEventListener("message",function(e){var d=e&&e.data;if(!d||d.type!=="ag-atelier-audio"||!Array.isArray(d.bands128))return;for(var i=0;i<ls.length;i++){try{ls[i](d.bands128);}catch(_){}}});})();</script>';

function injectWebAudioBridgeShim(html) {
  const src = String(html || '');
  if (!src || src.includes('data-ag-we-audio-shim="1"')) return src;
  if (/<head(?:\s[^>]*)?>/i.test(src)) {
    return src.replace(/<head(?:\s[^>]*)?>/i, (m) => `${m}${WE_AUDIO_SHIM_SCRIPT}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(src)) {
    return src.replace(/<html(?:\s[^>]*)?>/i, (m) => `${m}${WE_AUDIO_SHIM_SCRIPT}`);
  }
  return `${WE_AUDIO_SHIM_SCRIPT}${src}`;
}

function hasRawTraversalSegment(rawUrl) {
  const pathPart = String(rawUrl || '').split('?')[0];
  return /(?:^|\/)\.\.(?:\/|$)|%2e%2e|%5c|\\/i.test(pathPart);
}

function createHttpError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

export function isAllowedHost(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  return ALLOWED_HOST_RE.test(hostHeader.trim());
}

export function isAllowedOrigin(originHeader) {
  if (!originHeader) return true; // Same-origin/CLI requests omit Origin
  if (typeof originHeader !== 'string') return false;
  return ALLOWED_ORIGIN_RE.test(originHeader.trim());
}

function sendJson(res, status, data, origin, extraHeaders = {}) {
  const body = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  res.writeHead(status, headers);
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function readBodyBuffer(req, maxBytes = MAX_JSON_BODY) {
  return new Promise((resolve, reject) => {
    const rawCl = req.headers['content-length'];
    if (rawCl !== undefined) {
      const cl = Number(rawCl);
      if (Number.isFinite(cl) && cl > maxBytes) {
        req.pause();
        reject(createHttpError(413, 'Request payload too large', 'PAYLOAD_TOO_LARGE'));
        return;
      }
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.pause();
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail(createHttpError(413, 'Request payload too large', 'PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('aborted', () => fail(createHttpError(400, 'Request aborted by client', 'UPLOAD_ABORTED')));
    req.on('error', (err) => fail(createHttpError(400, err.message || 'Request stream error', 'STREAM_ERROR')));
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, MAX_JSON_BODY);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw createHttpError(400, 'Invalid JSON body', 'INVALID_JSON');
  }
}

function decodeHeaderValue(raw, headerName) {
  if (raw === undefined || raw === null) return '';
  try {
    return decodeURIComponent(String(raw));
  } catch {
    throw createHttpError(400, `Invalid ${headerName} header encoding`, 'INVALID_FILENAME');
  }
}

function parseMediaUploadPayload(req, rawBuf, { videosOnly = false } = {}) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('application/json')) {
    let json;
    try {
      json = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      throw createHttpError(400, 'Invalid JSON upload payload', 'INVALID_JSON');
    }
    if (!json || typeof json.dataBase64 !== 'string' || typeof json.filename !== 'string') {
      throw createHttpError(400, 'Expected { filename, dataBase64 }', 'INVALID_UPLOAD_PAYLOAD');
    }
    const validated = validateUploadFilename(json.filename, { videosOnly });
    const buffer = Buffer.from(json.dataBase64, 'base64');
    if (buffer.length === 0) {
      throw createHttpError(400, 'Empty upload payload', 'EMPTY_UPLOAD');
    }
    return {
      filename: validated.filename,
      buffer,
      title: typeof json.title === 'string' ? json.title : '',
    };
  }

  const decodedName = decodeHeaderValue(req.headers['x-filename'], 'X-Filename');
  const validated = validateUploadFilename(decodedName, { videosOnly });
  const rawTitle = req.headers['x-title'];
  let title = '';
  if (rawTitle !== undefined && rawTitle !== null) {
    try {
      title = decodeURIComponent(String(rawTitle));
    } catch {
      title = String(rawTitle);
    }
  }
  return { filename: validated.filename, buffer: rawBuf, title };
}

function streamRequestToTempFile(req, { tempDir, maxBytes }) {
  return new Promise((resolve, reject) => {
    const rawCl = req.headers['content-length'];
    if (rawCl !== undefined) {
      const cl = Number(rawCl);
      if (Number.isFinite(cl) && cl > maxBytes) {
        req.pause();
        const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        reject(createHttpError(413, `Upload exceeds maximum size of ${limitMb} MiB`, 'PAYLOAD_TOO_LARGE'));
        return;
      }
      if (Number.isFinite(cl) && cl === 0) {
        reject(createHttpError(400, 'Empty upload payload', 'EMPTY_UPLOAD'));
        return;
      }
    }

    fs.mkdirSync(tempDir, { recursive: true });
    const tempFilePath = path.join(
      tempDir,
      `upload-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.part`
    );
    const writeStream = fs.createWriteStream(tempFilePath, { flags: 'wx' });

    let totalBytes = 0;
    let settled = false;
    let aborted = false;
    let reqEnded = false;

    const unlinkTemp = () => {
      try {
        if (fs.existsSync(tempFilePath)) fs.rmSync(tempFilePath, { force: true });
      } catch {
        // Non-fatal cleanup error
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      aborted = true;
      req.pause();

      if (writeStream.closed) {
        unlinkTemp();
        reject(err);
        return;
      }
      let finalized = false;
      const done = () => {
        if (finalized) return;
        finalized = true;
        unlinkTemp();
        reject(err);
      };
      writeStream.once('close', done);
      if (!writeStream.destroyed) {
        writeStream.destroy();
      }
    };

    req.on('data', (chunk) => {
      if (aborted || settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        fail(createHttpError(413, `Upload exceeds maximum size of ${limitMb} MiB`, 'PAYLOAD_TOO_LARGE'));
        return;
      }
      if (!writeStream.write(chunk)) {
        req.pause();
      }
    });

    writeStream.on('drain', () => {
      if (!aborted && !settled) {
        req.resume();
      }
    });

    req.on('end', () => {
      if (aborted || settled) return;
      reqEnded = true;
      writeStream.end();
    });

    req.on('aborted', () => {
      fail(createHttpError(400, 'Upload aborted by client', 'UPLOAD_ABORTED'));
    });

    req.on('close', () => {
      if (!reqEnded && !settled) {
        fail(createHttpError(400, 'Upload connection closed prematurely', 'UPLOAD_ABORTED'));
      }
    });

    req.on('error', (err) => {
      fail(createHttpError(400, err.message || 'Upload stream error', 'UPLOAD_ERROR'));
    });

    writeStream.on('error', (err) => {
      fail(createHttpError(500, err.message || 'Failed to write upload temporary file', 'UPLOAD_WRITE_ERROR'));
    });

    writeStream.on('finish', () => {
      if (aborted || settled) return;
      if (!reqEnded) {
        fail(createHttpError(400, 'Upload stream ended prematurely', 'UPLOAD_ABORTED'));
        return;
      }
      if (totalBytes <= 0) {
        fail(createHttpError(400, 'Empty upload payload', 'EMPTY_UPLOAD'));
        return;
      }
      settled = true;
      resolve({ tempFilePath, sizeBytes: totalBytes });
    });
  });
}

export function parseByteRange(rangeHeader, total) {
  if (!Number.isInteger(total) || total <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader || '').trim());
  if (!match) return null;
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  let start;
  let end;
  if (!startStr && endStr) {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Math.min(total - 1, Number(endStr)) : total - 1;
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= total) {
    return null;
  }
  return { start, end };
}

function streamFileWithRange(req, res, filePath, mimeType, extraHeaders = {}) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const etag = `"${total}-${Math.trunc(stat.mtimeMs)}"`;
  const rangeHeader = req.headers.range;
  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...extraHeaders,
  };

  if (!rangeHeader && req.headers['if-none-match'] === etag) {
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, total);
    if (!parsed) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const { start, end } = parsed;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(end - start + 1),
      'Content-Type': mimeType,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(total),
    'Content-Type': mimeType,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  res.on('close', () => stream.destroy());
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function serveCachedBufferWithRange(req, res, entry, extraHeaders = {}) {
  const total = entry.size;
  const etag = entry.etag;
  const rangeHeader = req.headers.range;
  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Atelier-Cache': 'ram',
    ...extraHeaders,
  };

  if (!rangeHeader && req.headers['if-none-match'] === etag) {
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, total);
    if (!parsed) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const { start, end } = parsed;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(end - start + 1),
      'Content-Type': entry.mimeType,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(entry.buffer.subarray(start, end + 1));
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(total),
    'Content-Type': entry.mimeType,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(entry.buffer);
}

const USAGE_CACHE_TTL_MS = 20000;
const WE_SCAN_CACHE_TTL_MS = 30000;
const FIVE_HOURS_MS = 5 * 3600 * 1000;
const SEVEN_DAYS_MS = 7 * 86400 * 1000;
const REF_5H_TURNS = 120;
const REF_7D_TURNS = 800;

function readTailUtf8(filePath, maxBytes) {
  const stat = fs.statSync(filePath);
  const maxRead = Math.min(stat.size, maxBytes);
  if (maxRead <= 0) return { text: '', size: stat.size, maxRead: 0, mtimeMs: stat.mtimeMs };
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(maxRead);
    fs.readSync(fd, buf, 0, maxRead, Math.max(0, stat.size - maxRead));
    return { text: buf.toString('utf8'), size: stat.size, maxRead, mtimeMs: stat.mtimeMs };
  } finally {
    fs.closeSync(fd);
  }
}

function summarizeTranscriptMetrics(text) {
  const lines = String(text || '').split('\n');
  let breakdown = null;
  let speedTokPerSec = null;
  let lastValidTs = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== '{') continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = obj.created_at ? Date.parse(obj.created_at) : NaN;
    if (obj.type === 'PLANNER_RESPONSE') {
      const inputTokens = Number(obj.input_tokens) || 0;
      const cacheReadTokens = Number(obj.cache_read_tokens) || 0;
      const outputTokens = Number(obj.output_tokens) || 0;
      const thinkingTokens = Number(obj.thinking_tokens ?? obj.reasoning_tokens ?? obj.thoughts_token_count) || 0;
      const cacheCreationTokens = Number(obj.cache_creation_tokens ?? obj.cache_write_tokens) || 0;
      const toolTokens = Number(obj.tool_tokens) || 0;
      const sum = inputTokens + cacheReadTokens + outputTokens + thinkingTokens + cacheCreationTokens + toolTokens;
      if (sum > 0) {
        const promptDenom = inputTokens + cacheReadTokens + cacheCreationTokens;
        const cacheHitRate = promptDenom > 0 ? Math.round((cacheReadTokens / promptDenom) * 1000) / 10 : 0;
        breakdown = {
          inputTokens,
          cacheReadTokens,
          outputTokens,
          ...(thinkingTokens > 0 ? { thinkingTokens } : {}),
          ...(cacheCreationTokens > 0 ? { cacheCreationTokens } : {}),
          ...(toolTokens > 0 ? { toolTokens } : {}),
          cacheHitRate,
          model: typeof obj.model === 'string' ? obj.model : '',
        };
      }
      if (outputTokens >= 16 && Number.isFinite(ts) && lastValidTs > 0) {
        const deltaSec = (ts - lastValidTs) / 1000;
        if (deltaSec >= 0.4 && deltaSec <= 180) {
          speedTokPerSec = Math.min(450, Math.max(1, Math.round((outputTokens / deltaSec) * 10) / 10));
        }
      }
    }
    if (Number.isFinite(ts)) {
      lastValidTs = ts;
    }
  }

  return { breakdown, speedTokPerSec };
}

function computeRollingUsage(brainDir) {
  const now = Date.now();
  const cutoff5h = now - FIVE_HOURS_MS;
  const cutoff7d = now - SEVEN_DAYS_MS;

  const makeBucket = () => ({
    turns: 0,
    convs: new Set(),
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    oldestTs: 0,
  });
  const w5h = makeBucket();
  const w7d = makeBucket();

  if (brainDir && fs.existsSync(brainDir)) {
    const dirs = fs.readdirSync(brainDir, { withFileTypes: true });
    for (const ent of dirs) {
      if (!ent.isDirectory()) continue;
      const logPath = path.join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(logPath)) continue;
      let stat;
      try {
        stat = fs.statSync(logPath);
      } catch {
        continue;
      }
      if (stat.mtimeMs < cutoff7d) continue;

      let tail;
      try {
        tail = readTailUtf8(logPath, 1024 * 1024);
      } catch {
        continue;
      }

      const lines = tail.text.split('\n');
      for (const line of lines) {
        if (!line.includes('"PLANNER_RESPONSE"')) continue;
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        if (obj.type !== 'PLANNER_RESPONSE' || !obj.created_at) continue;
        const ts = Date.parse(obj.created_at);
        if (!Number.isFinite(ts) || ts < cutoff7d) continue;

        const inp = Number(obj.input_tokens) || 0;
        const cache = Number(obj.cache_read_tokens) || 0;
        const out = Number(obj.output_tokens) || 0;
        const tot = inp + cache + out;

        const addTo = (b) => {
          b.turns++;
          b.convs.add(ent.name);
          b.inputTokens += inp;
          b.cacheReadTokens += cache;
          b.outputTokens += out;
          b.totalTokens += tot;
          if (!b.oldestTs || ts < b.oldestTs) b.oldestTs = ts;
        };
        addTo(w7d);
        if (ts >= cutoff5h) addTo(w5h);
      }
    }
  }

  const finalize = (b, windowMs, refTurns) => ({
    turns: b.turns,
    conversations: b.convs.size,
    inputTokens: b.inputTokens,
    cacheReadTokens: b.cacheReadTokens,
    outputTokens: b.outputTokens,
    totalTokens: b.totalTokens,
    pct: Math.min(100, Math.round((b.turns / refTurns) * 100)),
    resetInSec: b.oldestTs ? Math.max(0, Math.round((b.oldestTs + windowMs - now) / 1000)) : 0,
  });

  return {
    source: 'local-transcripts',
    updatedAt: new Date(now).toISOString(),
    window5h: finalize(w5h, FIVE_HOURS_MS, REF_5H_TURNS),
    window7d: finalize(w7d, SEVEN_DAYS_MS, REF_7D_TURNS),
  };
}

export class AtelierServer {
  constructor(options) {
    this.store = options.store;
    this.vault = options.vault;
    this.injector = options.injector || null;
    this.cdpPort = options.cdpPort || null;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.defaultSteamRoots = options.defaultSteamRoots || null;
    this.brainDir = options.brainDir ? path.resolve(options.brainDir) : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
    this.onBroadcast = options.onBroadcast || null;
    this.onTriggerCdpBurst = typeof options.onTriggerCdpBurst === 'function' ? options.onTriggerCdpBurst : null;
    this.getDaemonPerf = typeof options.getDaemonPerf === 'function' ? options.getDaemonPerf : null;
    this.ffmpegPath = options.ffmpegPath;
    this.ffprobePath = options.ffprobePath;
    this.ecoTranscodeFn = typeof options.ecoTranscodeFn === 'function' ? options.ecoTranscodeFn : null;
    this.spritesheetConvertFn = typeof options.spritesheetConvertFn === 'function' ? options.spritesheetConvertFn : null;
    this.thumbGenFn = typeof options.thumbGenFn === 'function' ? options.thumbGenFn : null;
    this.hardwareProfileProvider =
      typeof options.hardwareProfileProvider === 'function' ? options.hardwareProfileProvider : null;
    this.thumbsDir = path.join(this.store.paths.dataDir, 'thumbs');
    this.probeCachePath = path.join(this.store.paths.dataDir, 'media-probe-cache.json');
    this.uploadTmpDir = path.join(this.vault.wallpapersDir, '.tmp-uploads');
    this._weToolsReadyCache = { ts: 0, available: null };
    this.autostartOptions = options.autostartOptions || {};
    this.desktopLauncher =
      typeof options.desktopLauncher === 'function' ? options.desktopLauncher : launchNativeDesktopStudio;
    this.desktopStatusProvider =
      typeof options.desktopStatusProvider === 'function' ? options.desktopStatusProvider : getDesktopStatus;
    this.desktopWallpaperResolver =
      typeof options.desktopWallpaperResolver === 'function'
        ? options.desktopWallpaperResolver
        : resolveDesktopWallpaper;
    this.weScanTtlMs = options.weScanTtlMs ?? WE_SCAN_CACHE_TTL_MS;
    this.maxHotMediaBytes = options.maxHotMediaBytes ?? MAX_HOT_MEDIA_CACHE_BYTES;
    const rawMaxUpload = Number(options.maxMediaUploadBytes);
    this.maxMediaUploadBytes = Number.isFinite(rawMaxUpload) && rawMaxUpload > 0 ? rawMaxUpload : MAX_MEDIA_UPLOAD_BODY;

    this.server = null;
    this.port = null;
    this.sseClients = new Set();
    this.audioSseClients = new Set();
    this.audioSyncBinDir = path.join(this.store.paths.dataDir, 'bin');
    this.audioSync = options.audioSync || null;
    this.audioCapabilityDetector =
      typeof options.detectAudioSyncCapability === 'function' ? options.detectAudioSyncCapability : null;
    this._audioSyncModule = null;
    this._audioSyncModulePromise = null;
    this._audioFrameListener = null;
    this._audioCapabilityCache = null;
    this.autoUpdater = options.autoUpdater || null;
    this.disableAutoUpdateCheck = Boolean(
      options.disableAutoUpdateCheck || options.autoUpdateCheck === false || process.env.NODE_TEST_CONTEXT
    );
    this._autoUpdaterModule = null;
    this._autoUpdaterModulePromise = null;
    this._autoUpdaterStatusListener = null;
    this._lastUpdateCdpSig = '';
    this.heartbeatTimer = null;
    this.weIndex = new Map(); // item.id -> scanned item
    this.lastScan = null;
    this.weScanCacheTs = 0;
    this.weScanCacheSig = '';
    this.compiledCssCache = { key: '', css: '' };
    this.compiledSwarmCssCache = { key: '', css: '' };
    this.compiledCssCompileCount = 0;
    this.weScanExecCount = 0;
    this.cdpSyncInFlight = false;
    this._cdpSyncPromise = null;
    this.usageCache = { ts: 0, data: null };
    this.usageStatsCollector =
      options.usageStatsCollector ||
      new UsageStatsCollector({
        brainDir: this.brainDir,
        dataDir: this.store.paths.dataDir,
      });
    this.activeCaptureJob = null;
    this.activeEcoJob = null;
    this._thumbInFlight = new Map();
    this._thumbActiveCount = 0;
    this._thumbWaiters = [];
    this.activeMediaCache = null; // { vaultId, filePath, mimeType, size, mtimeMs, etag, buffer }
    this.activeMediaCacheHits = 0;
    this.activeMediaCacheLoads = 0;
    this._mediaWarmImmediate = null;
  }

  isFfmpegReady() {
    if (typeof this.ffmpegPath === 'string') {
      return Boolean(this.ffmpegPath && fs.existsSync(this.ffmpegPath));
    }
    return Boolean(findFfmpegPath());
  }

  getThumbCacheCount() {
    try {
      if (!fs.existsSync(this.thumbsDir)) return 0;
      return fs.readdirSync(this.thumbsDir).filter((f) => f.endsWith('.jpg')).length;
    } catch {
      return 0;
    }
  }

  removeThumbsForVaultId(vaultId) {
    try {
      if (!fs.existsSync(this.thumbsDir)) return;
      const prefix = `${String(vaultId || '').replace(/[^a-zA-Z0-9._-]/g, '-')}-`;
      for (const name of fs.readdirSync(this.thumbsDir)) {
        if (name.startsWith(prefix) && name.endsWith('.jpg')) {
          fs.rmSync(path.join(this.thumbsDir, name), { force: true });
        }
      }
    } catch {
      // Non-fatal cleanup error
    }
  }

  // shortcut: max 3 concurrent ffmpeg thumbnail jobs in-process, raise or offload to worker if vault > 200 items
  async _runThumbLimited(fn) {
    if (this._thumbActiveCount >= 3) {
      await new Promise((resolve) => this._thumbWaiters.push(resolve));
    }
    this._thumbActiveCount++;
    try {
      return await fn();
    } finally {
      this._thumbActiveCount--;
      const next = this._thumbWaiters.shift();
      if (next) next();
    }
  }

  async serveThumbnail(req, res, vaultId, preferredRel, origin) {
    const item = this.vault.get(vaultId);
    if (!item) {
      return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
    }

    const previewCandidate =
      !preferredRel && item.previewRel ? this.vault.resolveMediaFile(vaultId, item.previewRel) : null;
    const source =
      (preferredRel ? this.vault.resolveMediaFile(vaultId, preferredRel) : null) ||
      (previewCandidate && previewCandidate.mimeType.startsWith('image/') ? previewCandidate : null) ||
      this.vault.resolveMediaFile(vaultId, '') ||
      (item.previewRel ? this.vault.resolveMediaFile(vaultId, item.previewRel) : null);
    if (!source) {
      return sendJson(res, 404, { error: 'Media not found' }, origin);
    }

    let stat;
    try {
      stat = fs.statSync(source.filePath);
    } catch {
      return sendJson(res, 404, { error: 'Media not found' }, origin);
    }

    const isSmallStaticImage =
      (source.mimeType === 'image/jpeg' ||
        source.mimeType === 'image/png' ||
        source.mimeType === 'image/webp' ||
        source.mimeType === 'image/avif' ||
        source.mimeType === 'image/bmp') &&
      stat.size <= THUMB_THRESHOLD_BYTES;
    if (isSmallStaticImage) {
      return streamFileWithRange(req, res, source.filePath, source.mimeType, { 'X-Atelier-Thumb': 'fallback' });
    }

    const safeId = String(vaultId).replace(/[^a-zA-Z0-9._-]/g, '-');
    const thumbFile = `${safeId}-${Math.trunc(stat.mtimeMs)}-${stat.size}.jpg`;
    const thumbPath = path.resolve(this.thumbsDir, thumbFile);

    if (isPathInside(this.thumbsDir, thumbPath)) {
      if (fs.existsSync(thumbPath)) {
        try {
          if (fs.statSync(thumbPath).size >= 128) {
            return streamFileWithRange(req, res, thumbPath, 'image/jpeg', { 'X-Atelier-Thumb': 'cached' });
          }
        } catch {
          // Regenerate if unreadable
        }
      }

      const canGenerate = Boolean(this.thumbGenFn || this.isFfmpegReady());
      if (canGenerate) {
        let job = this._thumbInFlight.get(thumbPath);
        if (!job) {
          const genFn = this.thumbGenFn || generateThumbnailFile;
          job = this._runThumbLimited(() =>
            genFn({
              inputPath: source.filePath,
              outputPath: thumbPath,
              ffmpegPath: this.ffmpegPath,
              maxWidth: 480,
            })
          ).finally(() => {
            this._thumbInFlight.delete(thumbPath);
          });
          this._thumbInFlight.set(thumbPath, job);
        }

        try {
          await job;
          if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size >= 128) {
            return streamFileWithRange(req, res, thumbPath, 'image/jpeg', { 'X-Atelier-Thumb': 'generated' });
          }
        } catch {
          // Graceful fallback to preview or original below
        }
      }
    }

    if (item.previewRel && item.previewRel !== preferredRel) {
      const previewResolved = this.vault.resolveMediaFile(vaultId, item.previewRel);
      if (previewResolved) {
        try {
          const pStat = fs.statSync(previewResolved.filePath);
          if (pStat.isFile() && pStat.size > 0 && pStat.size < stat.size) {
            return streamFileWithRange(req, res, previewResolved.filePath, previewResolved.mimeType, {
              'X-Atelier-Thumb': 'fallback',
            });
          }
        } catch {
          // Ignore and serve source
        }
      }
    }

    return streamFileWithRange(req, res, source.filePath, source.mimeType, { 'X-Atelier-Thumb': 'fallback' });
  }

  isWeCaptureToolsReady() {
    const now = Date.now();
    if (this._weToolsReadyCache.available !== null && now - this._weToolsReadyCache.ts < 60000) {
      return this._weToolsReadyCache.available;
    }
    try {
      const avail = Boolean(detectCaptureTools({ ffmpeg: this.ffmpegPath }).available);
      this._weToolsReadyCache = { ts: now, available: avail };
      return avail;
    } catch {
      return false;
    }
  }

  invalidateAdvisorProbeCache(vaultId) {
    if (!vaultId) return;
    try {
      invalidateProbeCacheForPath(path.join(this.vault.wallpapersDir, vaultId), this.probeCachePath);
    } catch {
      // Non-fatal cache invalidation error
    }
  }

  /**
   * Receives a wallpaper upload via either memory-safe streaming to disk (raw binary + X-Filename)
   * or backward-compatible JSON base64 (`application/json`).
   */
  async receiveMediaUpload(req, { videosOnly = false } = {}) {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const jsonLimit = Math.min(this.maxMediaUploadBytes, MAX_JSON_UPLOAD_BODY);
      const raw = await readBodyBuffer(req, jsonLimit);
      const parsed = parseMediaUploadPayload(req, raw, { videosOnly });
      return {
        filename: parsed.filename,
        buffer: parsed.buffer,
        title: parsed.title,
        tempFilePath: '',
        moveFile: false,
      };
    }

    if (contentType.includes('multipart/form-data') && !req.headers['x-filename']) {
      throw createHttpError(
        400,
        'Send raw binary file stream with X-Filename header or application/json payload',
        'UNSUPPORTED_CONTENT_TYPE'
      );
    }

    const decodedName = decodeHeaderValue(req.headers['x-filename'], 'X-Filename');
    const validated = validateUploadFilename(decodedName, { videosOnly });

    let title = '';
    const rawTitle = req.headers['x-title'];
    if (rawTitle !== undefined && rawTitle !== null) {
      try {
        title = decodeURIComponent(String(rawTitle));
      } catch {
        title = String(rawTitle);
      }
    }

    const streamed = await streamRequestToTempFile(req, {
      tempDir: this.uploadTmpDir,
      maxBytes: this.maxMediaUploadBytes,
    });

    return {
      filename: validated.filename,
      filePath: streamed.tempFilePath,
      tempFilePath: streamed.tempFilePath,
      title,
      moveFile: true,
    };
  }

  buildAdvisorSnapshot({ forceRefresh = false } = {}) {
    const hardware = this.hardwareProfileProvider
      ? this.hardwareProfileProvider({ forceRefresh })
      : detectHardwareProfile({ forceRefresh });
    const cfg = this.store.get();
    const vaultItems = this.vault.list();
    const analysis = analyzeVaultWallpapers(vaultItems, hardware, cfg, {
      wallpapersDir: this.vault.wallpapersDir,
      dataDir: this.store.paths.dataDir,
      cachePath: this.probeCachePath,
      ffprobePath: this.ffprobePath,
      canCaptureWe: this.isWeCaptureToolsReady(),
      forceRefresh,
    });
    return {
      ...analysis,
      profiles: VIDEO_PROFILES,
    };
  }

  buildPerfSnapshot() {
    const mem = process.memoryUsage();
    const cfg = this.store.get();
    const cdpStatus = this.injector ? this.injector.getStatus() : { connected: false, targetCount: 0 };
    const injStats = this.injector?.stats || {};
    const daemonPerf = this.getDaemonPerf ? this.getDaemonPerf() : {};
    const activeRaw = cfg.wallpaper?.activeId ? this.vault.get(cfg.wallpaper.activeId) : null;
    const activeEnriched = activeRaw ? this.vault.enrichItem(activeRaw) : null;
    const desktopActive =
      !activeEnriched && cfg.wallpaper?.enabled && isDesktopWallpaperActiveId(cfg.wallpaper.activeId)
        ? this.getDesktopWallpaper()
        : null;

    return {
      daemonRssMb: Math.round((mem.rss / 1048576) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
      runtimeBundleBytes: Number(this.injector?.runtimeBytes) || 0,
      cdpPollIntervalMs: Number(daemonPerf?.cdpPollIntervalMs) || 0,
      cdpConnected: Boolean(cdpStatus.connected),
      targetCount: Number(cdpStatus.targetCount) || 0,
      noopReconcileCount: Number(injStats.noopReconcileCount) || 0,
      injectCount: Number(injStats.injectCount) || 0,
      activeWallpaper: activeEnriched
        ? {
            id: activeEnriched.id,
            title: activeEnriched.title,
            kind: activeEnriched.kind,
            sizeBytes: activeEnriched.sizeBytes,
            ecoOptimized: Boolean(activeEnriched.ecoOptimized),
            ecoRecommended: Boolean(activeEnriched.ecoRecommended),
          }
        : desktopActive?.available
          ? {
              id: DESKTOP_WALLPAPER_ID,
              title: 'Desktop Wallpaper',
              kind: 'desktop',
              sizeBytes: desktopActive.sizeBytes,
              ecoOptimized: true,
              ecoRecommended: false,
            }
          : null,
      ecoMode: cfg.wallpaper?.ecoMode !== false,
      thumbCacheCount: this.getThumbCacheCount(),
      ffmpegAvailable: this.isFfmpegReady(),
    };
  }

  _normalizeMediaPathKey(filePath) {
    const resolved = path.resolve(String(filePath || ''));
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }

  evictActiveMediaCache() {
    this.activeMediaCache = null;
  }

  /**
   * Loads or validates the lean in-RAM hot cache for the currently active wallpaper's primary media.
   * Auto-invalidates when activeId, file path, mtimeMs, or size changes, or when > maxHotMediaBytes.
   */
  getHotActiveMedia(requestedVaultId = null, requestedFilePath = null) {
    const wpCfg = this.store.get()?.wallpaper;
    if (!wpCfg || !wpCfg.enabled || !wpCfg.activeId) {
      this.activeMediaCache = null;
      return null;
    }

    const activeId = String(wpCfg.activeId);
    if (this.activeMediaCache && this.activeMediaCache.vaultId !== activeId) {
      this.activeMediaCache = null;
    }

    if (requestedVaultId && requestedVaultId !== activeId) {
      return null;
    }

    const primary = this.vault.resolveMediaFile(activeId, '');
    if (!primary) {
      this.activeMediaCache = null;
      return null;
    }

    const primaryKey = this._normalizeMediaPathKey(primary.filePath);
    if (requestedFilePath && this._normalizeMediaPathKey(requestedFilePath) !== primaryKey) {
      return null;
    }

    let stat;
    try {
      stat = fs.statSync(primary.filePath);
    } catch {
      this.activeMediaCache = null;
      return null;
    }

    if (!stat.isFile() || stat.size === 0 || stat.size > this.maxHotMediaBytes) {
      this.activeMediaCache = null;
      return null;
    }

    if (
      this.activeMediaCache &&
      this.activeMediaCache.vaultId === activeId &&
      this.activeMediaCache.pathKey === primaryKey &&
      this.activeMediaCache.size === stat.size &&
      this.activeMediaCache.mtimeMs === stat.mtimeMs
    ) {
      if (requestedVaultId) this.activeMediaCacheHits++;
      return this.activeMediaCache;
    }

    try {
      const buffer = fs.readFileSync(primary.filePath);
      this.activeMediaCache = {
        vaultId: activeId,
        filePath: primary.filePath,
        pathKey: primaryKey,
        mimeType: primary.mimeType,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        etag: `"${stat.size}-${Math.trunc(stat.mtimeMs)}"`,
        buffer,
      };
      this.activeMediaCacheLoads++;
      return this.activeMediaCache;
    } catch {
      this.activeMediaCache = null;
      return null;
    }
  }

  warmActiveMediaCache() {
    try {
      return Boolean(this.getHotActiveMedia());
    } catch {
      return false;
    }
  }

  getStudioUrl() {
    return `http://127.0.0.1:${this.port || this.store.get().ui.studioPort}`;
  }

  getCompiledCss(config, customCss, preSerializedConfig) {
    const cfgJson = typeof preSerializedConfig === 'string' ? preSerializedConfig : JSON.stringify(config || {});
    const cssText = String(customCss || '');
    const key = crypto
      .createHash('sha256')
      .update(cfgJson)
      .update('\0')
      .update(cssText)
      .digest('hex');
    if (this.compiledCssCache.key === key) {
      return this.compiledCssCache.css;
    }
    const compiled = themeCompiler.compileThemeCss(config, cssText);
    this.compiledCssCache = { key, css: compiled };
    this.compiledCssCompileCount++;
    return compiled;
  }

  getCompiledSwarmCss(config, preSerializedConfig) {
    const cfgJson = typeof preSerializedConfig === 'string' ? preSerializedConfig : JSON.stringify(config || {});
    const key = crypto.createHash('sha256').update(cfgJson).digest('hex');
    if (this.compiledSwarmCssCache.key === key) {
      return this.compiledSwarmCssCache.css;
    }
    const compiled =
      typeof themeCompiler.compileSwarmCss === 'function'
        ? String(themeCompiler.compileSwarmCss(config) || '')
        : '';
    this.compiledSwarmCssCache = { key, css: compiled };
    return compiled;
  }

  getDesktopWallpaper(options = {}) {
    try {
      const resolved = this.desktopWallpaperResolver(options);
      if (resolved && resolved.available && resolved.filePath) {
        return resolved;
      }
    } catch {
      // Non-fatal: desktop wallpaper may be unavailable on non-Windows hosts
    }
    return {
      available: false,
      filePath: '',
      mimeType: '',
      sizeBytes: 0,
      mtimeMs: 0,
      versionKey: '',
    };
  }

  async ensureAudioSyncModule() {
    if (this._audioSyncModule) return this._audioSyncModule;
    if (!this._audioSyncModulePromise) {
      this._audioSyncModulePromise = import('../wallpaper/audio-sync.mjs')
        .then((mod) => {
          this._audioSyncModule = mod;
          return mod;
        })
        .catch(() => null);
    }
    return this._audioSyncModulePromise;
  }

  _attachAudioSyncListener(service) {
    if (!service || typeof service.on !== 'function' || this._audioFrameListener) return;
    this._audioFrameListener = (frame) => {
      this._broadcastAudioFrame(frame);
    };
    service.on('frame', this._audioFrameListener);
  }

  _broadcastAudioFrame(frame) {
    if (this.audioSseClients.size === 0 || !frame) return;
    let payload;
    try {
      payload = `data: ${JSON.stringify(frame)}\n\n`;
    } catch {
      return;
    }
    for (const client of this.audioSseClients) {
      if (!client || client.writableEnded || client.destroyed) {
        this.audioSseClients.delete(client);
        continue;
      }
      try {
        client.write(payload);
      } catch {
        this.audioSseClients.delete(client);
      }
    }
  }

  async ensureAudioSync() {
    if (this.audioSync) {
      this._attachAudioSyncListener(this.audioSync);
      return this.audioSync;
    }
    const mod = await this.ensureAudioSyncModule();
    if (!mod || typeof mod.AudioSyncService !== 'function') {
      return null;
    }
    const wpCfg = this.store.get()?.wallpaper || {};
    this.audioSync = new mod.AudioSyncService({
      binDir: this.audioSyncBinDir,
      sensitivity: Number(wpCfg.audioSensitivity ?? 1.2),
    });
    if (typeof this.audioSync.setConfig === 'function') {
      this.audioSync.setConfig({
        enabled: wpCfg.audioSync !== false,
        sensitivity: Number(wpCfg.audioSensitivity ?? 1.2),
      });
    }
    this._attachAudioSyncListener(this.audioSync);
    return this.audioSync;
  }

  syncAudioConfig(cfg = null) {
    if (!this.audioSync || typeof this.audioSync.setConfig !== 'function') return;
    const wpCfg = (cfg || this.store.get())?.wallpaper || {};
    try {
      this.audioSync.setConfig({
        enabled: wpCfg.audioSync !== false,
        sensitivity: Number(wpCfg.audioSensitivity ?? 1.2),
      });
    } catch {
      // Non-fatal audio config sync error
    }
  }

  getAudioSyncSummary(config = null) {
    const wpCfg = (config || this.store.get())?.wallpaper || {};
    const supported = this._audioCapabilityCache
      ? Boolean(this._audioCapabilityCache.supported)
      : this.audioSync && typeof this.audioSync.getStatus === 'function'
        ? this.audioSync.getStatus()?.supported !== false
        : process.platform === 'win32';
    return {
      supported,
      enabled: wpCfg.audioSync !== false,
      sensitivity: Number(wpCfg.audioSensitivity ?? 1.2),
      visualizer: wpCfg.audioVisualizer || 'auto',
    };
  }

  async getAudioStatusPayload() {
    const mod = await this.ensureAudioSyncModule();
    let capability;
    try {
      if (this.audioCapabilityDetector) {
        capability = this.audioCapabilityDetector(this.audioSyncBinDir);
      } else if (mod && typeof mod.detectAudioSyncCapability === 'function') {
        capability = mod.detectAudioSyncCapability(this.audioSyncBinDir);
      } else {
        capability = {
          supported: false,
          cscPath: '',
          binaryPath: path.join(this.audioSyncBinDir, 'atelier-audio-tap.exe'),
          reason: 'Audio sync engine unavailable',
        };
      }
    } catch (err) {
      capability = {
        supported: false,
        cscPath: '',
        binaryPath: path.join(this.audioSyncBinDir, 'atelier-audio-tap.exe'),
        reason: err?.message || 'Audio sync capability check failed',
      };
    }
    this._audioCapabilityCache = capability;

    const wpCfg = this.store.get()?.wallpaper || {};
    const status =
      this.audioSync && typeof this.audioSync.getStatus === 'function'
        ? this.audioSync.getStatus()
        : {
            running: false,
            active: false,
            consumers: this.audioSseClients.size,
            supported: Boolean(capability?.supported),
            enabled: wpCfg.audioSync !== false,
            sensitivity: Number(wpCfg.audioSensitivity ?? 1.2),
          };
    const latestFrame =
      this.audioSync && typeof this.audioSync.getLatestFrame === 'function'
        ? this.audioSync.getLatestFrame()
        : null;
    return { capability, status, latestFrame };
  }

  formatVaultList() {
    return this.vault.list().map((item) => {
      const hasMotion =
        typeof item.hasMotion === 'boolean'
          ? item.hasMotion
          : Boolean(
              item.kind === 'video' ||
                item.kind === 'web' ||
                item.kind === 'scene-live' ||
                item.kind === 'scene-bundle' ||
                item.kind === 'scene-spritesheet'
            );
      const supportsAudioSync = Boolean(item.supportsAudioSync || item.audioMeta?.supported);
      const supportsMediaIntegration = Boolean(item.supportsMediaIntegration);
      const manifestRel =
        typeof item.manifestRel === 'string' && item.manifestRel
          ? item.manifestRel
          : item.kind === 'scene-live' || item.kind === 'scene-bundle'
            ? 'scene-bundle.json'
            : '';
      return {
        ...item,
        supportsAudioSync,
        supportsMediaIntegration,
        hasMotion,
        ...(manifestRel ? { manifestRel } : {}),
        ...(item.audioMeta ? { audioMeta: item.audioMeta } : {}),
      };
    });
  }

  async ensureAutoUpdaterModule() {
    if (this._autoUpdaterModule) return this._autoUpdaterModule;
    if (!this._autoUpdaterModulePromise) {
      this._autoUpdaterModulePromise = import('../updater/auto-updater.mjs')
        .then((mod) => {
          this._autoUpdaterModule = mod;
          return mod;
        })
        .catch(() => null);
    }
    return this._autoUpdaterModulePromise;
  }

  _attachAutoUpdaterListener(updater) {
    if (!updater || typeof updater.on !== 'function' || this._autoUpdaterStatusListener) return;
    this._autoUpdaterStatusListener = (status) => {
      if (!status || typeof status !== 'object') return;
      this.broadcast('update-status', status);
      const sig = `${status.state || ''}|${Boolean(status.updateAvailable)}|${Boolean(status.restartRequired)}|${Boolean(status.isSkipped)}|${status.latestVersion || ''}|${status.currentVersion || ''}|${status.channel || ''}`;
      if (sig !== this._lastUpdateCdpSig) {
        this._lastUpdateCdpSig = sig;
        if (
          status.updateAvailable ||
          status.restartRequired ||
          status.state === 'up-to-date' ||
          status.state === 'restarting' ||
          status.state === 'error'
        ) {
          this.syncCdpIfConfigured().catch(() => {});
        }
      }
    };
    updater.on('status', this._autoUpdaterStatusListener);
  }

  async ensureAutoUpdater() {
    if (this.autoUpdater) {
      this._attachAutoUpdaterListener(this.autoUpdater);
      return this.autoUpdater;
    }
    const mod = await this.ensureAutoUpdaterModule();
    if (!mod || typeof mod.AutoUpdater !== 'function') {
      return null;
    }
    const cfg = this.store.get();
    this.autoUpdater = new mod.AutoUpdater({
      repoRoot: REPO_ROOT,
      dataDir: this.store.paths.dataDir,
      autoUpdate: cfg?.ui?.autoUpdate !== false,
      channel: cfg?.ui?.updateChannel || 'latest',
      ...(typeof this.fetchImpl === 'function' ? { fetchImpl: this.fetchImpl } : {}),
    });
    this._attachAutoUpdaterListener(this.autoUpdater);
    return this.autoUpdater;
  }

  syncAutoUpdaterConfig(cfg = null) {
    if (!this.autoUpdater) return;
    const resolved = cfg || this.store.get();
    const enabled = resolved?.ui?.autoUpdate !== false;
    const channel = resolved?.ui?.updateChannel || 'latest';
    try {
      if (typeof this.autoUpdater.setAutoUpdate === 'function') {
        this.autoUpdater.setAutoUpdate(enabled);
      }
      if (typeof this.autoUpdater.setChannel === 'function') {
        this.autoUpdater.setChannel(channel);
      }
    } catch {
      // Non-fatal auto-updater config sync error
    }
  }

  getUpdateStatusSnapshot(config = null) {
    if (this.autoUpdater && typeof this.autoUpdater.getStatus === 'function') {
      return this.autoUpdater.getStatus();
    }
    const cfg = config || this.store.get();
    return {
      currentVersion: REPO_PKG_VERSION,
      currentSha: null,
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
      autoUpdate: cfg?.ui?.autoUpdate !== false,
      installMode: fs.existsSync(path.join(REPO_ROOT, '.git')) ? 'git' : 'zip',
      stage: null,
      downloadedBytes: 0,
      totalBytes: null,
      channel: cfg?.ui?.updateChannel || 'latest',
      canRollback: false,
      rollbackInfo: null,
      skippedVersion: null,
      isSkipped: false,
      justUpdated: null,
      rateLimitResetAt: null,
      dirtyFiles: [],
    };
  }

  getUsageStatsSnapshot({ refresh = false } = {}) {
    if (!this.usageStatsCollector || typeof this.usageStatsCollector.getStats !== 'function') {
      return null;
    }
    return this.usageStatsCollector.getStats({ refresh: Boolean(refresh) });
  }

  buildRuntimePayload() {
    const config = this.store.get();
    const customCss = this.store.getCustomCss();
    const cfgJson = JSON.stringify(config || {});
    const desktopWallpaper = toPublicDesktopWallpaperMeta(this.getDesktopWallpaper());
    return {
      config,
      customCss,
      compiledCss: this.getCompiledCss(config, customCss, cfgJson),
      compiledSwarmCss: this.getCompiledSwarmCss(config, cfgJson),
      vault: this.formatVaultList(),
      desktopWallpaper,
      audioSyncStatus: this.getAudioSyncSummary(config),
      updateStatus: this.getUpdateStatusSnapshot(config),
      presets: listPresets(),
      studioUrl: this.getStudioUrl(),
      cdpStatus: this.injector ? this.injector.getStatus() : { connected: false, port: null, targetCount: 0 },
    };
  }

  scanWeLibrary(options = {}) {
    const force = options.force === true;
    const cfg = this.store.get();
    const installedKeys = this.vault.sourceKeySet();
    const sig = JSON.stringify([
      Boolean(cfg.wallpaperEngine.autoDiscover),
      Array.isArray(cfg.wallpaperEngine.customPaths) ? cfg.wallpaperEngine.customPaths : [],
      [...installedKeys].sort(),
    ]);
    const now = Date.now();
    if (!force && this.lastScan && this.weScanCacheSig === sig && now - this.weScanCacheTs < this.weScanTtlMs) {
      return this.lastScan;
    }

    const result = scanWallpaperEngineLibrary({
      autoDiscover: cfg.wallpaperEngine.autoDiscover,
      customPaths: cfg.wallpaperEngine.customPaths,
      defaultRoots: this.defaultSteamRoots,
      installedSourceKeys: installedKeys,
    });
    this.weIndex.clear();
    for (const item of result.items) {
      this.weIndex.set(item.id, item);
    }
    this.lastScan = result;
    this.weScanCacheTs = now;
    this.weScanCacheSig = sig;
    this.weScanExecCount++;
    return result;
  }

  broadcast(eventName, payload = null) {
    const data = payload || this.buildRuntimePayload();
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(frame);
      } catch {
        this.sseClients.delete(res);
      }
    }
    if (typeof this.onBroadcast === 'function') {
      this.onBroadcast(eventName, data);
    }
  }

  async syncCdpIfConfigured(extraOptions = {}) {
    if (!this.injector) return null;
    if (extraOptions.reconcileOnly && this._cdpSyncPromise) {
      return this.injector.getStatus();
    }
    if (this._cdpSyncPromise) {
      await this._cdpSyncPromise.catch(() => {});
    }

    const run = (async () => {
      this.cdpSyncInFlight = true;
      try {
        return await this.injector.syncAuto(this.buildRuntimePayload(), {
          port: this.cdpPort,
          wallpapersDir: this.vault.wallpapersDir,
          desktopWallpaper: this.getDesktopWallpaper(),
          ...extraOptions,
        });
      } finally {
        this.cdpSyncInFlight = false;
      }
    })();

    this._cdpSyncPromise = run;
    try {
      return await run;
    } finally {
      if (this._cdpSyncPromise === run) {
        this._cdpSyncPromise = null;
      }
    }
  }

  getAutostartContext() {
    return {
      dataDir: this.store.paths.dataDir,
      port: this.port || this.store.get().ui.studioPort,
      ...this.autostartOptions,
    };
  }

  async handleRequest(req, res) {
    const host = req.headers.host;
    const origin = req.headers.origin;

    if (!isAllowedHost(host)) {
      return sendJson(res, 403, { error: 'Forbidden host' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !isAllowedOrigin(origin)) {
      return sendJson(res, 403, { error: 'Forbidden origin' });
    }

    if (req.method === 'OPTIONS') {
      if (!isAllowedOrigin(origin)) return sendJson(res, 403, { error: 'Forbidden origin' });
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin || '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Filename, X-Title',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${host}`);
    const pathname = url.pathname;

    try {
      // Static Studio files & assets
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        return sendText(res, 200, fs.readFileSync(path.join(STUDIO_DIR, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && pathname === '/assets/logo.svg') {
        return sendText(res, 200, fs.readFileSync(path.join(ASSETS_DIR, 'logo.svg'), 'utf8'), 'image/svg+xml');
      }
      if (req.method === 'GET' && pathname === '/assets/antigravity-enhanced-logo.svg') {
        const heroLogo = path.join(ASSETS_DIR, 'antigravity-enhanced-logo.svg');
        if (fs.existsSync(heroLogo)) {
          return sendText(res, 200, fs.readFileSync(heroLogo, 'utf8'), 'image/svg+xml');
        }
      }
      if (req.method === 'GET' && pathname === '/favicon.ico') {
        const { iconPath } = getDesktopPaths({ dataDir: this.store.paths.dataDir });
        if (fs.existsSync(iconPath)) {
          const icoBuf = fs.readFileSync(iconPath);
          res.writeHead(200, {
            'Content-Type': 'image/x-icon',
            'Content-Length': String(icoBuf.length),
            'Cache-Control': 'public, max-age=3600',
          });
          res.end(icoBuf);
          return;
        }
      }
      if (req.method === 'GET' && /^\/[a-z0-9._-]+\.(?:js|css)$/i.test(pathname)) {
        const filePath = path.resolve(STUDIO_DIR, pathname.slice(1));
        if (isPathInside(STUDIO_DIR, filePath) && fs.existsSync(filePath)) {
          return sendText(res, 200, fs.readFileSync(filePath, 'utf8'), getMimeType(filePath));
        }
      }

      // SSE events
      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...(origin && isAllowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ studioUrl: this.getStudioUrl() })}\n\n`);
        this.sseClients.add(res);
        req.on('close', () => this.sseClients.delete(res));
        return;
      }

      // Real-time WASAPI Audio Sync endpoints
      if (req.method === 'GET' && pathname === '/api/audio/status') {
        if (origin && !isAllowedOrigin(origin)) {
          return sendJson(res, 403, { error: 'Forbidden origin' });
        }
        const payload = await this.getAudioStatusPayload();
        return sendJson(res, 200, payload, origin);
      }

      if (req.method === 'GET' && pathname === '/api/audio/stream') {
        if (origin && !isAllowedOrigin(origin)) {
          return sendJson(res, 403, { error: 'Forbidden origin' });
        }
        const audioSync = await this.ensureAudioSync();
        this.syncAudioConfig();
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          ...(origin && isAllowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
        });
        res.flushHeaders?.();
        res.write(': connected\n\n');
        this.audioSseClients.add(res);

        let cleanedUp = false;
        const cleanup = () => {
          if (cleanedUp) return;
          cleanedUp = true;
          this.audioSseClients.delete(res);
          try {
            audioSync?.removeConsumer?.();
          } catch {
            // Non-fatal consumer detach error
          }
        };
        req.on('close', cleanup);
        res.on('close', cleanup);

        try {
          audioSync?.addConsumer?.();
          const latest = audioSync?.getLatestFrame?.();
          if (latest && !cleanedUp && !res.writableEnded) {
            res.write(`data: ${JSON.stringify(latest)}\n\n`);
          }
        } catch {
          // Non-fatal audio start error; keep SSE stream open cleanly
        }
        return;
      }

      // GitHub Auto-Update endpoints
      if (req.method === 'GET' && pathname === '/api/update/status') {
        if (origin && !isAllowedOrigin(origin)) {
          return sendJson(res, 403, { error: 'Forbidden origin' });
        }
        const updater = await this.ensureAutoUpdater();
        const status = updater && typeof updater.getStatus === 'function' ? updater.getStatus() : this.getUpdateStatusSnapshot();
        return sendJson(res, 200, status, origin);
      }

      if (req.method === 'POST' && pathname === '/api/update/check') {
        const updater = await this.ensureAutoUpdater();
        if (!updater || typeof updater.checkForUpdates !== 'function') {
          return sendJson(res, 503, { error: 'Auto-updater unavailable' }, origin);
        }
        const body = await readJsonBody(req).catch(() => ({}));
        if (typeof body?.channel === 'string' && typeof updater.setChannel === 'function') {
          updater.setChannel(body.channel);
        }
        const status = await updater.checkForUpdates({ force: body?.force !== false });
        this.broadcast('update-status', status);
        await this.syncCdpIfConfigured().catch(() => {});
        return sendJson(res, 200, status, origin);
      }

      if (req.method === 'POST' && pathname === '/api/update/apply') {
        const updater = await this.ensureAutoUpdater();
        if (!updater || typeof updater.applyUpdate !== 'function') {
          return sendJson(res, 503, { error: 'Auto-updater unavailable' }, origin);
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const restartAntigravity = body?.restartAntigravity !== false;
        const restartDaemon = body?.restartDaemon !== false;
        const dryRun = body?.dryRun === true;
        const force = body?.force === true;
        const result = await updater.applyUpdate({ restartAntigravity, restartDaemon, dryRun, force });
        const status = result?.status || updater.getStatus();
        this.broadcast('update-status', status);
        return sendJson(res, result?.ok === false ? 409 : 200, result, origin);
      }

      if (req.method === 'POST' && pathname === '/api/update/rollback') {
        const updater = await this.ensureAutoUpdater();
        if (!updater || typeof updater.rollbackUpdate !== 'function') {
          return sendJson(res, 503, { error: 'Auto-updater rollback unavailable' }, origin);
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const restartAntigravity = body?.restartAntigravity === true;
        const restartDaemon = body?.restartDaemon !== false;
        const force = body?.force === true;
        const result = await updater.rollbackUpdate({ restartAntigravity, restartDaemon, force });
        const status = result?.status || updater.getStatus();
        this.broadcast('update-status', status);
        return sendJson(res, result?.ok === false ? 409 : 200, result, origin);
      }

      if (req.method === 'POST' && pathname === '/api/update/skip') {
        const updater = await this.ensureAutoUpdater();
        if (!updater) {
          return sendJson(res, 503, { error: 'Auto-updater unavailable' }, origin);
        }
        const body = await readJsonBody(req).catch(() => ({}));
        let status;
        if (body?.clear === true || body?.version === null) {
          status = typeof updater.clearSkippedUpdate === 'function' ? updater.clearSkippedUpdate() : updater.getStatus();
        } else {
          status = typeof updater.skipUpdate === 'function' ? updater.skipUpdate(body?.version || null) : updater.getStatus();
        }
        this.broadcast('update-status', status);
        await this.syncCdpIfConfigured().catch(() => {});
        return sendJson(res, 200, status, origin);
      }

      if (req.method === 'POST' && pathname === '/api/update/ack') {
        const updater = await this.ensureAutoUpdater();
        if (!updater) {
          return sendJson(res, 503, { error: 'Auto-updater unavailable' }, origin);
        }
        const status = typeof updater.acknowledgeUpdate === 'function' ? updater.acknowledgeUpdate() : updater.getStatus();
        this.broadcast('update-status', status);
        return sendJson(res, 200, status, origin);
      }

      // Health
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          studioUrl: this.getStudioUrl(),
          cdpStatus: this.injector ? this.injector.getStatus() : { connected: false },
        }, origin);
      }

      // Real-time performance & resource telemetry
      if (req.method === 'GET' && pathname === '/api/perf') {
        return sendJson(res, 200, this.buildPerfSnapshot(), origin);
      }

      // Hardware-aware wallpaper risk advisor & conversion planner
      if (req.method === 'GET' && pathname === '/api/advisor') {
        const forceRefresh = url.searchParams.get('refresh') === '1';
        return sendJson(res, 200, this.buildAdvisorSnapshot({ forceRefresh }), origin);
      }

      // Native Desktop Studio App endpoints
      if (req.method === 'GET' && pathname === '/api/studio/desktop-status') {
        const forceRefresh = url.searchParams.get('refresh') === '1';
        const status = await this.desktopStatusProvider({
          dataDir: this.store.paths.dataDir,
          ...(forceRefresh ? { forceRefresh: true } : {}),
        });
        return sendJson(res, 200, status, origin);
      }
      if (req.method === 'POST' && pathname === '/api/studio/open') {
        const result = await this.desktopLauncher({
          studioUrl: this.getStudioUrl(),
          dataDir: this.store.paths.dataDir,
        });
        return sendJson(res, 200, {
          ok: result?.ok !== false,
          mode: result?.mode || 'browser',
          pid: result?.pid ?? null,
          focused: Boolean(result?.focused),
          binaryPath: result?.binaryPath ?? null,
          ...(result?.distBinaryPath ? { distBinaryPath: result.distBinaryPath } : {}),
          ...(result?.code ? { code: result.code } : {}),
          ...(typeof result?.interactiveDesktop === 'boolean' ? { interactiveDesktop: result.interactiveDesktop } : {}),
          ...(result?.windowStation ? { windowStation: result.windowStation } : {}),
          ...(result?.desktopName ? { desktopName: result.desktopName } : {}),
          ...(result?.fallbackHint ? { fallbackHint: result.fallbackHint } : {}),
          ...(result?.url ? { url: result.url } : {}),
        }, origin);
      }

      // Context transcript estimate + breakdown & recent tok/s
      if (req.method === 'GET' && pathname === '/api/context') {
        const convId = String(url.searchParams.get('conversationId') || '').trim();
        if (!/^[0-9a-f-]{8,64}$/i.test(convId)) {
          return sendJson(res, 400, { error: 'Invalid conversationId' }, origin);
        }
        const transcriptPath = path.resolve(this.brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
        if (!isPathInside(this.brainDir, transcriptPath)) {
          return sendJson(res, 400, { error: 'Invalid conversationId path' }, origin);
        }
        if (!fs.existsSync(transcriptPath)) {
          return sendJson(res, 200, {
            source: 'unavailable',
            tokens: 0,
            bytes: 0,
            breakdown: null,
            speedTokPerSec: null,
            cacheHitRate: 0,
            maxContextTokens: 0,
            remainingTokens: 0,
          }, origin);
        }
        const { text, size, maxRead } = readTailUtf8(transcriptPath, 2 * 1024 * 1024);
        const scale = size > maxRead && maxRead > 0 ? size / maxRead : 1;
        const fallbackTokens = Math.round(estimateTokensFromText(text.length, 0) * scale);
        const { breakdown, speedTokPerSec } = summarizeTranscriptMetrics(text);
        const exactTokens = breakdown
          ? breakdown.inputTokens +
            breakdown.cacheReadTokens +
            breakdown.outputTokens +
            (breakdown.thinkingTokens || 0) +
            (breakdown.cacheCreationTokens || 0) +
            (breakdown.toolTokens || 0)
          : 0;
        const usedTokens = exactTokens > 0 ? exactTokens : fallbackTokens;
        const cfgOverride = Number(this.store?.get?.()?.composer?.contextMaxTokensOverride) || 0;
        const maxContextTokens =
          cfgOverride > 0 ? cfgOverride : detectModelBrand(breakdown?.model || '').contextWindow;
        const remainingTokens = Math.max(0, maxContextTokens - usedTokens);
        return sendJson(res, 200, {
          source: 'transcript',
          tokens: usedTokens,
          bytes: size,
          breakdown,
          inputTokens: breakdown?.inputTokens || 0,
          cacheReadTokens: breakdown?.cacheReadTokens || 0,
          outputTokens: breakdown?.outputTokens || 0,
          ...(breakdown?.thinkingTokens ? { thinkingTokens: breakdown.thinkingTokens } : {}),
          ...(breakdown?.cacheCreationTokens ? { cacheCreationTokens: breakdown.cacheCreationTokens } : {}),
          ...(breakdown?.toolTokens ? { toolTokens: breakdown.toolTokens } : {}),
          cacheHitRate: breakdown?.cacheHitRate || 0,
          maxContextTokens,
          remainingTokens,
          speedTokPerSec,
        }, origin);
      }

      // Rolling 5h & 7d usage summary
      if (req.method === 'GET' && pathname === '/api/usage') {
        const now = Date.now();
        if (!this.usageCache.data || now - this.usageCache.ts > USAGE_CACHE_TTL_MS) {
          this.usageCache = { ts: now, data: computeRollingUsage(this.brainDir) };
        }
        return sendJson(res, 200, this.usageCache.data, origin);
      }

      // Full local Antigravity Activity + Active Days + Total Token Usage analytics
      if (req.method === 'GET' && pathname === '/api/usage/stats') {
        if (origin && !isAllowedOrigin(origin)) {
          return sendJson(res, 403, { error: 'Forbidden origin' });
        }
        const refreshParam = url.searchParams.get('refresh');
        const forceRefresh = refreshParam === '1' || refreshParam === 'true';
        const stats = this.getUsageStatsSnapshot({ refresh: forceRefresh });
        return sendJson(res, 200, stats || { version: 1, available: false }, origin, {
          Vary: 'Origin',
        });
      }

      // Config endpoints
      if (req.method === 'GET' && pathname === '/api/config') {
        const payload = this.buildRuntimePayload();
        const includeUsageStats =
          url.searchParams.get('includeUsageStats') === '1' || url.searchParams.get('usageStats') === '1';
        if (includeUsageStats) {
          return sendJson(res, 200, { ...payload, usageStats: this.getUsageStatsSnapshot() }, origin);
        }
        return sendJson(res, 200, payload, origin);
      }
      if ((req.method === 'PUT' || req.method === 'PATCH') && pathname === '/api/config') {
        const patch = await readJsonBody(req);
        const updatedCfg = this.store.update(patch);
        this.syncAudioConfig(updatedCfg);
        this.syncAutoUpdaterConfig(updatedCfg);
        this.warmActiveMediaCache();
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('config-updated', payload);
        return sendJson(res, 200, payload, origin);
      }
      if (req.method === 'PUT' && pathname === '/api/custom-css') {
        const body = await readJsonBody(req);
        this.store.writeCustomCss(body.customCss ?? '');
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('config-updated', payload);
        return sendJson(res, 200, payload, origin);
      }
      if (req.method === 'POST' && pathname === '/api/config/reset') {
        const resetCfg = this.store.reset();
        this.syncAudioConfig(resetCfg);
        this.syncAutoUpdaterConfig(resetCfg);
        this.evictActiveMediaCache();
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('config-updated', payload);
        return sendJson(res, 200, payload, origin);
      }
      if (req.method === 'GET' && pathname === '/api/config/export') {
        return sendJson(res, 200, this.store.exportPayload(), origin);
      }
      if (req.method === 'POST' && pathname === '/api/config/import') {
        const body = await readJsonBody(req);
        const importedCfg = this.store.importPayload(body);
        this.syncAudioConfig(importedCfg);
        this.syncAutoUpdaterConfig(importedCfg);
        this.warmActiveMediaCache();
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('config-updated', payload);
        return sendJson(res, 200, payload, origin);
      }

      // Windows Desktop Wallpaper live backdrop endpoint (with ETag 304 & no-cache)
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/desktop-wallpaper') {
        const forceRefresh = url.searchParams.get('refresh') === '1';
        const resolved = this.getDesktopWallpaper({ forceRefresh });
        if (!resolved.available || !resolved.filePath || !fs.existsSync(resolved.filePath)) {
          return sendJson(res, 404, { error: 'Desktop wallpaper not found', available: false }, origin);
        }
        let stat;
        try {
          stat = fs.statSync(resolved.filePath);
        } catch {
          return sendJson(res, 404, { error: 'Desktop wallpaper not found', available: false }, origin);
        }
        const etag = `"${resolved.versionKey}"`;
        const headers = {
          'Content-Type': resolved.mimeType || 'image/jpeg',
          ETag: etag,
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        };
        const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
        if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === resolved.versionKey)) {
          res.writeHead(304, headers);
          res.end();
          return;
        }
        res.writeHead(200, {
          ...headers,
          'Content-Length': String(stat.size),
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(resolved.filePath);
        res.on('close', () => stream.destroy());
        stream.on('error', () => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
        return;
      }

      // Wallpaper Vault endpoints
      if (req.method === 'GET' && pathname === '/api/wallpapers') {
        return sendJson(res, 200, {
          vault: this.formatVaultList(),
          audioSyncStatus:
            this.audioSync && typeof this.audioSync.getStatus === 'function'
              ? this.audioSync.getStatus()
              : this.getAudioSyncSummary(this.store.get()),
        }, origin);
      }
      if (req.method === 'GET' && pathname === '/api/wallpapers/capture-status') {
        const binDir = path.join(this.store.paths.dataDir, 'bin');
        return sendJson(res, 200, getCaptureStatus({ binDir, activeJob: this.activeCaptureJob }), origin);
      }
      if (req.method === 'POST' && pathname === '/api/wallpapers/upload') {
        let upload = null;
        try {
          upload = await this.receiveMediaUpload(req, { videosOnly: false });
          let installed = this.vault.installFromUpload({
            filename: upload.filename,
            buffer: upload.buffer,
            filePath: upload.filePath,
            title: upload.title,
            moveFile: Boolean(upload.moveFile),
            maxBytes: this.maxMediaUploadBytes,
          });
          if (installed.kind === 'video') {
            installed = await this.vault.generateVideoPreview(installed.id, {
              ffmpegPath: this.ffmpegPath,
              thumbGenFn: this.thumbGenFn,
              maxWidth: 640,
            });
          }
          this.invalidateAdvisorProbeCache(installed.id);
          const autoApply = url.searchParams.get('apply') === '1';
          if (autoApply) {
            this.store.update({ wallpaper: { activeId: installed.id, enabled: true } });
            this.evictActiveMediaCache();
            this.warmActiveMediaCache();
            await this.syncCdpIfConfigured();
          }
          const payload = this.buildRuntimePayload();
          this.broadcast('vault-updated', payload);
          return sendJson(res, 201, { item: installed, ...payload }, origin);
        } finally {
          if (upload?.tempFilePath) {
            try {
              if (fs.existsSync(upload.tempFilePath)) fs.rmSync(upload.tempFilePath, { force: true });
            } catch {
              // Non-fatal temp cleanup
            }
          }
        }
      }

      const wpApplyMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)\/apply$/.exec(pathname);
      if (req.method === 'POST' && wpApplyMatch) {
        const vaultId = wpApplyMatch[1];
        const existing = this.vault.get(vaultId);
        if (!existing) return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
        this.store.update({ wallpaper: { activeId: vaultId, enabled: true } });
        this.warmActiveMediaCache();
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('config-updated', payload);
        return sendJson(res, 200, payload, origin);
      }

      const wpCaptureMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)\/capture$/.exec(pathname);
      if (req.method === 'POST' && wpCaptureMatch) {
        const vaultId = wpCaptureMatch[1];
        const existing = this.vault.get(vaultId);
        if (!existing) return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
        if (this.activeCaptureJob) {
          return sendJson(res, 409, {
            error: `Another capture is already running (${this.activeCaptureJob.title || this.activeCaptureJob.id})`,
            code: 'CAPTURE_BUSY',
            activeJob: this.activeCaptureJob,
          }, origin);
        }

        const body = await readJsonBody(req);
        if (!this.lastScan) this.scanWeLibrary();
        const weMatch =
          this.weIndex.get(existing.sourceKey || existing.id) ||
          (existing.workshopId ? this.weIndex.get(`we-ws-${existing.workshopId}`) : null);
        const sourceDir = existing.sourceDir || weMatch?.folderDir || '';
        if (!sourceDir || !fs.existsSync(sourceDir)) {
          return sendJson(res, 400, { error: 'Wallpaper Engine scene folder not found on disk' }, origin);
        }

        const binDir = path.join(this.store.paths.dataDir, 'bin');
        this.activeCaptureJob = {
          id: vaultId,
          title: existing.title || vaultId,
          startedAt: new Date().toISOString(),
        };
        try {
          const updatedItem = await this.vault.captureSceneWithWallpaperEngine(vaultId, {
            binDir,
            sourceDir,
            durationSec: body.durationSec,
            fps: body.fps,
            width: body.width,
            height: body.height,
          });
          if (body.apply !== false || this.store.get().wallpaper.activeId === vaultId) {
            this.store.update({ wallpaper: { activeId: vaultId, enabled: true } });
            this.warmActiveMediaCache();
            await this.syncCdpIfConfigured();
          }
          const payload = this.buildRuntimePayload();
          this.broadcast('vault-updated', payload);
          return sendJson(res, 200, { item: updatedItem, ...payload }, origin);
        } catch (err) {
          const status = err.code === 'NON_INTERACTIVE_DESKTOP' ? 409 : 500;
          return sendJson(res, status, {
            error: err.message || 'Capture failed',
            code: err.code || 'CAPTURE_FAILED',
            ...(err.code === 'NON_INTERACTIVE_DESKTOP'
              ? { hint: 'Launch start-atelier.cmd from your interactive Windows desktop session to capture directly from Wallpaper Engine.' }
              : {}),
          }, origin);
        } finally {
          this.activeCaptureJob = null;
        }
      }

      const wpAttachMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)\/attach-video$/.exec(pathname);
      if (req.method === 'POST' && wpAttachMatch) {
        const vaultId = wpAttachMatch[1];
        if (!this.vault.get(vaultId)) {
          return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
        }
        let upload = null;
        try {
          upload = await this.receiveMediaUpload(req, { videosOnly: true });
          let updatedItem = this.vault.attachCustomVideo(vaultId, {
            filename: upload.filename,
            buffer: upload.buffer,
            filePath: upload.filePath,
            moveFile: Boolean(upload.moveFile),
            maxBytes: this.maxMediaUploadBytes,
          });
          this.removeThumbsForVaultId(vaultId);
          this.invalidateAdvisorProbeCache(vaultId);
          if (!updatedItem.previewRel) {
            updatedItem = await this.vault.generateVideoPreview(vaultId, {
              ffmpegPath: this.ffmpegPath,
              thumbGenFn: this.thumbGenFn,
              maxWidth: 640,
            });
          }
          this.evictActiveMediaCache();
          this.warmActiveMediaCache();
          await this.syncCdpIfConfigured();
          const payload = this.buildRuntimePayload();
          this.broadcast('vault-updated', payload);
          return sendJson(res, 200, { item: updatedItem, ...payload }, origin);
        } finally {
          if (upload?.tempFilePath) {
            try {
              if (fs.existsSync(upload.tempFilePath)) fs.rmSync(upload.tempFilePath, { force: true });
            } catch {
              // Non-fatal temp cleanup
            }
          }
        }
      }

      const wpThumbMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)\/thumb$/.exec(pathname);
      if ((req.method === 'GET' || req.method === 'HEAD') && wpThumbMatch) {
        return await this.serveThumbnail(req, res, wpThumbMatch[1], '', origin);
      }

      // Safe serving of scene-bundle.json, assets/*, and item media under /api/wallpapers/:id/...
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/api/wallpapers/')) {
        if (hasRawTraversalSegment(req.url)) {
          return sendJson(res, 403, { error: 'Forbidden path' }, origin);
        }
        const wpFileMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)\/(.+)$/.exec(pathname);
        if (wpFileMatch) {
          const vaultId = wpFileMatch[1];
          let relPath;
          try {
            relPath = decodeURIComponent(wpFileMatch[2]);
          } catch {
            return sendJson(res, 400, { error: 'Invalid wallpaper file path' }, origin);
          }
          return this.serveVaultFile(req, res, vaultId, relPath, origin);
        }
      }

      const wpEcoMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)\/(optimize-eco|convert-video)$/.exec(pathname);
      if (req.method === 'POST' && wpEcoMatch) {
        const vaultId = wpEcoMatch[1];
        const routeAction = wpEcoMatch[2];
        const existing = this.vault.get(vaultId);
        if (!existing) return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);

        const body = await readJsonBody(req).catch(() => ({}));
        if (body?.revert === true) {
          try {
            const reverted = this.vault.revertEcoOptimization(vaultId);
            this.invalidateAdvisorProbeCache(vaultId);
            if (this.store.get().wallpaper.activeId === vaultId) {
              this.evictActiveMediaCache();
              this.warmActiveMediaCache();
              await this.syncCdpIfConfigured();
            }
            const payload = this.buildRuntimePayload();
            this.broadcast('vault-updated', payload);
            return sendJson(res, 200, {
              ok: true,
              reverted: reverted.reverted,
              item: reverted.item,
              originalSizeBytes: reverted.item.sizeBytes,
              ecoSizeBytes: 0,
              savedBytes: 0,
              ...payload,
            }, origin);
          } catch (err) {
            const status = err.code === 'NOT_FOUND' ? 404 : 400;
            return sendJson(res, status, { error: err.message, code: err.code || 'ECO_REVERT_FAILED' }, origin);
          }
        }

        const sourceKind = existing.originalKind || existing.kind;
        if (routeAction === 'optimize-eco' && sourceKind !== 'video') {
          return sendJson(res, 400, {
            error: 'Eco optimization only applies to video wallpapers; use /convert-video for other wallpaper types',
            code: 'NOT_VIDEO',
          }, origin);
        }
        if (this.activeEcoJob) {
          return sendJson(res, 409, {
            error: `Another Eco conversion is already running (${this.activeEcoJob.title || this.activeEcoJob.id})`,
            code: 'ECO_BUSY',
            activeJob: this.activeEcoJob,
          }, origin);
        }

        const hardware = this.hardwareProfileProvider
          ? this.hardwareProfileProvider({ forceRefresh: false })
          : detectHardwareProfile({ forceRefresh: false });
        const resolvedProfile = resolveVideoProfile(body?.profile || 'auto', hardware);
        const binDir = path.join(this.store.paths.dataDir, 'bin');

        this.activeEcoJob = {
          id: vaultId,
          title: existing.title || vaultId,
          profile: resolvedProfile.id,
          startedAt: new Date().toISOString(),
        };
        try {
          const updatedItem = await this.vault.convertWallpaperToVideo(vaultId, {
            profile: resolvedProfile.id,
            hardware,
            binDir,
            ffmpegPath: this.ffmpegPath,
            transcodeFn: this.ecoTranscodeFn,
            spritesheetFn: this.spritesheetConvertFn,
            maxWidth: body?.maxWidth,
            maxHeight: body?.maxHeight,
            fps: body?.fps,
            crf: body?.crf,
            preset: body?.preset,
            durationSec: body?.durationSec,
          });
          this.invalidateAdvisorProbeCache(vaultId);
          if (this.store.get().wallpaper.activeId === vaultId) {
            this.evictActiveMediaCache();
            this.warmActiveMediaCache();
            await this.syncCdpIfConfigured();
          }
          const payload = this.buildRuntimePayload();
          this.broadcast('vault-updated', payload);
          return sendJson(res, 200, {
            ok: true,
            reverted: false,
            profile: resolvedProfile.id,
            item: updatedItem,
            originalSizeBytes: updatedItem.originalSizeBytes,
            ecoSizeBytes: updatedItem.ecoSizeBytes,
            savedBytes: updatedItem.savedBytes,
            ...payload,
          }, origin);
        } catch (err) {
          const status =
            err.code === 'MISSING_FFMPEG'
              ? 503
              : err.code === 'NON_INTERACTIVE_DESKTOP'
                ? 409
                : err.code === 'NOT_FOUND'
                  ? 404
                  : err.code === 'NOT_VIDEO' || err.code === 'UNSUPPORTED_KIND' || err.code === 'MISSING_SCENE_SOURCE'
                    ? 400
                    : 500;
          return sendJson(res, status, {
            error: err.message || 'Eco conversion failed',
            code: err.code || 'ECO_FAILED',
          }, origin);
        } finally {
          this.activeEcoJob = null;
        }
      }

      const wpDeleteMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)$/.exec(pathname);
      if (req.method === 'DELETE' && wpDeleteMatch) {
        const vaultId = wpDeleteMatch[1];
        const removed = this.vault.remove(vaultId);
        if (!removed) return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
        this.removeThumbsForVaultId(vaultId);
        this.invalidateAdvisorProbeCache(vaultId);
        if (this.store.get().wallpaper.activeId === vaultId) {
          this.store.update({ wallpaper: { activeId: '', enabled: false } });
          this.evictActiveMediaCache();
        }
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('vault-updated', payload);
        return sendJson(res, 200, payload, origin);
      }

      // Wallpaper Engine endpoints
      if (req.method === 'GET' && pathname === '/api/we/scan') {
        const force = url.searchParams.get('refresh') === '1' || url.searchParams.get('force') === '1';
        const scan = this.scanWeLibrary({ force });
        return sendJson(res, 200, {
          steamRoots: scan.steamRoots,
          workshopDirs: scan.workshopDirs,
          extraCustomDirs: scan.extraCustomDirs,
          stats: scan.stats,
          warnings: scan.warnings,
          items: scan.items.map((item) => ({
            id: item.id,
            sourceKey: item.sourceKey,
            workshopId: item.workshopId,
            sourceKind: item.sourceKind,
            title: item.title,
            description: item.description,
            type: item.type,
            declaredType: item.declaredType,
            tags: item.tags,
            contentRating: item.contentRating,
            fileName: item.fileName,
            hasPreview: Boolean(item.previewPath),
            sizeBytes: item.sizeBytes,
            activeOnDesktop: item.activeOnDesktop,
            installedInVault: item.installedInVault,
            installable: item.installable,
            supportsAudioSync: Boolean(item.supportsAudioSync || item.audioMeta?.supported),
            supportsMediaIntegration: Boolean(item.supportsMediaIntegration),
            hasMotion:
              typeof item.hasMotion === 'boolean'
                ? item.hasMotion
                : Boolean(item.type === 'video' || item.type === 'web'),
            ...(item.audioMeta ? { audioMeta: item.audioMeta } : {}),
          })),
        }, origin);
      }

      if (req.method === 'GET' && pathname === '/api/we/preview') {
        const itemId = url.searchParams.get('id') || '';
        if (!this.lastScan) this.scanWeLibrary();
        const item = this.weIndex.get(itemId);
        if (!item || !item.previewPath || !fs.existsSync(item.previewPath)) {
          return sendJson(res, 404, { error: 'Preview not found' }, origin);
        }
        return streamFileWithRange(req, res, item.previewPath, getMimeType(item.previewPath));
      }

      if (req.method === 'POST' && pathname === '/api/we/install') {
        const body = await readJsonBody(req);
        if (!this.lastScan) this.scanWeLibrary();
        const item = this.weIndex.get(body.id);
        if (!item) return sendJson(res, 404, { error: 'Wallpaper Engine item not found; rescan library' }, origin);

        const installed = this.vault.installFromWallpaperEngine(item);
        if (body.apply !== false) {
          this.store.update({ wallpaper: { activeId: installed.id, enabled: true } });
          this.warmActiveMediaCache();
          await this.syncCdpIfConfigured();
        }
        this.scanWeLibrary({ force: true });
        const payload = this.buildRuntimePayload();
        this.broadcast('vault-updated', payload);
        return sendJson(res, 201, { item: installed, ...payload }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/we/lookup') {
        const body = await readJsonBody(req);
        const workshopId = parseWorkshopInput(body.input || '');
        if (!workshopId) {
          return sendJson(res, 400, { error: 'Invalid Steam Workshop URL or ID' }, origin);
        }

        if (!this.lastScan) this.scanWeLibrary();
        const localItem = this.weIndex.get(`we-ws-${workshopId}`) || null;
        let metadata = null;
        let lookupError = '';

        try {
          metadata = await fetchWorkshopMetadata(workshopId, { fetchImpl: this.fetchImpl });
        } catch (err) {
          lookupError = err.message;
        }

        return sendJson(res, 200, {
          workshopId,
          localItemId: localItem ? localItem.id : null,
          installedLocal: Boolean(localItem),
          steamUrl: `https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`,
          steamUri: `steam://url/CommunityFilePage/${workshopId}`,
          metadata,
          lookupError,
        }, origin);
      }

      // Media streaming for Vault wallpapers (supports scene-bundle, assets, bare id, and HTTP Range 206)
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/api/media/') && hasRawTraversalSegment(req.url)) {
        return sendJson(res, 403, { error: 'Forbidden media path' }, origin);
      }

      const bundleMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)\/(?:bundle|scene-bundle\.json)$/.exec(pathname);
      if ((req.method === 'GET' || req.method === 'HEAD') && bundleMatch) {
        const vaultId = bundleMatch[1];
        const resolved = this.vault.resolveBundleFile(vaultId);
        if (!resolved) {
          return sendJson(res, 404, { error: 'Scene bundle not found' }, origin);
        }
        const stat = fs.statSync(resolved.filePath);
        const headers = {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': String(stat.size),
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        };
        res.writeHead(200, headers);
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(resolved.filePath).pipe(res);
        return;
      }

      const assetMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)\/assets?\/(.+)$/.exec(pathname);
      if ((req.method === 'GET' || req.method === 'HEAD') && assetMatch) {
        const vaultId = assetMatch[1];
        let filename;
        try {
          filename = decodeURIComponent(assetMatch[2]);
        } catch {
          return sendJson(res, 400, { error: 'Invalid asset filename' }, origin);
        }
        if (filename.includes('/') || filename.includes('\\') || filename.includes('..') || filename.includes('\0')) {
          return sendJson(res, 403, { error: 'Forbidden asset path' }, origin);
        }
        const resolved = this.vault.resolveAssetFile(vaultId, filename);
        if (!resolved) {
          return sendJson(res, 404, { error: 'Scene asset not found' }, origin);
        }
        if (req.method === 'HEAD') {
          const size = fs.statSync(resolved.filePath).size;
          res.writeHead(200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(size),
            'Content-Type': resolved.mimeType,
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Access-Control-Allow-Origin': '*',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          });
          res.end();
          return;
        }
        return streamFileWithRange(req, res, resolved.filePath, resolved.mimeType);
      }

      const bareMediaMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)$/.exec(pathname);
      if ((req.method === 'GET' || req.method === 'HEAD') && bareMediaMatch) {
        const vaultId = bareMediaMatch[1];
        if (url.searchParams.get('thumb') === '1') {
          return await this.serveThumbnail(req, res, vaultId, '', origin);
        }
        const resolved = this.vault.resolveMediaFile(vaultId, '');
        if (!resolved) {
          return sendJson(res, 404, { error: 'Media not found' }, origin);
        }
        const item = this.vault.get(vaultId);
        if (item?.kind === 'web' && resolved.mimeType.startsWith('text/html')) {
          return this.serveWebWallpaperHtml(req, res, resolved.filePath);
        }
        const hot = this.getHotActiveMedia(vaultId, resolved.filePath);
        if (hot) {
          return serveCachedBufferWithRange(req, res, hot);
        }
        return streamFileWithRange(req, res, resolved.filePath, resolved.mimeType);
      }

      const mediaMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)\/(.+)$/.exec(pathname);
      if ((req.method === 'GET' || req.method === 'HEAD') && mediaMatch) {
        const vaultId = mediaMatch[1];
        let relPath;
        try {
          relPath = decodeURIComponent(mediaMatch[2]);
        } catch {
          return sendJson(res, 400, { error: 'Invalid media path' }, origin);
        }
        if (url.searchParams.get('thumb') === '1') {
          return await this.serveThumbnail(req, res, vaultId, relPath, origin);
        }
        const resolved = this.vault.resolveMediaFile(vaultId, relPath);
        if (!resolved) {
          return sendJson(res, 404, { error: 'Media not found' }, origin);
        }
        const item = this.vault.get(vaultId);
        if (item?.kind === 'web' && resolved.mimeType.startsWith('text/html')) {
          return this.serveWebWallpaperHtml(req, res, resolved.filePath);
        }
        const hot = this.getHotActiveMedia(vaultId, resolved.filePath);
        if (hot) {
          return serveCachedBufferWithRange(req, res, hot);
        }
        return streamFileWithRange(req, res, resolved.filePath, resolved.mimeType);
      }

      // CDP actions
      if (req.method === 'POST' && pathname === '/api/cdp/burst') {
        const body = await readJsonBody(req).catch(() => ({}));
        const rawDuration = Number(body?.durationMs);
        const durationMs =
          Number.isFinite(rawDuration) && rawDuration > 0
            ? Math.min(15000, Math.max(500, Math.round(rawDuration)))
            : 5000;
        const reason = typeof body?.reason === 'string' && body.reason ? body.reason.slice(0, 64) : 'http-burst';
        if (this.onTriggerCdpBurst) {
          this.onTriggerCdpBurst({ durationMs, reason });
        } else if (this.injector) {
          this.syncCdpIfConfigured({ reconcileOnly: true }).catch(() => {});
        }
        return sendJson(res, 200, {
          ok: true,
          bursting: true,
          durationMs,
          cdpStatus: this.injector ? this.injector.getStatus() : { connected: false },
        }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/cdp/reconnect') {
        if (!this.injector) return sendJson(res, 200, { cdpStatus: { connected: false } }, origin);
        const body = await readJsonBody(req).catch(() => ({}));
        const force = body?.force === true;
        const status = await this.syncCdpIfConfigured({ reconcileOnly: !force });
        if ((!status?.connected || status.targetCount === 0) && this.onTriggerCdpBurst) {
          this.onTriggerCdpBurst({ durationMs: 5000, reason: 'reconnect-burst' });
        }
        this.broadcast('cdp-status', this.buildRuntimePayload());
        return sendJson(res, 200, { cdpStatus: status }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/cdp/remove') {
        if (!this.injector) return sendJson(res, 200, { removedCount: 0 }, origin);
        const port = this.cdpPort || this.injector.getStatus().port;
        if (!port) return sendJson(res, 200, { removedCount: 0, cdpStatus: this.injector.getStatus() }, origin);
        const out = await this.injector.removeFromPort(port);
        this.broadcast('cdp-status', this.buildRuntimePayload());
        return sendJson(res, 200, out, origin);
      }

      // Windows Auto-Start endpoints
      if (req.method === 'GET' && pathname === '/api/autostart/status') {
        const status = await getAutostartStatus(this.getAutostartContext());
        return sendJson(res, 200, status, origin);
      }
      if (req.method === 'POST' && pathname === '/api/autostart/enable') {
        const status = await enableAutostart(this.getAutostartContext());
        return sendJson(res, 200, status, origin);
      }
      if (req.method === 'POST' && pathname === '/api/autostart/disable') {
        const status = await disableAutostart(this.getAutostartContext());
        return sendJson(res, 200, status, origin);
      }

      return sendJson(res, 404, { error: 'Not found' }, origin);
    } catch (err) {
      if (res.headersSent || res.writableEnded) return;
      const status =
        Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : err instanceof SyntaxError
            ? 400
            : 500;
      const extraHeaders = status === 413 || !req.complete ? { Connection: 'close' } : {};
      return sendJson(
        res,
        status,
        {
          error: err?.message || 'Internal server error',
          ...(err?.code ? { code: err.code } : {}),
          ...(status === 413 ? { maxBytes: this.maxMediaUploadBytes } : {}),
        },
        origin,
        extraHeaders
      );
    }
  }

  serveWebWallpaperHtml(req, res, filePath) {
    const rawHtml = fs.readFileSync(filePath, 'utf8');
    const html = injectWebAudioBridgeShim(rawHtml);
    const buf = Buffer.from(html, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(buf);
  }

  serveVaultFile(req, res, vaultId, relPath, origin) {
    const cleaned = String(relPath || '');
    if (
      !cleaned ||
      cleaned.includes('\0') ||
      cleaned.includes('\\') ||
      cleaned.startsWith('/') ||
      cleaned.split('/').some((seg) => !seg || seg === '.' || seg === '..')
    ) {
      return sendJson(res, 403, { error: 'Forbidden path' }, origin);
    }

    const item = this.vault.get(vaultId);
    if (!item) {
      return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
    }

    if (cleaned === 'scene-bundle.json' || cleaned === 'bundle') {
      const resolved = this.vault.resolveBundleFile(vaultId);
      if (!resolved) {
        return sendJson(res, 404, { error: 'Scene bundle not found' }, origin);
      }
      const stat = fs.statSync(resolved.filePath);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(stat.size),
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(resolved.filePath).pipe(res);
      return;
    }

    if (cleaned.startsWith('assets/')) {
      const subRel = cleaned.slice('assets/'.length);
      if (!subRel || subRel.includes('..') || subRel.includes('\\') || subRel.includes('\0')) {
        return sendJson(res, 403, { error: 'Forbidden asset path' }, origin);
      }
      let resolved = !subRel.includes('/') ? this.vault.resolveAssetFile(vaultId, subRel) : null;
      if (!resolved) {
        const itemDir = path.join(this.vault.wallpapersDir, item.id);
        const assetsDir = path.join(itemDir, 'assets');
        const candidate = path.resolve(assetsDir, subRel);
        if (
          isPathInside(itemDir, assetsDir) &&
          isPathInside(assetsDir, candidate) &&
          fs.existsSync(candidate) &&
          fs.statSync(candidate).isFile()
        ) {
          resolved = { filePath: candidate, mimeType: getMimeType(candidate) };
        }
      }
      if (!resolved) {
        return sendJson(res, 404, { error: 'Scene asset not found' }, origin);
      }
      return streamFileWithRange(req, res, resolved.filePath, resolved.mimeType);
    }

    const resolved = this.vault.resolveMediaFile(vaultId, cleaned);
    if (!resolved) {
      return sendJson(res, 404, { error: 'Wallpaper file not found' }, origin);
    }
    if (item.kind === 'web' && resolved.mimeType.startsWith('text/html')) {
      return this.serveWebWallpaperHtml(req, res, resolved.filePath);
    }
    const hot = this.getHotActiveMedia(vaultId, resolved.filePath);
    if (hot) {
      return serveCachedBufferWithRange(req, res, hot);
    }
    return streamFileWithRange(req, res, resolved.filePath, resolved.mimeType);
  }

  listen(port = null) {
    const targetPort = port !== null && port !== undefined ? port : this.store.get().ui.studioPort;
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res);
      });
      this.server.on('error', reject);
      this.server.listen(targetPort, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = addr && typeof addr === 'object' ? addr.port : targetPort;
        this.heartbeatTimer = setInterval(() => {
          for (const client of this.sseClients) {
            try {
              client.write(': keepalive\n\n');
            } catch {
              this.sseClients.delete(client);
            }
          }
          for (const client of this.audioSseClients) {
            try {
              client.write(': keepalive\n\n');
            } catch {
              this.audioSseClients.delete(client);
            }
          }
        }, 25000);
        this.heartbeatTimer.unref?.();
        this._mediaWarmImmediate = setImmediate(() => {
          this._mediaWarmImmediate = null;
          this.warmActiveMediaCache();
        });
        this._mediaWarmImmediate.unref?.();
        if (this.autoUpdater) {
          this._attachAutoUpdaterListener(this.autoUpdater);
        }
        if (!this.disableAutoUpdateCheck) {
          this.ensureAutoUpdater()
            .then((updater) => {
              if (this.server && updater && typeof updater.startPeriodicChecks === 'function') {
                updater.startPeriodicChecks();
              }
            })
            .catch(() => {
              // Non-fatal auto-updater startup failure
            });
        }
        resolve({ port: this.port, url: this.getStudioUrl() });
      });
    });
  }

  close() {
    if (this._mediaWarmImmediate) {
      clearImmediate(this._mediaWarmImmediate);
      this._mediaWarmImmediate = null;
    }
    this.evictActiveMediaCache();
    try {
      this.usageStatsCollector?.stop?.();
    } catch {
      // Non-fatal usage stats timer cleanup
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // Ignore
      }
    }
    this.sseClients.clear();
    for (const client of this.audioSseClients) {
      try {
        client.end();
      } catch {
        // Ignore
      }
    }
    this.audioSseClients.clear();
    if (this.audioSync) {
      if (this._audioFrameListener && typeof this.audioSync.off === 'function') {
        this.audioSync.off('frame', this._audioFrameListener);
      } else if (this._audioFrameListener && typeof this.audioSync.removeListener === 'function') {
        this.audioSync.removeListener('frame', this._audioFrameListener);
      }
      this._audioFrameListener = null;
      try {
        this.audioSync.stop?.();
      } catch {
        // Ignore audio stop errors during close
      }
    }
    if (this.autoUpdater) {
      if (this._autoUpdaterStatusListener && typeof this.autoUpdater.off === 'function') {
        this.autoUpdater.off('status', this._autoUpdaterStatusListener);
      } else if (this._autoUpdaterStatusListener && typeof this.autoUpdater.removeListener === 'function') {
        this.autoUpdater.removeListener('status', this._autoUpdaterStatusListener);
      }
      this._autoUpdaterStatusListener = null;
      try {
        this.autoUpdater.stop?.();
      } catch {
        // Ignore auto-updater stop errors during close
      }
    }
    return new Promise((resolve) => {
      if (!this.server) return resolve();
      this.server.closeAllConnections?.();
      this.server.close(() => {
        this.server = null;
        resolve();
      });
    });
  }
}
