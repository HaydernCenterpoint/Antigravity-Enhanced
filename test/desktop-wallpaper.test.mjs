import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { AtelierInjector } from '../src/cdp/injector.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer } from '../src/server/http-server.mjs';
import { compileThemeCss } from '../src/themes/compiler.mjs';
import {
  clearDesktopWallpaperCache,
  DESKTOP_WALLPAPER_ID,
  detectImageMimeFromBytes,
  detectImageMimeFromFile,
  isDesktopWallpaperActiveId,
  parseRegistryWallpaperOutput,
  pickBestDesktopWallpaperCandidate,
  resolveDesktopWallpaper,
  toPublicDesktopWallpaperMeta,
} from '../src/wallpaper/desktop-wallpaper.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';
import { DICT, LANGUAGES } from '../studio/i18n.js';
import { renderWallpaperTab } from '../studio/wallpaper-ui.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const RUNTIME_SRC = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'in-app-runtime.js'), 'utf8');

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function createWsFrameDecoder(onText, onClose) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;
      let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i % 4];
        payload = unmasked;
      }
      buf = buf.subarray(offset + maskLen + len);
      if (opcode === 0x8) {
        if (onClose) onClose();
        return;
      }
      if (opcode === 0x1) onText(payload.toString('utf8'));
    }
  };
}

