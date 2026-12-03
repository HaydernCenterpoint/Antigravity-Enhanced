import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { DICT, LANGUAGES } from '../studio/i18n.js';
import { renderWallpaperTab, resolveWallpaperAudioStyle } from '../studio/wallpaper-ui.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function assertDeepParity(a, b, langLabel, trail = '') {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  assert.deepEqual(keysA, keysB, `Key mismatch for ${langLabel} at ${trail || 'root'}`);
  for (const key of keysA) {
    const nextTrail = trail ? `${trail}.${key}` : key;
    if (typeof a[key] === 'object' && a[key] !== null) {
      assert.equal(typeof b[key], 'object', `Expected object at ${langLabel}.${nextTrail}`);
      assertDeepParity(a[key], b[key], langLabel, nextTrail);
    } else {
      assert.equal(typeof a[key], 'string', `Expected string at vi.${nextTrail}`);
      assert.equal(typeof b[key], 'string', `Expected string at ${langLabel}.${nextTrail}`);
      assert.equal(a[key].trim().length > 0, true, `Empty string at vi.${nextTrail}`);
      assert.equal(b[key].trim().length > 0, true, `Empty string at ${langLabel}.${nextTrail}`);
    }
  }
}

test('Studio i18n dictionary maintains 100% key parity across all 6 languages (vi, en, zh, es, fr, hi)', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['vi', 'en', 'zh', 'es', 'fr', 'hi']);
  for (const lang of LANGUAGES) {
    assert.ok(lang.abbr && lang.name);
    assert.ok(DICT[lang.code], `Missing DICT.${lang.code}`);
    if (lang.code !== 'vi') {
      assertDeepParity(DICT.vi, DICT[lang.code], lang.code);
    }
  }
});

test('Auto-Start with Antigravity keys exist in both English and Vietnamese', () => {
  const requiredStatusKeys = [
    'autostartTitle',
    'autostartDesc',
    'autostartEnabled',
    'autostartDisabled',
    'autostartUnsupported',
    'autostartLoading',
    'autostartStartupLabel',
    'autostartStartupOn',
    'autostartStartupOff',
    'autostartShortcutsLabel',
    'autostartShortcutsNone',
    'autostartDesktopLabel',
    'autostartDesktopReady',
    'autostartDesktopStandby',
    'autostartEnableBtn',
    'autostartDisableBtn',
    'autostartRefreshBtn',
    'autostartBusy',
    'autostartCdpTag',
    'autostartBackupTag',
  ];
  for (const key of requiredStatusKeys) {
    assert.equal(typeof DICT.en.status[key], 'string');
    assert.equal(typeof DICT.vi.status[key], 'string');
    assert.equal(DICT.en.status[key].length > 0, true);
    assert.equal(DICT.vi.status[key].length > 0, true);
  }
  assert.equal(DICT.en.status.autostartTitle, 'Auto-Start with Antigravity');
  assert.equal(DICT.vi.status.autostartTitle, 'Tự động chạy khi mở Antigravity');
  assert.equal(typeof DICT.en.toast.autostartEnabled, 'string');
  assert.equal(typeof DICT.vi.toast.autostartEnabled, 'string');
  assert.equal(typeof DICT.en.toast.autostartDisabled, 'string');
  assert.equal(typeof DICT.vi.toast.autostartDisabled, 'string');
});

