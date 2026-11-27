import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMimeType } from '../wallpaper/vault.mjs';
import { isPathInside } from '../wallpaper/discovery.mjs';
import { CdpSession, discoverCdpPort, listAllEligibleTargets } from './transport.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCENE_RENDERER_SCRIPT_PATH = path.resolve(__dirname, '..', 'runtime', 'scene-webgl-renderer.js');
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
 * By default (`includeExperimentalWebgl: false`), omits the unused ~52 KB WebGL2
 * scene renderer so every injected Antigravity tab stays lean and fast to parse.
 */
export function getRuntimeBundle({ includeExperimentalWebgl = false } = {}) {
  const useWebgl = Boolean(includeExperimentalWebgl);
  const cacheKey = useWebgl ? 'webgl' : 'lean';
  const files = [];
  if (useWebgl && fs.existsSync(SCENE_RENDERER_SCRIPT_PATH)) {
    files.push(SCENE_RENDERER_SCRIPT_PATH);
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
  };
  runtimeBundleCache.set(cacheKey, entry);
  return entry;
}

export class AtelierInjector {
  constructor(options = {}) {
    this.includeExperimentalWebgl = Boolean(options.includeExperimentalWebgl);
    if (options.runtimeSource) {
      this.runtimeSource = String(options.runtimeSource);
      this.runtimeVersion = crypto.createHash('sha256').update(this.runtimeSource).digest('hex').slice(0, 12);
      this.runtimeBytes = Buffer.byteLength(this.runtimeSource, 'utf8');
    } else {
      const bundle = getRuntimeBundle({ includeExperimentalWebgl: this.includeExperimentalWebgl });
      this.runtimeSource = bundle.source;
      this.runtimeVersion = bundle.version;
      this.runtimeBytes = bundle.bytes;
    }
    this.wallpapersDir = options.wallpapersDir ? path.resolve(options.wallpapersDir) : null;
    this.scriptIdsByTarget = new Map(); // targetId -> scriptIdentifier
    this.scriptDigestByTarget = new Map(); // targetId -> digest of installed addScriptToEvaluateOnNewDocument
    this.lastPushedDigestByTarget = new Map(); // targetId -> payload+runtime digest
    this.swarmDigestByTarget = new Map(); // swarm targetId -> compiledSwarmCss digest
    this.swarmScriptIds = new Map(); // swarm targetId -> scriptIdentifier
    this.swarmScriptDigestByTarget = new Map(); // swarm targetId -> digest of installed swarm addScriptToEvaluateOnNewDocument
    this.activeSessions = new Set(); // live CdpSession handles
    this._bootstrapCache = { digest: '', source: '' };
    this._swarmSnippetCache = { digest: '', source: '' };
    this.stats = {
      injectCount: 0,
      updateCount: 0,
      noopReconcileCount: 0,
      scriptAddCount: 0,
      swarmInjectCount: 0,
      swarmNoopReconcileCount: 0,
      swarmScriptAddCount: 0,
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
    const source = `(function(){try{var id='ag-atelier-swarm-css',css=${safeCss},dig=${safeDigest};var apply=function(moveToEnd){var el=document.getElementById(id);if(!css){if(el&&el.parentNode)el.parentNode.removeChild(el);window.__AG_ATELIER_SWARM_DIGEST__=dig;return true;}var host=document.head||document.documentElement;if(!host)return false;if(!el){el=document.createElement('style');el.id=id;host.appendChild(el);}else if(el.parentNode!==host||(moveToEnd&&host.lastElementChild!==el)){host.appendChild(el);}if(el.textContent!==css){el.textContent=css;}window.__AG_ATELIER_SWARM_DIGEST__=dig;return true;};var ok=apply(false);if(!ok||document.readyState==='loading'){document.addEventListener('DOMContentLoaded',function(){try{apply(true);}catch(_){}},{once:true});}}catch(_){}})();`;
    this._swarmSnippetCache = { digest, source };
    return source;
  }

  buildSwarmRemoveSnippet() {
    return `(function(){try{var el=document.getElementById('ag-atelier-swarm-css');if(el&&el.parentNode)el.parentNode.removeChild(el);delete window.__AG_ATELIER_SWARM_DIGEST__;}catch(_){}})();`;
  }

  computePayloadDigest(payload, preSerializedRaw) {
    const rawJson =
      typeof preSerializedRaw === 'string'
        ? preSerializedRaw
        : JSON.stringify(this.normalizeStablePayload(payload));
    return crypto
      .createHash('sha256')
      .update(`${this.runtimeVersion}:${rawJson}`)
      .digest('hex')
      .slice(0, 16);
  }

  serializePayload(payload) {
    const stablePayload = this.normalizeStablePayload(payload);
    const rawJson = JSON.stringify(stablePayload);
    const safeJson = rawJson.replace(/<\//g, '<\\/');
    const digest = this.computePayloadDigest(stablePayload, rawJson);
    return { rawJson, safeJson, digest };
  }

  buildBootstrapSource(payload, preSerialized) {
    const serialized =
      preSerialized && typeof preSerialized.safeJson === 'string' && typeof preSerialized.digest === 'string'
        ? preSerialized
        : this.serializePayload(payload);
    if (this._bootstrapCache.digest === serialized.digest && this._bootstrapCache.source) {
      return this._bootstrapCache.source;
    }
    const source = [
      this.runtimeSource,
      `window.__AG_ATELIER_VERSION__ = ${JSON.stringify(this.runtimeVersion)};`,
      `window.__AG_ATELIER_DIGEST__ = ${JSON.stringify(serialized.digest)};`,
      `try { window.__AG_ATELIER__?.applyUpdate(${serialized.safeJson}); } catch (_) {}`,
    ].join('\n');
    this._bootstrapCache = { digest: serialized.digest, source };
    return source;
  }

  buildRuntimeOnlySource() {
    return `${this.runtimeSource}\nwindow.__AG_ATELIER_VERSION__ = ${JSON.stringify(this.runtimeVersion)};`;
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

  async syncSwarmTargets(swarmTargets, payload, options = {}) {
    this.pruneStaleSwarmTargets(swarmTargets);
    if (!Array.isArray(swarmTargets) || swarmTargets.length === 0) {
      return { syncedCount: 0, mutatedCount: 0 };
    }

    const swarmCss = typeof payload?.compiledSwarmCss === 'string' ? payload.compiledSwarmCss : '';
    const swarmDigest = this.computeSwarmDigest(swarmCss);
    const reconcileOnly = options.reconcileOnly === true;
    let syncedCount = 0;
    let mutatedCount = 0;

    for (const target of swarmTargets) {
      if (reconcileOnly && !swarmCss && !this.swarmDigestByTarget.has(target.id) && !this.swarmScriptIds.has(target.id)) {
        this.stats.swarmNoopReconcileCount++;
        syncedCount++;
        continue;
      }
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);

        if (reconcileOnly) {
          const liveCheck = await session
            .send('Runtime.evaluate', {
              expression: `window.__AG_ATELIER_SWARM_DIGEST__ === ${JSON.stringify(swarmDigest)}`,
              returnByValue: true,
            })
            .catch(() => null);

          if (liveCheck?.result?.value === true) {
            if (this.swarmDigestByTarget.get(target.id) === swarmDigest) {
              // Strict NO-OP: both cached digest and live iframe digest match
              this.stats.swarmNoopReconcileCount++;
              syncedCount++;
              continue;
            }
            // Live iframe already carries the exact digest (e.g., daemon restarted)
            this.swarmDigestByTarget.set(target.id, swarmDigest);
            if (swarmCss && !this.swarmScriptIds.has(target.id)) {
              await this.ensureSwarmScriptOnNewDocument(session, target.id, swarmCss, swarmDigest);
            } else if (!swarmCss && this.swarmScriptIds.has(target.id)) {
              await this.ensureSwarmScriptOnNewDocument(session, target.id, '', swarmDigest);
            }
            this.stats.swarmNoopReconcileCount++;
            syncedCount++;
            continue;
          }
        }

        await this.ensureSwarmScriptOnNewDocument(session, target.id, swarmCss, swarmDigest);
        await session.send('Runtime.evaluate', {
          expression: this.buildSwarmStyleSnippet(swarmCss, swarmDigest),
          awaitPromise: false,
          returnByValue: true,
        });
        this.swarmDigestByTarget.set(target.id, swarmDigest);
        this.stats.swarmInjectCount++;
        mutatedCount++;
        syncedCount++;
      } catch {
        // Non-fatal per-target: a closing/reloading Swarm iframe never breaks main Antigravity sync
      } finally {
        this.closeSession(session);
      }
    }

    return { syncedCount, mutatedCount };
  }

  async removeSwarmTargets(swarmTargets) {
    this.pruneStaleSwarmTargets(swarmTargets);
    if (!Array.isArray(swarmTargets) || swarmTargets.length === 0) {
      return 0;
    }

    let removedCount = 0;
    const removeExpr = this.buildSwarmRemoveSnippet();

    for (const target of swarmTargets) {
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);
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
        this.swarmScriptDigestByTarget.delete(target.id);
        this.swarmDigestByTarget.delete(target.id);
        removedCount++;
      } catch {
        // Non-fatal per-target cleanup error
        this.swarmScriptIds.delete(target.id);
        this.swarmScriptDigestByTarget.delete(target.id);
        this.swarmDigestByTarget.delete(target.id);
      } finally {
        this.closeSession(session);
      }
    }