function createMockDomEnv() {
  class MockClassList {
    constructor(el) {
      this.el = el;
    }
    _list() {
      return String(this.el.className || '').split(/\s+/).filter(Boolean);
    }
    add(...cls) {
      const set = new Set(this._list());
      for (const c of cls) if (c) set.add(c);
      this.el.className = Array.from(set).join(' ');
    }
    remove(...cls) {
      const set = new Set(this._list());
      for (const c of cls) set.delete(c);
      this.el.className = Array.from(set).join(' ');
    }
    contains(c) {
      return this._list().includes(c);
    }
    toggle(c, force) {
      const has = this.contains(c);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.add(c);
      else this.remove(c);
      return next;
    }
  }

  class MockStyle {
    constructor() {
      this._props = new Map();
    }
    setProperty(k, v) {
      this._props.set(k, String(v));
    }
    getPropertyValue(k) {
      return this._props.get(k) || '';
    }
    removeProperty(k) {
      this._props.delete(k);
    }
  }

  function matchSingleSelector(el, sel) {
    const s = sel.trim();
    if (!s || !el || el.nodeType !== 1) return false;
    let rest = s;
    const tagMatch = /^([a-zA-Z0-9_-]+)/.exec(rest);
    if (tagMatch) {
      if (el.tagName !== tagMatch[1].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest.startsWith('#')) {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || el.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('.')) {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !el.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('[')) {
        const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (m[2] !== undefined ? val !== m[2] : val === null) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith(':not(')) {
        const end = rest.indexOf(')');
        if (end < 0) return false;
        const inner = rest.slice(5, end);
        if (matchSingleSelector(el, inner)) return false;
        rest = rest.slice(end + 1);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchSelector(el, selector) {
    return String(selector || '')
      .split(',')
      .some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return false;
        if (!matchSingleSelector(el, tokens[tokens.length - 1])) return false;
        let cur = el.parentNode;
        for (let i = tokens.length - 2; i >= 0; i--) {
          while (cur && cur.nodeType === 1 && !matchSingleSelector(cur, tokens[i])) {
            cur = cur.parentNode;
          }
          if (!cur || cur.nodeType !== 1) return false;
          cur = cur.parentNode;
        }
        return true;
      });
  }

  class MockElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'div').toUpperCase();
      this.id = '';
      this.className = '';
      this.classList = new MockClassList(this);
      this.style = new MockStyle();
      this.dataset = {};
      this.attrs = new Map();
      this.children = [];
      this.childNodes = this.children;
      this.parentNode = null;
      this.listeners = new Map();
      this.shadowRoot = null;
      this._text = '';
      this.src = '';
      this.value = '';
      this.disabled = false;
      this.checked = false;
      this.complete = false;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement || cur === doc) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent || '').join('');
    }
    set textContent(v) {
      this._text = String(v ?? '');
    }
    setAttribute(k, v) {
      const s = String(v);
      if (k === 'id') this.id = s;
      else if (k === 'class') this.className = s;
      this.attrs.set(k, s);
    }
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      if (k === 'class') return this.className || null;
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.getAttribute(k) !== null;
    }
    removeAttribute(k) {
      if (k === 'id') this.id = '';
      else if (k === 'class') this.className = '';
      this.attrs.delete(k);
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!child) return child;
      if (child.parentNode) child.remove();
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    replaceChild(next, old) {
      const idx = this.children.indexOf(old);
      if (idx >= 0) {
        old.parentNode = null;
        next.parentNode = this;
        this.children[idx] = next;
      }
      return old;
    }
    attachShadow() {
      const root = new MockElement('#shadow-root');
      root.nodeType = 11;
      this.shadowRoot = root;
      return root;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (list) this.listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type, ev = {}) {
      let stopped = false;
      const eventObj = {
        target: this,
        currentTarget: this,
        stopPropagation() {
          stopped = true;
        },
        preventDefault() {},
        ...ev,
      };
      const list = this.listeners.get(type) || [];
      for (const fn of [...list]) fn(eventObj);
      if (!stopped && this.parentNode && typeof this.parentNode.dispatch === 'function') {
        this.parentNode.dispatch(type, { ...eventObj, target: eventObj.target, currentTarget: this.parentNode });
      }
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchSelector(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    matches(sel) {
      return matchSelector(this, sel);
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 100, bottom: 32, width: 100, height: 32 };
    }
    decode() {
      return Promise.resolve();
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.nodeType === 1 && matchSelector(ch, sel)) out.push(ch);
          if (ch.children && ch.children.length > 0) walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  class MockTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.nodeValue = String(text ?? '');
      this.parentNode = null;
      this.children = [];
    }
    get textContent() {
      return this.nodeValue;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
  }

  const html = new MockElement('html');
  const head = new MockElement('head');
  const body = new MockElement('body');
  html.appendChild(head);
  html.appendChild(body);

  const doc = {
    nodeType: 9,
    title: 'Antigravity',
    hidden: false,
    documentElement: html,
    head,
    body,
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    createTextNode: (text) => new MockTextNode(text),
    getElementById: (id) => {
      const walk = (node) => {
        if (node.nodeType === 1 && node.id === id) return node;
        for (const ch of node.children || []) {
          const found = walk(ch);
          if (found) return found;
        }
        return null;
      };
      return walk(html);
    },
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
    hasFocus: () => true,
  };

  let blobSeq = 0;
  const win = {
    document: doc,
    innerWidth: 1440,
    innerHeight: 900,
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    Blob: class MockBlob {
      constructor(chunks, opts) {
        this.chunks = chunks;
        this.type = opts?.type || '';
      }
    },
    URL: {
      createObjectURL: () => `blob:desktop-mock-${++blobSeq}`,
      revokeObjectURL() {},
    },
    localStorage: {
      _map: new Map(),
      getItem(k) {
        return this._map.has(k) ? this._map.get(k) : null;
      },
      setItem(k, v) {
        this._map.set(k, String(v));
      },
      removeItem(k) {
        this._map.delete(k);
      },
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '', backgroundImage: '', backgroundColor: 'transparent', pointerEvents: 'auto' }),
    requestAnimationFrame: (fn) => {
      fn(Date.now());
      return 1;
    },
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    NodeFilter: { SHOW_TEXT: 4 },
  };
  win.window = win;
  win.globalThis = win;

  return { win, doc, html, body };
}

test('detectImageMimeFromBytes detects JPEG, PNG, WebP, BMP, GIF, AVIF and rejects non-images', () => {
  assert.equal(detectImageMimeFromBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])), 'image/jpeg');
  assert.equal(detectImageMimeFromBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(detectImageMimeFromBytes(Buffer.from('RIFF\x24\x00\x00\x00WEBP', 'latin1')), 'image/webp');
  assert.equal(detectImageMimeFromBytes(Buffer.from([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00])), 'image/bmp');
  assert.equal(detectImageMimeFromBytes(Buffer.from('GIF89a\x01\x00', 'latin1')), 'image/gif');
  assert.equal(detectImageMimeFromBytes(Buffer.from('\x00\x00\x00\x1cftypavif', 'latin1')), 'image/avif');
  assert.equal(detectImageMimeFromBytes(Buffer.from('not-an-image-at-all')), '');
  assert.equal(detectImageMimeFromBytes(Buffer.alloc(0)), '');
  assert.equal(detectImageMimeFromBytes(null), '');

  assert.equal(isDesktopWallpaperActiveId(''), true);
  assert.equal(isDesktopWallpaperActiveId(DESKTOP_WALLPAPER_ID), true);
  assert.equal(isDesktopWallpaperActiveId('wp-custom-1'), false);
});

