import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ALLOWED_CDP_METHODS = new Set([
  'Page.addScriptToEvaluateOnNewDocument',
  'Page.removeScriptToEvaluateOnNewDocument',
  'Page.enable',
  'Runtime.evaluate',
  'Target.setDiscoverTargets',
]);

/**
 * Filters CDP targets so Atelier only attaches to Antigravity UI windows.
 */
export function isEligibleTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '').trim();
  const title = String(target.title || '').trim();
  if (!url) return false;
  const lowUrl = url.toLowerCase();

  if (
    lowUrl.startsWith('devtools://') ||
    lowUrl.startsWith('data:') ||
    lowUrl.startsWith('about:') ||
    lowUrl.startsWith('chrome:') ||
    lowUrl.startsWith('chrome-extension:') ||
    lowUrl.startsWith('edge:') ||
    lowUrl.startsWith('blob:') ||
    lowUrl.startsWith('plugin:')
  ) {
    return false;
  }

  if (
    /^(?:untitled|launchpad)$/i.test(title) ||
    /\bconfig studio\b/i.test(title) ||
    /\/launchpad(?:\.html)?(?:[?#]|$)/i.test(lowUrl)
  ) {
    return false;
  }

  // Never self-inject Antigravity's overlay runtime into Atelier's own Config Studio page
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):19420(?:\/|\?|$)/i.test(lowUrl)) {
    return false;
  }

  if (lowUrl.startsWith('vscode-file://') || lowUrl.startsWith('app://')) {
    return true;
  }

  if (lowUrl.startsWith('file://')) {
    return /workbench|antigravity/i.test(lowUrl) || /\bantigravity\b/i.test(title);
  }

  const m = /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)?(?:[?#]|$)/i.exec(url);
  if (!m) return false;
  const pathname = (m[3] || '/').toLowerCase();
  if (/^\/(?:viewer(?:\/|$)|sandbox(?:\/|$)|stream(?:\/|$)|api(?:\/|$))/.test(pathname)) {
    return false;
  }
  if (/\bantigravity\b/i.test(title)) return true;
  if (m[1].toLowerCase() === 'https' && (!title || /^127\.0\.0\.1(?::\d+)?/.test(title))) {
    return true;
  }
  return false;
}

/**
 * Checks whether a CDP target info object (from /json/list or Target.* events)
 * matches Antigravity's Swarm board sidecar iframe (`plugin://swarm--swarm_board-*`).
 */
export function isSwarmTargetInfo(target) {
  if (!target || target.type !== 'iframe') return false;
  const url = String(target.url || '').trim();
  return /^plugin:\/\/swarm--swarm_board(?:[-/?#]|$)/i.test(url);
}

/**
 * Filters CDP targets for Antigravity's Swarm board sidecar iframe (`plugin://swarm--swarm_board-*`).
 */
export function isEligibleSwarmTarget(target) {
  if (!target || !target.webSocketDebuggerUrl) return false;
  return isSwarmTargetInfo(target);
}

function getDefaultActivePortFiles(env = process.env) {
  const home = os.homedir();
  const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const candidates = [
    path.join(appData, 'Antigravity', 'DevToolsActivePort'),
    path.join(localAppData, 'Antigravity', 'DevToolsActivePort'),
    path.join(home, '.config', 'Antigravity', 'DevToolsActivePort'),
    path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'),
  ];
  const seen = new Set();
  return candidates.filter((filePath) => {
    const key = process.platform === 'win32' ? filePath.toLowerCase() : filePath;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Reads and validates an Electron DevToolsActivePort file without probing arbitrary ports.
 */
export function readDevToolsActivePortFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return null;
    const firstLine = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)[0]?.trim();
    const port = Number(firstLine);
    if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
      return { port, filePath, mtimeMs: stat.mtimeMs };
    }
  } catch {
    // Ignore transient read/lock errors while Electron writes the file
  }
  return null;
}

/**
 * Discovers an explicit or Electron-declared CDP port without probing arbitrary ports.
 */
export function discoverCdpPort(options = {}) {
  const { port, env = process.env } = options;
  const activePortPaths = options.activePortPaths ?? getDefaultActivePortFiles(env);

  const explicit = Number(port || env.ANTIGRAVITY_CDP_PORT || 0);
  if (Number.isInteger(explicit) && explicit >= 1024 && explicit <= 65535) {
    return explicit;
  }

  for (const filePath of activePortPaths) {
    const info = readDevToolsActivePortFile(filePath);
    if (info) return info.port;
  }

  return null;
}

/**
 * Watches the parent directories of Electron's DevToolsActivePort locations using fs.watch
 * (gracefully ignoring missing directories) and fires onChange({ port, filePath, mtimeMs })
 * immediately whenever DevToolsActivePort is created or updated with a new port or newer mtimeMs.
 * Strictly zero arbitrary port probing.
 */
export function watchDevToolsActivePort(onChange, options = {}) {
  const env = options.env || process.env;
  const activePortPaths = options.activePortPaths ?? getDefaultActivePortFiles(env);
  const retryDelayMs = options.retryDelayMs ?? 25;
  const isWin = process.platform === 'win32';
  const normKey = (p) => (isWin ? path.resolve(p).toLowerCase() : path.resolve(p));

  const dirToFiles = new Map();
  const lastSeenByPath = new Map();
  const retryTimers = new Map();
  const watchers = [];
  const watchedDirs = [];
  let closed = false;

  for (const rawFile of activePortPaths) {
    if (!rawFile) continue;
    const resolvedFile = path.resolve(rawFile);
    const fileKey = normKey(resolvedFile);
    const parentDir = path.dirname(resolvedFile);
    const dirKey = normKey(parentDir);

    const initial = readDevToolsActivePortFile(resolvedFile);
    if (initial) {
      lastSeenByPath.set(fileKey, { port: initial.port, mtimeMs: initial.mtimeMs });
    }

    if (!dirToFiles.has(dirKey)) {
      dirToFiles.set(dirKey, { dir: parentDir, files: [] });
    }
    const entry = dirToFiles.get(dirKey);
    const baseName = path.basename(resolvedFile);
    const baseKey = isWin ? baseName.toLowerCase() : baseName;
    if (!entry.files.some((f) => f.fileKey === fileKey)) {
      entry.files.push({ filePath: resolvedFile, fileKey, baseKey });
    }
  }

  const checkFile = (filePath, fileKey, allowRetry = true) => {
    if (closed) return;
    const info = readDevToolsActivePortFile(filePath);
    if (!info) {
      if (!fs.existsSync(filePath)) {
        lastSeenByPath.delete(fileKey);
        const existingTimer = retryTimers.get(fileKey);
        if (existingTimer) {
          clearTimeout(existingTimer);
          retryTimers.delete(fileKey);
        }
        return;
      }
      // File exists but is mid-write (0 bytes or incomplete); retry once shortly
      if (allowRetry && !retryTimers.has(fileKey)) {
        const t = setTimeout(() => {
          retryTimers.delete(fileKey);
          checkFile(filePath, fileKey, false);
        }, retryDelayMs);
        t.unref?.();
        retryTimers.set(fileKey, t);
      }
      return;
    }

    const existingTimer = retryTimers.get(fileKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
      retryTimers.delete(fileKey);
    }

    const prev = lastSeenByPath.get(fileKey);
    if (!prev || info.port !== prev.port || info.mtimeMs > prev.mtimeMs) {
      lastSeenByPath.set(fileKey, { port: info.port, mtimeMs: info.mtimeMs });
      if (typeof onChange === 'function') {
        try {
          onChange(info);
        } catch {
          // Keep watcher resilient against callback errors
        }
      }
    }
  };

  for (const { dir, files } of dirToFiles.values()) {
    try {
      if (!fs.existsSync(dir)) continue;
      const watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
        if (closed) return;
        const nameKey =
          typeof filename === 'string' && filename.length > 0
            ? isWin
              ? filename.toLowerCase()
              : filename
            : null;
        for (const item of files) {
          if (nameKey && nameKey !== item.baseKey) continue;
          checkFile(item.filePath, item.fileKey, true);
        }
      });
      watcher.on('error', () => {
        // Ignore transient directory watch errors
      });
      watchers.push(watcher);
      watchedDirs.push(dir);
    } catch {
      // Gracefully ignore missing or inaccessible directories
    }
  }

  return {
    watchedDirs,
    close() {
      if (closed) return;
      closed = true;
      for (const t of retryTimers.values()) {
        clearTimeout(t);
      }
      retryTimers.clear();
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // Ignore
        }
      }
      watchers.length = 0;
    },
  };
}

