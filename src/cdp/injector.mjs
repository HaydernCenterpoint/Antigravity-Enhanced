import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMimeType } from '../wallpaper/vault.mjs';
import { isPathInside } from '../wallpaper/discovery.mjs';
import {
  DESKTOP_WALLPAPER_ID,
  detectImageMimeFromBytes,
  isDesktopWallpaperActiveId,
  resolveDesktopWallpaper,
} from '../wallpaper/desktop-wallpaper.mjs';
import { CdpSession, discoverCdpPort, isEligibleSwarmTarget, listAllEligibleTargets } from './transport.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCENE_RENDERER_SCRIPT_PATH = path.resolve(__dirname, '..', 'runtime', 'scene-webgl-renderer.js');
const HOST_I18N_SCRIPT_PATH = path.resolve(__dirname, '..', 'runtime', 'host-i18n.js');
const HOME_STATS_SCRIPT_PATH = path.resolve(__dirname, '..', 'runtime', 'home-stats-widget.js');
const RUNTIME_SCRIPT_PATH = path.resolve(__dirname, '..', 'runtime', 'in-app-runtime.js');

const MAX_CDP_BLOB_BYTES = 8 * 1024 * 1024; // 8 MiB eager CDP blob bridge limit
const BLOB_CHUNK_BYTES = 512 * 1024; // 512 KiB raw per chunk

const runtimeBundleCache = new Map();

function buildFileSig(filePath) {
  const st = fs.statSync(filePath);
  return `${filePath}:${st.size}:${Math.trunc(st.mtimeMs)}`;
}

/**
 * Loads and caches the assembled in-app runtime source + SHA-256 version digest.
 * By default (`includeExperimentalWebgl: false, includeSceneRenderer: false, includeHostI18n: false, includeHomeStats: false`),
 * omits optional modules (`scene-webgl-renderer.js`, `host-i18n.js`, `home-stats-widget.js`) so every injected
 * Antigravity tab stays lean and fast to parse unless live scene rendering, host translation, or the home stats card is active.
 */
export function getRuntimeBundle({
  includeExperimentalWebgl = false,
  includeSceneRenderer = false,
  includeHostI18n = false,
  includeHomeStats = false,
} = {}) {
  const useWebgl = Boolean(includeExperimentalWebgl || includeSceneRenderer);
  const useHostI18n = Boolean(includeHostI18n);
  const useHomeStats = Boolean(includeHomeStats);
  const cacheKey = `${useWebgl ? 'webgl' : 'lean'}|${useHostI18n ? 'i18n' : 'noi18n'}|${useHomeStats ? 'homestats' : 'nohomestats'}`;
  const files = [];
  if (useWebgl && fs.existsSync(SCENE_RENDERER_SCRIPT_PATH)) {
    files.push(SCENE_RENDERER_SCRIPT_PATH);
  }
  if (useHostI18n && fs.existsSync(HOST_I18N_SCRIPT_PATH)) {
    files.push(HOST_I18N_SCRIPT_PATH);
  }
  if (useHomeStats && fs.existsSync(HOME_STATS_SCRIPT_PATH)) {
    files.push(HOME_STATS_SCRIPT_PATH);
  }
  files.push(RUNTIME_SCRIPT_PATH);

  const sig = files.map(buildFileSig).join('|');
  const cached = runtimeBundleCache.get(cacheKey);
  if (cached && cached.sig === sig) {
    return cached;
  }

  const source = files.map((filePath) => fs.readFileSync(filePath, 'utf8')).join('\n;\n');
  const version = crypto.createHash('sha256').update(source).digest('hex').slice(0, 12);
  const entry = {
    sig,
    source,
    version,
    bytes: Buffer.byteLength(source, 'utf8'),
    includeExperimentalWebgl: useWebgl,
    includeSceneRenderer: useWebgl,
    includeHostI18n: useHostI18n,
    includeHomeStats: useHomeStats,
  };
  runtimeBundleCache.set(cacheKey, entry);
  return entry;
}

export class AtelierInjector {
  constructor(options = {}) {
    this.includeExperimentalWebgl = Boolean(options.includeExperimentalWebgl || options.includeSceneRenderer);
    this.includeHostI18n = Boolean(options.includeHostI18n);
    this.includeHomeStats = Boolean(options.includeHomeStats);
    this._hasCustomRuntimeSource = Boolean(options.runtimeSource);
    if (options.runtimeSource) {
      this.runtimeSource = String(options.runtimeSource);
      this.runtimeVersion = crypto.createHash('sha256').update(this.runtimeSource).digest('hex').slice(0, 12);
      this.runtimeBytes = Buffer.byteLength(this.runtimeSource, 'utf8');
    } else {
      const bundle = getRuntimeBundle({
        includeExperimentalWebgl: this.includeExperimentalWebgl,
        includeSceneRenderer: this.includeExperimentalWebgl,
        includeHostI18n: this.includeHostI18n,
        includeHomeStats: this.includeHomeStats,
      });
      this.runtimeSource = bundle.source;
      this.runtimeVersion = bundle.version;
      this.runtimeBytes = bundle.bytes;
    }
    this.wallpapersDir = options.wallpapersDir ? path.resolve(options.wallpapersDir) : null;
    this.desktopWallpaperResolver =
      typeof options.desktopWallpaperResolver === 'function'
        ? options.desktopWallpaperResolver
        : resolveDesktopWallpaper;
    this.persistSwarmGuards = Boolean(options.persistSwarmGuards);
    this.scriptIdsByTarget = new Map(); // targetId -> scriptIdentifier
    this.scriptDigestByTarget = new Map(); // targetId -> digest of installed addScriptToEvaluateOnNewDocument
    this.lastPushedDigestByTarget = new Map(); // targetId -> payload+runtime digest
    this.swarmDigestByTarget = new Map(); // swarm targetId -> compiledSwarmCss digest
    this.swarmScriptIds = new Map(); // swarm targetId -> scriptIdentifier
    this.swarmScriptDigestByTarget = new Map(); // swarm targetId -> digest of installed swarm addScriptToEvaluateOnNewDocument
    this.activeSessions = new Set(); // short-lived per-sync CdpSession handles
    this.persistentSwarmSessions = new Map(); // swarm targetId -> { session, target, verifyTimer }
    this._swarmSyncInFlight = new Map(); // swarm targetId -> Promise
    this._lastSwarmCss = '';
    this._lastSwarmDigest = 'empty';
    this._bootstrapCache = { digest: '', source: '' };
    this._bootstrapCacheByDigest = new Map();
    this._swarmSnippetCache = { digest: '', source: '' };
    this.stats = {
      injectCount: 0,
      updateCount: 0,
      noopReconcileCount: 0,
      scriptAddCount: 0,
      swarmInjectCount: 0,
      swarmNoopReconcileCount: 0,
      swarmScriptAddCount: 0,
      swarmGuardAttachCount: 0,
      swarmEventSyncCount: 0,
    };
    this.status = {
      connected: false,
      port: null,
      targetCount: 0,
      lastSyncAt: null,
      lastError: '',
    };
  }

