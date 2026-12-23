import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HOST_I18N_PATH = path.resolve(__dirname, '..', 'src', 'runtime', 'host-i18n.js');
const HOST_I18N_SOURCE = fs.readFileSync(HOST_I18N_PATH, 'utf8');

// ---- Minimal zero-dependency DOM & MutationObserver harness for Node tests ----
function createMockEnv({ title = 'Antigravity', includeAtelierApp = false } = {}) {
  const observers = [];
  const rafQueue = [];
  let nextRafId = 1;

  function emitMutation(record) {
    for (const obs of observers) {
      if (!obs.active || !obs.target) continue;
      if (!isDescendantOrSelf(obs.target, record.target)) continue;
      if (record.type === 'childList' && !obs.opts.childList) continue;
      if (record.type === 'characterData' && !obs.opts.characterData) continue;
      if (record.type === 'attributes') {
        if (!obs.opts.attributes) continue;
        if (obs.opts.attributeFilter && !obs.opts.attributeFilter.includes(record.attributeName)) continue;
      }
      obs.records.push(record);
    }
  }

  function flushObservers() {
    for (const obs of observers) {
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

  function isDescendantOrSelf(root, node) {
    let cur = node;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  class MockText {
    constructor(value) {
      this.nodeType = 3;
      this._value = String(value);
      this.parentNode = null;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get isConnected() {
      return isDescendantOrSelf(doc.documentElement, this);
    }
    get nodeValue() {
      return this._value;
    }
    set nodeValue(val) {
      const next = String(val);
      if (next === this._value) return;
      this._value = next;
      emitMutation({ type: 'characterData', target: this });
    }
  }

  class MockElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.parentNode = null;
      this.childNodes = [];
      this._attrs = new Map();
      this.classList = {
        contains: (name) => {
          const cls = this._attrs.get('class') || '';
          return cls ? cls.split(/\s+/).includes(name) : false;
        },
      };
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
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
      emitMutation({ type: 'childList', target: this, addedNodes: [child] });
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      this.target = null;
      this.opts = {};
      this.records = [];
      observers.push(this);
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
    takeRecords() {
      return this.records.splice(0, this.records.length);
    }
  }

  const html = new MockElement('html');
  const body = new MockElement('body');
  html.appendChild(body);
  if (includeAtelierApp) {
    const app = new MockElement('div');
    app.id = 'atelier-app';
    body.appendChild(app);
  }

  function findById(root, id) {
    if (root.nodeType === 1 && root.id === id) return root;
    if (!root.childNodes) return null;
    for (const c of root.childNodes) {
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
    getElementById: (id) => findById(html, id),
    createElement: (tag) => new MockElement(tag),
    createTextNode: (text) => new MockText(text),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: (fn) => {
      const entry = { id: nextRafId++, fn, cancelled: false };
      rafQueue.push(entry);
      return entry.id;
    },
    cancelAnimationFrame: (id) => {
      for (const item of rafQueue) {
        if (item.id === id) item.cancelled = true;
      }
    },
    setTimeout,
    clearTimeout,
    WeakRef,
    WeakMap,
    Map,
    Set,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(HOST_I18N_SOURCE, ctx, { filename: 'host-i18n.js' });

  function el(tag, attrs = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    for (const child of children) {
      node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
    }
    return node;
  }

  return {
    api: sandbox.__AG_ATELIER_HOST_I18N__,
    sandbox,
    doc,
    body,
    el,
    observers,
    flushObservers,
    flushRaf,
    activeObserverCount: () => observers.filter((o) => o.active).length,
  };
}

test('Static hygiene: lean (< 45 KB), zero dependencies, zero HTML sinks, zero PII', () => {
  const bytes = Buffer.byteLength(HOST_I18N_SOURCE, 'utf8');
  assert.ok(bytes < 45 * 1024, `host-i18n.js should stay under 45 KB, got ${bytes} bytes`);
  assert.equal(/\binnerHTML\b/.test(HOST_I18N_SOURCE), false, 'Must not reference innerHTML');
  assert.equal(/\bouterHTML\b/.test(HOST_I18N_SOURCE), false, 'Must not reference outerHTML');
  assert.equal(/\binsertAdjacentHTML\b/.test(HOST_I18N_SOURCE), false, 'Must not reference insertAdjacentHTML');
  assert.equal(/\bdocument\.write\b/.test(HOST_I18N_SOURCE), false, 'Must not reference document.write');
  assert.equal(/\beval\s*\(/.test(HOST_I18N_SOURCE), false, 'Must not use eval');
  assert.equal(/\bnew\s+Function\b/.test(HOST_I18N_SOURCE), false, 'Must not use new Function');
  assert.equal(/\brequire\s*\(/.test(HOST_I18N_SOURCE), false, 'Must have zero require() dependencies');
  assert.equal(/^\s*import\s+/m.test(HOST_I18N_SOURCE), false, 'Must have zero ESM imports');

  // Verify every row in EXACT_ROWS has exact 6-column parity (en + vi/zh/es/fr/hi) and no duplicate keys
  const rowsMatch = /const EXACT_ROWS = `([\s\S]*?)`\.trim\(\)\.split\('\\n'\);/.exec(HOST_I18N_SOURCE);
  assert.ok(rowsMatch, 'EXACT_ROWS table must exist');
  const seenKeys = new Set();
  const rows = rowsMatch[1].trim().split('\n');
  assert.ok(rows.length >= 190, `Expected >=190 dictionary rows, got ${rows.length}`);
  for (const row of rows) {
    const cols = row.split('|');
    assert.equal(cols.length, 6, `Row must have 6 pipe-separated columns: ${row}`);
    for (const col of cols) {
      assert.ok(col.trim().length > 0, `Empty translation cell in row: ${row}`);
    }
    assert.equal(seenKeys.has(cols[0]), false, `Duplicate English key: ${cols[0]}`);
    seenKeys.add(cols[0]);
  }
});

test('Self-guards against initializing inside Antigravity Enhanced Config Studio', () => {
  const env1 = createMockEnv({ title: 'Antigravity Enhanced — Config Studio' });
  assert.equal(env1.api, undefined);

  const env2 = createMockEnv({ title: 'Antigravity', includeAtelierApp: true });
  assert.equal(env2.api, undefined);
});

test('translateText covers all 6 languages (en, vi, zh, es, fr, hi), templates, and guards', () => {
  const { api } = createMockEnv();
  assert.ok(api);
  assert.deepEqual([...api.SUPPORTED_LANGUAGES], ['en', 'vi', 'zh', 'es', 'fr', 'hi']);

  const nonEnLangs = ['vi', 'zh', 'es', 'fr', 'hi'];
  const coreLabels = [
    'Workspace',
    'View',
    'Window',
    'New Conversation',
    'Automations',
    'Customizations',
    'Projects',
    'Conversations',
    'Settings',
    'Search',
    'Create New Project',
    'Display Options',
    'Archive conversation',
    'Pin conversation',
    'More options',
    'Project options',
    'This Computer',
    'Local Checkout',
    'Ask anything, @ to mention, / for actions',
    'Extra High',
    'High',
    'Medium',
    'Low',
    'Turbo',
    'Planning',
    'Fast',
    'Send',
    'Stop',
    'Review',
    'Accept',
    'Reject',
    'Accept all',
    'Reject all',
    'Select Environment',
    'Attach',
    'Voice',
    'Model',
    'Reasoning Effort',
    'Orchestrator',
    'Copy',
    'Undo to this point',
    'Good response',
    'Bad response',
    'Show more',
    'Show less',
    'Files',
    'Browser',
    'Changes',
    'Diff',
    'Marketplace',
    'Installed',
    'Search customizations...',
    'Add',
    'Details',
    'Remove',
    'Enable',
    'Disable',
    'Create Automation',
    'Appearance',
    'Theme',
    'Account',
    'Keyboard Shortcuts',
    'Extensions',
    'Skills',
    'MCP Servers',
    'Rules',
    'Workflows',
    'Notifications',
    'Privacy',
    'About',
    'Cancel',
    'Confirm',
    'Save',
    'Delete',
    'Close',
    'Open',
    'Back',
    'Forward',
    'Refresh',
    'Reload',
    'Toggle Sidebar',
    'New Tab',
    'Open the Swarm UI',
  ];

  // Exact cognates that are genuinely identical in French/Spanish UI
  const ALLOWED_COGNATES = {
    fr: new Set(['Conversations', 'Extensions', 'Notifications', 'Plugins', 'Terminal', 'Console', 'Agent', 'Local', 'Plan', 'Hooks']),
    es: new Set(['General', 'Terminal', 'Error', 'Local', 'Manual', 'Chat', 'Plan', 'No']),
  };

  for (const label of coreLabels) {
    // English passthrough
    assert.equal(api.translateText(label, 'en'), label);
    for (const lang of nonEnLangs) {
      const translated = api.translateText(label, lang);
      assert.equal(typeof translated, 'string');
      assert.ok(translated.trim().length > 0, `Empty translation for "${label}" in ${lang}`);
      if (!(ALLOWED_COGNATES[lang] && ALLOWED_COGNATES[lang].has(label))) {
        assert.notEqual(translated, label, `Expected localized string for "${label}" in ${lang}`);
      }
    }
  }

  // Parameterized templates preserve dynamic tokens cleanly in all 5 non-English languages
  for (const lang of nonEnLangs) {
    const g1 = api.translateText("Good to see you, Alex. What's next?", lang);
    assert.ok(g1.includes('Alex'), `Greeting must preserve name in ${lang}: ${g1}`);
    assert.notEqual(g1, "Good to see you, Alex. What's next?");

    // Smart apostrophe normalization
    const g1Smart = api.translateText('Good to see you, Alex. What\u2019s next?', lang);
    assert.equal(g1Smart, g1);

    const g2 = api.translateText('Hey Alex, what should we build today?', lang);
    assert.ok(g2.includes('Alex'));
    assert.notEqual(g2, 'Hey Alex, what should we build today?');

    const thought = api.translateText('Thought for 14s', lang);
    assert.ok(thought.includes('14s'), `Thought duration must preserve 14s in ${lang}: ${thought}`);
    assert.notEqual(thought, 'Thought for 14s');

    const worked = api.translateText('Worked for 1m', lang);
    assert.ok(worked.includes('1m'));
    assert.notEqual(worked, 'Worked for 1m');

    const steps = api.translateText('5/5 steps', lang);
    assert.ok(steps.includes('5/5'));
    assert.notEqual(steps, '5/5 steps');

    const filesChanged = api.translateText('7 files changed', lang);
    assert.ok(filesChanged.includes('7'));
    assert.notEqual(filesChanged, '7 files changed');

    const subagents = api.translateText('5 subagents running', lang);
    assert.ok(subagents.includes('5'));
    assert.notEqual(subagents, '5 subagents running');

    const modelAria = api.translateText('Select model, current: Gemini 4 Neon Extra High', lang);
    assert.ok(modelAria.includes('Gemini 4 Neon Extra High'), `Must preserve model name in ${lang}`);
    assert.notEqual(modelAria, 'Select model, current: Gemini 4 Neon Extra High');

    const ago = api.translateText('6h ago', lang);
    assert.ok(ago.includes('6'));
    assert.notEqual(ago, '6h ago');
  }

  // Whitespace preservation & locale normalization (vi-VN, zh-CN, unknown -> en)
  assert.equal(api.translateText('  New Conversation  ', 'vi-VN'), '  Cuộc trò chuyện mới  ');
  assert.equal(api.translateText('Settings', 'zh-CN'), '设置');
  assert.equal(api.translateText('Settings', 'xx-YY'), 'Settings');

  // Model names, git branches, file paths, and URLs remain untouched
  for (const untouched of [
    'Antigravity',
    'Gemini 4 Neon',
    'Claude 3.7 Sonnet',
    'GPT-4o',
    'DeepSeek R1',
    'main',
    'feat/host-i18n',
    'C:\\workspace\\src\\app.js',
    '/Users/alex/project/README.md',
    'https://example.com/settings',
  ]) {
    for (const lang of nonEnLangs) {
      assert.equal(api.translateText(untouched, lang), untouched, `Must never translate "${untouched}" in ${lang}`);
    }
  }
});

test('Live DOM switching EN -> VI -> ZH -> ES -> FR -> HI -> EN translates cleanly and restores 100% verbatim', () => {
  const { api, body, el, activeObserverCount } = createMockEnv();

  const menuBtn = el('button', { 'data-testid': 'title-menu-bar-item' }, ['Workspace']);
  const navNew = el('span', {}, ['New Conversation']);
  const greeting = el('h1', { 'data-testid': 'home-greeting' }, ["Good to see you, Alex. What's next?"]);
  const thought = el('span', { 'data-testid': 'worked-for-collapsible' }, ['Thought for 14s']);
  const modelSpan = el('span', { 'data-testid': 'model-selector-trigger' }, ['Gemini 4 Neon']);
  const effortSpan = el('span', {}, ['Extra High']);
  const composerTextarea = el(
    'textarea',
    {
      placeholder: 'Ask anything, @ to mention, / for actions',
      'aria-label': 'Message input',
      title: 'Send',
    },
    ['Settings']
  );
  const contentEditable = el(
    'div',
    {
      contenteditable: 'true',
      'data-placeholder': 'Ask anything...',
      'aria-label': 'Message input',
    },
    ['Cancel']
  );
  const archiveBtn = el('button', {
    'data-testid': 'conversation-archive-button',
    'aria-label': 'Archive conversation',
    title: 'Archive',
  });

  body.appendChild(menuBtn);
  body.appendChild(navNew);
  body.appendChild(greeting);
  body.appendChild(thought);
  body.appendChild(modelSpan);
  body.appendChild(effortSpan);
  body.appendChild(composerTextarea);
  body.appendChild(contentEditable);
  body.appendChild(archiveBtn);

  // Initially inactive with 0 observers
  assert.equal(activeObserverCount(), 0);
  assert.deepEqual({ ...api.getState() }, { lang: 'en', enabled: false, translatedNodesCount: 0 });

  // Cycle through all 5 non-English languages without returning to EN in between (verifies zero double-translation!)
  const expectedByLang = {
    vi: {
      menu: 'Không gian làm việc',
      nav: 'Cuộc trò chuyện mới',
      greetingContains: 'Alex',
      thoughtContains: '14s',
      effort: 'Rất cao',
      placeholder: 'Hỏi bất cứ điều gì, @ để nhắc đến, / để chọn lệnh',
      cePlaceholder: 'Hỏi bất cứ điều gì...',
      archiveAria: 'Lưu trữ cuộc trò chuyện',
    },
    zh: {
      menu: '工作区',
      nav: '新对话',
      greetingContains: 'Alex',
      thoughtContains: '14s',
      effort: '超高',
      placeholder: '随便问点什么，@ 提及内容，/ 触发操作',
      cePlaceholder: '随便问点什么...',
      archiveAria: '归档对话',
    },
    es: {
      menu: 'Espacio de trabajo',
      nav: 'Nueva conversación',
      greetingContains: 'Alex',
      thoughtContains: '14s',
      effort: 'Muy alto',
      placeholder: 'Pregunta lo que quieras, @ para mencionar, / para acciones',
      cePlaceholder: 'Pregunta lo que quieras...',
      archiveAria: 'Archivar conversación',
    },
    fr: {
      menu: 'Espace de travail',
      nav: 'Nouvelle conversation',
      greetingContains: 'Alex',
      thoughtContains: '14s',
      effort: 'Très élevé',
      placeholder: 'Demandez n’importe quoi, @ pour mentionner, / pour les actions',
      cePlaceholder: 'Demandez n’importe quoi...',
      archiveAria: 'Archiver la conversation',
    },
    hi: {
      menu: 'वर्कस्पेस',
      nav: 'नई बातचीत',
      greetingContains: 'Alex',
      thoughtContains: '14s',
      effort: 'अति उच्च',
      placeholder: 'कुछ भी पूछें, उल्लेख के लिए @, क्रियाओं के लिए /',
      cePlaceholder: 'कुछ भी पूछें...',
      archiveAria: 'बातचीत संग्रहित करें',
    },
  };

  for (const [lang, exp] of Object.entries(expectedByLang)) {
    const st = api.setLanguage(lang, true);
    assert.equal(st.lang, lang);
    assert.equal(st.enabled, true);
    assert.ok(st.translatedNodesCount >= 8, `Expected >=8 translated nodes in ${lang}, got ${st.translatedNodesCount}`);
    assert.equal(activeObserverCount(), 1, 'Should maintain exactly one active MutationObserver');

    assert.equal(menuBtn.childNodes[0].nodeValue, exp.menu);
    assert.equal(navNew.childNodes[0].nodeValue, exp.nav);
    assert.ok(greeting.childNodes[0].nodeValue.includes(exp.greetingContains));
    assert.notEqual(greeting.childNodes[0].nodeValue, "Good to see you, Alex. What's next?");
    assert.ok(thought.childNodes[0].nodeValue.includes(exp.thoughtContains));
    assert.equal(effortSpan.childNodes[0].nodeValue, exp.effort);
    assert.equal(modelSpan.childNodes[0].nodeValue, 'Gemini 4 Neon');

    // Safe attributes translated, editable text content strictly untouched!
    assert.equal(composerTextarea.getAttribute('placeholder'), exp.placeholder);
    assert.equal(composerTextarea.childNodes[0].nodeValue, 'Settings');
    assert.equal(contentEditable.getAttribute('data-placeholder'), exp.cePlaceholder);
    assert.equal(contentEditable.childNodes[0].nodeValue, 'Cancel');
    assert.equal(archiveBtn.getAttribute('aria-label'), exp.archiveAria);
  }

  // Switch back to 'en' -> 100% verbatim restoration + observer completely disconnected!
  const restored = api.setLanguage('en', true);
  assert.deepEqual({ ...restored }, { lang: 'en', enabled: true, translatedNodesCount: 0 });
  assert.equal(activeObserverCount(), 0, 'Observer must disconnect completely when lang === "en"');

  assert.equal(menuBtn.childNodes[0].nodeValue, 'Workspace');
  assert.equal(navNew.childNodes[0].nodeValue, 'New Conversation');
  assert.equal(greeting.childNodes[0].nodeValue, "Good to see you, Alex. What's next?");
  assert.equal(thought.childNodes[0].nodeValue, 'Thought for 14s');
  assert.equal(effortSpan.childNodes[0].nodeValue, 'Extra High');
  assert.equal(composerTextarea.getAttribute('placeholder'), 'Ask anything, @ to mention, / for actions');
  assert.equal(composerTextarea.getAttribute('aria-label'), 'Message input');
  assert.equal(composerTextarea.getAttribute('title'), 'Send');
  assert.equal(contentEditable.getAttribute('data-placeholder'), 'Ask anything...');
  assert.equal(archiveBtn.getAttribute('aria-label'), 'Archive conversation');
  assert.equal(archiveBtn.getAttribute('title'), 'Archive');
});

test('React-safe dynamic updates: adopts new text/attributes, coalesces newly added nodes, and restores cleanly on destroy()', () => {
  const { api, body, el, flushRaf, activeObserverCount } = createMockEnv();

  const actionBtn = el('button', { 'aria-label': 'Pin conversation' }, ['Send']);
  const dynamicLabel = el('span', {}, ['Settings']);
  body.appendChild(actionBtn);
  body.appendChild(dynamicLabel);

  api.setLanguage('vi', true);
  assert.equal(actionBtn.childNodes[0].nodeValue, 'Gửi');
  assert.equal(actionBtn.getAttribute('aria-label'), 'Ghim cuộc trò chuyện');
  assert.equal(dynamicLabel.childNodes[0].nodeValue, 'Cài đặt');

  // 1. React updates button text "Send" -> "Stop" and aria-label "Pin conversation" -> "Unpin conversation"
  actionBtn.childNodes[0].nodeValue = 'Stop';
  actionBtn.setAttribute('aria-label', 'Unpin conversation');
  // 2. React updates dynamicLabel to an untranslatable custom user label
  dynamicLabel.childNodes[0].nodeValue = 'CustomWorkspaceTag';
  // 3. React mounts a new popover menu into the DOM
  const newMenu = el('div', { role: 'menu' }, [
    el('button', {}, ['Customizations']),
    el('button', {}, ['Create Automation']),
  ]);
  body.appendChild(newMenu);

  flushRaf();

  assert.equal(actionBtn.childNodes[0].nodeValue, 'Dừng');
  assert.equal(actionBtn.getAttribute('aria-label'), 'Bỏ ghim cuộc trò chuyện');
  assert.equal(dynamicLabel.childNodes[0].nodeValue, 'CustomWorkspaceTag');
  assert.equal(newMenu.childNodes[0].childNodes[0].nodeValue, 'Tùy chỉnh');
  assert.equal(newMenu.childNodes[1].childNodes[0].nodeValue, 'Tạo tự động hóa');

  // Switch to Japanese-unsupported -> 'en', or call destroy() -> must restore the NEW React originals ('Stop', 'Unpin conversation'), NOT stale 'Send'!
  api.destroy();
  assert.equal(activeObserverCount(), 0);
  assert.deepEqual({ ...api.getState() }, { lang: 'en', enabled: false, translatedNodesCount: 0 });
  assert.equal(actionBtn.childNodes[0].nodeValue, 'Stop');
  assert.equal(actionBtn.getAttribute('aria-label'), 'Unpin conversation');
  assert.equal(dynamicLabel.childNodes[0].nodeValue, 'CustomWorkspaceTag');
  assert.equal(newMenu.childNodes[0].childNodes[0].nodeValue, 'Customizations');
  assert.equal(newMenu.childNodes[1].childNodes[0].nodeValue, 'Create Automation');

  // Calling destroy() a second time is safely idempotent
  api.destroy();
  assert.equal(actionBtn.childNodes[0].nodeValue, 'Stop');
});

test('Strict user-content exclusion protects Atelier UI, code/pre, Monaco, xterm, project names, and conversation prose', () => {
  const { api, body, el } = createMockEnv();

  const atelierPanel = el('div', { id: 'ag-atelier-panel-host' }, [el('button', { title: 'Settings' }, ['Settings'])]);
  const atelierWallpaper = el('div', { id: 'ag-atelier-wallpaper-root' }, [el('span', {}, ['Cancel'])]);
  const atelierPopover = el('div', { id: 'ag-atelier-context-popover' }, [el('span', {}, ['Files'])]);
  const atelierQuota = el('div', { id: 'ag-atelier-model-quota-bar' }, [el('span', {}, ['Refresh'])]);

  const codeEl = el('code', {}, ['Settings']);
  const preEl = el('pre', {}, ['New Conversation']);
  const scriptEl = el('script', {}, ['Cancel']);
  const styleEl = el('style', {}, ['Theme']);
  const svgEl = el('svg', {}, [el('text', {}, ['Save'])]);
  const monacoEl = el('div', { class: 'monaco-editor' }, [el('span', {}, ['Settings'])]);
  const xtermEl = el('div', { class: 'xterm' }, [el('span', {}, ['Terminal'])]);

  const userBubble = el('div', { 'data-testid': 'user-message-bubble' }, [el('p', {}, ['New Conversation'])]);
  const proseBlock = el('div', { class: 'prose' }, [el('p', {}, ['Customizations'])]);
  const markdownBlock = el('div', { class: 'markdown' }, [el('p', {}, ['Automations'])]);

  // Real Antigravity agent response: chrome outside .select-text translates; prose inside .select-text is strictly skipped!
  const agentWorked = el('button', { 'data-testid': 'worked-for-collapsible' }, [el('span', {}, ['Worked for 2m'])]);
  const agentProse = el('div', { class: 'text-base leading-relaxed select-text' }, [
    el('p', {}, ['Settings']),
    el('button', { 'aria-label': 'Copy code' }, []),
  ]);
  const agentResponse = el('div', { 'data-testid': 'agent-response' }, [agentWorked, agentProse]);

  // Sidebar conversation row: user title skipped, action button aria-label translated!
  const convTitle = el('span', {}, ['Settings']);
  const convPinBtn = el('button', { 'data-testid': 'conversation-pin-button', 'aria-label': 'Pin conversation' });
  const convRow = el('div', { 'data-testid': 'conversation-row-sidebar' }, [convTitle, convPinBtn]);

  // Project header: user project folder name skipped, action button aria-label translated!
  const projectTitle = el('span', {}, ['Customizations']);
  const projectOptsBtn = el('button', { 'aria-label': 'Project options' });
  const projectNewConvLink = el('a', { 'aria-label': 'New Conversation in Project' });
  const projectHeader = el('div', { 'data-testid': 'project-header' }, [
    projectTitle,
    projectOptsBtn,
    projectNewConvLink,
  ]);

  for (const node of [
    atelierPanel,
    atelierWallpaper,
    atelierPopover,
    atelierQuota,
    codeEl,
    preEl,
    scriptEl,
    styleEl,
    svgEl,
    monacoEl,
    xtermEl,
    userBubble,
    proseBlock,
    markdownBlock,
    agentResponse,
    convRow,
    projectHeader,
  ]) {
    body.appendChild(node);
  }

  api.setLanguage('vi', true);

  // All excluded nodes remain 100% untouched
  assert.equal(atelierPanel.childNodes[0].childNodes[0].nodeValue, 'Settings');
  assert.equal(atelierPanel.childNodes[0].getAttribute('title'), 'Settings');
  assert.equal(atelierWallpaper.childNodes[0].childNodes[0].nodeValue, 'Cancel');
  assert.equal(atelierPopover.childNodes[0].childNodes[0].nodeValue, 'Files');
  assert.equal(atelierQuota.childNodes[0].childNodes[0].nodeValue, 'Refresh');
  assert.equal(codeEl.childNodes[0].nodeValue, 'Settings');
  assert.equal(preEl.childNodes[0].nodeValue, 'New Conversation');
  assert.equal(scriptEl.childNodes[0].nodeValue, 'Cancel');
  assert.equal(styleEl.childNodes[0].nodeValue, 'Theme');
  assert.equal(svgEl.childNodes[0].childNodes[0].nodeValue, 'Save');
  assert.equal(monacoEl.childNodes[0].childNodes[0].nodeValue, 'Settings');
  assert.equal(xtermEl.childNodes[0].childNodes[0].nodeValue, 'Terminal');
  assert.equal(userBubble.childNodes[0].childNodes[0].nodeValue, 'New Conversation');
  assert.equal(proseBlock.childNodes[0].childNodes[0].nodeValue, 'Customizations');
  assert.equal(markdownBlock.childNodes[0].childNodes[0].nodeValue, 'Automations');

  // Agent response prose skipped, while chrome outside .select-text & button aria-label translate
  assert.equal(agentProse.childNodes[0].childNodes[0].nodeValue, 'Settings');
  assert.equal(agentProse.childNodes[1].getAttribute('aria-label'), 'Sao chép mã');
  assert.equal(agentWorked.childNodes[0].childNodes[0].nodeValue, 'Đã làm việc trong 2m');

  // Sidebar conversation title & project folder name skipped, while action aria-labels translate AND re-translate across languages
  assert.equal(convTitle.childNodes[0].nodeValue, 'Settings');
  assert.equal(convPinBtn.getAttribute('aria-label'), 'Ghim cuộc trò chuyện');
  assert.equal(projectTitle.childNodes[0].nodeValue, 'Customizations');
  assert.equal(projectOptsBtn.getAttribute('aria-label'), 'Tùy chọn dự án');
  assert.equal(projectNewConvLink.getAttribute('aria-label'), 'Cuộc trò chuyện mới trong dự án');

  // Switching VI -> ZH also updates projectNewConvLink cleanly from its stored original
  api.setLanguage('zh', true);
  assert.equal(projectTitle.childNodes[0].nodeValue, 'Customizations');
  assert.equal(projectNewConvLink.getAttribute('aria-label'), '在项目中新建对话');

  // Switching enabled=false restores everything and disconnects observer
  api.setLanguage('zh', false);
  assert.equal(projectNewConvLink.getAttribute('aria-label'), 'New Conversation in Project');
  assert.equal(agentWorked.childNodes[0].childNodes[0].nodeValue, 'Worked for 2m');
  assert.deepEqual({ ...api.getState() }, { lang: 'zh', enabled: false, translatedNodesCount: 0 });
});

test('Antigravity v2.39-v2.42 UI labels translate across all 6 languages', () => {
  const { api } = createMockEnv();
  const v44Labels = [
    'Request Review',
    'Extra',
    'Pinned',
    'Customize Sidebar',
    'Scroll to Top',
    'Mute Tab',
    'Add to Chat',
    'Fork Conversation',
    'Needs review',
    'API Keys',
    'Run now',
  ];
  for (const lang of ['vi', 'zh', 'es', 'fr', 'hi']) {
    for (const label of v44Labels) {
      const translated = api.translateText(label, lang);
      assert.ok(translated && translated.length > 0, `Empty translation for ${label} in ${lang}`);
      if (!(label === 'Extra' && (lang === 'es' || lang === 'fr'))) {
        assert.notEqual(translated, label, `Expected ${label} to translate in ${lang}`);
      }
    }
  }
});
