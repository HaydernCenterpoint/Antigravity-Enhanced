import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, validateConfig } from '../src/config/schema.mjs';
import { compileSwarmCss, compileThemeCss } from '../src/themes/compiler.mjs';
import { listPresets } from '../src/themes/presets.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RUNTIME_SRC = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');

function hexLuminance(hex) {
  const n = Number.parseInt(String(hex || '').slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(hexA, hexB) {
  const la = hexLuminance(hexA);
  const lb = hexLuminance(hexB);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test('all 16 presets exist, meet token & WCAG AA contrast standards, and compile cleanly under 64KB', () => {
  const presets = listPresets();
  assert.equal(presets.length, 16);

  const ids = new Set(presets.map((p) => p.id));
  for (const requiredId of [
    'midnight-glass',
    'obsidian-slate',
    'tokyo-night',
    'frosted-daylight',
    'warm-paper',
    'nord-snow',
    'sakura',
    'crimson',
    'catppuccin-mocha',
    'dracula',
    'rose-pine',
    'gruvbox',
    'cyberpunk',
    'emerald',
    'amethyst',
    'sakura-day',
  ]) {
    assert.equal(ids.has(requiredId), true, `Missing preset ${requiredId}`);
  }

  const darkCount = presets.filter((p) => p.appearance === 'dark').length;
  const lightCount = presets.filter((p) => p.appearance === 'light').length;
  assert.equal(darkCount, 12);
  assert.equal(lightCount, 4);

  const requiredTokens = [
    '--background',
    '--body-background',
    '--foreground',
    '--card',
    '--card-foreground',
    '--sidebar',
    '--secondary',
    '--secondary-foreground',
    '--muted',
    '--muted-foreground',
    '--primary',
    '--primary-foreground',
    '--link',
    '--border',
    '--code-bg',
    '--glass-tint',
    '--glass-border',
    '--shadow-elevated',
  ];

  for (const preset of presets) {
    assert.equal(preset.appearance === 'dark' || preset.appearance === 'light', true);
    assert.equal(Array.isArray(preset.swatches) && preset.swatches.length === 4, true);
    assert.equal(typeof preset.name?.en === 'string' && preset.name.en.length > 0, true);
    assert.equal(typeof preset.name?.vi === 'string' && preset.name.vi.length > 0, true);
    assert.equal(typeof preset.description?.en === 'string' && preset.description.en.length > 0, true);
    assert.equal(typeof preset.description?.vi === 'string' && preset.description.vi.length > 0, true);
    for (const tok of requiredTokens) {
      assert.equal(typeof preset.tokens?.[tok] === 'string' && preset.tokens[tok].length > 0, true, `${preset.id} missing ${tok}`);
    }

    // Verify WCAG AA contrast (>= 4.5:1) on primary surfaces & button text
    assert.equal(contrastRatio(preset.tokens['--foreground'], preset.tokens['--background']) >= 4.5, true, `${preset.id} fg/bg`);
    assert.equal(contrastRatio(preset.tokens['--card-foreground'], preset.tokens['--card']) >= 4.5, true, `${preset.id} card fg/bg`);
    assert.equal(contrastRatio(preset.tokens['--foreground'], preset.tokens['--sidebar']) >= 4.5, true, `${preset.id} fg/sidebar`);
    assert.equal(contrastRatio(preset.tokens['--primary-foreground'], preset.tokens['--primary']) >= 4.5, true, `${preset.id} primary fg/bg`);

    const css = compileThemeCss({
      theme: { enabled: true, preset: preset.id, mode: preset.appearance },
    });
    assert.equal(css.includes(preset.tokens['--background']), true);
    assert.equal(css.includes('html[data-ag-atelier="on"]'), true);
    assert.equal(Buffer.byteLength(css, 'utf8') < 64000, true, `${preset.id} CSS >= 64000 bytes`);
  }

  const defaultCss = compileThemeCss({});
  assert.equal(Buffer.byteLength(defaultCss, 'utf8') < 64000, true);
  assert.equal(defaultCss.includes('top: var(--atelier-wp-top, 0px);'), true);
});

test('auto mode emits both dark and light host selectors and applies accent + chat width', () => {
  const css = compileThemeCss(
    {
      theme: {
        enabled: true,
        preset: 'midnight-glass',
        darkPreset: 'tokyo-night',
        lightPreset: 'warm-paper',
        mode: 'auto',
        accentColor: '#FF5500',
        chatMaxWidth: 'full',
        glassEnabled: true,
        glassBlur: 18,
        animatedLogoSpeed: 'fast',
      },
      composer: {
        modelLogoSize: 19,
      },
    },
    'body { border: 1px solid red; } </style><script>'
  );

  assert.equal(css.includes('[data-ag-atelier-host-theme="dark"]'), true);
  assert.equal(css.includes('[data-ag-atelier-host-theme="light"]'), true);
  assert.equal(css.includes('--primary: #FF5500 !important;'), true);
  assert.equal(css.includes('--background: #090D16 !important;'), true);
  assert.equal(css.includes('--content: #090D16 !important;'), true);
  assert.equal(css.includes('--shell: #0C1220 !important;'), true);
  assert.equal(css.includes('--glass: #111827 !important;'), true);
  assert.equal(css.includes('color-scheme: dark !important;'), true);
  assert.equal(css.includes('color-scheme: light !important;'), true);
  assert.equal(css.includes('--max-conversation-width: 100%;'), true);
  assert.equal(css.includes('backdrop-filter: blur(var(--atelier-glass-blur))'), true);
  assert.equal(css.includes('--atelier-model-logo-size: 19px;'), true);
  assert.equal(css.includes('#ag-atelier-context-meter'), true);
  assert.equal(css.includes('#ag-atelier-below-composer-bar'), false);
  assert.equal(css.includes('#ag-atelier-speed-badge'), false);
  assert.equal(css.includes('@keyframes ag-atelier-speed-pulse'), false);
  assert.equal(css.includes('#ag-atelier-context-popover'), true);
  assert.equal(css.includes('color-mix(in srgb, var(--card, #141824) var(--atelier-surface-alpha, 42%), transparent)'), true);
  assert.equal(css.includes('"Google Sans Flex"'), true);
  assert.equal(css.includes('.ag-atelier-ctx-bar-seg'), true);
  assert.equal(css.includes('.ag-atelier-ctx-row'), true);
  assert.equal(css.includes('.ag-atelier-ctx-acc-btn'), true);
  assert.equal(css.includes('.ag-atelier-ctx-stat'), false);
  assert.equal(css.includes('#ag-atelier-model-quota-bar'), true);
  assert.equal(css.includes('.ag-atelier-quota-tab-logo'), true);
  assert.equal(css.includes('#ag-atelier-model-quota-bar::before'), false);
  assert.equal(css.includes('[data-testid="model-selector-panel"] [data-testid="model-selector-header"]'), true);
  assert.equal(css.includes('[data-testid="model-selector-panel"] :is([role="separator"], hr)'), true);
  assert.equal(css.includes('[role="menu"] [data-testid="model-selector-panel"]'), true);
  assert.equal(css.includes('[data-ag-atelier-stealth-submenu="1"]'), true);
  assert.equal(css.includes('[data-testid="model-selector-view-usage"]'), true);
  assert.equal(css.includes('[data-ag-atelier-hidden-usage-row="1"]'), true);
  assert.equal(css.includes('[data-ag-atelier-usage-footer="1"]'), true);
  assert.equal(css.includes('.ag-atelier-inline-drawer'), true);
  assert.equal(css.includes('@keyframes ag-atelier-effort-flow'), true);
  assert.equal(css.includes('[role="menu"]'), true);
  assert.equal(css.includes('contain: strict'), true);
  assert.equal(css.includes('canvas.ag-atelier-wp-media'), true);
  assert.equal(css.includes('image-rendering: pixelated'), true);
  assert.equal(css.includes('@keyframes ag-atelier-a-glow'), true);
  assert.equal(css.includes('[data-ag-atelier-turbo="1"]'), true);
  assert.equal(css.includes('color: #FF4D4F !important;'), true);
  assert.equal(css.includes('stroke: rgba(255, 255, 255, 0.95);'), true);
  assert.equal(css.includes('html[data-ag-atelier-hidden="1"]'), true);
  assert.equal(css.includes('animation-play-state: paused !important;'), true);
  assert.equal(css.includes('--atelier-logo-dur: 3s;'), true);
  assert.equal(css.includes('.agy-inset-shell'), true);
  assert.equal(css.includes('.agy-sheet'), true);
  assert.equal(css.includes('[data-main-content-body]'), true);
  assert.equal(css.includes('[data-testid="conversation-view"]::before'), true);
  assert.equal(css.includes('[data-side-panel-body="true"]::before'), true);
  assert.equal(css.includes('[data-side-panel-body="true"] [data-testid="autoscroll-viewport"]'), true);
  assert.equal(css.includes('[data-side-panel-body="true"] .pointer-events-none[style*="linear-gradient"]'), true);
  assert.equal(css.includes('[data-testid="sidecar-iframe-slot"]:has(iframe[src*="swarm"], iframe[src*="video-edit"])'), true);
  // Glass-aware sidecars (Video Edit Studio) get a transparent iframe slot too
  assert.equal(css.includes('[data-testid="sidecar-iframe-slot"][data-sidecar-id="video-edit/studio"]'), true);
  assert.equal(css.includes('[data-hoisted-slot-rim="side"]'), true);
  assert.equal(css.includes('--card-gap-right: 0px !important;'), true);
  assert.equal(css.includes('[data-testid="user-message-actions"]'), true);
  assert.equal(css.includes('button[data-testid="revert-button"]'), true);
  assert.equal(css.includes('[data-ag-atelier-env-bar="1"]'), true);
  assert.equal(css.includes('[data-ag-atelier-env-dock-parent="1"]'), true);
  assert.equal(css.includes('[data-ag-atelier-env-bar-wrap="1"]'), true);
  assert.equal(css.includes('[data-ag-atelier-env-docked="1"]'), true);
  assert.equal(css.includes('[data-ag-atelier-env-full="1"]'), true);
  assert.equal(css.includes('[data-testid="input-box-bottom-toolbar"]'), true);
  assert.equal(css.includes('border-radius: 16px 16px 0 0 !important;'), true);
  assert.equal(css.includes('border-bottom: 0 !important;'), true);
  assert.equal(css.includes('margin-bottom: -1px !important;'), true);
  assert.equal(css.includes('border-top-left-radius: 0 !important;'), true);
  assert.equal(css.includes('[data-testid="location-selector-trigger"]'), true);
  assert.equal(css.includes('[data-testid="project-selector-trigger"]'), true);
  assert.equal(css.includes('button[aria-label="Select Environment"]'), true);
  assert.equal(css.includes('[data-testid="right-cluster-fade"]'), true);
  assert.equal(css.includes(':not(.monaco-editor):not(.monaco-editor *):not(.xterm):not(.xterm *)'), true);
  assert.equal(css.includes('[data-ag-atelier-hidden-scrim="1"]'), true);
  assert.equal(css.includes('[data-ag-atelier-composer-dock="1"]'), true);
  assert.equal(css.includes('.pointer-events-none[style*="linear-gradient"]'), true);
  assert.equal(css.includes('[data-testid="user-message-bubble"]'), true);
  assert.equal(css.includes('[data-testid="overview-panel-host-gutter"]'), true);
  assert.equal(css.includes('[data-testid="toggle-aux-sidebar"]'), true);
  assert.equal(css.includes('[data-side-panel-strip="true"]'), true);
  assert.equal(css.includes('[data-side-panel-body="true"]'), true);
  assert.equal(css.includes('scrollbar-width: none !important;'), true);
  assert.equal(css.includes('[data-testid="overlay-scrollbar"]'), true);
  assert.equal(css.includes('[data-testid="overlay-scrollbar-thumb"]'), true);
  assert.equal(css.includes('[class*="@container/titlebar"]'), true);
  assert.equal(css.includes('data-ag-atelier-hole-clipped="1"'), true);
  assert.equal(css.includes('[data-pane-id]:not([data-has-browser-hole="true"])'), true);
  assert.equal(css.includes('body[data-has-browser-hole="true"] #ag-atelier-wallpaper-root'), true);
  assert.equal(css.toLowerCase().includes('</style'), false);
});

test('compiler avoids GPU blur filter pass when wallpaper blur is 0, enables it when > 0, and memoizes cleanly', () => {
  const cssZeroBlur = compileThemeCss({ wallpaper: { blur: 0 } });
  assert.equal(cssZeroBlur.includes('filter: none;'), true);
  assert.equal(cssZeroBlur.includes('filter: blur(var(--atelier-wp-blur'), false);
  assert.equal(compileThemeCss({ wallpaper: { blur: 0 } }), cssZeroBlur);

  const cssWithBlur = compileThemeCss({ wallpaper: { blur: 10 } });
  assert.equal(cssWithBlur.includes('filter: blur(var(--atelier-wp-blur, 0px));'), true);
  assert.equal(cssWithBlur.includes('contain: layout style;'), true);
  assert.equal(cssWithBlur.includes('transition: opacity 160ms ease-out;'), true);
  assert.equal(cssWithBlur.includes('html[data-ag-atelier="on"]:not([data-ag-atelier-wallpaper="on"])'), true);
  assert.equal(cssWithBlur.includes('var(--atelier-boot-bg, var(--body-background, var(--background, #090D16)))'), true);
  assert.equal(cssWithBlur.includes('min-width: 24px;'), true);
});

test('compileSwarmCss returns empty when theme disabled and emits frosted glass + orbiting 4-color Antigravity borders when enabled', () => {
  assert.equal(compileSwarmCss({ theme: { enabled: false } }), '');

  const swarmCss = compileSwarmCss({
    theme: { enabled: true, glassEnabled: true, glassBlur: 20, surfaceOpacity: 0.42, animatedLogoSpeed: 'fast' },
  });
  assert.equal(compileSwarmCss({
    theme: { enabled: true, glassEnabled: true, glassBlur: 20, surfaceOpacity: 0.42, animatedLogoSpeed: 'fast' },
  }), swarmCss);
  assert.equal(swarmCss.includes('@property --ag-swarm-angle'), true);
  assert.equal(swarmCss.includes('@keyframes ag-swarm-orbit'), true);
  assert.equal(swarmCss.includes('--atelier-logo-dur: 3s;'), true);
  assert.equal(swarmCss.includes('conic-gradient(from var(--ag-swarm-angle, 0deg), #4285F4, #EA4335, #FBBC05, #34A853, #4285F4)'), true);
  assert.equal(swarmCss.includes('mask-composite: exclude;'), true);
  assert.equal(swarmCss.includes('section.o2-th.running'), true);
  assert.equal(swarmCss.includes('section.o2-run'), true);
  assert.equal(swarmCss.includes('.o2-br.running .o2-card'), true);
  assert.equal(swarmCss.includes('.o2-m.working .o2-tile'), true);
  assert.equal(swarmCss.includes('.o2-m.needs_you .o2-tile'), true);
  assert.equal(swarmCss.includes('section.o2-th.done'), true);
  assert.equal(swarmCss.includes('html[data-theme="light"]'), true);
  assert.equal(swarmCss.includes('prefers-reduced-motion: reduce'), true);
});

function createMockBrowserEnv({ storageMap = new Map(), withHead = false, withBody = false } = {}) {
  const mutationObservers = [];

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

  class MockElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'div').toUpperCase();
      this.id = '';
      this.className = '';
      this.classList = new MockClassList(this);
      this.attrs = new Map();
      this.style = new MockStyle();
      this.dataset = {};
      this.children = [];
      this.parentNode = null;
      this._textContent = '';
      this.textContentWrites = 0;
      this._listeners = new Map();
      this.shadowRoot = null;
      this.paused = true;
      this.readyState = 0;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.videoWidth = 0;
      this.videoHeight = 0;
      this.complete = false;
      this.width = 0;
      this.height = 0;
      this.src = '';
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get childNodes() {
      return this.children;
    }
    get textContent() {
      if (this._textContent || this.children.length === 0) return this._textContent;
      return this.children.map((ch) => (ch.nodeType === 3 ? String(ch.nodeValue || '') : String(ch.textContent || ''))).join('');
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.textContentWrites += 1;
    }
    setAttribute(k, v) {
      if (k === 'id') this.id = String(v);
      else if (k === 'class') this.className = String(v);
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      if (k === 'class') return this.className || null;
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      if (k === 'id') return Boolean(this.id);
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      if (k === 'id') this.id = '';
      this.attrs.delete(k);
    }
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
      notifyMutation(this, [child], []);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.remove();
      const idx = this.children.indexOf(ref);
      child.parentNode = this;
      if (idx < 0) this.children.push(child);
      else this.children.splice(idx, 0, child);
      notifyMutation(this, [child], []);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
        notifyMutation(this, [], [child]);
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    attachShadow() {
      this.shadowRoot = new MockElement('shadow-root');
      return this.shadowRoot;
    }
    addEventListener(type, fn, opts) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      this._listeners.set(type, list.filter((e) => e.fn !== fn));
    }
    dispatch(type, ev = {}) {
      const list = Array.from(this._listeners.get(type) || []);
      for (const entry of list) {
        if (entry.once) this.removeEventListener(type, entry.fn);
        entry.fn(ev);
      }
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    load() {}
    decode() {
      return Promise.resolve();
    }
    getBoundingClientRect() {
      return this._rect || { left: 0, top: 0, right: 100, bottom: 24, width: 100, height: 24 };
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    matches(sel) {
      const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
      return parts.some((p) => {
        const notAttrM = /:not\(\[([^=\]]+)="([^"]*)"\]\)/.exec(p);
        if (notAttrM) {
          if (this.getAttribute(notAttrM[1]) === notAttrM[2]) return false;
          p = p.replace(notAttrM[0], '');
        }
        if (p.includes('>')) {
          const segs = p.split('>').map((s) => s.trim()).filter(Boolean);
          if (segs.length === 2) {
            return this.matches(segs[1]) && Boolean(this.parentElement && this.parentElement.matches(segs[0]));
          }
        }
        if (p.startsWith('#')) return this.id === p.slice(1);
        const clsAttrM = /^\.([a-z0-9_-]+)\[([^=\]]+)(?:="([^"]*)")?\]$/i.exec(p);
        if (clsAttrM) {
          if (!this.classList.contains(clsAttrM[1])) return false;
          return clsAttrM[3] !== undefined ? this.getAttribute(clsAttrM[2]) === clsAttrM[3] : this.hasAttribute(clsAttrM[2]);
        }
        if (/^(?:\.[a-z0-9_-]+)+$/i.test(p)) {
          return p.slice(1).split('.').every((cls) => this.classList.contains(cls));
        }
        if (p.startsWith('.')) return this.classList.contains(p.slice(1));
        if (/^[a-z][a-z0-9-]*$/i.test(p)) return this.tagName === p.toUpperCase();
        const attrOpM = /^\[([^=\^*~|\]]+)(\*|\^)="([^"]*)"\]$/.exec(p);
        if (attrOpM) {
          const val = String(this.getAttribute(attrOpM[1]) || '');
          return attrOpM[2] === '*' ? val.includes(attrOpM[3]) : val.startsWith(attrOpM[3]);
        }
        const tagAttrM = /^([a-z][a-z0-9-]*)\[([^=\]]+)(?:="([^"]*)")?\]$/i.exec(p);
        if (tagAttrM) {
          if (this.tagName !== tagAttrM[1].toUpperCase()) return false;
          return tagAttrM[3] !== undefined ? this.getAttribute(tagAttrM[2]) === tagAttrM[3] : this.hasAttribute(tagAttrM[2]);
        }
        const attrM = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(p);
        if (attrM) {
          return attrM[2] !== undefined ? this.getAttribute(attrM[1]) === attrM[2] : this.hasAttribute(attrM[1]);
        }
        if (/^(?:\[[^=\]]+(?:="[^"]*")?\]){2,}$/.test(p)) {
          const partsAttr = p.match(/\[[^=\]]+(?:="[^"]*")?\]/g) || [];
          return partsAttr.every((seg) => {
            const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(seg);
            return m ? (m[2] !== undefined ? this.getAttribute(m[1]) === m[2] : this.hasAttribute(m[1])) : false;
          });
        }
        return false;
      });
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.nodeType === 1) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  function notifyMutation(target, addedNodes, removedNodes) {
    for (const obs of mutationObservers) {
      if (!obs.active) continue;
      for (const watch of obs.targets) {
        if (watch.node === target || (watch.opts?.subtree && isDescendant(watch.node, target))) {
          obs.cb([{ type: 'childList', target, addedNodes, removedNodes }]);
          break;
        }
      }
    }
  }

  function isDescendant(parent, node) {
    let cur = node;
    while (cur) {
      if (cur === parent) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.active = false;
      mutationObservers.push(this);
    }
    observe(node, opts) {
      this.active = true;
      this.targets.push({ node, opts });
    }
    disconnect() {
      this.active = false;
      this.targets = [];
    }
  }

  const html = new MockElement('html');
  const docListeners = new Map();
  const doc = {
    documentElement: html,
    head: null,
    body: null,
    hidden: false,
    hasFocus: () => true,
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t), remove() {}, parentNode: null }),
    createTreeWalker(rootNode) {
      const nodes = [];
      const collect = (n) => {
        if (!n) return;
        for (const ch of n.children || []) {
          if (ch.nodeType === 3) {
            nodes.push(ch);
          } else if (ch.nodeType === 1) {
            if (ch._textContent && (!ch.children || ch.children.length === 0)) {
              nodes.push({ nodeType: 3, nodeValue: ch._textContent, parentNode: ch, parentElement: ch });
            }
            collect(ch);
          }
        }
      };
      collect(rootNode);
      let idx = 0;
      return { nextNode: () => (idx < nodes.length ? nodes[idx++] : null) };
    },
    getElementById(id) {
      const walk = (node) => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const ch of node.children || []) {
          const found = walk(ch);
          if (found) return found;
        }
        return null;
      };
      return walk(html);
    },
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    querySelector: (sel) => html.querySelector(sel),
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(type, list.filter((e) => e.fn !== fn));
    },
  };

  if (withHead) {
    doc.head = new MockElement('head');
    html.appendChild(doc.head);
  }
  if (withBody) {
    doc.body = new MockElement('body');
    html.appendChild(doc.body);
  }

  const win = {
    document: doc,
    innerWidth: 1440,
    innerHeight: 900,
    MutationObserver: MockMutationObserver,
    TextEncoder,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: (fn) => {
      fn(Date.now());
      return 1;
    },
    cancelAnimationFrame() {},
    setTimeout,
    clearTimeout,
    location: { href: 'app://antigravity/index.html' },
    NodeFilter: { SHOW_TEXT: 4 },
  };
  win.window = win;
  win.globalThis = win;

  function attachBodyNow() {
    if (!doc.body) {
      doc.body = new MockElement('body');
      html.appendChild(doc.body);
    }
    return doc.body;
  }

  return { win, doc, html, attachBodyNow, storageMap };
}

