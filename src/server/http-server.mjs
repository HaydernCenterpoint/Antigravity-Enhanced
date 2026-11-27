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
import {
  getDesktopPaths,
  getDesktopStatus,
  launchNativeDesktopStudio,
} from '../desktop/native-app.mjs';
import * as themeCompiler from '../themes/compiler.mjs';
import { detectModelBrand, estimateTokensFromText } from '../themes/model-brands.mjs';
import { listPresets } from '../themes/presets.mjs';
import { isPathInside, scanWallpaperEngineLibrary } from '../wallpaper/discovery.mjs';
import { getMimeType } from '../wallpaper/vault.mjs';
import { getCaptureStatus } from '../wallpaper/we-capture.mjs';
import { fetchWorkshopMetadata, parseWorkshopInput } from '../wallpaper/workshop-lookup.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const STUDIO_DIR = path.join(REPO_ROOT, 'studio');
const ASSETS_DIR = path.join(REPO_ROOT, 'assets');

const ALLOWED_HOST_RE = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const ALLOWED_ORIGIN_RE = /^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?|app:\/\/.*|vscode-file:\/\/.*|file:\/\/.*|null)$/i;

const MAX_JSON_BODY = 1024 * 1024; // 1 MiB
const MAX_MEDIA_UPLOAD_BODY = 160 * 1024 * 1024; // 160 MiB
const MAX_HOT_MEDIA_CACHE_BYTES = 20 * 1024 * 1024; // 20 MiB RAM hot cache for active wallpaper

export function isAllowedHost(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  return ALLOWED_HOST_RE.test(hostHeader.trim());
}

export function isAllowedOrigin(originHeader) {
  if (!originHeader) return true; // Same-origin/CLI requests omit Origin
  if (typeof originHeader !== 'string') return false;
  return ALLOWED_ORIGIN_RE.test(originHeader.trim());
}

function sendJson(res, status, data, origin) {
  const body = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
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
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Request payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, MAX_JSON_BODY);
  if (buf.length === 0) return {};
  return JSON.parse(buf.toString('utf8'));
}

function parseMediaUploadPayload(req, rawBuf) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const json = JSON.parse(rawBuf.toString('utf8'));
    if (!json || typeof json.dataBase64 !== 'string' || typeof json.filename !== 'string') {
      throw new Error('Expected { filename, dataBase64 }');
    }
    return {
      filename: path.basename(json.filename),
      buffer: Buffer.from(json.dataBase64, 'base64'),
      title: typeof json.title === 'string' ? json.title : '',
    };
  }

  const rawFilename = req.headers['x-filename'];
  const filename = rawFilename ? path.basename(decodeURIComponent(String(rawFilename))) : 'upload.bin';
  const rawTitle = req.headers['x-title'];
  const title = rawTitle ? decodeURIComponent(String(rawTitle)) : '';
  return { filename, buffer: rawBuf, title };
}