test('Music Sync & Live Scene Motion keys exist in all 6 Studio languages and in Quick Panel runtime I18N', () => {
  const requiredWpKeys = [
    'audioMotionTitle',
    'audioSync',
    'audioSyncDesc',
    'audioSensitivity',
    'audioVisualizer',
    'vizAuto',
    'vizBars',
    'vizRing',
    'vizGlow',
    'vizOff',
    'sceneMotion',
    'sceneMotionDesc',
    'parallax',
    'parallaxDesc',
    'badgeAudioSync',
    'badgeLiveScene',
    'audioStyleBars',
    'audioStyleRing',
    'audioStyleWave',
    'audioStyleScriptedBars',
    'audioStyleEffectsOnly',
    'audioStyleWebAudio',
    'audioStyleBadgeTip',
    'audioActiveNative',
    'audioActiveOverride',
    'audioActiveUnsupported',
    'audioActiveNone',
    'audioStatusActive',
    'audioStatusListening',
    'audioStatusOff',
    'audioStatusUnsupported',
  ];

  for (const lang of LANGUAGES) {
    for (const key of requiredWpKeys) {
      const val = DICT[lang.code]?.wp?.[key];
      assert.equal(typeof val, 'string', `Missing DICT.${lang.code}.wp.${key}`);
      assert.equal(val.trim().length > 0, true, `Empty DICT.${lang.code}.wp.${key}`);
    }
  }

  assert.equal(DICT.en.wp.vizAuto, 'Wallpaper Native');
  assert.equal(DICT.vi.wp.vizAuto, 'Theo hình nền');

  // Extract embedded I18N object from src/runtime/in-app-runtime.js and verify 100% 6-language deep key parity
  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  const i18nMatch = runtimeSrc.match(/const I18N = (\{[\s\S]*?\n  \});/);
  assert.ok(i18nMatch, 'Expected const I18N = {...}; in src/runtime/in-app-runtime.js');
  const runtimeI18n = vm.runInNewContext(`(${i18nMatch[1]})`);
  assert.deepEqual(Object.keys(runtimeI18n).sort(), ['en', 'es', 'fr', 'hi', 'vi', 'zh']);
  for (const lang of LANGUAGES) {
    assert.ok(runtimeI18n[lang.code], `Missing runtime I18N.${lang.code}`);
    if (lang.code !== 'vi') {
      assertDeepParity(runtimeI18n.vi, runtimeI18n[lang.code], `runtime.${lang.code}`);
    }
    for (const key of ['audioSync', 'audioNativeFmt', 'audioManualFmt', 'audioNotSupported', 'sceneMotion']) {
      assert.equal(typeof runtimeI18n[lang.code][key], 'string');
      assert.equal(runtimeI18n[lang.code][key].trim().length > 0, true);
    }
    for (const styleKey of ['bars', 'ring', 'wave', 'scripted-bars', 'effects-only', 'web-audio']) {
      assert.equal(typeof runtimeI18n[lang.code].audioStyles?.[styleKey], 'string');
      assert.equal(runtimeI18n[lang.code].audioStyles[styleKey].trim().length > 0, true);
    }
  }
  assert.equal(runtimeI18n.en.audioNotSupported, 'Not supported by this wallpaper');
  assert.equal(runtimeI18n.vi.audioNotSupported, 'Hình nền này không hỗ trợ');

  // Verify Home Usage Stats & Activity keys exist in all 6 Studio languages and Quick Panel runtime I18N
  const requiredUsageStatusKeys = [
    'usageTitle',
    'usageDesc',
    'usageHomeToggle',
    'usageHomeToggleDesc',
    'usageActiveDays',
    'usageStreak',
    'usageTotalTokens',
    'usageConversations',
    'usageDaysVal',
    'usageSince',
    'usageBestStreak',
    'usageTodaySub',
    'usageTurnsSub',
    'usageHeatmapTitle',
    'usageHeatmapLess',
    'usageHeatmapMore',
    'usageHeatmapTip',
    'usageTopModels',
    'usageSourceExact',
    'usageSourceHybrid',
    'usageSourceEstimated',
    'usageLoading',
    'usageRefreshing',
    'usageEmpty',
  ];
  for (const lang of LANGUAGES) {
    for (const key of requiredUsageStatusKeys) {
      const val = DICT[lang.code]?.status?.[key];
      assert.equal(typeof val, 'string', `Missing DICT.${lang.code}.status.${key}`);
      assert.equal(val.trim().length > 0, true, `Empty DICT.${lang.code}.status.${key}`);
    }
    assert.equal(typeof runtimeI18n[lang.code].homeStatsCard, 'string');
    assert.equal(runtimeI18n[lang.code].homeStatsCard.trim().length > 0, true);
  }
  assert.equal(runtimeI18n.en.homeStatsCard, 'Home Usage Stats');
  assert.equal(runtimeI18n.vi.homeStatsCard, 'Bảng thống kê trang chủ');
});