test('in-app runtime boots safely at document_start, hydrates Frame-0 from boot cache, avoids CSS/media rewrites on reconcile, and crossfades wallpapers without dark flash', async () => {
  const storageMap = new Map();
  const compiledCss = compileThemeCss({
    theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
    wallpaper: { enabled: true, activeId: 'wp-img-1' },
  });
  const payload1 = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      wallpaper: { enabled: true, activeId: 'wp-img-1', opacity: 0.75, blur: 0, dim: 0.3, fit: 'cover', pauseOnBlur: false },
      composer: { showContextMeter: true, showModelLogos: true },
      ui: { language: 'en', showQuickLauncher: true },
    },
    compiledCss,
    vault: [
      { id: 'wp-img-1', kind: 'scene-image', mediaRel: 'bg1.png', sizeBytes: 1024 },
      { id: 'wp-vid-2', kind: 'video', mediaRel: 'bg2.mp4', sizeBytes: 2048 },
    ],
    studioUrl: 'http://127.0.0.1:19420',
  };

  // 1. document_start boot BEFORE head or body exists
  const env1 = createMockBrowserEnv({ storageMap, withHead: false, withBody: false });
  vm.runInNewContext(RUNTIME_SRC, env1.win);
  assert.equal(Boolean(env1.win.__AG_ATELIER__), true);
  env1.win.__AG_ATELIER__.applyUpdate(payload1);

  const style1 = env1.doc.getElementById('ag-atelier-theme-css');
  assert.ok(style1, 'theme <style> must mount immediately onto documentElement at document_start');
  assert.equal(style1.parentNode, env1.html);
  assert.equal(style1.textContentWrites, 1);
  assert.equal(env1.html.getAttribute('data-ag-atelier'), 'on');
  // Wallpaper attr MUST stay off until media actually decodes (zero blank/black flash)
  assert.equal(env1.html.getAttribute('data-ag-atelier-wallpaper'), null);

  // Compact boot cache must be saved and strictly < 64 KB
  const rawCache = storageMap.get('ag_atelier_boot_cache_v1');
  assert.ok(rawCache, 'ag_atelier_boot_cache_v1 must be populated');
  assert.equal(Buffer.byteLength(rawCache, 'utf8') < 64 * 1024, true);
  const parsedCache = JSON.parse(rawCache);
  assert.equal(parsedCache.themeEnabled, true);
  assert.equal(parsedCache.wallpaperOn, true);
  assert.equal(parsedCache.hostThemeAttr, 'dark');
  assert.equal(parsedCache.wallpaperBgColor, '#090D16');
  assert.equal(typeof parsedCache.savedAt, 'number');

  // When <body> appears later, whenBodyReady mounts wallpaper root & quick launcher automatically
  env1.attachBodyNow();
  const wpRoot = env1.doc.getElementById('ag-atelier-wallpaper-root');
  assert.ok(wpRoot, 'wallpaper root must mount once body exists');
  assert.equal(wpRoot.parentNode, env1.doc.body);
  assert.ok(env1.doc.getElementById('ag-atelier-panel-host'), 'quick panel must mount once body exists');

  const media1 = wpRoot.querySelector('.ag-atelier-wp-media');
  assert.ok(media1);
  assert.equal(media1.getAttribute('data-wp-entering'), '1');
  assert.equal(env1.html.getAttribute('data-ag-atelier-wallpaper'), null);

  // Trigger image load + decode -> now html[data-ag-atelier-wallpaper="on"] turns on & entering clears
  media1.naturalWidth = 1920;
  media1.naturalHeight = 1080;
  media1.dispatch('load');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(env1.html.getAttribute('data-ag-atelier-wallpaper'), 'on');
  assert.equal(media1.getAttribute('data-wp-entering'), null);

  // 2. Three consecutive identical reconciles -> 0 CSS rewrites & 0 wallpaper node recreations
  const writesBefore = style1.textContentWrites;
  env1.win.__AG_ATELIER__.applyUpdate(payload1);
  env1.win.__AG_ATELIER__.applyUpdate(payload1);
  env1.win.__AG_ATELIER__.applyUpdate(payload1);
  assert.equal(style1.textContentWrites, writesBefore, 'identical reconciles must perform 0 <style> rewrites');
  assert.equal(wpRoot.querySelector('.ag-atelier-wp-media'), media1, 'identical reconciles must touch 0 wallpaper media nodes');

  // 3. Wallpaper switch -> outgoing media stays underneath until incoming video decodes (loadeddata)
  const payload2 = {
    ...payload1,
    config: { ...payload1.config, wallpaper: { ...payload1.config.wallpaper, activeId: 'wp-vid-2' } },
  };
  env1.win.__AG_ATELIER__.applyUpdate(payload2);
  const mediasDuringSwitch = wpRoot.querySelectorAll('.ag-atelier-wp-media');
  assert.equal(mediasDuringSwitch.length, 2, 'outgoing media must remain underneath while incoming decodes');
  assert.equal(mediasDuringSwitch[0], media1);
  assert.equal(media1.getAttribute('data-wp-outgoing'), '1');
  const media2 = mediasDuringSwitch[1];
  assert.equal(media2.tagName, 'VIDEO');
  assert.equal(media2.getAttribute('data-wp-entering'), '1');
  assert.equal(env1.html.getAttribute('data-ag-atelier-wallpaper'), 'on');

  // Decode video first frame -> incoming reveals, outgoing cleaned up after 180ms
  media2.readyState = 2;
  media2.videoWidth = 1920;
  media2.videoHeight = 1080;
  media2.dispatch('loadeddata');
  assert.equal(media2.getAttribute('data-wp-entering'), null);
  await new Promise((r) => setTimeout(r, 230));
  assert.equal(wpRoot.querySelectorAll('.ag-atelier-wp-media').length, 1);
  assert.equal(wpRoot.querySelector('.ag-atelier-wp-media'), media2);
  env1.win.__AG_ATELIER__.destroy();

  // 4. Reload / fresh window at document_start hydrates synchronously from boot cache BEFORE applyUpdate()
  const env2 = createMockBrowserEnv({ storageMap, withHead: false, withBody: false });
  vm.runInNewContext(RUNTIME_SRC, env2.win);
  const hydratedStyle = env2.doc.getElementById('ag-atelier-theme-css');
  assert.ok(hydratedStyle, 'fresh window must hydrate <style> synchronously from ag_atelier_boot_cache_v1');
  assert.equal(hydratedStyle.textContent, compiledCss);
  assert.equal(hydratedStyle.textContentWrites, 1);
  assert.equal(env2.html.getAttribute('data-ag-atelier'), 'on');
  assert.equal(env2.html.getAttribute('data-ag-atelier-host-theme'), 'dark');
  assert.equal(env2.html.getAttribute('data-ag-atelier-wallpaper'), null);

  // First CDP applyUpdate with identical CSS causes 0 additional <style> rewrites
  env2.win.__AG_ATELIER__.applyUpdate(payload1);
  assert.equal(hydratedStyle.textContentWrites, 1, 'hydrated <style> must not rewrite on matching first applyUpdate');
  env2.win.__AG_ATELIER__.destroy();
});