test('pickBestDesktopWallpaperCandidate and resolveDesktopWallpaper select newest valid image, handle extensionless TranscodedWallpaper, and strip filePath from public meta', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-desktop-wp-'));
  try {
    const regImg = path.join(tempDir, 'wallpaper-reg.png');
    const transcoded = path.join(tempDir, 'TranscodedWallpaper'); // No file extension!
    const brokenFile = path.join(tempDir, 'broken.dat');
    const wePreview = path.join(tempDir, 'we-preview.webp');

    fs.writeFileSync(regImg, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]));
    fs.writeFileSync(transcoded, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]));
    fs.writeFileSync(brokenFile, Buffer.from('plain text not an image'));
    fs.writeFileSync(wePreview, Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 ', 'latin1'));

    assert.equal(detectImageMimeFromFile(transcoded), 'image/jpeg');
    assert.equal(detectImageMimeFromFile(regImg), 'image/png');
    assert.equal(detectImageMimeFromFile(brokenFile), '');

    // Make TranscodedWallpaper newer than registry file -> TranscodedWallpaper wins
    const tOld = new Date(Date.now() - 60_000);
    const tNew = new Date(Date.now() - 10_000);
    fs.utimesSync(regImg, tOld, tOld);
    fs.utimesSync(transcoded, tNew, tNew);

    const winTranscoded = pickBestDesktopWallpaperCandidate([
      { filePath: brokenFile, source: 'registry' },
      { filePath: regImg, source: 'registry' },
      { filePath: transcoded, source: 'transcoded' },
    ]);
    assert.equal(winTranscoded.available, true);
    assert.equal(winTranscoded.filePath, path.resolve(transcoded));
    assert.equal(winTranscoded.mimeType, 'image/jpeg');
    assert.equal(winTranscoded.sizeBytes, 12);
    assert.ok(winTranscoded.versionKey.length > 0);

    // Public metadata must NEVER expose local filesystem paths
    const pub = toPublicDesktopWallpaperMeta(winTranscoded);
    assert.deepEqual(Object.keys(pub).sort(), ['available', 'mimeType', 'sizeBytes', 'versionKey']);
    assert.equal(pub.available, true);
    assert.equal(pub.mimeType, 'image/jpeg');
    assert.equal('filePath' in pub, false);

    // Now make Registry file newer -> Registry file wins
    const tNewest = new Date(Date.now());
    fs.utimesSync(regImg, tNewest, tNewest);
    const winReg = resolveDesktopWallpaper({
      platform: 'win32',
      registryPath: regImg,
      transcodedPath: transcoded,
      enableWeFallback: false,
    });
    assert.equal(winReg.available, true);
    assert.equal(winReg.filePath, path.resolve(regImg));
    assert.equal(winReg.mimeType, 'image/png');

    // Fallback to Wallpaper Engine preview when neither Windows candidate exists
    const winWeFallback = resolveDesktopWallpaper({
      platform: 'win32',
      registryPath: path.join(tempDir, 'missing-reg.jpg'),
      transcodedPath: path.join(tempDir, 'missing-transcoded'),
      weFallbackProvider: () => ({ filePath: wePreview, source: 'wallpaper-engine' }),
    });
    assert.equal(winWeFallback.available, true);
    assert.equal(winWeFallback.mimeType, 'image/webp');
    assert.equal(winWeFallback.filePath, path.resolve(wePreview));

    // Cross-platform safe on non-Windows
    const nonWin = resolveDesktopWallpaper({ platform: 'linux', env: {} });
    assert.equal(nonWin.available, false);
    assert.equal(nonWin.filePath, '');

    // Registry output parser handles REG_SZ and REG_EXPAND_SZ cleanly
    const parsedReg = parseRegistryWallpaperOutput(
      'HKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    WallPaper    REG_EXPAND_SZ    %APPDATA%\\Microsoft\\Windows\\Themes\\TranscodedWallpaper\r\n',
      { APPDATA: tempDir }
    );
    assert.equal(parsedReg, `${tempDir}\\Microsoft\\Windows\\Themes\\TranscodedWallpaper`);

    clearDesktopWallpaperCache();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AtelierServer serves GET /api/desktop-wallpaper (200, 304, 404), includes desktopWallpaper in runtime payload, and handles PATCH/PUT empty activeId cleanly', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-desktop-http-'));
  let server = null;
  try {
    const store = new ConfigStore({ dataDir: path.join(tempDir, 'data') });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    const wpPath = path.join(tempDir, 'TranscodedWallpaper');
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    fs.writeFileSync(wpPath, jpegBytes);
    let mockAvailable = true;

    const cdpSyncCalls = [];
    const mockInjector = {
      getStatus: () => ({ connected: true, port: 9222, targetCount: 1 }),
      syncAuto: async (payload, opts) => {
        cdpSyncCalls.push({ payload, opts });
        return { connected: true, port: 9222, targetCount: 1 };
      },
    };

    server = new AtelierServer({
      store,
      vault,
      injector: mockInjector,
      defaultSteamRoots: [],
      desktopWallpaperResolver: () =>
        mockAvailable
          ? {
              available: true,
              filePath: wpPath,
              mimeType: 'image/jpeg',
              sizeBytes: jpegBytes.length,
              mtimeMs: 1700000000000,
              versionKey: '1700000000000-14-abcd1234',
            }
          : { available: false, filePath: '', mimeType: '', sizeBytes: 0, mtimeMs: 0, versionKey: '' },
    });

    const { url: baseUrl } = await server.listen(0);

    // 1. GET /api/config exposes public desktopWallpaper metadata (no filePath)
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.deepEqual(cfgJson.desktopWallpaper, {
      available: true,
      mimeType: 'image/jpeg',
      sizeBytes: jpegBytes.length,
      versionKey: '1700000000000-14-abcd1234',
    });

    // 2. GET /api/desktop-wallpaper returns 200 with JPEG Content-Type, ETag, Cache-Control: no-cache
    const wpRes = await fetch(`${baseUrl}/api/desktop-wallpaper`);
    assert.equal(wpRes.status, 200);
    assert.equal(wpRes.headers.get('content-type'), 'image/jpeg');
    assert.equal(wpRes.headers.get('cache-control'), 'no-cache');
    const etag = wpRes.headers.get('etag');
    assert.equal(etag, '"1700000000000-14-abcd1234"');
    const bodyBuf = Buffer.from(await wpRes.arrayBuffer());
    assert.deepEqual(bodyBuf, jpegBytes);

    // 3. Conditional If-None-Match returns 304 Not Modified
    const notModRes = await fetch(`${baseUrl}/api/desktop-wallpaper`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notModRes.status, 304);

    // 4. PATCH /api/config with { wallpaper: { enabled: true, activeId: '' } } succeeds & pushes to CDP without throwing
    const patchRes = await fetch(`${baseUrl}/api/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wallpaper: { enabled: true, activeId: '' } }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.config.wallpaper.enabled, true);
    assert.equal(patchJson.config.wallpaper.activeId, '');
    assert.equal(cdpSyncCalls.length, 1);
    assert.equal(cdpSyncCalls[0].opts.desktopWallpaper.filePath, wpPath);

    // 5. PUT /api/config with { wallpaper: { enabled: true, activeId: '__desktop__' } } also succeeds cleanly
    const putRes = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wallpaper: { enabled: true, activeId: '__desktop__' } }),
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.config.wallpaper.enabled, true);
    assert.equal(putJson.config.wallpaper.activeId, '__desktop__');

    // 6. Unavailable desktop wallpaper returns 404 JSON cleanly
    mockAvailable = false;
    const missRes = await fetch(`${baseUrl}/api/desktop-wallpaper`);
    assert.equal(missRes.status, 404);
    const missJson = await missRes.json();
    assert.equal(missJson.available, false);
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AtelierInjector streams desktop wallpaper via CDP chunked beginMediaBlob(__desktop__:versionKey, mimeType)', async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'win-desktop-1',
            type: 'page',
            title: 'Antigravity',
            url: 'app://antigravity/index.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/win-desktop-1`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsSockets = new Set();
  server.on('upgrade', (req, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));
    const accept = crypto
      .createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    const decode = createWsFrameDecoder((text) => {
      const msg = JSON.parse(text);
      calls.push({ method: msg.method, expression: String(msg.params?.expression || '') });
      let result = { result: { value: true } };
      if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
        result = { identifier: 'script-desktop-1' };
      } else if (msg.method === 'Runtime.evaluate' && String(msg.params?.expression).includes('hasMediaBlob')) {
        result = { result: { value: false } };
      } else if (msg.method === 'Runtime.evaluate' && String(msg.params?.expression).includes('Boolean(window.__AG_ATELIER__')) {
        result = { result: { value: false } };
      }
      socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
    });
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cdp-desktop-'));

  try {
    const wpFile = path.join(tempDir, 'TranscodedWallpaper');
    const imgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    fs.writeFileSync(wpFile, imgBytes);
    const versionKey = '1700000001000-12-beefcafe';

    const injector = new AtelierInjector({
      runtimeSource:
        'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{},hasMediaBlob:()=>false,beginMediaBlob:()=>{},appendMediaBlobChunk:()=>{},finishMediaBlob:()=>{}};',
      desktopWallpaperResolver: () => ({
        available: true,
        filePath: wpFile,
        mimeType: 'image/jpeg',
        sizeBytes: imgBytes.length,
        mtimeMs: 1700000001000,
        versionKey,
      }),
    });

    const payload = {
      config: { theme: { enabled: true }, wallpaper: { enabled: true, activeId: '' } },
      compiledCss: 'body{}',
      vault: [],
      desktopWallpaper: { available: true, mimeType: 'image/jpeg', sizeBytes: imgBytes.length, versionKey },
      studioUrl: 'http://127.0.0.1:19420',
    };

    const st = await injector.pushUpdate(port, payload);
    assert.equal(st.connected, true);
    assert.equal(
      calls.some((c) => c.expression.includes(`beginMediaBlob?.("__desktop__:${versionKey}", "image/jpeg")`)),
      true,
      'Must stream desktop wallpaper with exact __desktop__:<versionKey> key and image/jpeg MIME'
    );
    assert.equal(
      calls.some((c) => c.expression.includes(`appendMediaBlobChunk?.("__desktop__:${versionKey}"`)),
      true
    );
    assert.equal(
      calls.some((c) => c.expression.includes(`finishMediaBlob?.("__desktop__:${versionKey}")`)),
      true
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {}
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Quick Panel selecting "" renders blurred desktop backdrop [data-ag-desktop-backdrop="1"] with zero errors, supports 6 languages, and keeps compileThemeCss < 64KB', async () => {
  // 1. Compiled CSS checks & strict < 64,000 byte budget
  const defaultCss = compileThemeCss({});
  const cssBytes = Buffer.byteLength(defaultCss, 'utf8');
  assert.equal(cssBytes < 64000, true, `Expected compileThemeCss({}) < 64000 bytes, got ${cssBytes}`);
  assert.equal(defaultCss.includes('#ag-atelier-wallpaper-root[data-ag-desktop-backdrop="1"] .ag-atelier-wp-media'), true);
  assert.equal(defaultCss.includes('inset: -32px;'), true);
  assert.equal(defaultCss.includes('width: calc(100% + 64px);'), true);
  assert.equal(defaultCss.includes('height: calc(100% + 64px);'), true);
  assert.equal(defaultCss.includes('filter: blur(max(18px, var(--atelier-wp-blur, 0px))) saturate(1.18);'), true);

  // 2. Quick Panel interaction: switching from vault wallpaper to "" (Desktop Wallpaper)
  const env = createMockDomEnv();
  const { win, doc, html } = env;
  const versionKey = '1700000099000-4096-11223344';
  const desktopMeta = { available: true, mimeType: 'image/jpeg', sizeBytes: 4096, versionKey };
  const putPatches = [];

  let currentConfig = {
    theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassBlur: 22, customCssEnabled: false },
    wallpaper: { enabled: true, activeId: 'wp-vault-1', opacity: 0.72, blur: 0, dim: 0.16, fit: 'cover', ecoMode: true },
    composer: { showContextMeter: false, showModelLogos: false },
    ui: { language: 'en', showQuickLauncher: true },
  };
  const vault = [{ id: 'wp-vault-1', title: 'Neon City', kind: 'scene-image', mediaRel: 'bg.png', sizeBytes: 1024 }];

  win.fetch = async (url, init) => {
    if (url.endsWith('/api/config') && init?.body) {
      const patch = JSON.parse(init.body);
      putPatches.push(patch);
      currentConfig = {
        ...currentConfig,
        ...(patch.ui ? { ui: { ...currentConfig.ui, ...patch.ui } } : {}),
        ...(patch.wallpaper ? { wallpaper: { ...currentConfig.wallpaper, ...patch.wallpaper } } : {}),
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          config: currentConfig,
          compiledCss: defaultCss,
          vault,
          desktopWallpaper: desktopMeta,
          studioUrl: 'http://127.0.0.1:19420',
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  vm.runInNewContext(RUNTIME_SRC, win);
  // Pre-seed CDP-pushed desktop wallpaper blob
  win.__AG_ATELIER__.beginMediaBlob(`__desktop__:${versionKey}`, 'image/jpeg');
  win.__AG_ATELIER__.appendMediaBlobChunk(`__desktop__:${versionKey}`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'));
  const expectedBlobUrl = win.__AG_ATELIER__.finishMediaBlob(`__desktop__:${versionKey}`);
  assert.ok(expectedBlobUrl.startsWith('blob:'));

  win.__AG_ATELIER__.applyUpdate({
    config: currentConfig,
    compiledCss: defaultCss,
    vault,
    desktopWallpaper: desktopMeta,
    studioUrl: 'http://127.0.0.1:19420',
  });

  // Load initial vault wallpaper
  const wpRoot = doc.getElementById('ag-atelier-wallpaper-root');
  assert.ok(wpRoot);
  assert.equal(wpRoot.getAttribute('data-ag-desktop-backdrop'), null);
  const initialImg = wpRoot.querySelector('.ag-atelier-wp-media');
  initialImg.naturalWidth = 1920;
  initialImg.naturalHeight = 1080;
  initialImg.dispatch('load');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(html.getAttribute('data-ag-atelier-wallpaper'), 'on');

  // Open Quick Panel -> switch to Wallpaper tab -> open dropdown -> click top "" option
  const host = doc.getElementById('ag-atelier-panel-host');
  const shadow = host.shadowRoot;
  shadow.querySelector('.launcher').dispatch('click');
  const wpTabBtn = shadow.querySelectorAll('.seg-btn')[1];
  wpTabBtn.dispatch('click');

  const ddTrigger = shadow.querySelector('.m3-dd-trigger');
  ddTrigger.dispatch('click');
  assert.equal(shadow.querySelector('.m3-dd').classList.contains('open'), true);

  const ddItems = shadow.querySelectorAll('.m3-dd-item');
  assert.equal(ddItems.length, 2);
  assert.equal(ddItems[0].querySelector('.m3-dd-label').textContent, 'Desktop Wallpaper (Blurred)');

  // Click top "" option -> closes dropdown immediately, patches { enabled: true, activeId: '' }, mounts desktop backdrop!
  ddItems[0].dispatch('click');
  assert.equal(shadow.querySelector('.m3-dd').classList.contains('open'), false, 'Dropdown must close immediately on click');
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(putPatches[0], { wallpaper: { enabled: true, activeId: '' } });
  assert.equal(wpRoot.getAttribute('data-ag-desktop-backdrop'), '1');
  const desktopImg = wpRoot.querySelectorAll('.ag-atelier-wp-media').pop();
  assert.ok(desktopImg);
  assert.equal(desktopImg.src, expectedBlobUrl);

  desktopImg.naturalWidth = 1920;
  desktopImg.naturalHeight = 1080;
  desktopImg.dispatch('load');
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(html.getAttribute('data-ag-atelier-wallpaper'), 'on');
  const statusChip = shadow.querySelector('.status-chip');
  assert.equal(statusChip.getAttribute('data-tone'), 'ok');
  assert.equal(statusChip.textContent, 'Desktop');

  // Verify all 6 language labels in Quick Panel dropdown
  const expectedQpLabels = {
    en: 'Desktop Wallpaper (Blurred)',
    vi: 'Hình nền Desktop (Làm mờ)',
    zh: '桌面壁纸（毛玻璃模糊）',
    es: 'Fondo de escritorio (Desenfocado)',
    fr: 'Fond d’écran Bureau (Flouté)',
    hi: 'डेस्कटॉप वॉलपेपर (ब्लर)',
  };
  for (const [langCode, expectedLabel] of Object.entries(expectedQpLabels)) {
    currentConfig = { ...currentConfig, ui: { ...currentConfig.ui, language: langCode } };
    win.__AG_ATELIER__.applyUpdate({
      config: currentConfig,
      compiledCss: defaultCss,
      vault,
      desktopWallpaper: desktopMeta,
      studioUrl: 'http://127.0.0.1:19420',
    });
    const labelText = shadow.querySelector('.m3-dd-trigger .m3-dd-label')?.textContent;
    assert.equal(labelText, expectedLabel, `Quick Panel label mismatch for ${langCode}`);
  }

  // Verify HTTP fallback URL when no blob is cached for a new versionKey
  const httpVer = '1700000111000-8192-cafebabe';
  win.__AG_ATELIER__.applyUpdate({
    config: { ...currentConfig, wallpaper: { ...currentConfig.wallpaper, enabled: true, activeId: '__desktop__' } },
    compiledCss: defaultCss,
    vault,
    desktopWallpaper: { available: true, mimeType: 'image/png', sizeBytes: 8192, versionKey: httpVer },
    studioUrl: 'http://127.0.0.1:19420',
  });
  const fallbackImg = wpRoot.querySelectorAll('.ag-atelier-wp-media').pop();
  assert.equal(fallbackImg.src, `http://127.0.0.1:19420/api/desktop-wallpaper?v=${httpVer}`);

  // Switching back to a vault wallpaper removes data-ag-desktop-backdrop cleanly
  win.__AG_ATELIER__.applyUpdate({
    config: { ...currentConfig, wallpaper: { ...currentConfig.wallpaper, enabled: true, activeId: 'wp-vault-1' } },
    compiledCss: defaultCss,
    vault,
    desktopWallpaper: desktopMeta,
    studioUrl: 'http://127.0.0.1:19420',
  });
  assert.equal(wpRoot.getAttribute('data-ag-desktop-backdrop'), null);

  win.__AG_ATELIER__.destroy();
});

test('Studio i18n maintains 100% 6-language parity for Desktop Wallpaper keys and wallpaper-ui renders 1-click Desktop Wallpaper chip safely', async () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['vi', 'en', 'zh', 'es', 'fr', 'hi']);
  const requiredWpKeys = ['desktopWpBtn', 'desktopWpActive', 'desktopWpDesc', 'desktopWpUnavailable'];
  for (const lang of LANGUAGES) {
    const dict = DICT[lang.code];
    for (const key of requiredWpKeys) {
      assert.equal(typeof dict.wp[key], 'string', `Missing ${lang.code}.wp.${key}`);
      assert.ok(dict.wp[key].trim().length > 0, `Empty ${lang.code}.wp.${key}`);
    }
    assert.equal(typeof dict.toast.wpDesktopApplied, 'string', `Missing ${lang.code}.toast.wpDesktopApplied`);
    assert.ok(dict.toast.wpDesktopApplied.trim().length > 0);
  }

  // Zero forbidden innerHTML / outerHTML / insertAdjacentHTML across owned runtime & Studio files
  for (const rel of ['src/wallpaper/desktop-wallpaper.mjs', 'src/runtime/in-app-runtime.js', 'studio/wallpaper-ui.js']) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(src), false, `Forbidden HTML sink found in ${rel}`);
  }

  // Mount Studio wallpaper-ui.js and click the 1-click Desktop Wallpaper button
  const env = createMockDomEnv();
  const prevDoc = globalThis.document;
  globalThis.document = env.doc;
  try {
    const container = env.doc.createElement('div');
    const patched = [];
    const el = (tag, attrs, children) => {
      const node = env.doc.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === undefined || v === null) continue;
          if (k === 'className') node.className = v;
          else if (k === 'textContent') node.textContent = v;
          else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
          else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
          else node.setAttribute(k, String(v));
        }
      }
      if (Array.isArray(children)) {
        for (const ch of children) {
          if (ch === null || ch === undefined) continue;
          node.appendChild(typeof ch === 'string' ? env.doc.createTextNode(ch) : ch);
        }
      }
      return node;
    };

    const studioState = {
      payload: {
        config: {
          ui: { language: 'en' },
          wallpaper: { enabled: false, activeId: '', opacity: 0.72, blur: 0, dim: 0.16, fit: 'cover', pauseOnBlur: false, ecoMode: true },
          wallpaperEngine: { customPaths: [] },
        },
        vault: [],
        desktopWallpaper: { available: true, mimeType: 'image/jpeg', sizeBytes: 4096, versionKey: 'v1' },
      },
      weScan: { items: [] },
      weSearch: '',
      weFilter: 'all',
      advisor: null,
      advisorLoading: false,
      advisorProfile: 'auto',
      upload: { active: false, autoApply: true },
    };

    renderWallpaperTab(container, studioState, {
      el,
      t: () => DICT.en,
      apiJson: async () => ({}),
      patchConfig: async (patch, toast) => patched.push({ patch, toast }),
      applyPayload() {},
      showToast() {},
      refreshWeScan: async () => {},
      refreshAdvisor() {},
      refreshPerf() {},
      uploadLocalWallpapers() {},
      openLocalMediaPicker() {},
      makeToggleRow: () => el('div'),
      makeRangeField: () => el('div'),
      makeCustomSelect: () => el('div'),
      makeConnectedGroup: () => el('div'),
      makeCheckSvg: () => el('span', { textContent: '✓' }),
      formatWallpaperKind: (k) => String(k || ''),
      formatBytes: (n) => `${n} B`,
      formatTemplate: (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? '')),
    });

    const btn = container.querySelector('#btn-use-desktop-wallpaper');
    assert.ok(btn, 'Vault header must render #btn-use-desktop-wallpaper button');
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.equal(btn.textContent.includes(DICT.en.wp.desktopWpBtn), true);

    btn.dispatch('click');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(patched.length, 1);
    assert.deepEqual(patched[0].patch, { wallpaper: { enabled: true, activeId: '' } });
    assert.equal(patched[0].toast, DICT.en.toast.wpDesktopApplied);

    // When active (enabled: true, activeId: ''), button highlights as primary with aria-pressed="true"
    const container2 = env.doc.createElement('div');
    studioState.payload.config.wallpaper = { ...studioState.payload.config.wallpaper, enabled: true, activeId: '' };
    renderWallpaperTab(container2, studioState, {
      el,
      t: () => DICT.en,
      apiJson: async () => ({}),
      patchConfig: async () => {},
      applyPayload() {},
      showToast() {},
      refreshWeScan: async () => {},
      refreshAdvisor() {},
      refreshPerf() {},
      uploadLocalWallpapers() {},
      openLocalMediaPicker() {},
      makeToggleRow: () => el('div'),
      makeRangeField: () => el('div'),
      makeCustomSelect: () => el('div'),
      makeConnectedGroup: () => el('div'),
      makeCheckSvg: () => el('span', { textContent: '✓' }),
      formatWallpaperKind: (k) => String(k || ''),
      formatBytes: (n) => `${n} B`,
      formatTemplate: (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? '')),
    });
    const activeBtn = container2.querySelector('#btn-use-desktop-wallpaper');
    assert.equal(activeBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(activeBtn.classList.contains('primary'), true);
    assert.equal(activeBtn.textContent.includes(DICT.en.wp.desktopWpActive), true);
  } finally {
    globalThis.document = prevDoc;
  }
});