test('Auto-Update & 1-Click Update keys exist across all 6 Studio languages and in Quick Panel runtime I18N', () => {
  const requiredStatusKeys = [
    'updateTitle',
    'autoUpdateTitle',
    'autoUpdateDesc',
    'checkUpdateBtn',
    'checkingUpdateBtn',
    'updateBtn',
    'updateVersionBtn',
    'restartToUpdateBtn',
    'updatingBtn',
    'restartingBtn',
    'updateAvailableTag',
    'restartRequiredTag',
    'upToDateTag',
  ];
  const requiredToastKeys = [
    'upToDateToast',
    'updateFoundToast',
    'updateApplyingToast',
    'updateRestartingToast',
    'updateFailedToast',
  ];

  for (const lang of LANGUAGES) {
    for (const key of requiredStatusKeys) {
      const val = DICT[lang.code]?.status?.[key];
      assert.equal(typeof val, 'string', `Missing DICT.${lang.code}.status.${key}`);
      assert.equal(val.trim().length > 0, true, `Empty DICT.${lang.code}.status.${key}`);
    }
    for (const key of requiredToastKeys) {
      const val = DICT[lang.code]?.toast?.[key];
      assert.equal(typeof val, 'string', `Missing DICT.${lang.code}.toast.${key}`);
      assert.equal(val.trim().length > 0, true, `Empty DICT.${lang.code}.toast.${key}`);
    }
  }

  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  for (const key of ['updateBtn', 'restartToUpdateBtn', 'updatingBtn', 'restartingBtn', 'updateFailed']) {
    const matches = runtimeSrc.match(new RegExp(`\\b${key}\\s*:\\s*'[^']+'`, 'g')) || [];
    assert.equal(matches.length >= 6, true, `Expected >=6 ${key} translations in in-app-runtime.js, got ${matches.length}`);
  }
});