    return removedCount;
  }

  async ensureBootstrapScriptOnNewDocument(session, targetId, payload, serialized) {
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
    const source = this.buildBootstrapSource(payload, serialized);
    const added = await session.send('Page.addScriptToEvaluateOnNewDocument', { source });
    if (added && added.identifier) {
      this.scriptIdsByTarget.set(targetId, added.identifier);
      this.scriptDigestByTarget.set(targetId, serialized.digest);
    }
    this.stats.scriptAddCount++;
    return true;
  }

  async pushSingleBlob(session, mediaKey, filePath) {
    if (!fs.existsSync(filePath)) return 'skipped';
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_CDP_BLOB_BYTES) return 'skipped';

    const hasRes = await session.send('Runtime.evaluate', {
      expression: `Boolean(window.__AG_ATELIER__?.hasMediaBlob?.(${JSON.stringify(mediaKey)}))`,
      returnByValue: true,
    });
    if (hasRes?.result?.value === true) return 'cached';

    const buf = fs.readFileSync(filePath);
    const mimeType = getMimeType(filePath);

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

  async syncMediaBlobsForSession(session, payload, wallpapersDir) {
    const rootDir = wallpapersDir ? path.resolve(wallpapersDir) : this.wallpapersDir;
    if (!rootDir || !payload?.config?.wallpaper?.enabled) return false;

    const activeId = payload.config.wallpaper.activeId;
    if (!activeId || !Array.isArray(payload.vault)) return false;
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

  async injectTargetSession(session, target, payload, serialized, options = {}) {
    await this.ensureBootstrapScriptOnNewDocument(session, target.id, payload, serialized);

    // Mount runtime definition first (document_start safe), hydrate any small media blobs in RAM,
    // then invoke applyUpdate() ONCE to avoid double-apply media flicker on first attach.
    await session.send('Runtime.evaluate', {
      expression: this.buildRuntimeOnlySource(),
      awaitPromise: false,
      returnByValue: true,
    });

    await this.syncMediaBlobsForSession(session, payload, options.wallpapersDir).catch(() => false);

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
    const serialized = this.serializePayload(payload);
    let injectedCount = 0;
    let lastTargetError = null;

    for (const target of targets) {
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);
        await this.injectTargetSession(session, target, payload, serialized, options);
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
    const serialized = this.serializePayload(payload);
    let updatedCount = 0;
    let mutatedCount = 0;
    let lastTargetError = null;

    for (const target of targets) {
      let session = null;
      try {
        session = await this.openSession(target.webSocketDebuggerUrl);
        const check = await session.send('Runtime.evaluate', {
          expression: `Boolean(window.__AG_ATELIER__ && typeof window.__AG_ATELIER__.applyUpdate === 'function' && window.__AG_ATELIER_VERSION__ === ${JSON.stringify(this.runtimeVersion)})`,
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
                await this.ensureBootstrapScriptOnNewDocument(session, target.id, payload, serialized);
              }
              this.stats.noopReconcileCount++;
              updatedCount++;
              continue;
            }
          }

          await this.syncMediaBlobsForSession(session, payload, options.wallpapersDir).catch(() => false);
          await session.send('Runtime.evaluate', {
            expression: `window.__AG_ATELIER_DIGEST__ = ${JSON.stringify(serialized.digest)}; window.__AG_ATELIER__.applyUpdate(${serialized.safeJson});`,
            returnByValue: true,
          });
          await this.ensureBootstrapScriptOnNewDocument(session, target.id, payload, serialized);
          this.lastPushedDigestByTarget.set(target.id, serialized.digest);
          this.stats.updateCount++;
          mutatedCount++;
          updatedCount++;
        } else {
          // Brand-new or reloaded target — inject immediately on first discovery
          await this.injectTargetSession(session, target, payload, serialized, options);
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
            expression: `window.__AG_ATELIER__?.destroy();`,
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