  normalizeStablePayload(payload) {
    if (!payload || typeof payload !== 'object') return {};
    if (!('cdpStatus' in payload) && !('compiledSwarmCss' in payload)) return payload;
    const { cdpStatus: _ignoredStatus, compiledSwarmCss: _ignoredSwarmCss, ...stable } = payload;
    return stable;
  }

  computeSwarmDigest(compiledSwarmCss) {
    const cssText = typeof compiledSwarmCss === 'string' ? compiledSwarmCss : '';
    if (!cssText) return 'empty';
    return crypto
      .createHash('sha256')
      .update(`swarm-v1:${cssText}`)
      .digest('hex')
      .slice(0, 16);
  }

  buildSwarmStyleSnippet(compiledSwarmCss, swarmDigest) {
    const cssText = typeof compiledSwarmCss === 'string' ? compiledSwarmCss : '';
    const digest = typeof swarmDigest === 'string' && swarmDigest ? swarmDigest : this.computeSwarmDigest(cssText);
    if (this._swarmSnippetCache.digest === digest && this._swarmSnippetCache.source) {
      return this._swarmSnippetCache.source;
    }
    const safeCss = JSON.stringify(cssText).replace(/<\//g, '<\\/');
    const safeDigest = JSON.stringify(digest);
    const source = `(function(){try{var id='ag-atelier-swarm-css',css=${safeCss},dig=${safeDigest};var apply=function(moveToEnd){var el=document.getElementById(id);if(!css){if(el&&el.parentNode)el.parentNode.removeChild(el);window.__AG_ATELIER_SWARM_DIGEST__=dig;return true;}var host=document.head||document.documentElement;if(!host)return false;if(!el){el=document.createElement('style');el.id=id;host.appendChild(el);}else if(el.parentNode!==host||(moveToEnd&&host.lastElementChild!==el)){host.appendChild(el);}if(el.textContent!==css){el.textContent=css;}window.__AG_ATELIER_SWARM_DIGEST__=dig;return true;};var ok=apply(true);if(!ok||document.readyState==='loading'){if(typeof document.addEventListener==='function'){document.addEventListener('DOMContentLoaded',function(){try{apply(true);}catch(_){}},{once:true});}}if(document.readyState!=='complete'&&typeof window!=='undefined'&&typeof window.addEventListener==='function'){window.addEventListener('load',function(){try{apply(true);}catch(_){}},{once:true});}}catch(_){}})();`;
    this._swarmSnippetCache = { digest, source };
    return source;
  }

  buildSwarmHealthCheckExpression(compiledSwarmCss, swarmDigest) {
    const cssText = typeof compiledSwarmCss === 'string' ? compiledSwarmCss : '';
    const digest = typeof swarmDigest === 'string' && swarmDigest ? swarmDigest : this.computeSwarmDigest(cssText);
    const safeDigest = JSON.stringify(digest);
    if (!cssText) {
      return `(function(){try{return window.__AG_ATELIER_SWARM_DIGEST__===${safeDigest}&&!document.getElementById('ag-atelier-swarm-css');}catch(_){return false;}})()`;
    }
    return `(function(){try{if(window.__AG_ATELIER_SWARM_DIGEST__!==${safeDigest})return false;var el=document.getElementById('ag-atelier-swarm-css');if(!el||!el.textContent)return false;for(var n=el.nextElementSibling;n;n=n.nextElementSibling){if(n.tagName==='STYLE'||n.tagName==='LINK')return false;}return true;}catch(_){return false;}})()`;
  }

  buildSwarmRemoveSnippet() {
    return `(function(){try{var el=document.getElementById('ag-atelier-swarm-css');if(el&&el.parentNode)el.parentNode.removeChild(el);delete window.__AG_ATELIER_SWARM_DIGEST__;}catch(_){}})();`;
  }

  needsSceneRenderer(payload) {
    if (this.includeExperimentalWebgl) return true;
    const wpCfg = payload?.config?.wallpaper;
    if (!wpCfg || wpCfg.enabled !== true) return false;
    const activeId = wpCfg.activeId;
    if (!activeId || !Array.isArray(payload?.vault)) return false;
    const activeWp = payload.vault.find((item) => item && item.id === activeId);
    if (!activeWp) return false;
    return activeWp.kind === 'scene-live' || activeWp.kind === 'scene-bundle';
  }

  needsHostI18n(payload) {
    if (this.includeHostI18n) return true;
    const uiCfg = payload?.config?.ui;
    if (!uiCfg || typeof uiCfg !== 'object') return false;
    const lang = typeof uiCfg.language === 'string' ? uiCfg.language.trim().toLowerCase() : '';
    if (!lang || lang === 'en') return false;
    if (uiCfg.translateHostUi === false) return false;
    return true;
  }

  needsHomeStats(payload) {
    if (this.includeHomeStats) return true;
    if (!payload || typeof payload !== 'object') return false;
    return payload?.config?.ui?.homeStatsCard !== false;
  }

  resolveRuntimeForPayload(payload) {
    if (this._hasCustomRuntimeSource) {
      return {
        source: this.runtimeSource,
        version: this.runtimeVersion,
        bytes: this.runtimeBytes,
        includeExperimentalWebgl: this.includeExperimentalWebgl,
        includeSceneRenderer: this.includeExperimentalWebgl,
        includeHostI18n: this.includeHostI18n,
        includeHomeStats: this.includeHomeStats,
      };
    }
    const useScene = this.needsSceneRenderer(payload);
    const useI18n = this.needsHostI18n(payload);
    const useHomeStats = this.needsHomeStats(payload);
    return getRuntimeBundle({
      includeExperimentalWebgl: useScene,
      includeSceneRenderer: useScene,
      includeHostI18n: useI18n,
      includeHomeStats: useHomeStats,
    });
  }

  computePayloadDigest(payload, preSerializedRaw, runtime = null) {
    const rt = runtime || this.resolveRuntimeForPayload(payload);
    const rawJson =
      typeof preSerializedRaw === 'string'
        ? preSerializedRaw
        : JSON.stringify(this.normalizeStablePayload(payload));
    return crypto
      .createHash('sha256')
      .update(`${rt.version}:${rawJson}`)
      .digest('hex')
      .slice(0, 16);
  }

  serializePayload(payload, runtime = null) {
    const rt = runtime || this.resolveRuntimeForPayload(payload);
    const stablePayload = this.normalizeStablePayload(payload);
    const rawJson = JSON.stringify(stablePayload);
    const safeJson = rawJson.replace(/<\//g, '<\\/');
    const digest = this.computePayloadDigest(stablePayload, rawJson, rt);
    return { rawJson, safeJson, digest, runtime: rt };
  }

  buildBootstrapSource(payload, preSerialized, runtime = null) {
    const serialized =
      preSerialized && typeof preSerialized.safeJson === 'string' && typeof preSerialized.digest === 'string'
        ? preSerialized
        : this.serializePayload(payload, runtime);
    const rt = runtime || serialized.runtime || this.resolveRuntimeForPayload(payload);
    const cachedSource = this._bootstrapCacheByDigest.get(serialized.digest);
    if (cachedSource) {
      return cachedSource;
    }
    const source = [
      rt.source,
      `window.__AG_ATELIER_VERSION__ = ${JSON.stringify(rt.version)};`,
      `window.__AG_ATELIER_DIGEST__ = ${JSON.stringify(serialized.digest)};`,
      `try { window.__AG_ATELIER__?.applyUpdate(${serialized.safeJson}); } catch (_) {}`,
    ].join('\n');
    if (this._bootstrapCacheByDigest.size >= 8) {
      const oldestKey = this._bootstrapCacheByDigest.keys().next().value;
      if (oldestKey !== undefined) this._bootstrapCacheByDigest.delete(oldestKey);
    }
    this._bootstrapCacheByDigest.set(serialized.digest, source);
    this._bootstrapCache = { digest: serialized.digest, source };
    return source;
  }

  buildRuntimeOnlySource(runtime = null) {
    const rt = runtime || {
      source: this.runtimeSource,
      version: this.runtimeVersion,
      includeSceneRenderer: this.includeExperimentalWebgl,
      includeHostI18n: this.includeHostI18n,
      includeHomeStats: this.includeHomeStats,
    };
    const parts = [];
    if (!this._hasCustomRuntimeSource) {
      parts.push(
        'try { if (window.__AG_ATELIER_HOST_I18N__) { window.__AG_ATELIER_HOST_I18N__.destroy?.(); delete window.__AG_ATELIER_HOST_I18N__; } } catch (_) {}'
      );
      parts.push(
        'try { if (window.__AG_ATELIER_HOME_STATS__) { window.__AG_ATELIER_HOME_STATS__.destroy?.(); delete window.__AG_ATELIER_HOME_STATS__; } } catch (_) {}'
      );
    }
    parts.push(rt.source);
    if (!this._hasCustomRuntimeSource && !rt.includeSceneRenderer) {
      parts.push(
        'try { delete window.__AG_ATELIER_SCENE_RENDERER__; delete window.__AG_ATELIER_SCENE_ENGINE__; } catch (_) {}'
      );
    }
    parts.push(`window.__AG_ATELIER_VERSION__ = ${JSON.stringify(rt.version)};`);
    return parts.join('\n');
  }

  async openSession(wsUrl) {
    this.pruneSessions();
    const session = new CdpSession(wsUrl);
    this.activeSessions.add(session);
    try {
      await session.connect();
      return session;
    } catch (err) {
      this.closeSession(session);
      throw err;
    }
  }

  closeSession(session) {
    if (!session) return;
    try {
      session.close();
    } catch {
      // Ignore close failures
    } finally {
      this.activeSessions.delete(session);
    }
  }

  pruneSessions() {
    for (const session of Array.from(this.activeSessions)) {
      const ws = session?.ws;
      const isDead =
        !ws ||
        ws.readyState === WebSocket.CLOSING ||
        ws.readyState === WebSocket.CLOSED;
      if (isDead) {
        this.closeSession(session);
      }
    }
  }

  closeAllSessions() {
    for (const session of Array.from(this.activeSessions)) {
      this.closeSession(session);
    }
    this.closeAllPersistentSwarmSessions();
  }

  dropSwarmTarget(targetId) {
    if (!targetId) return;
    const entry = this.persistentSwarmSessions.get(targetId);
    if (entry) {
      this.persistentSwarmSessions.delete(targetId);
      if (entry.verifyTimer) {
        clearTimeout(entry.verifyTimer);
        entry.verifyTimer = null;
      }
      try {
        entry.session.close();
      } catch {
        // Ignore close failures
      }
    }
    this.swarmScriptIds.delete(targetId);
    this.swarmScriptDigestByTarget.delete(targetId);
    this.swarmDigestByTarget.delete(targetId);
  }

  closeAllPersistentSwarmSessions() {
    for (const targetId of Array.from(this.persistentSwarmSessions.keys())) {
      const entry = this.persistentSwarmSessions.get(targetId);
      this.persistentSwarmSessions.delete(targetId);
      if (entry?.verifyTimer) {
        clearTimeout(entry.verifyTimer);
        entry.verifyTimer = null;
      }
      try {
        entry?.session?.close();
      } catch {
        // Ignore
      }
      // Closing a CDP session discards its Page.addScriptToEvaluateOnNewDocument registrations in Chromium
      this.swarmScriptIds.delete(targetId);
      this.swarmScriptDigestByTarget.delete(targetId);
    }
  }

  pruneStaleTargets(targets) {
    const liveIds = new Set(Array.isArray(targets) ? targets.map((t) => t.id) : []);
    for (const id of Array.from(this.scriptIdsByTarget.keys())) {
      if (!liveIds.has(id)) this.scriptIdsByTarget.delete(id);
    }
    for (const id of Array.from(this.scriptDigestByTarget.keys())) {
      if (!liveIds.has(id)) this.scriptDigestByTarget.delete(id);
    }
    for (const id of Array.from(this.lastPushedDigestByTarget.keys())) {
      if (!liveIds.has(id)) this.lastPushedDigestByTarget.delete(id);
    }
  }

  pruneStaleSwarmTargets(targets) {
    const liveIds = new Set(Array.isArray(targets) ? targets.map((t) => t.id) : []);
    for (const id of Array.from(this.persistentSwarmSessions.keys())) {
      if (!liveIds.has(id)) this.dropSwarmTarget(id);
    }
    for (const id of Array.from(this.swarmScriptIds.keys())) {
      if (!liveIds.has(id)) this.swarmScriptIds.delete(id);
    }
    for (const id of Array.from(this.swarmScriptDigestByTarget.keys())) {
      if (!liveIds.has(id)) this.swarmScriptDigestByTarget.delete(id);
    }
    for (const id of Array.from(this.swarmDigestByTarget.keys())) {
      if (!liveIds.has(id)) this.swarmDigestByTarget.delete(id);
    }
  }

  _schedulePersistentSwarmVerify(targetId, delayMs = 25) {
    const entry = this.persistentSwarmSessions.get(targetId);
    if (!entry || !entry.session.isOpen()) return;
    if (entry.verifyTimer) {
      clearTimeout(entry.verifyTimer);
    }
    entry.verifyTimer = setTimeout(() => {
      entry.verifyTimer = null;
      this._verifyPersistentSwarmTarget(targetId).catch(() => {});
    }, delayMs);
    entry.verifyTimer.unref?.();
  }

  async _verifyPersistentSwarmTarget(targetId) {
    const entry = this.persistentSwarmSessions.get(targetId);
    if (!entry || !entry.session.isOpen()) return false;
    const swarmCss = this._lastSwarmCss;
    const swarmDigest = this._lastSwarmDigest;
    if (!swarmCss) return false;
    try {
      const liveCheck = await entry.session
        .send('Runtime.evaluate', {
          expression: this.buildSwarmHealthCheckExpression(swarmCss, swarmDigest),
          returnByValue: true,
        })
        .catch(() => null);
      if (liveCheck?.result?.value === true) {
        this.swarmDigestByTarget.set(targetId, swarmDigest);
        return false;
      }
      await this.ensureSwarmScriptOnNewDocument(entry.session, targetId, swarmCss, swarmDigest);
      await entry.session.send('Runtime.evaluate', {
        expression: this.buildSwarmStyleSnippet(swarmCss, swarmDigest),
        awaitPromise: false,
        returnByValue: true,
      });
      this.swarmDigestByTarget.set(targetId, swarmDigest);
      this.stats.swarmInjectCount++;
      return true;
    } catch {
      return false;
    }
  }

  async _ensurePersistentSwarmSession(target) {
    const existing = this.persistentSwarmSessions.get(target.id);
    if (existing) {
      if (existing.session.isOpen()) {
        existing.target = target;
        return existing.session;
      }
      this.dropSwarmTarget(target.id);
    }

    const session = new CdpSession(target.webSocketDebuggerUrl);
    await session.connect();
    const entry = { session, target, verifyTimer: null };
    this.persistentSwarmSessions.set(target.id, entry);
    this.stats.swarmGuardAttachCount++;

    session.onClose(() => {
      const current = this.persistentSwarmSessions.get(target.id);
      if (current && current.session === session) {
        this.persistentSwarmSessions.delete(target.id);
        if (current.verifyTimer) {
          clearTimeout(current.verifyTimer);
          current.verifyTimer = null;
        }
        this.swarmScriptIds.delete(target.id);
        this.swarmScriptDigestByTarget.delete(target.id);
      }
    });

    session.onEvent((method) => {
      if (
        method === 'Page.domContentEventFired' ||
        method === 'Page.loadEventFired' ||
        method === 'Page.frameNavigated'
      ) {
        this._schedulePersistentSwarmVerify(target.id, 25);
      }
    });

    // Enable Page lifecycle events so in-place reloads & stylesheet loads self-heal immediately
    await session.send('Page.enable').catch(() => {});
    return session;
  }

  async ensureSwarmScriptOnNewDocument(session, targetId, compiledSwarmCss, swarmDigest) {
    const cssText = typeof compiledSwarmCss === 'string' ? compiledSwarmCss : '';
    const existingId = this.swarmScriptIds.get(targetId);
    const existingDigest = this.swarmScriptDigestByTarget.get(targetId);

    if (!cssText) {
      if (existingId) {
        await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: existingId }).catch(() => {});
        this.swarmScriptIds.delete(targetId);
        this.swarmScriptDigestByTarget.delete(targetId);
      }
      return false;
    }

    if (existingId && existingDigest === swarmDigest) {
      return false;
    }
    if (existingId) {
      await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: existingId }).catch(() => {});
      this.swarmScriptIds.delete(targetId);
      this.swarmScriptDigestByTarget.delete(targetId);
    }

    const source = this.buildSwarmStyleSnippet(cssText, swarmDigest);
    const added = await session
      .send('Page.addScriptToEvaluateOnNewDocument', { source })
      .catch(() => null);
    if (added && added.identifier) {
      this.swarmScriptIds.set(targetId, added.identifier);
      this.swarmScriptDigestByTarget.set(targetId, swarmDigest);
      this.stats.swarmScriptAddCount++;
      return true;
    }
    return false;
  }

  async _syncSwarmTargetNow(target, swarmCss, swarmDigest, options = {}) {
    const reconcileOnly = options.reconcileOnly === true;
    const persistGuard = (options.persistGuard ?? this.persistSwarmGuards) && Boolean(swarmCss);

    if (
      reconcileOnly &&
      !swarmCss &&
      !this.swarmDigestByTarget.has(target.id) &&
      !this.swarmScriptIds.has(target.id) &&
      !this.persistentSwarmSessions.has(target.id)
    ) {
      this.stats.swarmNoopReconcileCount++;
      return { synced: true, mutated: false };
    }

    let session = null;
    let ownsShortLivedSession = false;
    let shouldClosePersistent = false;
    try {
      if (persistGuard) {
        session = await this._ensurePersistentSwarmSession(target);
      } else {
        const existingEntry = this.persistentSwarmSessions.get(target.id);
        if (existingEntry && existingEntry.session.isOpen()) {
          session = existingEntry.session;
          shouldClosePersistent = !swarmCss;
        } else {
          if (existingEntry) this.dropSwarmTarget(target.id);
          session = await this.openSession(target.webSocketDebuggerUrl);
          ownsShortLivedSession = true;
        }
      }

      if (reconcileOnly) {
        const liveCheck = await session
          .send('Runtime.evaluate', {
            expression: this.buildSwarmHealthCheckExpression(swarmCss, swarmDigest),
            returnByValue: true,
          })
          .catch(() => null);

        if (liveCheck?.result?.value === true) {
          const digestMatches = this.swarmDigestByTarget.get(target.id) === swarmDigest;
          const scriptMatches =
            !swarmCss
              ? !this.swarmScriptIds.has(target.id)
              : this.swarmScriptIds.has(target.id) &&
                this.swarmScriptDigestByTarget.get(target.id) === swarmDigest;

          this.swarmDigestByTarget.set(target.id, swarmDigest);
          if (!digestMatches || !scriptMatches) {
            await this.ensureSwarmScriptOnNewDocument(session, target.id, swarmCss, swarmDigest);
          }
          if (shouldClosePersistent) {
            this.dropSwarmTarget(target.id);
            this.swarmDigestByTarget.set(target.id, swarmDigest);
          }
          this.stats.swarmNoopReconcileCount++;
          return { synced: true, mutated: false };
        }
      }

      await this.ensureSwarmScriptOnNewDocument(session, target.id, swarmCss, swarmDigest);
      await session.send('Runtime.evaluate', {
        expression: this.buildSwarmStyleSnippet(swarmCss, swarmDigest),
        awaitPromise: false,
        returnByValue: true,
      });
      this.swarmDigestByTarget.set(target.id, swarmDigest);
      if (shouldClosePersistent) {
        this.dropSwarmTarget(target.id);
        this.swarmDigestByTarget.set(target.id, swarmDigest);
      }
      this.stats.swarmInjectCount++;
      return { synced: true, mutated: true };
    } catch {
      // Non-fatal per-target: a closing/reloading Swarm iframe never breaks main Antigravity sync
      return { synced: false, mutated: false };
    } finally {
      if (ownsShortLivedSession) {
        this.closeSession(session);
      }
    }
  }

  async syncSingleSwarmTarget(target, payload, options = {}) {
    if (!isEligibleSwarmTarget(target)) {
      return { synced: false, mutated: false };
    }
    const swarmCss = typeof payload?.compiledSwarmCss === 'string' ? payload.compiledSwarmCss : '';
    const swarmDigest = this.computeSwarmDigest(swarmCss);
    this._lastSwarmCss = swarmCss;
    this._lastSwarmDigest = swarmDigest;

    const existing = this._swarmSyncInFlight.get(target.id);
    if (existing) {
      await existing.catch(() => {});
    }

    const run = (async () => {
      const res = await this._syncSwarmTargetNow(target, swarmCss, swarmDigest, options);
      if (options.fromEvent === true && res.synced) {
        this.stats.swarmEventSyncCount++;
      }
      return res;
    })();

    this._swarmSyncInFlight.set(target.id, run);
    try {
      return await run;
    } finally {
      if (this._swarmSyncInFlight.get(target.id) === run) {
        this._swarmSyncInFlight.delete(target.id);
      }
    }
  }

  async syncSwarmTargets(swarmTargets, payload, options = {}) {
    this.pruneStaleSwarmTargets(swarmTargets);
    const swarmCss = typeof payload?.compiledSwarmCss === 'string' ? payload.compiledSwarmCss : '';
    const swarmDigest = this.computeSwarmDigest(swarmCss);
    this._lastSwarmCss = swarmCss;
    this._lastSwarmDigest = swarmDigest;

    if (!Array.isArray(swarmTargets) || swarmTargets.length === 0) {
      return { syncedCount: 0, mutatedCount: 0 };
    }

    let syncedCount = 0;
    let mutatedCount = 0;

    for (const target of swarmTargets) {
      const res = await this.syncSingleSwarmTarget(target, payload, options);
      if (res.synced) syncedCount++;
      if (res.mutated) mutatedCount++;
    }

    return { syncedCount, mutatedCount };
  }

  async removeSwarmTargets(swarmTargets) {
    this.pruneStaleSwarmTargets(swarmTargets);
    this._lastSwarmCss = '';
    this._lastSwarmDigest = 'empty';
    if (!Array.isArray(swarmTargets) || swarmTargets.length === 0) {
      this.closeAllPersistentSwarmSessions();
      return 0;
    }

    let removedCount = 0;
    const removeExpr = this.buildSwarmRemoveSnippet();

    for (const target of swarmTargets) {
      let session = null;
      let ownsShortLivedSession = false;
      const persisted = this.persistentSwarmSessions.get(target.id);
      try {
        if (persisted && persisted.session.isOpen()) {
          session = persisted.session;
        } else {
          session = await this.openSession(target.webSocketDebuggerUrl);
          ownsShortLivedSession = true;
        }
        await session
          .send('Runtime.evaluate', {
            expression: removeExpr,
            returnByValue: true,
          })
          .catch(() => {});

        const oldId = this.swarmScriptIds.get(target.id);
        if (oldId) {
          await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: oldId }).catch(() => {});
          this.swarmScriptIds.delete(target.id);
        }
        this.dropSwarmTarget(target.id);
        removedCount++;
      } catch {
        // Non-fatal per-target cleanup error
        this.dropSwarmTarget(target.id);
      } finally {
        if (ownsShortLivedSession) {
          this.closeSession(session);
        }
      }
    }

    this.closeAllPersistentSwarmSessions();
    return removedCount;
  }

  async ensureBootstrapScriptOnNewDocument(session, targetId, payload, serialized, runtime = null) {
    const existingId = this.scriptIdsByTarget.get(targetId);
    const existingDigest = this.scriptDigestByTarget.get(targetId);
    if (existingId && existingDigest === serialized.digest) {
      return false;
    }
    if (existingId) {
      await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: existingId }).catch(() => {});
      this.scriptIdsByTarget.delete(targetId);
      this.scriptDigestByTarget.delete(targetId);
    }
    const source = this.buildBootstrapSource(payload, serialized, runtime);
    const added = await session.send('Page.addScriptToEvaluateOnNewDocument', { source });
    if (added && added.identifier) {
      this.scriptIdsByTarget.set(targetId, added.identifier);
      this.scriptDigestByTarget.set(targetId, serialized.digest);
    }
    this.stats.scriptAddCount++;
    return true;
  }

  async pushSingleBlob(session, mediaKey, filePath, mimeTypeOverride = '') {
    if (!fs.existsSync(filePath)) return 'skipped';
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_CDP_BLOB_BYTES) return 'skipped';

    const hasRes = await session.send('Runtime.evaluate', {
      expression: `Boolean(window.__AG_ATELIER__?.hasMediaBlob?.(${JSON.stringify(mediaKey)}))`,
      returnByValue: true,
    });
    if (hasRes?.result?.value === true) return 'cached';

    const buf = fs.readFileSync(filePath);
    const mimeType = mimeTypeOverride || detectImageMimeFromBytes(buf) || getMimeType(filePath);

    await session.send('Runtime.evaluate', {
      expression: `window.__AG_ATELIER__?.beginMediaBlob?.(${JSON.stringify(mediaKey)}, ${JSON.stringify(mimeType)})`,
      returnByValue: true,
    });

    for (let offset = 0; offset < buf.length; offset += BLOB_CHUNK_BYTES) {
      const slice = buf.subarray(offset, Math.min(buf.length, offset + BLOB_CHUNK_BYTES));
      const b64 = slice.toString('base64');
      await session.send('Runtime.evaluate', {
        expression: `window.__AG_ATELIER__?.appendMediaBlobChunk?.(${JSON.stringify(mediaKey)}, ${JSON.stringify(b64)})`,
        returnByValue: true,
      });
    }

    await session.send('Runtime.evaluate', {
      expression: `window.__AG_ATELIER__?.finishMediaBlob?.(${JSON.stringify(mediaKey)})`,
      returnByValue: true,
    });
    return 'pushed';
  }

  async syncMediaBlobsForSession(session, payload, wallpapersDir, options = {}) {
    if (!payload?.config?.wallpaper?.enabled) return false;

    const activeId = payload.config.wallpaper.activeId;
    if (isDesktopWallpaperActiveId(activeId)) {
      if (payload.desktopWallpaper && payload.desktopWallpaper.available === false) {
        return false;
      }
      const desktopWp =
        options.desktopWallpaper && options.desktopWallpaper.filePath
          ? options.desktopWallpaper
          : typeof this.desktopWallpaperResolver === 'function'
            ? this.desktopWallpaperResolver()
            : resolveDesktopWallpaper();
      if (!desktopWp || !desktopWp.available || !desktopWp.filePath) return false;
      const versionKey = String(payload.desktopWallpaper?.versionKey || desktopWp.versionKey || '');
      if (!versionKey) return false;
      const mediaKey = `${DESKTOP_WALLPAPER_ID}:${versionKey}`;
      const mimeType = payload.desktopWallpaper?.mimeType || desktopWp.mimeType || '';
      return (await this.pushSingleBlob(session, mediaKey, desktopWp.filePath, mimeType)) === 'pushed';
    }

    const rootDir = wallpapersDir ? path.resolve(wallpapersDir) : this.wallpapersDir;
    if (!rootDir || !Array.isArray(payload.vault)) return false;
    const wp = payload.vault.find((i) => i.id === activeId);
    if (!wp || wp.kind === 'web' || !wp.mediaRel) return false;

    const itemDir = path.resolve(rootDir, wp.id);
    if (!isPathInside(rootDir, itemDir)) return false;

    let pushedAny = false;
    const mediaPath = path.resolve(itemDir, wp.mediaRel);
    if (isPathInside(itemDir, mediaPath) && fs.existsSync(mediaPath)) {
      const stat = fs.statSync(mediaPath);
      if (stat.isFile() && stat.size > 0 && stat.size <= MAX_CDP_BLOB_BYTES) {
        const mediaKey = `${wp.id}:${wp.mediaRel}:${stat.size}`;
        if ((await this.pushSingleBlob(session, mediaKey, mediaPath)) === 'pushed') {
          pushedAny = true;
        }
      }
    }

    if (wp.kind === 'video' && wp.previewRel && wp.previewRel !== wp.mediaRel) {
      const previewPath = path.resolve(itemDir, wp.previewRel);
      if (isPathInside(itemDir, previewPath) && fs.existsSync(previewPath)) {
        const pStat = fs.statSync(previewPath);
        if (pStat.isFile() && pStat.size > 0 && pStat.size <= MAX_CDP_BLOB_BYTES) {
          const previewKey = `${wp.id}:${wp.previewRel}:${pStat.size}`;
          if ((await this.pushSingleBlob(session, previewKey, previewPath)) === 'pushed') {
            pushedAny = true;
          }
        }
      }
    }
    return pushedAny;
  }

  async injectTargetSession(session, target, payload, serialized, options = {}, runtime = null) {
    const rt = runtime || serialized?.runtime || this.resolveRuntimeForPayload(payload);
    await this.ensureBootstrapScriptOnNewDocument(session, target.id, payload, serialized, rt);

    // Mount runtime definition first (document_start safe), hydrate any small media blobs in RAM,
    // then invoke applyUpdate() ONCE to avoid double-apply media flicker on first attach.
    await session.send('Runtime.evaluate', {
      expression: this.buildRuntimeOnlySource(rt),
      awaitPromise: false,
      returnByValue: true,
    });

    await this.syncMediaBlobsForSession(session, payload, options.wallpapersDir, options).catch(() => false);

    await session.send('Runtime.evaluate', {
      expression: `window.__AG_ATELIER_DIGEST__ = ${JSON.stringify(serialized.digest)}; try { window.__AG_ATELIER__?.applyUpdate(${serialized.safeJson}); } catch (_) {}`,
      awaitPromise: false,
      returnByValue: true,
    });

    this.lastPushedDigestByTarget.set(target.id, serialized.digest);
    this.stats.injectCount++;
  }

  async injectIntoPort(port, payload, options = {}) {
    const { pageTargets: targets, swarmTargets } = await listAllEligibleTargets(port, options);
    this.pruneStaleTargets(targets);
    this.pruneStaleSwarmTargets(swarmTargets);
    const runtime = this.resolveRuntimeForPayload(payload);
    const serialized = this.serializePayload(payload, runtime);
    let injectedCount = 0;
    let lastTargetError = null;

    for (const target of targets) {
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);
        await this.injectTargetSession(session, target, payload, serialized, options, runtime);
        injectedCount++;
      } catch (err) {
        lastTargetError = err;
      } finally {
        this.closeSession(session);
      }
    }

    if (targets.length > 0 && injectedCount === 0 && lastTargetError) {
      throw lastTargetError;
    }

    await this.syncSwarmTargets(swarmTargets, payload, { ...options, reconcileOnly: false });

    this.pruneSessions();
    this.status = {
      connected: injectedCount > 0,
      port,
      targetCount: injectedCount,
      lastSyncAt: new Date().toISOString(),
      lastError: '',
    };
    return this.getStatus();
  }

  async pushUpdate(port, payload, options = {}) {
    const { pageTargets: targets, swarmTargets } = await listAllEligibleTargets(port, options);
    this.pruneStaleTargets(targets);
    this.pruneStaleSwarmTargets(swarmTargets);
    const runtime = this.resolveRuntimeForPayload(payload);
    const serialized = this.serializePayload(payload, runtime);
    let updatedCount = 0;
    let mutatedCount = 0;
    let lastTargetError = null;

    for (const target of targets) {
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);
        const check = await session.send('Runtime.evaluate', {
          expression: `Boolean(window.__AG_ATELIER__ && typeof window.__AG_ATELIER__.applyUpdate === 'function' && window.__AG_ATELIER_VERSION__ === ${JSON.stringify(runtime.version)})`,
          returnByValue: true,
        });

        if (check?.result?.value === true) {
          if (options.reconcileOnly === true) {
            if (this.lastPushedDigestByTarget.get(target.id) === serialized.digest) {
              // Strict 100% NO-OP: zero DOM/style churn, zero script re-registration
              this.stats.noopReconcileCount++;
              updatedCount++;
              continue;
            }
            // If daemon restarted while Antigravity remained open with the exact same digest,
            // verify live digest before touching the DOM so reconnect causes zero flicker.
            const liveDigestCheck = await session
              .send('Runtime.evaluate', {
                expression: `window.__AG_ATELIER_DIGEST__ === ${JSON.stringify(serialized.digest)}`,
                returnByValue: true,
              })
              .catch(() => null);
            if (liveDigestCheck?.result?.value === true) {
              this.lastPushedDigestByTarget.set(target.id, serialized.digest);
              if (!this.scriptIdsByTarget.has(target.id)) {
                await this.ensureBootstrapScriptOnNewDocument(session, target.id, payload, serialized, runtime);
              }
              this.stats.noopReconcileCount++;
              updatedCount++;
              continue;
            }
          }

          await this.syncMediaBlobsForSession(session, payload, options.wallpapersDir, options).catch(() => false);
          await session.send('Runtime.evaluate', {
            expression: `window.__AG_ATELIER_DIGEST__ = ${JSON.stringify(serialized.digest)}; window.__AG_ATELIER__.applyUpdate(${serialized.safeJson});`,
            returnByValue: true,
          });
          await this.ensureBootstrapScriptOnNewDocument(session, target.id, payload, serialized, runtime);
          this.lastPushedDigestByTarget.set(target.id, serialized.digest);
          this.stats.updateCount++;
          mutatedCount++;
          updatedCount++;
        } else {
          // Brand-new, reloaded, or runtime-tier-switched target (lean <-> webgl / host-i18n) — inject immediately
          await this.injectTargetSession(session, target, payload, serialized, options, runtime);
          mutatedCount++;
          updatedCount++;
        }
      } catch (err) {
        lastTargetError = err;
      } finally {
        this.closeSession(session);
      }
    }

    if (targets.length > 0 && updatedCount === 0 && lastTargetError) {
      throw lastTargetError;
    }

    const swarmResult = await this.syncSwarmTargets(swarmTargets, payload, options);

    this.pruneSessions();
    const keepSyncAt =
      mutatedCount === 0 &&
      swarmResult.mutatedCount === 0 &&
      this.status.connected &&
      this.status.port === port &&
      this.status.targetCount === updatedCount &&
      this.status.lastSyncAt;

    this.status = {
      connected: updatedCount > 0,
      port,
      targetCount: updatedCount,
      lastSyncAt: keepSyncAt ? this.status.lastSyncAt : new Date().toISOString(),
      lastError: '',
    };
    return this.getStatus();
  }

  async removeFromPort(port, options = {}) {
    const { pageTargets: targets, swarmTargets } = await listAllEligibleTargets(port, options);
    this.pruneStaleTargets(targets);
    this.pruneStaleSwarmTargets(swarmTargets);
    let removedCount = 0;

    for (const target of targets) {
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);
        await session
          .send('Runtime.evaluate', {
            expression: `window.__AG_ATELIER__?.destroy(); try { if (window.__AG_ATELIER_HOST_I18N__) { window.__AG_ATELIER_HOST_I18N__.destroy?.(); delete window.__AG_ATELIER_HOST_I18N__; } } catch (_) {} try { if (window.__AG_ATELIER_HOME_STATS__) { window.__AG_ATELIER_HOME_STATS__.destroy?.(); delete window.__AG_ATELIER_HOME_STATS__; } } catch (_) {}`,
            returnByValue: true,
          })
          .catch(() => {});

        const oldId = this.scriptIdsByTarget.get(target.id);
        if (oldId) {
          await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: oldId }).catch(() => {});
          this.scriptIdsByTarget.delete(target.id);
        }
        this.scriptDigestByTarget.delete(target.id);
        this.lastPushedDigestByTarget.delete(target.id);
        removedCount++;
      } finally {
        this.closeSession(session);
      }
    }

    await this.removeSwarmTargets(swarmTargets);

    this.pruneSessions();
    this.status = {
      connected: false,
      port,
      targetCount: 0,
      lastSyncAt: new Date().toISOString(),
      lastError: '',
    };
    return { removedCount, status: this.getStatus() };
  }

  async syncAuto(payload, options = {}) {
    const port = discoverCdpPort(options);
    if (!port) {
      this.status = {
        connected: false,
        port: null,
        targetCount: 0,
        lastSyncAt: this.status.lastSyncAt,
        lastError: 'CDP port not configured (--remote-debugging-port)',
      };
      return this.getStatus();
    }

    try {
      return await this.pushUpdate(port, payload, options);
    } catch (err) {
      this.status = {
        connected: false,
        port,
        targetCount: 0,
        lastSyncAt: this.status.lastSyncAt,
        lastError: err.message,
      };
      return this.getStatus();
    }
  }

  getStatus() {
    return { ...this.status };
  }
}