function createMinimalMockDom() {
  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this._textContent = '';
      this._className = '';
      this.id = '';
      this.title = '';
      this.disabled = false;
      this.value = '';
      this.checked = false;
      this.shadowRoot = null;
      this.style = {
        setProperty: (k, v) => { this.style[k] = v; },
        getPropertyValue: (k) => String(this.style[k] || ''),
        removeProperty: (k) => { delete this.style[k]; },
      };
      this.classList = {
        add: (...cls) => {
          const set = new Set(String(this._className || '').split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = Array.from(set).join(' ');
        },
        remove: (...cls) => {
          const set = new Set(String(this._className || '').split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = Array.from(set).join(' ');
        },
        toggle: (c, force) => {
          const has = this.classList.contains(c);
          const next = force === undefined ? !has : Boolean(force);
          if (next) this.classList.add(c);
          else this.classList.remove(c);
          return next;
        },
        contains: (c) => String(this._className || '').split(/\s+/).includes(c),
      };
    }
    get firstChild() { return this.children[0] || null; }
    get isConnected() { return true; }
    get className() { return this._className; }
    set className(v) { this._className = String(v || ''); }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this.children.map((c) => c.textContent || '').join('');
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.children = [];
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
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
    replaceChild(next, prev) {
      const idx = this.children.indexOf(prev);
      if (idx >= 0) {
        this.children[idx] = next;
        prev.parentNode = null;
        next.parentNode = this;
      }
      return prev;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    setAttribute(k, v) {
      const str = String(v);
      this.attributes.set(k, str);
      if (k === 'id') this.id = str;
      else if (k === 'class') this._className = str;
      else if (k === 'title') this.title = str;
      else if (k === 'disabled') this.disabled = true;
    }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === 'disabled') this.disabled = false;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    click() {
      for (const fn of this.listeners.get('click') || []) {
        fn({ target: this, stopPropagation() {}, preventDefault() {} });
      }
    }
    attachShadow() {
      const sr = new MockNode('#shadow-root');
      this.shadowRoot = sr;
      return sr;
    }
    getContext(kind) {
      if (kind !== '2d') return null;
      return {
        clearRect() {},
        save() {},
        restore() {},
        fillRect() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        createLinearGradient() { return { addColorStop() {} }; },
        createRadialGradient() { return { addColorStop() {} }; },
      };
    }
    matches(sel) {
      const s = String(sel || '').trim();
      if (!s) return false;
      if (s.includes(',')) return s.split(',').some((part) => this.matches(part));
      if (s.startsWith('#')) return this.id === s.slice(1);
      if (s.startsWith('.')) {
        return s.slice(1).split('.').every((cls) => this.classList.contains(cls));
      }
      const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(s);
      if (attrMatch) {
        const val = this.getAttribute(attrMatch[1]);
        return attrMatch[2] === undefined ? val !== null : val === attrMatch[2];
      }
      return this.tagName === s.toUpperCase();
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
  }

  const docEl = new MockNode('HTML');
  const head = new MockNode('HEAD');
  const body = new MockNode('BODY');
  docEl.appendChild(head);
  docEl.appendChild(body);
  const docListeners = new Map();

  const document = {
    documentElement: docEl,
    head,
    body,
    title: 'Antigravity',
    hidden: false,
    readyState: 'complete',
    hasFocus: () => true,
    createElement: (tag) => new MockNode(tag),
    createElementNS: (_ns, tag) => new MockNode(tag),
    createTextNode: (txt) => {
      const n = new MockNode('#text');
      n._textContent = String(txt ?? '');
      return n;
    },
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };
  return { document, docEl, head, body, MockNode };
}

test('in-app-runtime.js gates /api/audio/stream & 2D audio overlay strictly on supportsAudioSync (unless manual override) and renders per-wallpaper Quick Panel style pills', () => {
  const { document, docEl } = createMinimalMockDom();
  const esInstances = [];
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.closed = false;
      esInstances.push(this);
    }
    addEventListener() {}
    close() {
      this.closed = true;
      this.readyState = 2;
    }
  }

  const win = {
    document,
    innerWidth: 1280,
    innerHeight: 720,
    EventSource: MockEventSource,
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    fetch: async () => ({ ok: false, status: 404 }),
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout,
    clearTimeout,
  };
  win.window = win;
  win.globalThis = win;

  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  vm.runInNewContext(runtimeSrc, win);
  assert.ok(win.__AG_ATELIER__);
  assert.equal(typeof win.__AG_ATELIER__.shouldStreamAudio, 'function');

  // 1. Pure unit truth table for shouldStreamAudio(cfg, wp)
  const baseCfg = (overrides = {}) => ({
    wallpaper: { enabled: true, audioSync: true, audioVisualizer: 'auto', ...overrides },
  });
  const adoWp = { id: 'ado', title: 'Ado', kind: 'scene-live', supportsAudioSync: false, audioMeta: { supported: false, style: 'none' } };
  const videoWp = { id: 'frieren', title: 'Frieren 4K', kind: 'video', supportsAudioSync: false };
  const staticWebWp = { id: 'web-no-audio', title: 'Clock Web', kind: 'web', supportsAudioSync: false };
  const audioWebWp = { id: 'web-audio', title: 'Audio Web', kind: 'web', supportsAudioSync: true, audioMeta: { supported: true, style: 'web-audio' } };
  const catWp = { id: 'cat', title: 'Lonely Cat', kind: 'scene-live', supportsAudioSync: true, audioMeta: { supported: true, style: 'bars' } };
  const cpWp = { id: 'cp', title: 'Edgerunners', kind: 'scene-live', supportsAudioSync: true, audioMeta: { supported: true, style: 'scripted-bars' } };
  const pagodaWp = { id: 'pagoda', title: 'Frieren Pagoda', kind: 'scene-live', supportsAudioSync: true, audioMeta: { supported: true, style: 'effects-only' } };

  // In 'auto' mode: strictly ONLY wallpapers with supportsAudioSync === true stream audio
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), adoWp), false);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), videoWp), false);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), staticWebWp), false);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), { id: '__desktop__', kind: 'desktop' }), false);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), catWp), true);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), audioWebWp), true);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg(), pagodaWp), true);

  // Explicit manual overrides ('bars' | 'ring' | 'glow') allow streaming on non-audio wallpapers
  for (const mode of ['bars', 'ring', 'glow']) {
    assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg({ audioVisualizer: mode }), adoWp), true);
    assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg({ audioVisualizer: mode }), videoWp), true);
    assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg({ audioVisualizer: mode, audioSync: false }), adoWp), false);
  }
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg({ audioVisualizer: 'off' }), adoWp), false);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg({ audioSync: false }), catWp), false);
  assert.equal(win.__AG_ATELIER__.shouldStreamAudio(baseCfg({ enabled: false }), catWp), false);

  // 2. Runtime integration: Ado (supportsAudioSync: false) in 'auto' mode opens ZERO /api/audio/stream & ZERO 2D overlay
  const makePayload = ({ activeId, language = 'en', audioVisualizer = 'auto', audioSync = true }) => ({
    studioUrl: 'http://127.0.0.1:19420',
    compiledCss: 'body{}',
    config: {
      ui: { language, showQuickLauncher: true },
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassBlur: 16, customCssEnabled: false },
      wallpaper: {
        enabled: true,
        activeId,
        opacity: 0.8,
        blur: 0,
        dim: 0.15,
        fit: 'cover',
        ecoMode: true,
        audioSync,
        audioSensitivity: 1.2,
        audioVisualizer,
        sceneMotion: false,
        parallax: true,
      },
      composer: { showContextMeter: false, showModelLogos: false },
    },
    vault: [
      { ...adoWp, mediaRel: 'ado.jpg' },
      { ...catWp, mediaRel: 'cat.jpg' },
      { ...cpWp, mediaRel: 'cp.jpg' },
      { ...pagodaWp, mediaRel: 'pagoda.jpg' },
      { ...audioWebWp, mediaRel: 'web/index.html' },
    ],
  });

  win.__AG_ATELIER__.applyUpdate(makePayload({ activeId: 'ado', language: 'en', audioVisualizer: 'auto' }));
  assert.equal(
    esInstances.filter((e) => e.url.endsWith('/api/audio/stream') && !e.closed).length,
    0,
    'Ado (supportsAudioSync: false) must NOT open /api/audio/stream in auto mode'
  );
  assert.equal(
    docEl.querySelector('.ag-atelier-audio-overlay'),
    null,
    'Ado (supportsAudioSync: false) must NOT render 2D audio overlay in auto mode'
  );

  // Open Quick Panel -> switch to Wallpaper tab -> verify dimmed unsupported Music Sync row (EN & VI)
  const panelHost = docEl.querySelector('#ag-atelier-panel-host');
  assert.ok(panelHost?.shadowRoot);
  panelHost.shadowRoot.querySelector('.launcher').click();
  const wpTabBtn = panelHost.shadowRoot.querySelectorAll('.seg-btn')[1];
  wpTabBtn.click();

  const adoRow = panelHost.shadowRoot.querySelector('.audio-sync-row');
  assert.ok(adoRow, 'Expected .audio-sync-row in Quick Panel Wallpaper tab');
  assert.equal(adoRow.classList.contains('is-unsupported'), true);
  assert.equal(adoRow.querySelector('[data-control="audio-sync"]')?.disabled, true);
  assert.equal(adoRow.querySelector('.audio-style-pill-text')?.textContent, 'Not supported by this wallpaper');

  // Switch to Vietnamese on Ado -> localized unsupported badge
  win.__AG_ATELIER__.applyUpdate(makePayload({ activeId: 'ado', language: 'vi', audioVisualizer: 'auto' }));
  assert.equal(
    panelHost.shadowRoot.querySelector('.audio-style-pill-text')?.textContent,
    'Hình nền này không hỗ trợ'
  );

  // Explicit manual override 'bars' on Ado -> DOES open /api/audio/stream and 2D overlay!
  win.__AG_ATELIER__.applyUpdate(makePayload({ activeId: 'ado', language: 'en', audioVisualizer: 'bars' }));
  assert.equal(esInstances.filter((e) => e.url.endsWith('/api/audio/stream') && !e.closed).length, 1);
  assert.ok(docEl.querySelector('.ag-atelier-audio-overlay'), 'Manual bars override should mount 2D overlay');

  // Switch to Lonely Cat (bars), Cyberpunk (scripted-bars), Pagoda (effects-only), Web Audio -> native style pills & stream open!
  const styleCases = [
    ['cat', 'Native: Audio Bars', 'bars'],
    ['cp', 'Native: Custom EQ', 'scripted-bars'],
    ['pagoda', 'Native: Audio Effects', 'effects-only'],
    ['web-audio', 'Native: Web Audio', 'web-audio'],
  ];
  for (const [id, expectedLabel, expectedStyle] of styleCases) {
    win.__AG_ATELIER__.applyUpdate(makePayload({ activeId: id, language: 'en', audioVisualizer: 'auto' }));
    assert.equal(esInstances.filter((e) => e.url.endsWith('/api/audio/stream') && !e.closed).length, 1);
    const row = panelHost.shadowRoot.querySelector('.audio-sync-row');
    assert.equal(row.classList.contains('is-unsupported'), false);
    assert.equal(row.querySelector('[data-control="audio-sync"]')?.disabled, false);
    const pill = row.querySelector('.audio-style-pill');
    assert.equal(pill?.getAttribute('data-tone'), 'native');
    assert.equal(pill?.getAttribute('data-audio-style'), expectedStyle);
    assert.equal(row.querySelector('.audio-style-pill-text')?.textContent, expectedLabel);
  }

  // Pagoda (effects-only) in 'auto' mode must NOT create fake 2D bars overlay
  win.__AG_ATELIER__.applyUpdate(makePayload({ activeId: 'pagoda', language: 'en', audioVisualizer: 'auto' }));
  assert.equal(docEl.querySelector('.ag-atelier-audio-overlay'), null);

  // Switching back to Ado in 'auto' mode immediately closes /api/audio/stream
  win.__AG_ATELIER__.applyUpdate(makePayload({ activeId: 'ado', language: 'en', audioVisualizer: 'auto' }));
  assert.equal(esInstances.filter((e) => e.url.endsWith('/api/audio/stream') && !e.closed).length, 0);

  win.__AG_ATELIER__.destroy();
});

