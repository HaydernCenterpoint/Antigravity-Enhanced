import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WIDGET_PATH = path.resolve(__dirname, '..', 'src', 'runtime', 'home-stats-widget.js');
const WIDGET_SOURCE = fs.readFileSync(WIDGET_PATH, 'utf8');

function buildSampleStats(overrides = {}) {
  const heatmap = [];
  const base = new Date(2026, 8, 7); // 2026-09-07
  for (let i = 0; i < 84; i++) {
    const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    const level = i === 0 ? 0 : (i % 5);
    heatmap.push({
      date: `${y}-${m}-${d}`,
      tokens: level === 0 ? 0 : level * 1500000,
      turns: level === 0 ? 0 : level * 12,
      conversations: level === 0 ? 0 : Math.min(4, level),
      level,
    });
  }

  return {
    version: 1,
    source: 'local-transcripts',
    tokenSource: 'exact',
    available: true,
    activeDays: 35,
    currentStreak: 16,
    longestStreak: 16,
    firstActiveDate: '2026-10-13',
    lastActiveDate: '2026-11-29',
    totalConversations: 527,
    userConversations: 89,
    totalTurns: 26820,
    tokens: {
      total: 4095182285,
      input: 350809348,
      output: 36477811,
      cacheRead: 3706423403,
      cacheCreation: 0,
      thinking: 0,
      tool: 0,
      cacheHitRate: 91.4,
      today: 12345678,
      last7d: 1234567890,
      last30d: 3456789012,
      formatted: {
        total: '4.1B',
        input: '351M',
        output: '36.5M',
        cacheRead: '3.7B',
        today: '12.3M',
        last7d: '1.2B',
        last30d: '3.5B',
      },
    },
    today: { date: '2026-11-29', tokens: 12345678, inputTokens: 1000000, outputTokens: 200000, cacheReadTokens: 11145678, turns: 42, conversations: 3 },
    last7d: { days: 7, activeDays: 7, tokens: 1234567890, turns: 920, conversations: 28 },
    last30d: { days: 30, activeDays: 22, tokens: 3456789012, turns: 19200, conversations: 390 },
    topModels: [
      { model: 'gemini-4-neon-xhigh', brand: 'gemini', turns: 6392, tokens: 1496809170, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, sharePct: 57.2 },
      { model: 'claude-opus-4', brand: 'claude', turns: 2210, tokens: 742000000, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, sharePct: 28.4 },
    ],
    heatmap,
    heatmapDays: 84,
    cache: { filesScanned: 527, filesParsed: 0, cached: true },
    updatedAt: '2026-11-29T02:41:00.000Z',
    ...overrides,
  };
}