function streamFileWithRange(req, res, filePath, mimeType) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const etag = `"${total}-${Math.trunc(stat.mtimeMs)}"`;
  const rangeHeader = req.headers.range;

  if (!rangeHeader && req.headers['if-none-match'] === etag) {
    res.writeHead(304, {
      ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.end();
    return;
  }

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Type': mimeType,
      ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Content-Type': mimeType,
    ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  fs.createReadStream(filePath).pipe(res);
}

function serveCachedBufferWithRange(req, res, entry) {
  const total = entry.size;
  const etag = entry.etag;
  const rangeHeader = req.headers.range;

  if (req.method === 'HEAD') {
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Content-Type': entry.mimeType,
      ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Atelier-Cache': 'ram',
    });
    res.end();
    return;
  }

  if (!rangeHeader && req.headers['if-none-match'] === etag) {
    res.writeHead(304, {
      ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Atelier-Cache': 'ram',
    });
    res.end();
    return;
  }

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Type': entry.mimeType,
      ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Atelier-Cache': 'ram',
    });
    res.end(entry.buffer.subarray(start, end + 1));
    return;
  }

  res.writeHead(200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Content-Type': entry.mimeType,
    ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Atelier-Cache': 'ram',
  });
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
    this.autostartOptions = options.autostartOptions || {};
    this.desktopLauncher =
      typeof options.desktopLauncher === 'function' ? options.desktopLauncher : launchNativeDesktopStudio;
    this.desktopStatusProvider =
      typeof options.desktopStatusProvider === 'function' ? options.desktopStatusProvider : getDesktopStatus;
    this.weScanTtlMs = options.weScanTtlMs ?? WE_SCAN_CACHE_TTL_MS;
    this.maxHotMediaBytes = options.maxHotMediaBytes ?? MAX_HOT_MEDIA_CACHE_BYTES;

    this.server = null;
    this.port = null;
    this.sseClients = new Set();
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
    this.activeCaptureJob = null;
    this.activeMediaCache = null; // { vaultId, filePath, mimeType, size, mtimeMs, etag, buffer }
    this.activeMediaCacheHits = 0;
    this.activeMediaCacheLoads = 0;
    this._mediaWarmImmediate = null;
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

  buildRuntimePayload() {
    const config = this.store.get();
    const customCss = this.store.getCustomCss();
    const cfgJson = JSON.stringify(config || {});
    return {
      config,
      customCss,
      compiledCss: this.getCompiledCss(config, customCss, cfgJson),
      compiledSwarmCss: this.getCompiledSwarmCss(config, cfgJson),
      vault: this.vault.list(),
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
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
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

      // Health
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          studioUrl: this.getStudioUrl(),
          cdpStatus: this.injector ? this.injector.getStatus() : { connected: false },
        }, origin);
      }

      // Native Desktop Studio App endpoints
      if (req.method === 'GET' && pathname === '/api/studio/desktop-status') {
        const status = await this.desktopStatusProvider({ dataDir: this.store.paths.dataDir });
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

      // Config endpoints
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, this.buildRuntimePayload(), origin);
      }
      if (req.method === 'PUT' && pathname === '/api/config') {
        const patch = await readJsonBody(req);
        this.store.update(patch);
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
        this.store.reset();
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
        this.store.importPayload(body);
        this.warmActiveMediaCache();
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('config-updated', payload);
        return sendJson(res, 200, payload, origin);
      }

      // Wallpaper Vault endpoints
      if (req.method === 'GET' && pathname === '/api/wallpapers') {
        return sendJson(res, 200, { vault: this.vault.list() }, origin);
      }
      if (req.method === 'GET' && pathname === '/api/wallpapers/capture-status') {
        const binDir = path.join(this.store.paths.dataDir, 'bin');
        return sendJson(res, 200, getCaptureStatus({ binDir, activeJob: this.activeCaptureJob }), origin);
      }
      if (req.method === 'POST' && pathname === '/api/wallpapers/upload') {
        const raw = await readBodyBuffer(req, MAX_MEDIA_UPLOAD_BODY);
        const parsed = parseMediaUploadPayload(req, raw);
        const installed = this.vault.installFromUpload(parsed);
        const autoApply = url.searchParams.get('apply') === '1';
        if (autoApply) {
          this.store.update({ wallpaper: { activeId: installed.id, enabled: true } });
          this.warmActiveMediaCache();
          await this.syncCdpIfConfigured();
        }
        const payload = this.buildRuntimePayload();
        this.broadcast('vault-updated', payload);
        return sendJson(res, 201, { item: installed, ...payload }, origin);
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
        const raw = await readBodyBuffer(req, MAX_MEDIA_UPLOAD_BODY);
        const parsed = parseMediaUploadPayload(req, raw);
        const updatedItem = this.vault.attachCustomVideo(vaultId, parsed);
        this.warmActiveMediaCache();
        await this.syncCdpIfConfigured();
        const payload = this.buildRuntimePayload();
        this.broadcast('vault-updated', payload);
        return sendJson(res, 200, { item: updatedItem, ...payload }, origin);
      }

      const wpDeleteMatch = /^\/api\/wallpapers\/([a-zA-Z0-9._-]+)$/.exec(pathname);
      if (req.method === 'DELETE' && wpDeleteMatch) {
        const vaultId = wpDeleteMatch[1];
        const removed = this.vault.remove(vaultId);
        if (!removed) return sendJson(res, 404, { error: 'Wallpaper not found' }, origin);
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
      const bundleMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)\/bundle$/.exec(pathname);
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

      const assetMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)\/asset\/(.+)$/.exec(pathname);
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
        const resolved = this.vault.resolveMediaFile(vaultId, '');
        if (!resolved) {
          return sendJson(res, 404, { error: 'Media not found' }, origin);
        }
        const hot = this.getHotActiveMedia(vaultId, resolved.filePath);
        if (hot) {
          return serveCachedBufferWithRange(req, res, hot);
        }
        if (req.method === 'HEAD') {
          const size = fs.statSync(resolved.filePath).size;
          res.writeHead(200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(size),
            'Content-Type': resolved.mimeType,
            'Access-Control-Allow-Origin': '*',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          });
          res.end();
          return;
        }
        return streamFileWithRange(req, res, resolved.filePath, resolved.mimeType);
      }

      const mediaMatch = /^\/api\/media\/([a-zA-Z0-9._-]+)\/(.+)$/.exec(pathname);
      if ((req.method === 'GET' || req.method === 'HEAD') && mediaMatch) {
        const vaultId = mediaMatch[1];
        const relPath = decodeURIComponent(mediaMatch[2]);
        const resolved = this.vault.resolveMediaFile(vaultId, relPath);
        if (!resolved) {
          return sendJson(res, 404, { error: 'Media not found' }, origin);
        }
        const hot = this.getHotActiveMedia(vaultId, resolved.filePath);
        if (hot) {
          return serveCachedBufferWithRange(req, res, hot);
        }
        if (req.method === 'HEAD') {
          const size = fs.statSync(resolved.filePath).size;
          res.writeHead(200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(size),
            'Content-Type': resolved.mimeType,
            'Access-Control-Allow-Origin': '*',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          });
          res.end();
          return;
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
      return sendJson(res, 500, { error: err.message || 'Internal server error' }, origin);
    }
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
        }, 25000);
        this.heartbeatTimer.unref?.();
        this._mediaWarmImmediate = setImmediate(() => {
          this._mediaWarmImmediate = null;
          this.warmActiveMediaCache();
        });
        this._mediaWarmImmediate.unref?.();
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