test('in-app runtime tags docked environment selector bar, wrapper, and composer only when present, handles full-width detection, and cleans up on removal and destroy', () => {
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win } = env;

  // Build Home / New Conversation composer DOM with env selector bar
  const inputBox = doc.createElement('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const surfaceComposer = doc.createElement('div');
  surfaceComposer.className = 'surface-composer relative flex flex-col p-px rounded-2xl';
  const gridWrap = doc.createElement('div');
  gridWrap.className = 'grid';
  const overflowWrap = doc.createElement('div');
  overflowWrap.className = 'min-h-0 overflow-hidden';
  const fitWrap = doc.createElement('div');
  fitWrap.className = 'h-fit';
  const toolbar = doc.createElement('div');
  toolbar.setAttribute('data-testid', 'input-box-bottom-toolbar');
  const flexRow = doc.createElement('div');
  flexRow.className = 'flex items-center';
  const envBar = doc.createElement('div');
  envBar.className = 'no-focus-agent-input min-w-0';
  envBar._rect = { left: 531, top: 861, right: 974, bottom: 901, width: 443, height: 40 };
  const locBtn = doc.createElement('button');
  locBtn.setAttribute('data-testid', 'location-selector-trigger');
  const projBtn = doc.createElement('button');
  projBtn.setAttribute('data-testid', 'project-selector-trigger');
  const envBtn = doc.createElement('button');
  envBtn.setAttribute('aria-label', 'Select Environment');
  envBar.appendChild(locBtn);
  envBar.appendChild(projBtn);
  envBar.appendChild(envBtn);
  flexRow.appendChild(envBar);
  toolbar.appendChild(flexRow);
  fitWrap.appendChild(toolbar);
  overflowWrap.appendChild(fitWrap);
  gridWrap.appendChild(overflowWrap);

  const dockedCard = doc.createElement('div');
  dockedCard.className = 'surface-composer-card';
  dockedCard._rect = { left: 531, top: 900, right: 1389, bottom: 982, width: 858, height: 82 };

  surfaceComposer.appendChild(gridWrap);
  surfaceComposer.appendChild(dockedCard);
  inputBox.appendChild(surfaceComposer);
  doc.body.appendChild(inputBox);

  // Build a separate normal conversation composer WITHOUT env selector triggers
  const normalBox = doc.createElement('div');
  normalBox.setAttribute('data-testid', 'agent-input-box');
  const normalSurface = doc.createElement('div');
  normalSurface.className = 'surface-composer';
  const normalCard = doc.createElement('div');
  normalCard.className = 'surface-composer-card';
  normalSurface.appendChild(normalCard);
  normalBox.appendChild(normalSurface);
  doc.body.appendChild(normalBox);

  const compiledCss = compileThemeCss({ theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' } });
  const payload = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      wallpaper: { enabled: false, activeId: '' },
      composer: { showContextMeter: false, showModelLogos: false },
      ui: { language: 'en', showQuickLauncher: false },
    },
    compiledCss,
    vault: [],
    studioUrl: 'http://127.0.0.1:19420',
  };

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate(payload);

  // Compact docked state
  assert.equal(envBar.getAttribute('data-ag-atelier-env-bar'), '1');
  assert.equal(surfaceComposer.getAttribute('data-ag-atelier-env-dock-parent'), '1');
  assert.equal(gridWrap.getAttribute('data-ag-atelier-env-bar-wrap'), '1');
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-docked'), '1');
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-full'), null);

  // Normal composer without env bar MUST NOT be tagged
  assert.equal(normalSurface.getAttribute('data-ag-atelier-env-dock-parent'), null);
  assert.equal(normalCard.getAttribute('data-ag-atelier-env-docked'), null);

  // Full-width env bar detection
  envBar._rect = { left: 531, top: 861, right: 1389, bottom: 901, width: 858, height: 40 };
  win.__AG_ATELIER__.applyUpdate({ ...payload, config: { ...payload.config, theme: { ...payload.config.theme } } });
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-full'), '1');

  // Removing env bar clears stale dock attributes on next sync
  gridWrap.remove();
  win.__AG_ATELIER__.applyUpdate(payload);
  assert.equal(surfaceComposer.getAttribute('data-ag-atelier-env-dock-parent'), null);
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-docked'), null);
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-full'), null);

  // Re-attach and verify destroy() removes all dock attributes cleanly
  surfaceComposer.insertBefore(gridWrap, dockedCard);
  win.__AG_ATELIER__.applyUpdate(payload);
  assert.equal(envBar.getAttribute('data-ag-atelier-env-bar'), '1');
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-docked'), '1');

  win.__AG_ATELIER__.destroy();
  assert.equal(envBar.getAttribute('data-ag-atelier-env-bar'), null);
  assert.equal(surfaceComposer.getAttribute('data-ag-atelier-env-dock-parent'), null);
  assert.equal(gridWrap.getAttribute('data-ag-atelier-env-bar-wrap'), null);
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-docked'), null);
  assert.equal(dockedCard.getAttribute('data-ag-atelier-env-full'), null);
});