async function fetchRawTargets(port, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 2000;
  const res = await fetchImpl(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`CDP /json/list returned HTTP ${res.status}`);
  }
  const targets = await res.json();
  return Array.isArray(targets) ? targets : [];
}

/**
 * Lists eligible Antigravity CDP page targets from /json/list.
 */
export async function listTargets(port, options = {}) {
  const targets = await fetchRawTargets(port, options);
  return targets.filter(isEligibleTarget);
}

/**
 * Lists eligible Swarm sidecar iframe CDP targets from /json/list.
 */
export async function listSwarmTargets(port, options = {}) {
  const targets = await fetchRawTargets(port, options);
  return targets.filter(isEligibleSwarmTarget);
}

/**
 * Fetches /json/list once and returns both main Antigravity page targets and Swarm iframe targets.
 */
export async function listAllEligibleTargets(port, options = {}) {
  const targets = await fetchRawTargets(port, options);
  return {
    pageTargets: targets.filter(isEligibleTarget),
    swarmTargets: targets.filter(isEligibleSwarmTarget),
  };
}

/**
 * Fetches the browser-level CDP WebSocket URL from /json/version on loopback.
 */
export async function fetchBrowserWebSocketUrl(port, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 2000;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const wsUrl = typeof data?.webSocketDebuggerUrl === 'string' ? data.webSocketDebuggerUrl.trim() : '';
    if (/^wss?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\//i.test(wsUrl)) {
      return wsUrl;
    }
  } catch {
    // Non-fatal: endpoint may be unavailable or Antigravity may be closing
  }
  return null;
}