test('in-app-runtime.js syncs __AG_ATELIER_HOME_STATS__ on update/destroy and renders Home Usage Stats toggle in Quick Panel Bar tab', () => {
  const { document, docEl } = createMinimalMockDom();
  const homeStatsUpdates = [];
  let homeStatsDestroyed = 0;

  const win = {
    document,
    innerWidth: 1280,
    innerHeight: 720,
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: async () => ({ ok: false, status: 404 }),
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout,
    clearTimeout,
    __AG_ATELIER_HOME_STATS__: {
      update(opts) { homeStatsUpdates.push(opts); },
      destroy() { homeStatsDestroyed++; },
    },
  };
  win.window = win;
  win.globalThis = win;

  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  vm.runInNewContext(runtimeSrc, win);

  win.__AG_ATELIER__.applyUpdate({
    studioUrl: 'http://127.0.0.1:19420',
    compiledCss: 'body{}',
    config: {
      ui: { language: 'en', showQuickLauncher: true, homeStatsCard: true },
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', accentColor: '#38BDF8', glassBlur: 16, customCssEnabled: false },
      wallpaper: { enabled: false, activeId: '', opacity: 0.8, blur: 0, dim: 0.15, fit: 'cover', audioSync: true, audioVisualizer: 'auto' },
      composer: { showContextMeter: true, showModelLogos: true },
    },
    vault: [],
  });

  assert.equal(homeStatsUpdates.length, 1);
  assert.deepEqual({ ...homeStatsUpdates[0] }, {
    enabled: true,
    studioUrl: 'http://127.0.0.1:19420',
    language: 'en',
    appearance: 'dark',
    accentColor: '#38BDF8',
  });

  // Open Quick Panel -> Bar tab -> verify "Home Usage Stats" switch exists & reflects ui.homeStatsCard
  const panelHost = docEl.querySelector('#ag-atelier-panel-host');
  assert.ok(panelHost?.shadowRoot);
  panelHost.shadowRoot.querySelector('.launcher').click();
  const barTabBtn = panelHost.shadowRoot.querySelectorAll('.seg-btn')[2];
  barTabBtn.click();
  const rowsEn = panelHost.shadowRoot.querySelectorAll('.row');
  assert.equal(rowsEn.some((r) => r.textContent.includes('Home Usage Stats')), true);

  // Update language -> vi, appearance -> light, homeStatsCard -> false
  win.__AG_ATELIER__.applyUpdate({
    studioUrl: 'http://127.0.0.1:19420',
    compiledCss: 'body{}',
    config: {
      ui: { language: 'vi', showQuickLauncher: true, homeStatsCard: false },
      theme: { enabled: true, preset: 'frosted-daylight', mode: 'light', accentColor: '#2563EB', glassBlur: 16, customCssEnabled: false },
      wallpaper: { enabled: false, activeId: '', opacity: 0.8, blur: 0, dim: 0.15, fit: 'cover', audioSync: true, audioVisualizer: 'auto' },
      composer: { showContextMeter: true, showModelLogos: true },
    },
    vault: [],
  });
  assert.equal(homeStatsUpdates.length, 2);
  assert.deepEqual({ ...homeStatsUpdates[1] }, {
    enabled: false,
    studioUrl: 'http://127.0.0.1:19420',
    language: 'vi',
    appearance: 'light',
    accentColor: '#2563EB',
  });
  const rowsVi = panelHost.shadowRoot.querySelectorAll('.row');
  assert.equal(rowsVi.some((r) => r.textContent.includes('Bảng thống kê trang chủ')), true);

  // Destroy tears down __AG_ATELIER_HOME_STATS__
  win.__AG_ATELIER__.destroy();
  assert.equal(homeStatsDestroyed, 1);
});