test('compiler isolates active Side Panel terminals from backdrop-filter, textarea overrides, universal scrollbars, and global :has() storms', () => {
  const css = compileThemeCss({
    theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassEnabled: true, glassBlur: 22 },
  });

  // Active terminal gets clean GPU-isolated backing without backdrop-filter blur repaints
  assert.equal(css.includes('[data-side-panel-body="true"][data-ag-atelier-has-terminal="1"]'), true);
  assert.equal(css.includes('[data-testid="terminal-tab-surface"]'), true);
  assert.equal(css.includes('isolation: isolate;'), true);
  assert.equal(css.includes('.xterm .xterm-helper-textarea'), true);

  // Generic side-panel textarea rules MUST exclude .xterm-helper-textarea
  assert.equal(css.includes('textarea:not(.xterm-helper-textarea)'), true);

  // Universal side-panel wildcard scrollbar rule and expensive global/side-panel :has() rules must be eliminated
  assert.equal(css.includes('[data-side-panel-body="true"] *'), false);
  assert.equal(css.includes(':has([data-browser-hole="true"])'), false);
  assert.equal(css.includes('div:has(> div > button[aria-label="Good response"])'), false);
  assert.equal(css.includes('div:has(> [data-testid="toggle-aux-sidebar"])'), false);
  assert.equal(css.includes('.surface-composer:has('), false);

  // Non-terminal side panel views still preserve frosted glass
  assert.equal(
    css.includes(
      '[data-side-panel-body="true"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]):not([data-ag-atelier-side-hole="1"]):not([data-ag-atelier-has-terminal="1"])'
    ),
    true
  );
});

test('in-app runtime tags active Side Panel terminal without stealing focus and excludes .xterm DOM churn from observer rescans', () => {
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win } = env;

  const sideBody = doc.createElement('div');
  sideBody.setAttribute('data-side-panel-body', 'true');
  const termSurface = doc.createElement('div');
  termSurface.setAttribute('data-testid', 'terminal-tab-surface');
  const xterm = doc.createElement('div');
  xterm.className = 'terminal xterm xterm-dom-renderer-owner-1';
  const rows = doc.createElement('div');
  rows.className = 'xterm-rows';
  const helper = doc.createElement('textarea');
  helper.className = 'xterm-helper-textarea';
  xterm.appendChild(rows);
  xterm.appendChild(helper);
  termSurface.appendChild(xterm);
  sideBody.appendChild(termSurface);
  doc.body.appendChild(sideBody);

  // Track focus stability
  doc.activeElement = helper;
  let focusSteals = 0;
  helper.blur = () => {
    focusSteals += 1;
  };

  const payload = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      wallpaper: { enabled: true, activeId: 'wp-1' },
      composer: { showContextMeter: false, showModelLogos: false },
      ui: { language: 'en', showQuickLauncher: false },
    },
    compiledCss: compileThemeCss({ theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' } }),
    vault: [{ id: 'wp-1', kind: 'scene-image', mediaRel: 'bg.png', sizeBytes: 100 }],
    studioUrl: 'http://127.0.0.1:19420',
  };

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate(payload);

  // Terminal presence detected cleanly on side panel body
  assert.equal(sideBody.getAttribute('data-ag-atelier-has-terminal'), '1');
  assert.equal(doc.activeElement, helper);
  assert.equal(focusSteals, 0);
  assert.equal(helper.parentNode, xterm);

  // Instrument querySelectorAll to prove xterm row churn schedules ZERO observer rescans
  let qsaCallsDuringChurn = 0;
  const origQsa = doc.querySelectorAll;
  doc.querySelectorAll = (sel) => {
    qsaCallsDuringChurn += 1;
    return origQsa.call(doc, sel);
  };

  for (let i = 0; i < 40; i++) {
    const row = doc.createElement('div');
    const span = doc.createElement('span');
    span.textContent = `output line ${i}`;
    row.appendChild(span);
    rows.appendChild(row);
  }
  doc.querySelectorAll = origQsa;
  assert.equal(qsaCallsDuringChurn, 0, 'mutations inside .xterm must trigger zero document querySelectorAll rescans');
  assert.equal(doc.activeElement, helper);

  // Removing terminal surface clears data-ag-atelier-has-terminal so frosted glass resumes on non-terminal tabs
  termSurface.remove();
  assert.equal(sideBody.getAttribute('data-ag-atelier-has-terminal'), null);

  win.__AG_ATELIER__.destroy();
});

test('Quick Panel renders crisp white Settings Gear SVG (no rainbow FAB ring), uses consistent fixed height across tabs, and launches via POST /api/studio/open with fallback', async () => {
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win } = env;

  const fetchCalls = [];
  const openCalls = [];
  let fetchMode = 'ok';
  win.fetch = async (url, init) => {
    fetchCalls.push({ url, method: init?.method || 'GET' });
    if (fetchMode === 'throw') throw new Error('network error');
    if (fetchMode === 'fail') return { ok: false, status: 500 };
    if (fetchMode === 'non-interactive') {
      return { ok: true, status: 200, json: async () => ({ ok: false, code: 'NON_INTERACTIVE_DESKTOP' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, mode: 'native-webview2' }) };
  };
  win.open = (...args) => openCalls.push(args);

  const payload = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassBlur: 22, customCssEnabled: false },
      wallpaper: { enabled: false, activeId: '', opacity: 0.72, blur: 0, dim: 0.3, ecoMode: true },
      composer: { showContextMeter: true, showModelLogos: true },
      ui: { language: 'en', showQuickLauncher: true },
    },
    compiledCss: compileThemeCss({ theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' } }),
    vault: [],
    studioUrl: 'http://127.0.0.1:19420',
  };

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate(payload);

  const host = doc.getElementById('ag-atelier-panel-host');
  assert.ok(host && host.shadowRoot, 'Quick Panel Shadow DOM must mount');

  // Verify consistent fixed Quick Panel height, white gear / quiet hairline border (zero rainbow ring), & hidden Eco pause
  const shadowStyle = host.shadowRoot.querySelectorAll('style')[0];
  assert.ok(shadowStyle);
  const css = shadowStyle.textContent;
  assert.equal(css.includes('height: min(444px, calc(100vh - 96px));'), true);
  assert.equal(css.includes('flex: 1 1 auto;'), true);
  assert.equal(css.includes('width: 304px;'), true);
  assert.equal(css.includes('height: 372px'), false, 'cramped fixed height: 372px must be removed');
  assert.equal(css.includes('conic-gradient'), false, 'rainbow conic-gradient FAB ring must be removed');
  assert.equal(css.includes('m3-fab-orbit'), false);
  assert.equal(css.includes(':host([data-ag-atelier-hidden="1"])'), true);
  assert.equal(css.includes('animation-play-state: paused !important;'), true);
  assert.equal(css.includes('tabular-nums'), true);
  assert.equal(css.includes('prefers-reduced-motion: reduce'), true);

  // Verify FAB (.launcher) renders crisp white Settings Gear SVG (NOT Gemini sparkle, NOT 4-color gradient)
  const launcher = host.shadowRoot.querySelector('.launcher');
  assert.ok(launcher);
  const fabSvg = launcher.querySelector('svg[data-icon="settings-gear"]');
  assert.ok(fabSvg, 'FAB must render settings-gear SVG');
  assert.equal(fabSvg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(fabSvg.querySelectorAll('stop').length, 0, 'gear must be clean white without rainbow gradient stops');
  assert.equal(fabSvg.querySelectorAll('animateTransform').length, 0);
  const fabPathEl = fabSvg.querySelector('path');
  assert.equal(fabPathEl?.getAttribute('fill'), 'currentColor');
  assert.equal((fabPathEl?.getAttribute('d') || '').includes('M12 2L14.6'), false, 'FAB must not render Gemini star path');

  // Open Quick Panel drawer and check header prismatic A logo + white Enhanced title + footer button
  launcher.dispatch('click');
  assert.equal(launcher.getAttribute('aria-expanded'), 'true');
  const headBrand = host.shadowRoot.querySelector('.head-brand');
  assert.ok(headBrand);
  const headSvg = headBrand.querySelector('svg[data-icon="prismatic-a"]');
  assert.ok(headSvg, 'Quick Panel header must render 4-color prismatic A logo SVG');
  assert.equal(headSvg.querySelectorAll('stop').length, 4);
  assert.equal(headBrand.querySelector('.head-title')?.textContent, 'Enhanced');

  // Verify Quick Panel compact 6-language dropdown menu (VI, EN, ZH, ES, FR, HI) syncs to /api/config
  const langPill = host.shadowRoot.querySelector('.lang-pill');
  assert.ok(langPill, 'Quick Panel must render compact language dropdown pill');
  assert.equal(langPill.querySelector('.lang-pill-code')?.textContent, 'EN');
  langPill.dispatch('click');
  const langWrap = host.shadowRoot.querySelector('.lang-wrap');
  assert.equal(langWrap?.classList.contains('open'), true, 'Clicking language pill must open compact language menu');
  const langOptions = host.shadowRoot.querySelectorAll('.lang-item');
  assert.equal(langOptions.length, 6);
  const langCodes = Array.from(langOptions).map((n) => n.getAttribute('data-lang-code'));
  assert.deepEqual(langCodes, ['vi', 'en', 'zh', 'es', 'fr', 'hi']);
  const zhOpt = host.shadowRoot.querySelector('.lang-item[data-lang-code="zh"]');
  assert.equal(zhOpt?.querySelector('.lang-abbr')?.textContent, 'ZH');
  assert.equal(zhOpt?.querySelector('.lang-name')?.textContent, '中文');
  zhOpt.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(
    fetchCalls.some((c) => c.url === 'http://127.0.0.1:19420/api/config' && c.method === 'PUT'),
    true,
    'Selecting a language in Quick Panel must PUT /api/config so Desktop Studio syncs immediately'
  );

  // Verify footer studio button displays "Open Setting ↗" and calls POST /api/studio/open without window.open when ok
  const studioBtn = host.shadowRoot.querySelector('.studio-btn');
  assert.ok(studioBtn);
  assert.equal(studioBtn.textContent, 'Open Setting ↗');
  const callsBeforeStudio = fetchCalls.length;
  studioBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCalls.length, callsBeforeStudio + 1);
  assert.deepEqual(fetchCalls[callsBeforeStudio], { url: 'http://127.0.0.1:19420/api/studio/open', method: 'POST' });
  assert.equal(openCalls.length, 0, 'must not call window.open when POST /api/studio/open succeeds');
  assert.equal(studioBtn.getAttribute('data-launch-state'), 'opened');

  // Verify fallback to window.open when POST /api/studio/open returns ok:false (e.g. NON_INTERACTIVE_DESKTOP)
  fetchMode = 'non-interactive';
  studioBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCalls.length, callsBeforeStudio + 2);
  assert.equal(openCalls.length, 1);
  assert.deepEqual(openCalls[0], ['http://127.0.0.1:19420', '_blank', 'noopener']);

  // Verify fallback to window.open when POST /api/studio/open fails with HTTP 500
  fetchMode = 'fail';
  studioBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCalls.length, callsBeforeStudio + 3);
  assert.equal(openCalls.length, 2);

  // Verify fallback when fetch throws
  fetchMode = 'throw';
  studioBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(openCalls.length, 3);

  // Verify Model Selector Gemini brand icon STILL uses Gemini sparkle (not replaced by gear)
  try {
    const triggerBtn = doc.createElement('button');
    triggerBtn.setAttribute('data-testid', 'model-selector-trigger');
    const spanLabel = doc.createElement('span');
    spanLabel.textContent = 'Gemini 4 Neon';
    triggerBtn.appendChild(spanLabel);
    doc.body.appendChild(triggerBtn);
    win.__AG_ATELIER__.applyUpdate(payload);
    const modelLogoSvg = triggerBtn.querySelector('.ag-atelier-model-logo')?.querySelector('svg');
    assert.ok(modelLogoSvg, 'Model Selector Gemini logo must remain present');
    assert.equal(modelLogoSvg.getAttribute('data-icon'), null, 'Model Selector Gemini icon must not become settings-gear');
  } finally {
    win.__AG_ATELIER__?.destroy();
  }
});