/**
 * Minimal WebSocket CDP client restricted to the strict method allowlist.
 */
export class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this._wsHandlers = null;
    this.eventListeners = new Set();
    this.closeListeners = new Set();
    this._closedNotified = false;
  }

  isOpen() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  onEvent(handler) {
    if (typeof handler !== 'function') return () => {};
    this.eventListeners.add(handler);
    return () => {
      this.eventListeners.delete(handler);
    };
  }

  onClose(handler) {
    if (typeof handler !== 'function') return () => {};
    if (this._closedNotified) {
      return () => {};
    }
    this.closeListeners.add(handler);
    return () => {
      this.closeListeners.delete(handler);
    };
  }

  _notifyClosed() {
    if (this._closedNotified) return;
    this._closedNotified = true;
    const listeners = Array.from(this.closeListeners);
    this.closeListeners.clear();
    this.eventListeners.clear();
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Ignore close listener errors
      }
    }
  }

  _detachWsHandlers(ws) {
    if (!ws || !this._wsHandlers) return;
    const { onOpen, onError, onMessage, onClose } = this._wsHandlers;
    try {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onError);
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('close', onClose);
    } catch {
      // Ignore listener teardown failures
    }
    this._wsHandlers = null;
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.t);
      this.pending.delete(id);
      if (typeof entry.reject === 'function') {
        entry.reject(err);
      }
    }
  }

  connect(timeoutMs = 3000) {
    this._closedNotified = false;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let settled = false;
      const finishResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };

      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // Ignore
        }
        finishReject(new Error(`CDP WebSocket timeout connecting to ${this.wsUrl}`));
      }, timeoutMs);
      timer.unref?.();

      const onOpen = () => {
        finishResolve();
      };

      const onError = (err) => {
        finishReject(new Error(err?.message || 'CDP WebSocket error'));
      };

      const onMessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
        } catch {
          return;
        }
        if (msg && msg.id && this.pending.has(msg.id)) {
          const { resolve: resFn, reject: rejFn, t } = this.pending.get(msg.id);
          clearTimeout(t);
          this.pending.delete(msg.id);
          if (msg.error) {
            rejFn(new Error(msg.error.message || 'CDP command failed'));
          } else {
            resFn(msg.result);
          }
        } else if (msg && typeof msg.method === 'string' && this.eventListeners.size > 0) {
          const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
          for (const listener of Array.from(this.eventListeners)) {
            try {
              listener(msg.method, params);
            } catch {
              // Isolate event listener errors
            }
          }
        }
      };

      const onClose = () => {
        this._detachWsHandlers(ws);
        if (this.ws === ws) this.ws = null;
        const closedErr = new Error('CDP WebSocket closed');
        finishReject(closedErr);
        this._rejectAllPending(closedErr);
        this._notifyClosed();
      };

      this._wsHandlers = { onOpen, onError, onMessage, onClose };
      ws.addEventListener('open', onOpen);
      ws.addEventListener('error', onError);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
    });
  }

  send(method, params = {}, timeoutMs = 4000) {
    if (!ALLOWED_CDP_METHODS.has(method)) {
      return Promise.reject(new Error(`CDP method blocked by allowlist: ${method}`));
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP WebSocket is not open'));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      t.unref?.();
      this.pending.set(id, { resolve, reject, t });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(t);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  close() {
    this._rejectAllPending(new Error('CDP WebSocket closed'));
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      this._detachWsHandlers(ws);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // Ignore
      }
    }
    this._notifyClosed();
  }
}