test('studio/wallpaper-ui.js gates card badges on supportsAudioSync === true, shows specific native audio styles, renames auto to Wallpaper Native, and displays active wallpaper audio status pill', () => {
  const { document } = createMinimalMockDom();
  const prevDoc = globalThis.document;
  const prevEs = globalThis.EventSource;
  globalThis.document = document;
  globalThis.EventSource = undefined;

  try {
    assert.equal(resolveWallpaperAudioStyle({ supportsAudioSync: false, audioMeta: { style: 'bars' } }), 'none');
    assert.equal(resolveWallpaperAudioStyle({ supportsAudioSync: true, audioMeta: { style: 'scripted-bars' } }), 'scripted-bars');
    assert.equal(resolveWallpaperAudioStyle({ supportsAudioSync: true, audioMeta: { style: 'effects-only' } }), 'effects-only');
    assert.equal(resolveWallpaperAudioStyle({ supportsAudioSync: true, kind: 'web' }), 'web-audio');

    const el = (tag, attrs, children) => {
      const node = document.createElement(tag);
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
        for (const c of children) {
          if (c === null || c === undefined) continue;
          node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
        }
      }
      return node;
    };

    const formatTemplate = (tpl, vars) =>
      String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));

    const capturedVisualizerOptions = [];
    const makeCtx = (lang) => ({
      el,
      t: () => DICT[lang],
      apiJson: async () => ({}),
      patchConfig: async () => {},
      applyPayload: () => {},
      showToast: () => {},
      refreshWeScan: async () => {},
      refreshAdvisor: () => {},
      refreshPerf: () => {},
      uploadLocalWallpapers: async () => {},
      openLocalMediaPicker: () => {},
      makeToggleRow: (label) => el('div', { className: 'toggle-row', textContent: label }),
      makeRangeField: (label) => el('div', { className: 'range-field', textContent: label }),
      makeCustomSelect: ({ options }) => el('div', { className: 'select' }, options.map((o) => el('span', { textContent: o.label }))),
      makeConnectedGroup: ({ ariaLabel, options }) => {
        if (ariaLabel === DICT[lang].wp.audioVisualizer) {
          capturedVisualizerOptions.push(options);
        }
        return el('div', { className: 'm3-connected-group' }, options.map((o) => el('button', { textContent: o.label })));
      },
      makeCheckSvg: () => el('span', { textContent: '✓' }),
      formatWallpaperKind: (k) => String(k || ''),
      formatBytes: (b) => `${b} B`,
      formatTemplate,
    });

    const vault = [
      { id: 'cat', title: 'Lonely Cat', kind: 'scene-live', supportsAudioSync: true, audioMeta: { supported: true, style: 'bars' } },
      { id: 'cp', title: 'Cyberpunk', kind: 'scene-live', supportsAudioSync: true, audioMeta: { supported: true, style: 'scripted-bars' } },
      { id: 'pagoda', title: 'Frieren Pagoda', kind: 'scene-live', supportsAudioSync: true, audioMeta: { supported: true, style: 'effects-only' } },
      { id: 'ado', title: 'Ado', kind: 'scene-live', supportsAudioSync: false, audioMeta: { supported: true, style: 'bars' } },
    ];
    const weItems = [
      { id: 'we-ring', title: 'Ring Viz', type: 'scene', supportsAudioSync: true, audioMeta: { supported: true, style: 'ring' } },
      { id: 'we-web', title: 'Web EQ', type: 'web', supportsAudioSync: true, audioMeta: { supported: true, style: 'web-audio' } },
      { id: 'we-no', title: 'Arknights', type: 'scene', supportsAudioSync: false, audioMeta: { supported: false, style: 'none' } },
    ];

    // 1. Active wallpaper supports native Audio Bars (EN)
    const root1 = el('div');
    renderWallpaperTab(
      root1,
      {
        payload: {
          config: {
            ui: { language: 'en' },
            wallpaper: { enabled: true, activeId: 'cat', opacity: 0.8, blur: 0, dim: 0.15, fit: 'cover', audioSync: true, audioVisualizer: 'auto' },
            wallpaperEngine: { customPaths: [] },
          },
          vault,
        },
        weScan: { items: weItems },
        weFilter: 'all',
        weSearch: '',
      },
      makeCtx('en')
    );

    // 'auto' option renamed to "Wallpaper Native"
    assert.equal(capturedVisualizerOptions[0][0].value, 'auto');
    assert.equal(capturedVisualizerOptions[0][0].label, 'Wallpaper Native');

    // Active status pill shows "Active: Lonely Cat · Native Audio Bars"
    const pill1 = root1.querySelector('#wp-audio-active-pill');
    assert.ok(pill1);
    assert.equal(pill1.classList.contains('is-supported'), true);
    assert.equal(pill1.querySelector('.wp-audio-active-pill-text')?.textContent, 'Active: Lonely Cat · Native Audio Bars');

    // Cards strictly gate audio badges on supportsAudioSync === true and show specific styles
    const audioBadges = root1.querySelectorAll('.meta-tag.audio-sync');
    assert.equal(audioBadges.length, 5, 'Only the 5 items with supportsAudioSync === true (3 vault + 2 workshop) should show badges');
    assert.deepEqual(
      audioBadges.map((b) => b.textContent),
      ['Audio Bars', 'Custom EQ', 'Audio FX', 'Audio Ring', 'Web Audio']
    );
    assert.equal(audioBadges[0].title, 'Music Sync · Native Audio Bars');

    // 2. Active wallpaper does NOT support native Music Sync (Ado, EN)
    const root2 = el('div');
    renderWallpaperTab(
      root2,
      {
        payload: {
          config: {
            ui: { language: 'en' },
            wallpaper: { enabled: true, activeId: 'ado', opacity: 0.8, blur: 0, dim: 0.15, fit: 'cover', audioSync: true, audioVisualizer: 'auto' },
            wallpaperEngine: { customPaths: [] },
          },
          vault,
        },
        weScan: { items: weItems },
        weFilter: 'all',
        weSearch: '',
      },
      makeCtx('en')
    );
    const pill2 = root2.querySelector('#wp-audio-active-pill');
    assert.equal(pill2.classList.contains('is-unsupported'), true);
    assert.equal(
      pill2.querySelector('.wp-audio-active-pill-text')?.textContent,
      'Active wallpaper does not support native Music Sync'
    );

    // 3. Vietnamese rendering verifies "Theo hình nền" & localized active pill
    const root3 = el('div');
    renderWallpaperTab(
      root3,
      {
        payload: {
          config: {
            ui: { language: 'vi' },
            wallpaper: { enabled: true, activeId: 'cat', opacity: 0.8, blur: 0, dim: 0.15, fit: 'cover', audioSync: true, audioVisualizer: 'auto' },
            wallpaperEngine: { customPaths: [] },
          },
          vault,
        },
        weScan: { items: weItems },
        weFilter: 'all',
        weSearch: '',
      },
      makeCtx('vi')
    );
    assert.equal(capturedVisualizerOptions[2][0].label, 'Theo hình nền');
    assert.equal(
      root3.querySelector('#wp-audio-active-pill')?.querySelector('.wp-audio-active-pill-text')?.textContent,
      'Đang dùng: Lonely Cat · Gốc: Cột sóng nhạc'
    );
  } finally {
    globalThis.document = prevDoc;
    globalThis.EventSource = prevEs;
  }
});