// ---- Minimal zero-dependency DOM + ShadowRoot + Observer + Timer VM harness ----
function createMockEnv({
  title = 'Antigravity',
  pathname = '/',
  includeAtelierApp = false,
  hostTheme = 'dark',
  viewport = { width: 1440, height: 900 },
  initialStorage = {},
  fetchImpl = null,
} = {}) {
  const mutationObservers = [];
  const resizeObservers = [];
  const intervals = new Map();
  const timeouts = new Map();
  const rafQueue = [];
  const winListeners = new Map();
  const docListeners = new Map();
  let nextTimerId = 1;
  let nextRafId = 1;
  const fetchCalls = [];

  function isDescendantOrSelf(root, node) {
    let cur = node;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function emitMutation(record) {
    for (const obs of mutationObservers) {
      if (!obs.active || !obs.target) continue;
      if (!isDescendantOrSelf(obs.target, record.target)) continue;
      if (record.type === 'childList' && !obs.opts.childList) continue;
      if (record.type === 'attributes') {
        if (!obs.opts.attributes) continue;
        if (obs.opts.attributeFilter && !obs.opts.attributeFilter.includes(record.attributeName)) continue;
      }
      obs.records.push(record);
    }
  }

  function flushObservers() {
    for (const obs of mutationObservers) {
      if (!obs.active || obs.records.length === 0) continue;
      const batch = obs.records.splice(0, obs.records.length);
      obs.cb(batch, obs);
    }
  }

  function flushRaf() {
    flushObservers();
    while (rafQueue.length > 0) {
      const item = rafQueue.shift();
      if (!item.cancelled) item.fn(Date.now());
      flushObservers();
    }
  }

  function parseSelector(sel) {
    return sel.split(',').map((s) => s.trim()).filter(Boolean);
  }

  function matchesSimple(el, part) {
    if (!el || el.nodeType !== 1) return false;
    let rest = part;

    // Handle escaped dots in ID selector e.g. #antigravity\.agentSidePanelInputBox
    const idMatch = rest.match(/^#((?:\\.|[^.[\s])+)/);
    if (idMatch) {
      const expectedId = idMatch[1].replace(/\\/g, '');
      if (el.id !== expectedId) return false;
      rest = rest.slice(idMatch[0].length);
    }

    const tagMatch = rest.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
    if (tagMatch) {
      if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }

    while (rest.length > 0) {
      if (rest.startsWith('.')) {
        const cm = rest.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!cm) return false;
        if (!el.classList.contains(cm[1])) return false;
        rest = rest.slice(cm[0].length);
      } else if (rest.startsWith('[')) {
        const am = rest.match(/^\[([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)")?\]/);
        if (!am) return false;
        const attrName = am[1];
        const op = am[2];
        const attrVal = am[3];
        const actual = el.getAttribute(attrName);
        if (!op) {
          if (actual === null) return false;
        } else if (op === '=') {
          if (actual !== attrVal) return false;
        } else if (op === '*=') {
          if (actual === null || !actual.includes(attrVal)) return false;
        }
        rest = rest.slice(am[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function splitDescendantTokens(part) {
    const tokens = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < part.length; i++) {
      const ch = part[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        cur += ch;
      } else if (/\s/.test(ch) && !inQuotes) {
        if (cur) {
          tokens.push(cur);
          cur = '';
        }
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  function matchesSelector(el, selector) {
    const parts = parseSelector(selector);
    for (const part of parts) {
      const tokens = splitDescendantTokens(part);
      if (tokens.length === 1) {
        if (matchesSimple(el, tokens[0])) return true;
      } else {
        if (!matchesSimple(el, tokens[tokens.length - 1])) continue;
        let cur = el.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx--;
          cur = cur.parentElement;
        }
        if (idx < 0) return true;
      }
    }
    return false;
  }

  function walkQuery(root, selector, out, firstOnly) {
    for (const child of root.childNodes || []) {
      if (child.nodeType !== 1) continue;
      if (matchesSelector(child, selector)) {
        out.push(child);
        if (firstOnly) return true;
      }
      if (walkQuery(child, selector, out, firstOnly) && firstOnly) return true;
    }
    return false;
  }

  class MockStyle {
    constructor(el) {
      this._el = el;
      this._map = new Map();
    }
    setProperty(k, v) {
      this._map.set(k, String(v));
      emitMutation({ type: 'attributes', target: this._el, attributeName: 'style' });
    }
    getPropertyValue(k) {
      return this._map.get(k) || '';
    }
    removeProperty(k) {
      this._map.delete(k);
    }
  }

  function createStyleProxy(el) {
    const backing = new MockStyle(el);
    return new Proxy(backing, {
      get(target, prop) {
        if (prop in target) return typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop];
        return target._map.get(String(prop)) || '';
      },
      set(target, prop, value) {
        target._map.set(String(prop), String(value));
        return true;
      },
    });
  }

  class MockElement {
    constructor(tagName, namespaceURI = null) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.namespaceURI = namespaceURI;
      this.parentNode = null;
      this.childNodes = [];
      this._attrs = new Map();
      this._listeners = new Map();
      this._text = '';
      this._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      this.hidden = false;
      this.shadowRoot = null;
      this.style = createStyleProxy(this);
      this.classList = {
        contains: (name) => {
          const cls = this._attrs.get('class') || '';
          return cls ? cls.split(/\s+/).includes(name) : false;
        },
        add: (name) => {
          const set = new Set((this._attrs.get('class') || '').split(/\s+/).filter(Boolean));
          set.add(name);
          this.setAttribute('class', Array.from(set).join(' '));
        },
        remove: (name) => {
          const set = new Set((this._attrs.get('class') || '').split(/\s+/).filter(Boolean));
          set.delete(name);
          this.setAttribute('class', Array.from(set).join(' '));
        },
      };
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get firstChild() {
      return this.childNodes.length ? this.childNodes[0] : null;
    }
    get isConnected() {
      return isDescendantOrSelf(doc.documentElement, this);
    }
    get id() {
      return this._attrs.get('id') || '';
    }
    set id(v) {
      this.setAttribute('id', v);
    }
    get className() {
      return this._attrs.get('class') || '';
    }
    set className(v) {
      this.setAttribute('class', v);
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._text;
      return this.childNodes.map((c) => c.textContent || '').join('');
    }
    set textContent(v) {
      this.childNodes.length = 0;
      this._text = String(v);
    }
    getAttribute(name) {
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }
    setAttribute(name, value) {
      const next = String(value);
      const prev = this._attrs.get(name);
      this._attrs.set(name, next);
      if (prev !== next) {
        emitMutation({ type: 'attributes', target: this, attributeName: name });
      }
    }
    removeAttribute(name) {
      if (this._attrs.delete(name)) {
        emitMutation({ type: 'attributes', target: this, attributeName: name });
      }
    }
    appendChild(child) {
      if (child.parentNode) {
        const idx = child.parentNode.childNodes.indexOf(child);
        if (idx !== -1) child.parentNode.childNodes.splice(idx, 1);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      emitMutation({ type: 'childList', target: this, addedNodes: [child], removedNodes: [] });
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        emitMutation({ type: 'childList', target: this, addedNodes: [], removedNodes: [child] });
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(other) {
      return isDescendantOrSelf(this, other);
    }
    attachShadow({ mode } = {}) {
      const sr = new MockElement('#shadow-root');
      sr.mode = mode || 'open';
      sr.host = this;
      this.shadowRoot = sr;
      return sr;
    }
    setRect(r) {
      this._rect = {
        left: r.left ?? 0,
        top: r.top ?? 0,
        width: r.width ?? 0,
        height: r.height ?? 0,
        right: (r.left ?? 0) + (r.width ?? 0),
        bottom: (r.top ?? 0) + (r.height ?? 0),
      };
    }
    getBoundingClientRect() {
      return { ...this._rect };
    }
    querySelector(sel) {
      const out = [];
      walkQuery(this, sel, out, true);
      return out[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      walkQuery(this, sel, out, false);
      return out;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(type, eventObj = {}) {
      const ev = { type, target: this, stopPropagation() {}, preventDefault() {}, ...eventObj };
      for (const fn of Array.from(this._listeners.get(type) || [])) {
        fn(ev);
      }
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      this.target = null;
      this.opts = {};
      this.records = [];
      mutationObservers.push(this);
    }
    observe(target, opts = {}) {
      this.target = target;
      this.opts = opts;
      this.active = true;
    }
    disconnect() {
      this.active = false;
      this.records.length = 0;
    }
  }

  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      this.targets = new Set();
      resizeObservers.push(this);
    }
    observe(target) {
      this.active = true;
      this.targets.add(target);
    }
    disconnect() {
      this.active = false;
      this.targets.clear();
    }
  }

  const html = new MockElement('html');
  html.setAttribute('data-ag-atelier-host-theme', hostTheme);
  const body = new MockElement('body');
  html.appendChild(body);
  const root = new MockElement('div');
  root.id = 'root';
  body.appendChild(root);

  if (includeAtelierApp) {
    const app = new MockElement('div');
    app.id = 'atelier-app';
    body.appendChild(app);
  }

  const storageMap = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem(k) {
      return storageMap.has(k) ? storageMap.get(k) : null;
    },
    setItem(k, v) {
      storageMap.set(k, String(v));
    },
    removeItem(k) {
      storageMap.delete(k);
    },
  };

  function findById(node, id) {
    if (node.id === id) return node;
    for (const c of node.childNodes || []) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  }

  const doc = {
    title,
    hidden: false,
    documentElement: html,
    body,
    createElement: (tag) => new MockElement(tag),
    createElementNS: (ns, tag) => new MockElement(tag, ns),
    getElementById: (id) => findById(html, id),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(type, ev = {}) {
      for (const fn of Array.from(docListeners.get(type) || [])) {
        fn({ type, ...ev });
      }
    },
  };

  const defaultFetch = async (url) => {
    fetchCalls.push(url);
    return {
      ok: true,
      status: 200,
      async json() {
        return buildSampleStats();
      },
    };
  };

  const sandbox = {
    console,
    URL,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    Error,
    AbortController,
    document: doc,
    location: { pathname, href: `https://127.0.0.1:56233${pathname}` },
    innerWidth: viewport.width,
    innerHeight: viewport.height,
    localStorage,
    MutationObserver: MockMutationObserver,
    ResizeObserver: MockResizeObserver,
    getComputedStyle(el) {
      return {
        display: el.style.display || 'block',
        visibility: el.style.visibility || 'visible',
        opacity: el.style.opacity || '1',
        getPropertyValue: (prop) => el.style.getPropertyValue(prop) || '',
      };
    },
    fetch: async (url, opts) => {
      if (fetchImpl) {
        fetchCalls.push(url);
        return fetchImpl(url, opts);
      }
      return defaultFetch(url, opts);
    },
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafQueue.push({ id, fn, cancelled: false });
      return id;
    },
    cancelAnimationFrame(id) {
      const item = rafQueue.find((r) => r.id === id);
      if (item) item.cancelled = true;
    },
    setInterval(fn, ms) {
      const id = nextTimerId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchWindowEvent(type, ev = {}) {
      for (const fn of Array.from(winListeners.get(type) || [])) {
        fn({ type, ...ev });
      }
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  function mountHomeDom({
    greetingText = "Good to see you, Dev. What's next?",
    homeRect = { left: 260, top: 0, width: 1180, height: 1030 },
    greetingRect = { left: 560, top: 430, width: 580, height: 48 },
    envBarRect = null,
    composerRect = { left: 470, top: 870, width: 760, height: 100 },
    withAgyHomeClass = true,
  } = {}) {
    while (root.firstChild) root.removeChild(root.firstChild);
    const home = doc.createElement('div');
    if (withAgyHomeClass) home.className = 'agy-home relative isolate w-full h-full flex';
    home.setRect(homeRect);

    const greeting = doc.createElement(withAgyHomeClass ? 'div' : 'h2');
    if (withAgyHomeClass) greeting.setAttribute('data-testid', 'home-greeting');
    greeting.textContent = greetingText;
    greeting.setRect(greetingRect);
    home.appendChild(greeting);

    let envBar = null;
    if (envBarRect) {
      envBar = doc.createElement('div');
      envBar.setAttribute('data-ag-atelier-env-bar', '1');
      envBar.setRect(envBarRect);
      home.appendChild(envBar);
    }

    const composer = doc.createElement('div');
    composer.id = 'antigravity.agentSidePanelInputBox';
    composer.className = 'surface-composer';
    composer.setRect(composerRect);
    home.appendChild(composer);

    root.appendChild(home);
    return { home, greeting, envBar, composer };
  }

  function mountConversationDom() {
    while (root.firstChild) root.removeChild(root.firstChild);
    const convo = doc.createElement('div');
    convo.setAttribute('data-quotable-pane-cascade-id', 'conv-abc');
    const turn = doc.createElement('div');
    turn.setAttribute('data-turn-index', '0');
    turn.textContent = 'Hello world';
    convo.appendChild(turn);
    root.appendChild(convo);
    return { convo, turn };
  }

  function loadWidget() {
    vm.runInNewContext(WIDGET_SOURCE, sandbox, { filename: WIDGET_PATH });
    return sandbox.__AG_ATELIER_HOME_STATS__;
  }

  return {
    sandbox,
    doc,
    html,
    body,
    root,
    localStorage,
    fetchCalls,
    mutationObservers,
    resizeObservers,
    intervals,
    timeouts,
    winListeners,
    docListeners,
    flushObservers,
    flushRaf,
    mountHomeDom,
    mountConversationDom,
    loadWidget,
  };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

test('security & hygiene: zero forbidden HTML sinks and zero PII in home-stats-widget.js', () => {
  assert.equal(/\binnerHTML\b/.test(WIDGET_SOURCE), false, 'Must not reference forbidden HTML sink');
  assert.equal(/\bouterHTML\b/.test(WIDGET_SOURCE), false, 'Must not reference forbidden outer sink');
  assert.equal(/\binsertAdjacentHTML\b/.test(WIDGET_SOURCE), false, 'Must not reference forbidden adjacent sink');
  assert.equal(/C:\\Users\\/i.test(WIDGET_SOURCE), false, 'Must not contain personal filesystem paths');
});

test('self-guard: skips initialization inside Config Studio (#atelier-app or title)', () => {
  const env1 = createMockEnv({ includeAtelierApp: true });
  const api1 = env1.loadWidget();
  assert.equal(api1, undefined);
  assert.equal(env1.doc.getElementById('ag-atelier-home-stats-host'), null);

  const env2 = createMockEnv({ title: 'Antigravity Enhanced — Config Studio' });
  const api2 = env2.loadWidget();
  assert.equal(api2, undefined);
});

test('formatCompactNumber formats counts across K / M / B / T with clean roll-up', () => {
  const env = createMockEnv();
  const api = env.loadWidget();
  assert.equal(api.formatCompactNumber(0), '0');
  assert.equal(api.formatCompactNumber(-12), '0');
  assert.equal(api.formatCompactNumber(Number.NaN), '0');
  assert.equal(api.formatCompactNumber(42), '42');
  assert.equal(api.formatCompactNumber(999), '999');
  assert.equal(api.formatCompactNumber(1000), '1K');
  assert.equal(api.formatCompactNumber(1250), '1.3K');
  assert.equal(api.formatCompactNumber(999950), '1M');
  assert.equal(api.formatCompactNumber(48200000), '48.2M');
  assert.equal(api.formatCompactNumber(350809348), '351M');
  assert.equal(api.formatCompactNumber(4095182285), '4.1B');
  assert.equal(api.formatCompactNumber(1250000000000), '1.3T');
  api.destroy();
});

test('mounts isolated Shadow DOM card on empty-state Home screen, aligns cleanly above greeting in upper area, and never mutates React #root', async () => {
  const env = createMockEnv({ pathname: '/' });
  const { home, greeting } = env.mountHomeDom();
  const rootChildrenBefore = env.root.childNodes.length;
  const homeChildrenBefore = home.childNodes.length;

  const api = env.loadWidget();
  await flushMicrotasks();

  assert.equal(env.root.childNodes.length, rootChildrenBefore, 'Must never mutate #root');
  assert.equal(home.childNodes.length, homeChildrenBefore, 'Must never inject into React .agy-home subtree');

  const host = env.doc.getElementById('ag-atelier-home-stats-host');
  assert.ok(host, 'Shadow host must mount on document.body');
  assert.equal(host.parentNode, env.body);
  assert.equal(host.getAttribute('data-visible'), '1');
  assert.equal(host.getAttribute('data-ag-atelier-owned'), '1');
  assert.equal(host.getAttribute('data-ag-i18n-ignore'), 'true');
  assert.ok(host.shadowRoot, 'Must use isolated Shadow DOM');

  // Verify geometry docks harmoniously in the upper zone ABOVE greeting (top=430) with zero overlap
  const topPx = Number.parseFloat(host.style.top);
  const maxH = Number.parseFloat(host.style.maxHeight);
  const widthPx = Number.parseFloat(host.style.width);
  assert.equal(host.getAttribute('data-placement'), 'above');
  assert.equal(host.getAttribute('data-compact'), null, 'Full height room above greeting should render full-size squares');
  assert.ok(topPx >= 46 && topPx <= 90, `Expected card docked cleanly near upper Home area, got top=${topPx}`);
  assert.ok(topPx + maxH <= greeting.getBoundingClientRect().top - 16, `Expected bottom (${topPx + maxH}) strictly above greeting`);
  assert.ok(widthPx >= 540 && widthPx <= 596, `Expected responsive desktop card width, got ${widthPx}`);

  // Verify fetched stats & rendered KPIs
  assert.equal(env.fetchCalls.length, 1);
  assert.equal(env.fetchCalls[0], 'http://127.0.0.1:19420/api/usage/stats');

  const kpiVals = host.shadowRoot.querySelectorAll('.kpi-val').map((n) => n.textContent);
  assert.deepEqual(kpiVals, ['35', '4.1B', '527', '1.2B']);

  const streakText = host.shadowRoot.querySelector('.streak-badge')?.textContent || '';
  assert.match(streakText, /16d streak/);

  const modelChips = host.shadowRoot.querySelectorAll('.model-chip').map((n) => n.textContent);
  assert.equal(modelChips.length, 2);
  assert.match(modelChips[0], /Gemini 4 Neon XHigh/);
  assert.match(modelChips[0], /57%/);

  // Verify 60s refresh timer is running while visible on home screen
  assert.equal(env.intervals.size, 1);
  assert.equal(Array.from(env.intervals.values())[0].ms, 60000);

  api.destroy();
});

test('immediately hides when transitioning from empty-state Home to an active conversation and pauses polling', async () => {
  const env = createMockEnv({ pathname: '/' });
  env.mountHomeDom();
  const api = env.loadWidget();
  await flushMicrotasks();

  const host = env.doc.getElementById('ag-atelier-home-stats-host');
  assert.equal(api.getState().visible, true);
  assert.equal(host.getAttribute('data-visible'), '1');
  assert.equal(env.intervals.size, 1);

  // Transition to active conversation (/c/<uuid> + turns)
  env.sandbox.location.pathname = '/c/ef79007a-0d82-4aa4-a2c1-61baeb253a92';
  env.mountConversationDom();
  env.flushRaf();

  assert.equal(api.getState().visible, false);
  assert.equal(host.getAttribute('data-visible'), '0');
  assert.equal(env.intervals.size, 0, 'Must pause 60s polling while in a conversation');

  // Return to Home screen
  env.sandbox.location.pathname = '/';
  env.mountHomeDom();
  env.flushRaf();
  await flushMicrotasks();

  assert.equal(api.getState().visible, true);
  assert.equal(host.getAttribute('data-visible'), '1');
  assert.equal(env.intervals.size, 1, 'Must resume polling when back on Home');

  // Also stays hidden if turns appear even on '/'
  const strayTurn = env.doc.createElement('div');
  strayTurn.setAttribute('data-turn-content', '1');
  env.root.appendChild(strayTurn);
  env.flushRaf();

  assert.equal(api.getState().visible, false);
  assert.equal(host.getAttribute('data-visible'), '0');

  api.destroy();
});

test('detects fallback translated welcome greeting without .agy-home and handles zero-rect & wallpaper-above-greeting positioning', async () => {
  // Case 1: Zero-rect fallback positioning with Vietnamese welcome heading
  const env1 = createMockEnv({ pathname: '/' });
  env1.mountHomeDom({
    greetingText: 'Rất vui được gặp lại bạn. Tiếp theo là gì?',
    homeRect: { left: 0, top: 0, width: 0, height: 0 },
    greetingRect: { left: 0, top: 0, width: 0, height: 0 },
    composerRect: { left: 0, top: 0, width: 0, height: 0 },
    withAgyHomeClass: false,
  });
  const api1 = env1.loadWidget();
  await flushMicrotasks();

  assert.equal(api1.getState().visible, true);
  const host1 = env1.doc.getElementById('ag-atelier-home-stats-host');
  assert.equal(host1.style.left, '50%');
  assert.equal(host1.style.transform, 'translateX(-50%)');
  api1.destroy();

  // Case 2: Shorter desktop window auto-compacts above greeting instead of colliding
  const envCompact = createMockEnv({ pathname: '/' });
  envCompact.mountHomeDom({
    homeRect: { left: 200, top: 0, width: 1100, height: 820 },
    greetingRect: { left: 450, top: 340, width: 600, height: 48 },
    composerRect: { left: 420, top: 700, width: 660, height: 84 },
  });
  const apiCompact = envCompact.loadWidget();
  await flushMicrotasks();
  const hostCompact = envCompact.doc.getElementById('ag-atelier-home-stats-host');
  assert.equal(hostCompact.getAttribute('data-placement'), 'above');
  assert.equal(hostCompact.getAttribute('data-compact'), '1');
  assert.ok(
    Number.parseFloat(hostCompact.style.top) + Number.parseFloat(hostCompact.style.maxHeight) <= 340 - 16,
    'Compact card above greeting must stay strictly above greeting'
  );
  apiCompact.destroy();

  // Case 3: Antigravity native home wallpaper pushes greeting right above composer -> dock cleanly ABOVE greeting
  const env2 = createMockEnv({ pathname: '/' });
  env2.mountHomeDom({
    homeRect: { left: 200, top: 0, width: 1100, height: 900 },
    greetingRect: { left: 450, top: 700, width: 600, height: 50 },
    composerRect: { left: 420, top: 780, width: 660, height: 84 },
  });
  const api2 = env2.loadWidget();
  await flushMicrotasks();

  const host2 = env2.doc.getElementById('ag-atelier-home-stats-host');
  const top2 = Number.parseFloat(host2.style.top);
  assert.equal(host2.getAttribute('data-placement'), 'above');
  assert.ok(top2 < 700 - 150, `Expected card docked above greeting when space below is cramped, got top=${top2}`);
  api2.destroy();

  // Case 4: Cramped top region (greeting near very top) -> falls back BELOW greeting & strictly above envBar/composer
  const envBelow = createMockEnv({ pathname: '/' });
  const { greeting: gBelow, envBar } = envBelow.mountHomeDom({
    homeRect: { left: 200, top: 0, width: 1100, height: 860 },
    greetingRect: { left: 450, top: 120, width: 600, height: 48 },
    envBarRect: { left: 420, top: 700, width: 320, height: 34 },
    composerRect: { left: 420, top: 734, width: 660, height: 84 },
  });
  const apiBelow = envBelow.loadWidget();
  await flushMicrotasks();

  const hostBelow = envBelow.doc.getElementById('ag-atelier-home-stats-host');
  const topBelow = Number.parseFloat(hostBelow.style.top);
  const maxHBelow = Number.parseFloat(hostBelow.style.maxHeight);
  assert.equal(hostBelow.getAttribute('data-placement'), 'below');
  assert.ok(topBelow >= gBelow.getBoundingClientRect().bottom + 18, `Expected fallback below greeting, got top=${topBelow}`);
  assert.ok(
    topBelow + maxHBelow <= envBar.getBoundingClientRect().top - 14,
    `Expected fallback bottom (${topBelow + maxHBelow}) strictly above envBar (${envBar.getBoundingClientRect().top})`
  );
  apiBelow.destroy();
});

test('renders 84-day (12-week) activity heatmap with 5 intensity levels, legend, and interactive hover tooltip', async () => {
  const env = createMockEnv({ pathname: '/' });
  env.mountHomeDom();
  const api = env.loadWidget();
  await flushMicrotasks();

  const sr = env.doc.getElementById('ag-atelier-home-stats-host').shadowRoot;
  const cells = sr.querySelectorAll('.hm-cell');
  assert.equal(cells.length, 84, 'Heatmap must render exactly 84 daily cells');

  const levels = new Set(cells.map((c) => c.getAttribute('data-level')));
  for (const lvl of ['0', '1', '2', '3', '4']) {
    assert.equal(levels.has(lvl), true, `Expected heatmap intensity level ${lvl}`);
  }

  const legendSquares = sr.querySelectorAll('.legend-sq');
  assert.equal(legendSquares.length, 5);

  // Hover active cell -> tooltip shows date, tokens, turns, chats
  const tooltip = sr.querySelector('.hm-tooltip');
  assert.equal(tooltip.classList.contains('show'), false);

  cells[2].dispatchEvent('pointerenter');
  assert.equal(tooltip.classList.contains('show'), true);
  assert.match(tooltip.textContent, /3M tokens/);
  assert.match(tooltip.textContent, /24 turns/);

  // Hover inactive cell (index 0) -> shows "No activity"
  cells[0].dispatchEvent('pointerenter');
  assert.match(tooltip.textContent, /No activity/);

  cells[0].dispatchEvent('pointerleave');
  assert.equal(tooltip.classList.contains('show'), false);

  api.destroy();
});

test('supports all 6 languages (en, vi, zh, es, fr, hi) with dynamic theme & accent color syncing', async () => {
  const env = createMockEnv({ pathname: '/', hostTheme: 'dark' });
  env.mountHomeDom();
  const api = env.loadWidget();
  await flushMicrotasks();

  const host = env.doc.getElementById('ag-atelier-home-stats-host');
  const expectedTitles = {
    en: 'Activity & Usage',
    vi: 'Hoạt động & Token',
    zh: '活动与 Token 用量',
    es: 'Actividad y Uso',
    fr: 'Activité et Usage',
    hi: 'गतिविधि और उपयोग',
  };

  for (const lang of ['en', 'vi', 'zh', 'es', 'fr', 'hi']) {
    api.update({ language: lang });
    const sr = host.shadowRoot;
    const titleText = sr.querySelector('.title')?.textContent;
    assert.equal(titleText, expectedTitles[lang], `Title mismatch for ${lang}`);
    // Ensure zero unresolved {placeholder} braces leak into rendered text
    const fullText = sr.querySelector('.card')?.textContent || '';
    assert.equal(/\{[a-zA-Z0-9_]+\}/.test(fullText), false, `Unresolved template placeholder in ${lang}: ${fullText}`);
  }

  // Dynamic appearance + accent color via update()
  api.update({ appearance: 'light', accentColor: '#DB2777' });
  assert.equal(host.getAttribute('data-m3-theme'), 'light');
  assert.equal(host.style.getPropertyValue('--hs-accent'), '#DB2777');
  assert.equal(host.style.getPropertyValue('--hs-accent-rgb'), '219, 39, 119');

  // Auto-sync appearance when host <html data-ag-atelier-host-theme> flips
  env.html.setAttribute('data-ag-atelier-host-theme', 'dark');
  env.flushObservers();
  assert.equal(host.getAttribute('data-m3-theme'), 'dark');

  // Non-loopback studioUrl is rejected safely back to loopback
  api.update({ studioUrl: 'https://evil.example.com/steal' });
  assert.equal(api.getState().studioUrl, 'http://127.0.0.1:19420');

  api.destroy();
});

test('collapse/expand micro-toggle persists in localStorage and renders compact pill with 7-day spark', async () => {
  const env = createMockEnv({ pathname: '/' });
  env.mountHomeDom();
  const api = env.loadWidget();
  await flushMicrotasks();

  const host = env.doc.getElementById('ag-atelier-home-stats-host');
  const collapseBtn = host.shadowRoot.querySelector('button[aria-expanded="true"]');
  assert.ok(collapseBtn);
  collapseBtn.dispatchEvent('click');

  assert.equal(api.getState().collapsed, true);
  assert.equal(env.localStorage.getItem('ag_atelier_home_stats_collapsed_v1'), '1');
  const pill = host.shadowRoot.querySelector('.pill');
  assert.ok(pill, 'Collapsed state must render .pill');
  assert.equal(pill.querySelectorAll('.pill-sq').length, 7, 'Collapsed pill must show 7-day spark squares');

  // Clicking pill expands back to full card
  pill.dispatchEvent('click');
  assert.equal(api.getState().collapsed, false);
  assert.equal(env.localStorage.getItem('ag_atelier_home_stats_collapsed_v1'), '0');
  assert.ok(host.shadowRoot.querySelector('.card'));

  api.destroy();
});

test('handles estimated/hybrid tokenSource indicators, manual force refresh, offline fallback, and document.hidden pause', async () => {
  let failFetch = false;
  let activePayload = buildSampleStats({ tokenSource: 'estimated' });
  const env = createMockEnv({
    pathname: '/',
    fetchImpl: async () => {
      if (failFetch) throw new Error('ECONNREFUSED');
      return { ok: true, status: 200, async json() { return activePayload; } };
    },
  });
  env.mountHomeDom();
  const api = env.loadWidget();
  await flushMicrotasks();

  const sr = env.doc.getElementById('ag-atelier-home-stats-host').shadowRoot;
  const kpiVals = sr.querySelectorAll('.kpi-val').map((n) => n.textContent);
  assert.equal(kpiVals[1], '~4.1B', 'Estimated tokenSource must prefix total tokens with ~');
  assert.match(sr.querySelector('.footer-meta')?.textContent || '', /~ Est\./);

  // Manual refresh button calls ?refresh=1
  activePayload = buildSampleStats({ tokenSource: 'hybrid' });
  const refreshBtn = sr.querySelector('button[aria-label="Refresh usage stats"]');
  assert.ok(refreshBtn);
  refreshBtn.dispatchEvent('click');
  await flushMicrotasks();

  assert.equal(env.fetchCalls[env.fetchCalls.length - 1], 'http://127.0.0.1:19420/api/usage/stats?refresh=1');
  assert.match(sr.querySelector('.footer-meta')?.textContent || '', /~ Hybrid/);

  // document.hidden pauses refresh interval, becoming visible resumes it
  assert.equal(env.intervals.size, 1);
  env.doc.hidden = true;
  env.doc.dispatchEvent('visibilitychange');
  assert.equal(env.intervals.size, 0);

  env.doc.hidden = false;
  env.doc.dispatchEvent('visibilitychange');
  env.flushRaf();
  assert.equal(env.intervals.size, 1);

  api.destroy();

  // Offline error state when initial fetch fails
  failFetch = true;
  const envOffline = createMockEnv({
    pathname: '/',
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  envOffline.mountHomeDom();
  const apiOff = envOffline.loadWidget();
  await flushMicrotasks();

  const offSr = envOffline.doc.getElementById('ag-atelier-home-stats-host').shadowRoot;
  assert.match(offSr.querySelector('.status-banner')?.textContent || '', /Stats studio offline/);
  assert.ok(offSr.querySelector('.retry-btn'));
  apiOff.destroy();
});

test('destroy() performs full teardown: disconnects observers, clears timers/listeners, removes Shadow DOM host, and hot-reload is idempotent', async () => {
  const env = createMockEnv({ pathname: '/' });
  env.mountHomeDom();
  const api1 = env.loadWidget();
  await flushMicrotasks();

  assert.ok(env.doc.getElementById('ag-atelier-home-stats-host'));
  assert.equal(env.mutationObservers.some((o) => o.active), true);
  assert.equal(env.resizeObservers.some((o) => o.active), true);
  assert.equal(env.intervals.size, 1);

  // Hot-reload over existing instance cleanly replaces it with zero duplicate hosts
  const api2 = env.loadWidget();
  await flushMicrotasks();
  assert.notEqual(api2, api1);
  assert.equal(env.doc.querySelectorAll('#ag-atelier-home-stats-host').length, 1);

  // Full teardown via destroy()
  api2.destroy();
  assert.equal(env.doc.getElementById('ag-atelier-home-stats-host'), null);
  assert.equal(env.sandbox.__AG_ATELIER_HOME_STATS__, undefined);
  assert.equal(env.mutationObservers.every((o) => !o.active), true, 'All MutationObservers must be disconnected');
  assert.equal(env.resizeObservers.every((o) => !o.active), true, 'All ResizeObservers must be disconnected');
  assert.equal(env.intervals.size, 0, 'All intervals must be cleared');
  assert.equal(env.timeouts.size, 0, 'All timeouts must be cleared');
  for (const [, set] of env.winListeners) {
    assert.equal(set.size, 0, 'All window listeners must be removed');
  }
  for (const [, set] of env.docListeners) {
    assert.equal(set.size, 0, 'All document listeners must be removed');
  }
});

test('update({ enabled: false }) hides cleanly and update({ enabled: true }) re-mounts without errors', async () => {
  const env = createMockEnv({ pathname: '/' });
  env.mountHomeDom();
  const api = env.loadWidget();
  await flushMicrotasks();

  assert.equal(api.getState().visible, true);
  api.update({ enabled: false });
  assert.equal(api.getState().enabled, false);
  assert.equal(api.getState().visible, false);
  assert.equal(env.doc.getElementById('ag-atelier-home-stats-host').getAttribute('data-visible'), '0');
  assert.equal(env.intervals.size, 0);

  api.update({ enabled: true, studioUrl: 'http://127.0.0.1:19421' });
  await flushMicrotasks();
  assert.equal(api.getState().enabled, true);
  assert.equal(api.getState().visible, true);
  assert.equal(api.getState().studioUrl, 'http://127.0.0.1:19421');
  assert.equal(env.doc.getElementById('ag-atelier-home-stats-host').getAttribute('data-visible'), '1');

  api.destroy();
});

test('handles narrow viewport layout, persisted collapsed startup, keyboard expand, partial heatmap padding, and zero-streak state', async () => {
  // Persisted collapsed preference on startup + narrow home container
  const env = createMockEnv({
    pathname: '/',
    initialStorage: { ag_atelier_home_stats_collapsed_v1: '1' },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return buildSampleStats({
          activeDays: 0,
          currentStreak: 0,
          longestStreak: 0,
          heatmap: [{ date: '2026-11-29', tokens: 0, turns: 0, conversations: 0, level: 0 }],
        });
      },
    }),
  });
  env.mountHomeDom({
    homeRect: { left: 0, top: 0, width: 420, height: 800 },
    greetingRect: { left: 20, top: 180, width: 380, height: 48 },
    composerRect: { left: 20, top: 680, width: 380, height: 84 },
  });

  const api = env.loadWidget();
  await flushMicrotasks();

  const host = env.doc.getElementById('ag-atelier-home-stats-host');
  assert.equal(host.getAttribute('data-narrow'), '1', 'Narrow viewport must apply data-narrow="1"');
  assert.equal(api.getState().collapsed, true);
  const pill = host.shadowRoot.querySelector('.pill');
  assert.ok(pill, 'Should boot in collapsed pill state when saved in localStorage');

  // Keyboard Enter expands pill
  pill.dispatchEvent('keydown', { key: 'Enter' });
  assert.equal(api.getState().collapsed, false);
  const sr = host.shadowRoot;
  assert.equal(sr.querySelectorAll('.hm-cell').length, 84, 'Partial heatmap must pad cleanly to 84 cells');
  assert.match(sr.querySelector('.streak-badge.cold')?.textContent || '', /Start a streak/);

  api.destroy();
});