/**
 * Opens a single passive browser-level CDP WebSocket subscribed to Target.setDiscoverTargets
 * so newly created/reloaded Swarm sidecar iframes (and new Antigravity windows) are detected
 * instantaneously with zero polling CPU overhead.
 */
export async function watchCdpTargets(port, onEvent, options = {}) {
  const browserWsUrl = options.browserWsUrl || (await fetchBrowserWebSocketUrl(port, options));
  if (!browserWsUrl) {
    return { connected: false, port, browserWsUrl: null, close() {} };
  }

  const session = new CdpSession(browserWsUrl);
  const knownSwarmUrls = new Map(); // targetId -> last seen url
  const knownPageIds = new Set();
  let ready = false;
  let closed = false;

  const emit = (payload) => {
    if (closed || typeof onEvent !== 'function') return;
    try {
      onEvent(payload);
    } catch {
      // Isolate callback errors from socket lifecycle
    }
  };

  session.onEvent((method, params) => {
    if (closed) return;
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const info = params?.targetInfo;
      if (!info || !info.targetId) return;
      const targetId = String(info.targetId);
      const wsUrl = `ws://127.0.0.1:${port}/devtools/page/${targetId}`;

      if (isSwarmTargetInfo(info)) {
        const nextUrl = String(info.url || '').trim();
        const prevUrl = knownSwarmUrls.get(targetId);
        const isNew = prevUrl === undefined;
        const urlChanged = !isNew && prevUrl !== nextUrl;
        knownSwarmUrls.set(targetId, nextUrl);
        if (isNew || urlChanged) {
          emit({
            kind: 'swarm',
            event: method,
            initial: !ready,
            isNew,
            urlChanged,
            target: {
              id: targetId,
              type: 'iframe',
              title: String(info.title || ''),
              url: nextUrl,
              parentId: String(info.parentId || ''),
              webSocketDebuggerUrl: wsUrl,
            },
            targetInfo: info,
          });
        }
        return;
      }

      if (info.type === 'page') {
        const candidate = {
          id: targetId,
          type: 'page',
          title: String(info.title || ''),
          url: String(info.url || ''),
          webSocketDebuggerUrl: wsUrl,
        };
        if (isEligibleTarget(candidate)) {
          const isNew = !knownPageIds.has(targetId);
          knownPageIds.add(targetId);
          if (ready && isNew) {
            emit({
              kind: 'page',
              event: method,
              initial: false,
              isNew: true,
              target: candidate,
              targetInfo: info,
            });
          }
        }
      }
      return;
    }

    if (method === 'Target.targetDestroyed') {
      const targetId = params?.targetId ? String(params.targetId) : '';
      if (!targetId) return;
      knownPageIds.delete(targetId);
      if (knownSwarmUrls.delete(targetId)) {
        emit({
          kind: 'swarm-destroyed',
          event: method,
          initial: !ready,
          targetId,
        });
      }
    }
  });

  session.onClose(() => {
    if (closed) return;
    closed = true;
    knownSwarmUrls.clear();
    knownPageIds.clear();
    if (typeof options.onDisconnect === 'function') {
      try {
        options.onDisconnect();
      } catch {
        // Ignore disconnect handler errors
      }
    }
  });

  try {
    await session.connect(options.connectTimeoutMs ?? 2000);
    await session.send('Target.setDiscoverTargets', { discover: true }, options.commandTimeoutMs ?? 2500);
    ready = true;
  } catch {
    closed = true;
    session.close();
    return { connected: false, port, browserWsUrl: null, close() {} };
  }

  return {
    connected: true,
    port,
    browserWsUrl,
    close() {
      if (closed) return;
      closed = true;
      knownSwarmUrls.clear();
      knownPageIds.clear();
      session.close();
    },
  };
}