test('in-app runtime visually collapses native View Usage row via attributes while keeping it attached in DOM for stealth quota sync', () => {
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win } = env;

  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const panel = doc.createElement('div');
  panel.setAttribute('data-testid', 'model-selector-panel');
  const footerWrap = doc.createElement('div');
  footerWrap.className = 'flex flex-col gap-0.5';
  const viewUsage = doc.createElement('div');
  viewUsage.setAttribute('role', 'menuitem');
  viewUsage.setAttribute('aria-haspopup', 'menu');
  viewUsage.setAttribute('data-testid', 'model-selector-view-usage');
  viewUsage.textContent = 'View Usage';
  footerWrap.appendChild(viewUsage);
  panel.appendChild(footerWrap);
  menu.appendChild(panel);
  doc.body.appendChild(menu);

  const compiledCss = compileThemeCss({ theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' } });
  const viewUsageRuleIdx = compiledCss.indexOf('[data-testid="model-selector-view-usage"]');
  assert.ok(viewUsageRuleIdx > 0);
  const viewUsageBlock = compiledCss.slice(viewUsageRuleIdx, viewUsageRuleIdx + 420);
  assert.equal(viewUsageBlock.includes('height: 0 !important;'), true);
  assert.equal(viewUsageBlock.includes('pointer-events: none !important;'), true);
  assert.equal(viewUsageBlock.includes('display: none'), false, 'must NOT display:none View Usage so stealth quota sync still works');

  const payload = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      wallpaper: { enabled: false, activeId: '' },
      composer: { showContextMeter: false, showModelLogos: true },
      ui: { language: 'en', showQuickLauncher: false },
    },
    compiledCss,
    vault: [],
    studioUrl: 'http://127.0.0.1:19420',
  };

  try {
    vm.runInNewContext(RUNTIME_SRC, win);
    win.__AG_ATELIER__.applyUpdate(payload);

    // Inline quota bar inserted before View Usage, and View Usage stays in DOM tagged for 0px collapse
    assert.ok(panel.querySelector('#ag-atelier-model-quota-bar'));
    assert.equal(viewUsage.parentNode, footerWrap, 'View Usage must stay attached in DOM for stealthSyncRealQuota');
    assert.equal(viewUsage.getAttribute('data-ag-atelier-hidden-usage-row'), '1');
    assert.equal(footerWrap.getAttribute('data-ag-atelier-usage-footer'), '1');
  } finally {
    win.__AG_ATELIER__?.destroy();
  }

  assert.equal(viewUsage.getAttribute('data-ag-atelier-hidden-usage-row'), null);
  assert.equal(footerWrap.getAttribute('data-ag-atelier-usage-footer'), null);
});

test('Eco mode default, hidden-document GPU pause, strict video VRAM teardown, frosted tooltips, sidebar polish, white Context Ring, red Turbo, and max-effort-only gradient', async () => {
  // 1. Schema default & normalization for wallpaper.ecoMode
  assert.equal(DEFAULT_CONFIG.wallpaper.ecoMode, true);
  assert.equal(validateConfig({}).wallpaper.ecoMode, true);
  assert.equal(validateConfig({ wallpaper: { ecoMode: false } }).wallpaper.ecoMode, false);

  // 2. Compiled CSS assertions for #94 (hidden GPU pause), #96 (frosted tooltips), #103 (sidebar, 4-dot spinner, white ring, red Turbo, max-effort gradient)
  const css = compileThemeCss({ theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassEnabled: true, glassBlur: 22 } });
  assert.equal(css.includes('html[data-ag-atelier-hidden="1"]'), true);
  assert.equal(css.includes('animation-play-state: paused !important;'), true);
  assert.equal(css.includes('[role="tooltip"]'), true);
  assert.equal(css.includes('.compact-tooltip'), true);
  assert.equal(css.includes('[data-slot="tooltip-content"]'), true);
  assert.equal(css.includes('[data-slot="hover-card-content"]'), true);
  assert.equal(css.includes('[data-hover-card-popup]'), true);
  assert.equal(css.includes('[data-base-ui-portal] [data-open][data-side]'), true);
  assert.equal(css.includes('.agy-dialog'), true);
  assert.equal(css.includes('[role="alertdialog"]'), true);
  assert.equal(css.includes('[data-testid="overview-panel"]){--foreground: #FFFFFF !important;'), true);
  assert.equal(css.includes(':is(.agy-row-actions, .agy-row-shortcut-badge)::before{display: none !important;content: none !important;'), true);
  assert.equal(css.includes(':is(.agy-sidebar-row, [data-testid="conversation-row-history"]):is(:hover, :focus-within) > div:first-of-type'), true);
  assert.equal(css.includes('[data-testid="sidecars-view"]'), true);
  assert.equal(css.includes('[data-main-content-body] > div > .bg-background'), true);
  assert.equal(css.includes('[data-testid="customization-card"]'), true);
  assert.equal(css.includes('[data-testid="sidebar-navigation-items"]'), true);
  assert.equal(css.includes('[data-testid="automations-button"]'), true);
  assert.equal(css.includes('[href="/customizations"]'), true);
  assert.equal(css.includes('[data-testid="conversation-row-sidebar"][data-selected="true"]'), true);
  assert.equal(css.includes('.bg-sidebar:not([data-testid="project-header"])'), true);
  assert.equal(css.includes('[data-testid="new-conversation-button"]'), true);
  assert.equal(css.includes('[data-testid="project-header"]'), true);
  // Seamless single-layer sidebar: conversation-list-sidebar is transparent (no stacked blur seam above Projects)
  assert.equal(css.includes('html[data-ag-atelier="on"] [data-testid="conversation-list-sidebar"],html[data-ag-atelier="on"] [data-testid="conversation-list-sidebar"] > div'), true);
  // Frameless, non-bold project-header & frameless selected row + flush Automations/Customizations (zero gap & transparent sticky header)
  assert.equal(css.includes('[data-testid="project-header"]{background: transparent !important;border: 0 !important;box-shadow: none !important;color: #FFFFFF !important;font-weight: 400 !important;'), true);
  assert.equal(css.includes('[data-main-content-body]{--card-gap: 0px !important;--card-gap-right: 0px !important;margin: 0 !important;border-radius: 0 !important;'), true);
  assert.equal(css.includes(':is(.sticky.bg-background, .bg-background){background: transparent !important;border-bottom: 0 !important;box-shadow: none !important;backdrop-filter: none !important;'), true);
  assert.equal(css.includes('[data-testid="conversation-row-sidebar"][data-selected="true"]{background: rgba(255, 255, 255, 0.08) !important;border: 0 !important;box-shadow: none !important;'), true);
  assert.equal(css.includes('[data-testid="status-loading-spinner"] [data-agent-state-dot]'), true);
  assert.equal(css.includes('@keyframes ag-atelier-dot-cycle'), true);
  assert.equal(css.includes('stroke: rgba(255, 255, 255, 0.95);'), true);
  assert.equal(css.includes('color: #FF4D4F !important;'), true);
  assert.equal(css.includes('[data-ag-atelier-max-effort="1"]'), true);
  assert.equal(css.includes('100%{background-position: 200% 50%;}'), true);
  assert.equal(css.includes('background-size: 200% 100% !important;'), true);
  // Zero new global :has() selectors introduced
  const hasCount = (css.match(/:has\(/g) || []).length;
  assert.equal(hasCount <= 1, true, `Expected <= 1 scoped :has() rule, got ${hasCount}`);

  // 3. Runtime lifecycle: hidden GPU pause + video preload="metadata" + VRAM teardown + white Context Ring + red Turbo + max-effort trigger/slider
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win, html } = env;

  const docListeners = new Map();
  const origAddDoc = doc.addEventListener;
  doc.addEventListener = (type, fn, opts) => {
    if (!docListeners.has(type)) docListeners.set(type, []);
    docListeners.get(type).push(fn);
    return origAddDoc.call(doc, type, fn, opts);
  };
  const revokedUrls = [];
  win.URL = {
    createObjectURL: () => 'blob:mock-video-1',
    revokeObjectURL: (u) => revokedUrls.push(u),
  };

  // Mount composer footer with Turbo trigger + Model Selector trigger (Extra High vs Medium)
  const footer = doc.createElement('div');
  footer.setAttribute('data-testid', 'composer-footer');
  const modelTrig = doc.createElement('button');
  modelTrig.setAttribute('data-testid', 'model-selector-trigger');
  const outerLabel = doc.createElement('span');
  outerLabel.className = 'min-w-0';
  const trigModelNode = doc.createTextNode('Gemini 4 Neon');
  outerLabel.appendChild(trigModelNode);
  const effortSpan = doc.createElement('span');
  effortSpan.className = 'opacity-70';
  effortSpan.textContent = ' Extra High';
  outerLabel.appendChild(effortSpan);
  modelTrig.appendChild(outerLabel);
  footer.appendChild(modelTrig);

  const turboBtn = doc.createElement('button');
  turboBtn.setAttribute('data-testid', 'permissions-selector-trigger');
  const turboSvg = doc.createElement('svg');
  turboBtn.appendChild(turboSvg);
  const turboLabel = doc.createElement('span');
  turboLabel.textContent = 'Turbo';
  turboBtn.appendChild(turboLabel);
  footer.appendChild(turboBtn);
  doc.body.appendChild(footer);

  // Also mount a model selector menu with effort slider to verify max-only active gradient
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const panel = doc.createElement('div');
  panel.setAttribute('data-testid', 'model-selector-panel');
  const rowItem = doc.createElement('div');
  rowItem.setAttribute('role', 'menuitem');
  const effGrp = doc.createElement('span');
  effGrp.setAttribute('data-testid', 'model-selector-effort-group');
  effGrp.setAttribute('data-model-base', 'Gemini 4 Neon');
  effGrp.textContent = 'Gemini 4 Neon';
  const rowEffSpan = doc.createElement('span');
  rowEffSpan.textContent = 'Medium';
  const checkSpan = doc.createElement('span');
  checkSpan.className = 'ml-auto';
  rowItem.appendChild(effGrp);
  rowItem.appendChild(rowEffSpan);
  rowItem.appendChild(checkSpan);
  panel.appendChild(rowItem);
  menu.appendChild(panel);
  doc.body.appendChild(menu);

  const payload = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      wallpaper: { enabled: true, activeId: 'wp-vid', opacity: 0.72, blur: 0, dim: 0.16, fit: 'cover', ecoMode: true },
      composer: { showContextMeter: true, showModelLogos: true },
      ui: { language: 'en', showQuickLauncher: true },
    },
    compiledCss: css,
    vault: [{ id: 'wp-vid', kind: 'video', mediaRel: 'loop.mp4', sizeBytes: 5000 }],
    studioUrl: 'http://127.0.0.1:19420',
  };

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate(payload);

  // Video element attributes & metadata preload
  const video = doc.querySelector('video');
  assert.ok(video);
  assert.equal(video.preload, 'metadata');
  assert.equal(video.disablePictureInPicture, true);
  assert.equal(video.disableRemotePlayback, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.muted, true);

  let loadCalls = 0;
  let pauseCalls = 0;
  const origLoad = video.load.bind(video);
  const origPause = video.pause.bind(video);
  video.load = () => { loadCalls++; return origLoad(); };
  video.pause = () => { pauseCalls++; return origPause(); };
  video.play();
  assert.equal(video.paused, false);

  // Visibility hidden -> stamps data-ag-atelier-hidden="1" on <html> & Quick Panel host AND pauses video!
  doc.hidden = true;
  for (const fn of docListeners.get('visibilitychange') || []) fn();
  assert.equal(html.getAttribute('data-ag-atelier-hidden'), '1');
  assert.equal(html.dataset.agAtelierHidden, '1');
  assert.equal(doc.getElementById('ag-atelier-panel-host').getAttribute('data-ag-atelier-hidden'), '1');
  assert.equal(video.paused, true);

  // Visible again -> clears hidden attr and resumes video seamlessly
  doc.hidden = false;
  for (const fn of docListeners.get('visibilitychange') || []) fn();
  assert.equal(html.getAttribute('data-ag-atelier-hidden'), null);
  assert.equal(video.paused, false);

  // White Context Ring (zero 4-color gradient defs) & red Turbo (zero rainbow gradient defs)
  const ctxMeter = doc.getElementById('ag-atelier-context-meter');
  assert.ok(ctxMeter);
  assert.equal(ctxMeter.querySelectorAll('linearGradient').length, 0);
  assert.equal(ctxMeter.querySelector('.ag-atelier-ctx-arc')?.getAttribute('stroke'), 'rgba(255, 255, 255, 0.95)');
  assert.equal(turboBtn.getAttribute('data-ag-atelier-turbo'), '1');
  assert.equal(turboSvg.querySelectorAll('linearGradient').length, 0);

  // Collapsed trigger max-effort highlighting: Extra High IS max for Gemini 4 Neon -> tagged!
  assert.equal(effortSpan.getAttribute('data-ag-atelier-max-effort'), '1');

  // Inside slider: Medium is NOT max -> active button has .active WITHOUT data-ag-atelier-max-effort
  const medBtn = panel.querySelector('.ag-atelier-effort-label-btn[data-effort-level="Medium"]');
  const maxBtn = panel.querySelector('.ag-atelier-effort-label-btn[data-effort-level="Extra High"]');
  assert.ok(medBtn && maxBtn);
  assert.equal(medBtn.classList.contains('active'), true);
  assert.equal(medBtn.getAttribute('data-ag-atelier-max-effort'), null);
  assert.equal(rowEffSpan.getAttribute('data-ag-atelier-max-effort'), null);

  // Switching trigger effort to Medium removes max-effort tag cleanly
  effortSpan.textContent = ' Medium';
  win.__AG_ATELIER__.applyUpdate(payload);
  assert.equal(effortSpan.getAttribute('data-ag-atelier-max-effort'), null);

  // Disabling wallpaper invokes strict VRAM teardown (pause + removeAttribute('src') + load + blob revoke + remove)
  video.src = 'blob:mock-video-1';
  video.setAttribute('src', 'blob:mock-video-1');
  win.__AG_ATELIER__.applyUpdate({
    ...payload,
    config: { ...payload.config, wallpaper: { ...payload.config.wallpaper, enabled: false } },
  });
  assert.equal(pauseCalls > 0, true);
  assert.equal(loadCalls > 0, true);
  assert.equal(video.getAttribute('src'), null);
  assert.equal(revokedUrls.includes('blob:mock-video-1'), true);
  assert.equal(doc.querySelector('video'), null);

  win.__AG_ATELIER__.destroy();
});