test('Auto-updater v2 UI & toast keys exist across all 6 languages', () => {
  const requiredUpdateStatusKeys = [
    'updateChannelLabel',
    'updateChannelLatest',
    'updateChannelStable',
    'updateRestartAgTitle',
    'updateRestartAgDesc',
    'updateReleaseNotes',
    'updateViewGithub',
    'updateLastChecked',
    'updateLastCheckedNever',
    'updateInstallModeGit',
    'updateInstallModeZip',
    'updateSkipBtn',
    'updateSkippedLabel',
    'updateUndoSkipBtn',
    'updateRollbackBtn',
    'updateRollbackConfirmBtn',
    'updateRollingBackBtn',
    'updateJustUpdatedBanner',
    'updateDismissBtn',
    'updateRateLimitedTag',
    'updateDirtyFilesLabel',
    'updateStageChecking',
    'updateStageDownloading',
    'updateStageVerifying',
    'updateStageBackingUp',
    'updateStageExtracting',
    'updateStageApplying',
    'updateStageRebuilding',
    'updateStageRestarting',
    'updateStageRollingBack',
    'updateHotReloadBtn',
  ];
  const requiredUpdateToastKeys = [
    'updateSkippedToast',
    'updateRollbackDoneToast',
    'updateReconnectedToast',
    'updateReconnectTimeoutToast',
  ];
  for (const lang of LANGUAGES) {
    for (const key of requiredUpdateStatusKeys) {
      const val = DICT[lang.code]?.status?.[key];
      assert.equal(typeof val, 'string', `Missing DICT.${lang.code}.status.${key}`);
      assert.equal(val.trim().length > 0, true, `Empty DICT.${lang.code}.status.${key}`);
    }
    for (const key of requiredUpdateToastKeys) {
      const val = DICT[lang.code]?.toast?.[key];
      assert.equal(typeof val, 'string', `Missing DICT.${lang.code}.toast.${key}`);
      assert.equal(val.trim().length > 0, true, `Empty DICT.${lang.code}.toast.${key}`);
    }
  }
});