test('built-in browser pane preserves frosted chrome, single-layer omnibox, disjoint path(evenodd) cutout, and Studio self-injection guard', () => {
  const cfg = validateConfig(DEFAULT_CONFIG);
  const css = compileThemeCss(cfg, '');

  // Single-layer omnibox URL input: never override Tailwind .text-transparent or .bg-transparent
  assert.equal(css.includes(':not(.text-transparent)'), true);
  assert.equal(css.includes('input[type="text"]:not(.bg-transparent)'), true);
  assert.equal(css.includes('input[type="search"]:not(.bg-transparent)'), true);

  // Seamless frosted dark glass on both Side Panel tab strip & Browser navigation bar when browser hole is active
  assert.equal(css.includes(':not([data-testid="builtin-browser-pane"])'), true);
  assert.equal(css.includes(':not([data-side-panel-strip="true"]):not([data-ag-atelier-side-strip="1"])'), true);
  assert.equal(css.includes('[data-testid="builtin-browser-pane"] > :not([data-has-browser-hole="true"]):not([data-browser-hole="true"])'), true);

  // Body stays transparent under browser hole so WebContentsView shows cleanly without black bleed
  assert.equal(/body:is\(\[data-has-browser-hole="true"\],\s*\[data-has-drawer-browser-hole="true"\]\)\{\s*background-color:\s*transparent !important/.test(css), true);

  // Top title menu bar matches Windows native titleBarOverlay dark color (#111114) seamlessly
  assert.equal(css.includes('.agy-shell > .shrink-0.flex.bg-sidebar{background: #111114 !important'), true);

  // Compiled CSS stays comfortably under the 64 KiB Chromium boot cache limit
  assert.equal(Buffer.byteLength(css, 'utf8') < 64000, true);

  // Disjoint path(evenodd, ...) cutout eliminates the 1px Skia polygon bridge seam
  assert.equal(RUNTIME_SRC.includes('`path(evenodd,'), true);
  assert.equal(RUNTIME_SRC.includes('`polygon(evenodd,'), false);
  assert.equal(RUNTIME_SRC.includes('[data-side-panel-body="true"] .browser-hole-ancestor'), true);

  // Self-injection guard: in-app-runtime bails out immediately when evaluated inside Config Studio
  const studioCtx = {
    document: {
      title: 'Antigravity Enhanced — Config Studio',
      getElementById: (id) => (id === 'atelier-app' ? { id: 'atelier-app' } : null),
    },
    window: null,
  };
  studioCtx.window = studioCtx;
  vm.runInNewContext(RUNTIME_SRC, studioCtx);
  assert.equal(studioCtx.__AG_ATELIER__, undefined);
});

test('Google Sans default typography, Side Panel browser-hole smooth animation, sticky header progressive fade, and Swarm reload anti-flash', async () => {
  const css = compileThemeCss({
    theme: { enabled: true, preset: 'midnight-glass', mode: 'auto', glassEnabled: true, glassBlur: 22 },
  });
  const swarmCss = compileSwarmCss({
    theme: { enabled: true, preset: 'midnight-glass', mode: 'auto', glassEnabled: true, glassBlur: 22 },
  });

  // 1. Compiled CSS strictly under 64,000-byte boot cache limit
  assert.equal(Buffer.byteLength(css, 'utf8') < 64000, true, `CSS too large: ${Buffer.byteLength(css, 'utf8')} bytes`);

  // 2. Google Fonts defaults in compiled theme CSS, Swarm CSS, and Quick Panel Shadow DOM
  assert.equal(css.includes('--font-sans: "Google Sans", "Google Sans Text", "Google Sans Flex", system-ui, sans-serif;'), true);
  assert.equal(css.includes('--font-mono: "Google Sans Code", ui-monospace, monospace;'), true);
  assert.equal(css.includes('html[data-ag-atelier="on"] body[data-agy-font]'), true);
  assert.equal(swarmCss.includes('"Google Sans"'), true);
  assert.equal(swarmCss.includes('"Google Sans Code"'), true);

  // 3. Side Panel smooth animation + browser-hole transition override + per-frame backdrop-filter suspension + zero duplicate blur on browser flex-1
  assert.equal(css.includes('[data-testid="builtin-browser-pane"] > .flex-1'), true);
  assert.equal(css.includes('[data-ag-atelier-aux-anim="closing"]'), true);
  assert.equal(css.includes('[data-ag-atelier-aux-anim="opening"]'), true);
  assert.equal(css.includes('[data-ag-atelier-aux-anim="opening"] [data-testid="builtin-browser-placeholder"]'), true);
  assert.equal(css.includes(':not([data-ag-atelier-sash-drag="1"])'), true);
  assert.equal(css.includes(':is([data-split-transition], [data-ag-atelier-aux-anim])'), true);

  // 4. Progressive frosted fade-out on Customizations / Automations sticky headers (dark & light)
  assert.equal(css.includes('.sticky.top-0'), true);
  assert.equal(css.includes('inset: 0 0 -28px 0;'), true);
  assert.equal(css.includes('mask-image: linear-gradient(to bottom, #000 0%, #000 68%, transparent 100%);'), true);

  // 5. Swarm reload anti-flash selectors
  assert.equal(css.includes('[data-testid="sidecar-iframe-slot"][data-sidecar-id="swarm/swarm_board"]'), true);
  assert.equal(swarmCss.includes('#loading,\n.loading,\n#board,\n.board,'), true);

  // 6. Runtime Quick Panel font + aux-panel open/close animation lifecycle + sash drag exclusion + destroy cleanup
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win } = env;
  const winListeners = new Map();
  win.addEventListener = (type, fn, capture) => {
    const key = `${type}:${Boolean(capture)}`;
    if (!winListeners.has(key)) winListeners.set(key, []);
    winListeners.get(key).push(fn);
  };
  win.removeEventListener = (type, fn, capture) => {
    const key = `${type}:${Boolean(capture)}`;
    if (winListeners.has(key)) winListeners.set(key, winListeners.get(key).filter((f) => f !== fn));
  };

  const sheet = doc.createElement('div');
  sheet.className = 'agy-sheet';
  sheet.setAttribute('data-side-panel-docked', 'true');
  const split = doc.createElement('div');
  split.setAttribute('data-testid', 'aux-pane-split');
  split.setAttribute('data-split-root', 'true');
  const pane0 = doc.createElement('div');
  const sash = doc.createElement('div');
  sash.setAttribute('data-split-sash', 'true');
  const sashHandle = doc.createElement('div');
  sashHandle.setAttribute('data-sash-handle', 'true');
  sash.appendChild(sashHandle);
  const pane2 = doc.createElement('div');
  pane2.style.width = '532px';
  const ph = doc.createElement('div');
  ph.setAttribute('data-testid', 'builtin-browser-placeholder');
  pane2.appendChild(ph);
  split.appendChild(pane0);
  split.appendChild(sash);
  split.appendChild(pane2);
  sheet.appendChild(split);
  const toggleBtn = doc.createElement('button');
  toggleBtn.setAttribute('data-testid', 'toggle-aux-sidebar');
  doc.body.appendChild(toggleBtn);
  doc.body.appendChild(sheet);

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate({
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      wallpaper: { enabled: false, activeId: '' },
      composer: { showContextMeter: false, showModelLogos: false },
      ui: { language: 'en', showQuickLauncher: true },
    },
    compiledCss: css,
    vault: [],
    studioUrl: 'http://127.0.0.1:19420',
  });

  // Quick Panel Shadow DOM uses Google Sans primary + Google Sans Code monospace token
  const qpStyle = doc.getElementById('ag-atelier-panel-host')?.shadowRoot?.querySelector('style')?.textContent || '';
  assert.equal(qpStyle.includes("font-family: 'Google Sans', 'Google Sans Text', 'Google Sans Flex', system-ui, sans-serif;"), true);
  assert.equal(qpStyle.includes("'Google Sans Code'"), true);

  // Clicking toggle while docked starts closing animation, transitionend clears it cleanly
  for (const fn of winListeners.get('click:true') || []) fn({ target: toggleBtn });
  assert.equal(split.getAttribute('data-ag-atelier-aux-anim'), 'closing');
  pane2.dispatch('transitionend', { target: pane2, propertyName: 'width' });
  assert.equal(split.getAttribute('data-ag-atelier-aux-anim'), null);

  // Clicking toggle while closed starts opening animation and nudges placeholder on finish
  sheet.removeAttribute('data-side-panel-docked');
  pane2.style.width = '0px';
  pane2.style.visibility = 'hidden';
  for (const fn of winListeners.get('click:true') || []) fn({ target: toggleBtn });
  assert.equal(split.getAttribute('data-ag-atelier-aux-anim'), 'opening');
  pane2.dispatch('transitionend', { target: pane2, propertyName: 'width' });
  assert.equal(split.getAttribute('data-ag-atelier-aux-anim'), null);

  // Sash drag sets & clears data-ag-atelier-sash-drag so manual resizing stays instant
  for (const fn of winListeners.get('pointerdown:true') || []) fn({ target: sashHandle });
  assert.equal(split.getAttribute('data-ag-atelier-sash-drag'), '1');
  for (const fn of winListeners.get('pointerup:true') || []) fn({});
  assert.equal(split.getAttribute('data-ag-atelier-sash-drag'), null);

  // destroy() clears any active aux animation & sash drag markers
  for (const fn of winListeners.get('click:true') || []) fn({ target: toggleBtn });
  assert.equal(split.getAttribute('data-ag-atelier-aux-anim'), 'opening');
  win.__AG_ATELIER__.destroy();
  assert.equal(split.getAttribute('data-ag-atelier-aux-anim'), null);
  assert.equal(split.getAttribute('data-ag-atelier-sash-drag'), null);
});

test('Quick Panel renders scrollable 16-preset grid and wallpaper root/cutout offsets cleanly below the 30px top menu bar', async () => {
  const env = createMockBrowserEnv({ withHead: true, withBody: true });
  const { doc, win, html } = env;

  const putBodies = [];
  win.fetch = async (url, init) => {
    if (init?.method === 'PUT' && init?.body) {
      putBodies.push(JSON.parse(init.body));
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  // Mount top 30px solid black menu bar (.agy-shell > .shrink-0.flex.bg-sidebar) + browser hole below it
  const shell = doc.createElement('div');
  shell.className = 'agy-shell';
  const topBar = doc.createElement('div');
  topBar.className = 'shrink-0 flex bg-sidebar';
  topBar._rect = { left: 0, top: 0, right: 1440, bottom: 30, width: 1440, height: 30 };
  shell.appendChild(topBar);

  const hole = doc.createElement('div');
  hole.setAttribute('data-browser-hole', 'true');
  hole._rect = { left: 900, top: 68, right: 1430, bottom: 860, width: 530, height: 792 };
  shell.appendChild(hole);
  doc.body.appendChild(shell);
  doc.body.setAttribute('data-has-browser-hole', 'true');

  const compiledCss = compileThemeCss({
    theme: { enabled: true, preset: 'sakura', mode: 'dark' },
    wallpaper: { enabled: true, activeId: 'wp-top-1' },
  });
  assert.equal(compiledCss.includes('top: var(--atelier-wp-top, 0px);'), true);
  assert.equal(Buffer.byteLength(compiledCss, 'utf8') < 64000, true);

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate({
    config: {
      theme: { enabled: true, preset: 'sakura', mode: 'dark', glassBlur: 20, customCssEnabled: false },
      wallpaper: { enabled: true, activeId: 'wp-top-1', opacity: 0.72, blur: 0, dim: 0.16, fit: 'cover' },
      composer: { showContextMeter: false, showModelLogos: false },
      ui: { language: 'en', showQuickLauncher: true },
    },
    compiledCss,
    vault: [{ id: 'wp-top-1', kind: 'scene-image', mediaRel: 'bg.png', sizeBytes: 1024 }],
    studioUrl: 'http://127.0.0.1:19420',
  });

  // 1. Wallpaper root & html receive --atelier-wp-top: 30px and clip-path offsets cutout Y by -30px
  const wpRoot = doc.getElementById('ag-atelier-wallpaper-root');
  assert.ok(wpRoot);
  assert.equal(html.style.getPropertyValue('--atelier-wp-top'), '30px');
  assert.equal(wpRoot.style.getPropertyValue('--atelier-wp-top'), '30px');
  assert.equal(
    wpRoot.style.clipPath,
    'path(evenodd, "M 0 0 H 1440 V 870 H 0 Z M 900 38 H 1430 V 830 H 900 Z")',
    'Browser hole cutout must offset y coordinates by -wpTop and use outerH = vh - wpTop'
  );

  // 2. Quick Panel Shadow DOM renders all 16 preset chips inside a smoothly scrollable preset grid
  const host = doc.getElementById('ag-atelier-panel-host');
  assert.ok(host?.shadowRoot);
  const shadowCss = host.shadowRoot.querySelector('style')?.textContent || '';
  assert.equal(shadowCss.includes('max-height: 174px; overflow-y: auto; padding-right: 2px;'), true);

  const launcher = host.shadowRoot.querySelector('.launcher');
  launcher.dispatch('click');
  const chips = host.shadowRoot.querySelectorAll('.preset-chip');
  assert.equal(chips.length, 16);

  const chipIds = chips.map((c) => c.getAttribute('data-preset-id'));
  assert.equal(chipIds.includes('sakura'), true);
  assert.equal(chipIds.includes('crimson'), true);
  assert.equal(chipIds.includes('catppuccin-mocha'), true);
  assert.equal(chipIds.includes('sakura-day'), true);

  // Clicking a light preset (sakura-day) activates light mode + lightPreset; clicking a dark preset (crimson) activates dark mode + darkPreset
  const sakuraDayChip = host.shadowRoot.querySelector('.preset-chip[data-preset-id="sakura-day"]');
  const crimsonChip = host.shadowRoot.querySelector('.preset-chip[data-preset-id="crimson"]');
  assert.ok(sakuraDayChip && crimsonChip);
  sakuraDayChip.dispatch('click');
  crimsonChip.dispatch('click');
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(putBodies[0]?.theme, { preset: 'sakura-day', mode: 'light', lightPreset: 'sakura-day' });
  assert.deepEqual(putBodies[1]?.theme, { preset: 'crimson', mode: 'dark', darkPreset: 'crimson' });

  // Applying a forced light preset on a dark host flips data-ag-atelier-host-theme & Quick Panel data-m3-theme to light and syncs accent
  win.__AG_ATELIER__.applyUpdate({
    config: {
      theme: { enabled: true, preset: 'sakura-day', lightPreset: 'sakura-day', mode: 'light', glassBlur: 20, customCssEnabled: false },
      wallpaper: { enabled: true, activeId: 'wp-top-1', opacity: 0.72, blur: 0, dim: 0.16, fit: 'cover' },
      composer: { showContextMeter: false, showModelLogos: false },
      ui: { language: 'en', showQuickLauncher: true },
    },
    compiledCss: compileThemeCss({ theme: { enabled: true, preset: 'sakura-day', mode: 'light' } }),
    vault: [{ id: 'wp-top-1', kind: 'scene-image', mediaRel: 'bg.png', sizeBytes: 1024 }],
    studioUrl: 'http://127.0.0.1:19420',
  });
  assert.equal(html.getAttribute('data-ag-atelier-host-theme'), 'light');
  assert.equal(host.getAttribute('data-m3-theme'), 'light');
  assert.equal(host.style.getPropertyValue('--m3-primary'), '#DB2777');

  // 3. destroy() cleans up --atelier-wp-top cleanly
  win.__AG_ATELIER__.destroy();
  assert.equal(html.style.getPropertyValue('--atelier-wp-top'), '');
});

test('Split View removes opaque pane slabs and corner wedges, closes standalone env pill border, frosts Conversation History & Search, and stays < 64KB across all 16 presets + auto', () => {
  const presets = listPresets();
  for (const preset of presets) {
    for (const mode of [preset.appearance, 'auto']) {
      for (const blur of [0, 12]) {
        const compiled = compileThemeCss({
          theme: { enabled: true, preset: preset.id, mode, glassEnabled: true, glassBlur: 22 },
          wallpaper: { blur },
        });
        const bytes = Buffer.byteLength(compiled, 'utf8');
        assert.equal(bytes < 64000, true, `${preset.id} (${mode}, blur=${blur}) CSS >= 64000 bytes (${bytes})`);
      }
    }
  }

  const css = compileThemeCss({
    theme: { enabled: true, preset: 'sakura', mode: 'auto', glassEnabled: true, glassBlur: 22 },
  });

  // 1. Both normal & browser-hole-clipped wallpaper rules clear [data-tiling-pane], [data-pane-id], drop-scope .bg-background, and [data-splitter-band]
  const normalWpIdx = css.indexOf('html[data-ag-atelier-wallpaper="on"]:not([data-ag-atelier-browser-hole="1"]){');
  assert.ok(normalWpIdx > 0);
  const normalWpBlock = css.slice(normalWpIdx, normalWpIdx + 900);
  assert.equal(normalWpBlock.includes('[data-tiling-pane]'), true);
  assert.equal(normalWpBlock.includes('[data-pane-id]'), true);
  assert.equal(normalWpBlock.includes('[data-tiling-pane] [data-media-drop-scope].bg-background'), true);
  assert.equal(normalWpBlock.includes('[data-testid="tiling-splitter"] > [data-splitter-band]'), true);

  // 2. Pane ::after corner-wedge cleanup + narrow-pane toolbar transparency + splitter hairlines & close-pane button
  assert.equal(css.includes('[data-split-panes] [data-tiling-pane]::after{border-radius: 0 !important;box-shadow: inset 0 0.5px 0 var(--glass-border'), true);
  assert.equal(css.includes('[data-tiling-pane] [data-testid="pane-titlebar-toolbar"]'), true);
  assert.equal(css.includes('[data-testid="tiling-splitter"]'), true);
  assert.equal(css.includes('&[data-axis="horizontal"]::before'), true);
  assert.equal(css.includes('&[data-axis="vertical"]::before'), true);
  assert.equal(css.includes('[data-testid="close-pane-button"]'), true);

  // 3. Standalone env selector pill gets closed 4-sided 14px capsule; docked Home tab keeps 16px top-only border-bottom: 0
  const envIdx = css.indexOf('& [data-ag-atelier-env-bar="1"]{');
  assert.ok(envIdx > 0);
  const envBaseBlock = css.slice(envIdx, css.indexOf('}', envIdx) + 1);
  assert.equal(envBaseBlock.includes('border-radius: 14px !important;'), true);
  assert.equal(envBaseBlock.includes('border-bottom: 0'), false, 'standalone env pill must keep bottom border');
  const envDockedIdx = css.indexOf('& [data-ag-atelier-env-dock-parent="1"] [data-ag-atelier-env-bar="1"]{');
  assert.ok(envDockedIdx > 0);
  const envDockedBlock = css.slice(envDockedIdx, css.indexOf('}', envDockedIdx) + 1);
  assert.equal(envDockedBlock.includes('border-radius: 16px 16px 0 0 !important;'), true);
  assert.equal(envDockedBlock.includes('border-bottom: 0 !important;'), true);

  // 4. Frosted Conversation History & Search panel (Dark + Light tokens, hidden scrollbar, hover polish, aux-anim backdrop-filter suspension)
  assert.equal(css.includes('[data-tiling-pane] [data-media-drop-scope] > .max-w-2xl > .flex-1.min-h-0'), true);
  assert.equal(css.includes('--sp-fg: #0F172A;'), true);
  assert.equal(css.includes('& .agy-field{background: var(--sp-fld) !important;'), true);
  assert.equal(css.includes('[data-tiling-pane] [data-media-drop-scope] .overflow-y-auto'), true);
  assert.equal(css.includes('[data-tiling-pane] [class*="@container/titlebar"]'), true);

  // 5. Zero new :has() selectors introduced
  const hasCount = (css.match(/:has\(/g) || []).length;
  assert.equal(hasCount <= 1, true, `Expected <= 1 scoped :has() rule, got ${hasCount}`);
});

test('effort slider drags and selects Low, Medium, High accurately across translated host UIs and protects active drag DOM', async () => {
  const { win, doc } = createMockBrowserEnv({ withHead: true, withBody: true });
  const css = compileThemeCss({ theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' } });
  assert.equal(css.includes('&::before{content: ""; position: absolute; inset: -9px -8px;}') || css.includes('inset: -9px -8px'), true);

  const winListeners = new Map();
  win.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  win.removeEventListener = (type, fn) => {
    const list = winListeners.get(type);
    if (list) winListeners.set(type, list.filter((f) => f !== fn));
  };
  const dispatchWin = (type, ev) => {
    for (const fn of Array.from(winListeners.get(type) || [])) fn(ev);
  };
  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
    stopPropagation() {}
    preventDefault() {}
  }
  win.PointerEvent = MockEvent;
  win.MouseEvent = MockEvent;
  win.KeyboardEvent = MockEvent;

  // Wire dispatchEvent & click on MockElement prototypes via created elements
  const patchElProto = (el) => {
    const proto = Object.getPrototypeOf(el);
    if (!proto.dispatchEvent) {
      proto.dispatchEvent = function (ev) {
        this.dispatch(ev.type, ev);
        return true;
      };
    }
    if (!proto.click) {
      proto.click = function () {
        this.dispatch('click', new MockEvent('click'));
      };
    }
    if (!proto.focus) proto.focus = function () {};
  };

  const footer = doc.createElement('div');
  patchElProto(footer);
  footer.setAttribute('data-testid', 'composer-footer');
  const modelTrig = doc.createElement('button');
  modelTrig.setAttribute('data-testid', 'model-selector-trigger');
  const outerLabel = doc.createElement('span');
  outerLabel.className = 'min-w-0';
  const trigModelNode = doc.createTextNode('Gemini 4 Neon');
  outerLabel.appendChild(trigModelNode);
  const trigEffortSpan = doc.createElement('span');
  trigEffortSpan.className = 'opacity-70';
  trigEffortSpan.textContent = ' Rất cao';
  outerLabel.appendChild(trigEffortSpan);
  modelTrig.appendChild(outerLabel);
  footer.appendChild(modelTrig);
  doc.body.appendChild(footer);

  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const panel = doc.createElement('div');
  panel.setAttribute('data-testid', 'model-selector-panel');

  const rowItem = doc.createElement('div');
  rowItem.setAttribute('role', 'menuitem');
  rowItem.id = 'model-row-neon';
  const effGrp = doc.createElement('span');
  effGrp.setAttribute('data-testid', 'model-selector-effort-group');
  effGrp.setAttribute('data-model-base', 'Gemini 4 Neon');
  effGrp.textContent = 'Gemini 4 Neon';
  const rowEffSpan = doc.createElement('span');
  rowEffSpan.textContent = 'Rất cao';
  const checkSpan = doc.createElement('span');
  checkSpan.className = 'ml-auto';
  rowItem.appendChild(effGrp);
  rowItem.appendChild(rowEffSpan);
  rowItem.appendChild(checkSpan);
  panel.appendChild(rowItem);

  // Orchestrator row (translated Vietnamese effort label)
  const orchRow = doc.createElement('div');
  orchRow.setAttribute('role', 'menuitem');
  orchRow.setAttribute('data-testid', 'model-selector-orchestrator');
  orchRow.id = 'orch-row-main';
  const orchModelSpan = doc.createElement('span');
  orchModelSpan.setAttribute('data-testid', 'model-selector-orchestrator-model');
  orchModelSpan.textContent = 'Gemini 4 Neon Rất cao';
  orchRow.appendChild(orchModelSpan);
  panel.appendChild(orchRow);

  menu.appendChild(panel);
  doc.body.appendChild(menu);

  const clickedRadios = [];
  let openSubmenu = null;
  let openOrchSub1 = null;
  let openOrchSub2 = null;

  const buildTranslatedEffortMenu = (labelledBy, labels) => {
    const sub = doc.createElement('div');
    sub.setAttribute('role', 'menu');
    sub.setAttribute('data-nested', 'true');
    sub.setAttribute('aria-labelledby', labelledBy);
    for (const lbl of labels) {
      const radio = doc.createElement('div');
      radio.setAttribute('role', 'menuitemradio');
      radio.textContent = lbl;
      radio.addEventListener('click', () => {
        clickedRadios.push(lbl);
        if (labelledBy === 'model-row-neon') {
          rowEffSpan.textContent = lbl;
          trigEffortSpan.textContent = ` ${lbl}`;
        } else {
          orchModelSpan.textContent = `Gemini 4 Neon ${lbl}`;
        }
      });
      sub.appendChild(radio);
    }
    sub.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowLeft') sub.remove();
    });
    return sub;
  };

  rowItem.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowRight') {
      if (openSubmenu) openSubmenu.remove();
      openSubmenu = buildTranslatedEffortMenu('model-row-neon', ['Thấp', 'Trung bình', 'Cao', 'Rất cao']);
      doc.body.appendChild(openSubmenu);
    }
  });

  orchRow.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowRight') {
      if (openOrchSub1) openOrchSub1.remove();
      openOrchSub1 = doc.createElement('div');
      openOrchSub1.setAttribute('role', 'menu');
      openOrchSub1.setAttribute('data-nested', 'true');
      openOrchSub1.setAttribute('aria-labelledby', 'orch-row-main');
      const pickerRow = doc.createElement('div');
      pickerRow.setAttribute('data-testid', 'orchestrator-picker-row');
      pickerRow.setAttribute('data-model-base', 'Gemini 4 Neon');
      pickerRow.id = 'orch-sub-neon';
      pickerRow.textContent = 'Gemini 4 Neon';
      pickerRow.addEventListener('keydown', (e2) => {
        if (e2.key === 'ArrowRight') {
          if (openOrchSub2) openOrchSub2.remove();
          openOrchSub2 = buildTranslatedEffortMenu('orch-sub-neon', ['Thấp', 'Trung bình', 'Cao', 'Rất cao']);
          doc.body.appendChild(openOrchSub2);
        }
      });
      openOrchSub1.appendChild(pickerRow);
      openOrchSub1.addEventListener('keydown', (e2) => {
        if (e2.key === 'ArrowLeft') openOrchSub1.remove();
      });
      doc.body.appendChild(openOrchSub1);
    }
  });

  const payload = {
    config: {
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark' },
      composer: { showContextMeter: false, showModelLogos: true },
      ui: { language: 'vi', translateHostUi: true, showQuickLauncher: false },
    },
    compiledCss: css,
  };

  vm.runInNewContext(RUNTIME_SRC, win);
  win.__AG_ATELIER__.applyUpdate(payload);

  // Translated max effort is recognized and highlighted on both trigger and row
  assert.equal(trigEffortSpan.getAttribute('data-ag-atelier-max-effort'), '1');
  assert.equal(rowEffSpan.getAttribute('data-ag-atelier-max-effort'), '1');

  const drawer = panel.querySelector('.ag-atelier-inline-drawer[data-ag-atelier-effort-drawer="Gemini 4 Neon"]');
  assert.ok(drawer);
  const getTrack = () => drawer.querySelector('.ag-atelier-effort-track');
  assert.equal(getTrack().getAttribute('aria-valuenow'), '3');

  // Drag from Extra High (idx 3) back down to Low (idx 0), Medium (idx 1), and High (idx 2)
  const dragTrackToX = async (targetX, duringDragCb) => {
    const track = getTrack();
    track._rect = { left: 0, top: 0, right: 90, bottom: 6, width: 90, height: 6 };
    track.dispatch('pointerdown', new MockEvent('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 90 }));
    assert.equal(track.classList.contains('dragging'), true);
    if (duringDragCb) duringDragCb(track);
    dispatchWin('pointermove', new MockEvent('pointermove', { pointerId: 1, clientX: targetX }));
    dispatchWin('pointerup', new MockEvent('pointerup', { pointerId: 1, clientX: targetX }));
    await new Promise((r) => setTimeout(r, 180));
  };

  // 1) Drag to Low (x=0), while verifying mid-drag applyUpdate does NOT destroy the dragged track
  await dragTrackToX(0, (activeTrack) => {
    win.__AG_ATELIER__.applyUpdate(payload);
    assert.equal(getTrack(), activeTrack, 'Active dragged track must not be replaced mid-drag');
  });
  assert.equal(clickedRadios.at(-1), 'Thấp');
  assert.equal(rowEffSpan.textContent, 'Thấp');
  assert.equal(trigEffortSpan.getAttribute('data-ag-atelier-max-effort'), null);
  assert.equal(rowEffSpan.getAttribute('data-ag-atelier-max-effort'), null);
  assert.equal(getTrack().getAttribute('aria-valuenow'), '0');

  // 2) Drag to Medium (x=30)
  await dragTrackToX(30);
  assert.equal(clickedRadios.at(-1), 'Trung bình');
  assert.equal(getTrack().getAttribute('aria-valuenow'), '1');

  // 3) Drag to High (x=60)
  await dragTrackToX(60);
  assert.equal(clickedRadios.at(-1), 'Cao');
  assert.equal(getTrack().getAttribute('aria-valuenow'), '2');

  // 4) Orchestrator slider also adjusts back to Low & Medium under translated UI
  orchRow.click();
  await new Promise((r) => setTimeout(r, 60));
  const orchDrawer = panel.querySelector('.ag-atelier-inline-drawer[data-ag-atelier-orch-drawer="1"]');
  assert.ok(orchDrawer);
  const orchTrack = orchDrawer.querySelector('.ag-atelier-effort-track');
  orchTrack._rect = { left: 0, top: 0, right: 90, bottom: 6, width: 90, height: 6 };
  orchTrack.dispatch('pointerdown', new MockEvent('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 90 }));
  dispatchWin('pointermove', new MockEvent('pointermove', { pointerId: 2, clientX: 30 }));
  dispatchWin('pointerup', new MockEvent('pointerup', { pointerId: 2, clientX: 30 }));
  await new Promise((r) => setTimeout(r, 180));
  assert.equal(clickedRadios.at(-1), 'Trung bình');
  assert.equal(orchModelSpan.textContent, 'Gemini 4 Neon Trung bình');

  // 5) Check Chinese / Spanish / French / Hindi / standalone Extra effort labels also normalize accurately
  for (const [label, expectedMax] of [
    ['Extra', '1'],
    ['超高', '1'],
    ['Muy alto', '1'],
    ['Très élevé', '1'],
    ['अति उच्च', '1'],
    ['अतिरिक्त', '1'],
    ['高', null],
    ['Bajo', null],
    ['Moyen', null],
    ['निम्न', null],
  ]) {
    trigEffortSpan.textContent = ` ${label}`;
    win.__AG_ATELIER__.applyUpdate(payload);
    assert.equal(trigEffortSpan.getAttribute('data-ag-atelier-max-effort'), expectedMax, `Failed for ${label}`);
  }

  // 6) Verify native v44.9.1 plugin chat/chatColumn wallpaper layers are hidden when Atelier wallpaper is active
  const compiled = compileThemeCss(payload.config);
  assert.equal(compiled.includes('[data-testid="plugin-theme-home-wallpaper"]'), true);
  assert.equal(compiled.includes('[data-testid="plugin-theme-chat-wallpaper"]'), true);
  assert.equal(compiled.includes('[data-testid="plugin-theme-chat-column-wallpaper"]'), true);

  // 7) Verify Gemini Helium defaults to 4 effort tiers (Extra High highlighted, High not) and localized Turbo stays highlighted
  trigModelNode.nodeValue = 'Gemini 4 Helium';
  trigEffortSpan.textContent = ' Extra';
  const permBtn = doc.createElement('button');
  permBtn.setAttribute('data-testid', 'permissions-selector-trigger');
  const permSpan = doc.createElement('span');
  permSpan.textContent = 'Siêu tốc';
  permBtn.appendChild(permSpan);
  doc.body.appendChild(permBtn);
  win.__AG_ATELIER__.applyUpdate(payload);
  assert.equal(trigEffortSpan.getAttribute('data-ag-atelier-max-effort'), '1');
  assert.equal(permBtn.getAttribute('data-ag-atelier-turbo'), '1');
  trigEffortSpan.textContent = ' High';
  win.__AG_ATELIER__.applyUpdate(payload);
  assert.equal(trigEffortSpan.getAttribute('data-ag-atelier-max-effort'), null);

  win.__AG_ATELIER__.destroy();
});
