import { DICT } from './i18n.js';
import { renderWallpaperTab } from './wallpaper-ui.js';

export function el(tag, attrs, children) {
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
    for (const child of children) {
      if (child === undefined || child === null) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function makeChevronSvg() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'm3-dropdown-chevron');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M6 9l6 6 6-6');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function closeAllDropdowns(except = null) {
  for (const node of document.querySelectorAll('.m3-dropdown.open')) {
    if (node !== except) {
      node.classList.remove('open');
      const btn = node.querySelector('.m3-dropdown-trigger');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  }
}

document.addEventListener('click', (ev) => {
  const host = ev.target?.closest?.('.m3-dropdown');
  if (!host) closeAllDropdowns();
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeAllDropdowns();
});

export function makeCustomSelect({ value, options, onChange }) {
  const current = options.find((o) => String(o.value) === String(value)) || options[0] || { value: '', label: '' };
  const wrap = el('div', { className: 'm3-dropdown' });

  const trigger = el(
    'button',
    {
      type: 'button',
      className: 'm3-dropdown-trigger',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      onClick: (ev) => {
        ev.stopPropagation();
        const willOpen = !wrap.classList.contains('open');
        closeAllDropdowns(willOpen ? wrap : null);
        wrap.classList.toggle('open', willOpen);
        trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      },
    },
    [el('span', { className: 'm3-dropdown-label', textContent: current.label }), makeChevronSvg()]
  );

  const menu = el(
    'div',
    { className: 'm3-dropdown-menu', role: 'listbox' },
    options.map((opt) => {
      const isActive = String(opt.value) === String(value);
      return el(
        'button',
        {
          type: 'button',
          role: 'option',
          className: `m3-dropdown-item${isActive ? ' active' : ''}`,
          'aria-selected': isActive ? 'true' : 'false',
          onClick: () => {
            closeAllDropdowns();
            if (String(opt.value) !== String(value)) {
              onChange(opt.value);
            }
          },
        },
        [
          el('span', { textContent: opt.label }),
          isActive ? el('span', { className: 'm3-dropdown-check', textContent: '✓' }) : null,
        ]
      );
    })
  );

  wrap.appendChild(trigger);
  wrap.appendChild(menu);
  return wrap;
}

function makeDesktopWindowSvg(className) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', '3');
  rect.setAttribute('y', '4');
  rect.setAttribute('width', '18');
  rect.setAttribute('height', '14');
  rect.setAttribute('rx', '2.5');
  rect.setAttribute('fill', 'none');
  rect.setAttribute('stroke', 'currentColor');
  rect.setAttribute('stroke-width', '1.9');
  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('d', 'M8 21h8M12 18v3');
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', 'currentColor');
  line.setAttribute('stroke-width', '1.9');
  line.setAttribute('stroke-linecap', 'round');
  svg.appendChild(rect);
  svg.appendChild(line);
  return svg;
}

function detectNativeDesktopMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('desktop') === '1') return true;
  } catch {
    // Ignore malformed query
  }
  return /AntigravityEnhancedDesktop\//i.test(navigator.userAgent || '');
}

const IS_NATIVE_DESKTOP = detectNativeDesktopMode();
document.documentElement.dataset.desktopMode = IS_NATIVE_DESKTOP ? 'native' : 'browser';

const state = {
  activeTab: 'theme',
  payload: null,
  weScan: null,
  weSearch: '',
  weFilter: 'all',
  lookupResult: null,
  customCssDraft: '',
  capturingId: '',
  autostart: null,
  autostartLoading: false,
  autostartBusy: false,
  autostartError: '',
  desktopMode: IS_NATIVE_DESKTOP,
  desktopStatus: null,
  openingDesktopApp: false,
};

const topbarActions = document.getElementById('topbar-actions');
const tabBar = document.getElementById('tab-bar');
const tabBody = document.getElementById('tab-body');
const toastContainer = document.getElementById('toast-container');

function t() {
  const lang = state.payload?.config?.ui?.language === 'en' ? 'en' : 'vi';
  return DICT[lang];
}

export function showToast(message) {
  const node = el('div', { className: 'toast', textContent: message });
  toastContainer.appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

export async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function patchConfig(patch, toastMsg) {
  try {
    const data = await apiJson('/api/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    applyPayload(data);
    if (toastMsg) showToast(toastMsg);
  } catch (err) {
    showToast(err.message);
  }
}

export function applyPayload(payload) {
  const prevCss = state.payload?.customCss;
  state.payload = payload;
  if (typeof payload.customCss === 'string' && prevCss !== payload.customCss) {
    state.customCssDraft = payload.customCss;
  }
  renderAll();
}

function renderTopbar() {
  const tr = t();
  const cfg = state.payload.config;
  const lang = cfg.ui.language === 'en' ? 'en' : 'vi';
  const cdp = state.payload.cdpStatus || {};
  document.documentElement.lang = lang;
  document.getElementById('brand-sub').textContent = tr.brandSub;

  while (topbarActions.firstChild) topbarActions.removeChild(topbarActions.firstChild);

  if (state.desktopMode) {
    topbarActions.appendChild(
      el('span', { className: 'badge native-app-pill', title: 'Antigravity Enhanced Native Desktop App' }, [
        makeDesktopWindowSvg('native-app-icon'),
        el('span', { textContent: 'Native App' }),
      ])
    );
  } else if (state.desktopStatus?.supported) {
    const openBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn sm tonal desktop-open-btn',
        onClick: async () => {
          if (state.openingDesktopApp) return;
          state.openingDesktopApp = true;
          renderTopbar();
          try {
            const res = await apiJson('/api/studio/open', { method: 'POST' });
            showToast(
              lang === 'en'
                ? res.focused
                  ? 'Focused Native Desktop App'
                  : 'Opened Native Desktop App'
                : res.focused
                  ? 'Đã chuyển tới App Desktop'
                  : 'Đã mở App Desktop'
            );
          } catch (err) {
            showToast(err.message);
          } finally {
            state.openingDesktopApp = false;
            renderTopbar();
          }
        },
      },
      [
        makeDesktopWindowSvg('desktop-open-icon'),
        el('span', {
          textContent:
            state.openingDesktopApp
              ? lang === 'en'
                ? 'Opening…'
                : 'Đang mở…'
              : lang === 'en'
                ? 'Open Desktop App'
                : 'Mở App Desktop',
        }),
      ]
    );
    openBtn.disabled = state.openingDesktopApp;
    topbarActions.appendChild(openBtn);
  }

  topbarActions.appendChild(
    el('span', {
      className: `badge ${cdp.connected ? 'ok' : 'warn'}`,
      textContent: cdp.connected ? `${tr.cdpConnected} (${cdp.targetCount})` : tr.cdpDisconnected,
    })
  );

  topbarActions.appendChild(
    el('div', { className: 'lang-group', role: 'group', 'aria-label': 'Language' }, [
      el('button', {
        type: 'button',
        className: `lang-btn${lang === 'en' ? ' active' : ''}`,
        textContent: 'EN',
        onClick: () => lang !== 'en' && patchConfig({ ui: { language: 'en' } }),
      }),
      el('button', {
        type: 'button',
        className: `lang-btn${lang === 'vi' ? ' active' : ''}`,
        textContent: 'VI',
        onClick: () => lang !== 'vi' && patchConfig({ ui: { language: 'vi' } }),
      }),
    ])
  );

  topbarActions.appendChild(
    el('button', {
      type: 'button',
      className: 'btn sm danger',
      textContent: tr.resetBtn,
      onClick: async () => {
        const data = await apiJson('/api/config/reset', { method: 'POST' });
        applyPayload(data);
        showToast(tr.toast.resetDone);
      },
    })
  );
}

function renderTabs() {
  const tr = t();
  const defs = [
    ['theme', tr.tabs.theme],
    ['wallpaper', tr.tabs.wallpaper],
    ['css', tr.tabs.css],
    ['status', tr.tabs.status],
  ];
  while (tabBar.firstChild) tabBar.removeChild(tabBar.firstChild);
  for (const [id, label] of defs) {
    tabBar.appendChild(
      el('button', {
        type: 'button',
        className: `tab-btn${state.activeTab === id ? ' active' : ''}`,
        textContent: label,
        onClick: () => {
          state.activeTab = id;
          renderAll();
          if (id === 'wallpaper' && !state.weScan) {
            refreshWeScan();
          } else if (id === 'status' && !state.autostart && !state.autostartLoading) {
            refreshAutostartStatus();
          }
        },
      })
    );
  }
}

function makeToggleRow(label, desc, checked, onChange) {
  const input = el('input', { type: 'checkbox', className: 'switch' });
  input.checked = Boolean(checked);
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { className: 'field-row' }, [
    el('div', { className: 'field-col' }, [
      el('span', { className: 'field-label', textContent: label }),
      desc ? el('span', { className: 'field-hint', textContent: desc }) : null,
    ]),
    input,
  ]);
}

function makeRangeField(label, value, unit, min, max, step, onCommit) {
  const valEl = el('span', { className: 'badge', textContent: `${value}${unit}` });
  const slider = el('input', { type: 'range', min: String(min), max: String(max), step: String(step) });
  slider.value = String(value);
  slider.addEventListener('input', () => {
    valEl.textContent = `${slider.value}${unit}`;
  });
  slider.addEventListener('change', () => onCommit(Number(slider.value)));

  return el('div', { className: 'field-col' }, [
    el('div', { className: 'field-row' }, [el('span', { className: 'field-label', textContent: label }), valEl]),
    slider,
  ]);
}

function renderThemeTab() {
  const tr = t();
  const cfg = state.payload.config;
  const lang = cfg.ui.language === 'en' ? 'en' : 'vi';
  const presets = state.payload.presets || [];

  const mainCard = el('div', { className: 'card' }, [
    makeToggleRow(tr.theme.enableTitle, tr.theme.enableDesc, cfg.theme.enabled, (v) =>
      patchConfig({ theme: { enabled: v } }, tr.toast.saved)
    ),
    makeToggleRow(tr.theme.quickLauncher, '', cfg.ui.showQuickLauncher, (v) =>
      patchConfig({ ui: { showQuickLauncher: v } }, tr.toast.saved)
    ),
  ]);

  const presetCards = presets.map((p) => {
    const swatches = (p.swatches || []).map((hex) => el('span', { className: 'swatch-chip', style: { background: hex } }));
    return el(
      'button',
      {
        type: 'button',
        className: `preset-card${cfg.theme.preset === p.id ? ' active' : ''}`,
        onClick: () =>
          patchConfig(
            {
              theme: {
                preset: p.id,
                ...(p.appearance === 'light' ? { lightPreset: p.id } : { darkPreset: p.id }),
              },
            },
            tr.toast.saved
          ),
      },
      [
        el('div', { className: 'field-row' }, [
          el('strong', { textContent: p.name[lang] || p.id }),
          el('span', { className: 'badge', textContent: p.appearance }),
        ]),
        el('div', { className: 'swatch-strip' }, swatches),
        el('div', { className: 'field-hint', textContent: p.description[lang] || '' }),
      ]
    );
  });

  const modeSelect = makeCustomSelect({
    value: cfg.theme.mode,
    options: [
      { value: 'auto', label: tr.theme.modeAuto },
      { value: 'dark', label: tr.theme.modeDark },
      { value: 'light', label: tr.theme.modeLight },
    ],
    onChange: (v) => patchConfig({ theme: { mode: v } }, tr.toast.saved),
  });

  const colorPicker = el('input', { type: 'color', value: cfg.theme.accentColor || '#38BDF8' });
  colorPicker.addEventListener('change', () =>
    patchConfig({ theme: { accentColor: colorPicker.value.toUpperCase() } }, tr.toast.saved)
  );

  const presetsCard = el('div', { className: 'card' }, [
    el('h3', { className: 'card-title', textContent: tr.theme.presetsTitle }),
    el('div', { className: 'preset-grid' }, presetCards),
    el('div', { className: 'grid-2' }, [
      el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.theme.modeTitle }), modeSelect]),
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.accentTitle }),
        el('div', { className: 'field-row' }, [
          colorPicker,
          el('span', { className: 'badge', textContent: cfg.theme.accentColor || tr.theme.accentPresetDefault }),
          el('button', {
            type: 'button',
            className: 'btn sm',
            textContent: tr.theme.accentReset,
            onClick: () => patchConfig({ theme: { accentColor: '' } }, tr.toast.saved),
          }),
        ]),
      ]),
    ]),
  ]);

  const sansInput = el('input', {
    type: 'text',
    className: 'input',
    value: cfg.theme.fontSans,
    placeholder: "'Inter', 'Segoe UI', system-ui, sans-serif",
  });
  sansInput.addEventListener('change', () => patchConfig({ theme: { fontSans: sansInput.value } }, tr.toast.saved));

  const monoInput = el('input', {
    type: 'text',
    className: 'input',
    value: cfg.theme.fontMono,
    placeholder: "'JetBrains Mono', 'Cascadia Code', monospace",
  });
  monoInput.addEventListener('change', () => patchConfig({ theme: { fontMono: monoInput.value } }, tr.toast.saved));

  const widthVal = ['720', '860', '1040', '1240', 'full'].includes(cfg.theme.chatMaxWidth)
    ? cfg.theme.chatMaxWidth
    : '860';
  const widthSelect = makeCustomSelect({
    value: widthVal,
    options: [
      { value: '720', label: '720 px' },
      { value: '860', label: '860 px' },
      { value: '1040', label: '1040 px' },
      { value: '1240', label: '1240 px' },
      { value: 'full', label: tr.theme.chatFull },
    ],
    onChange: (v) => patchConfig({ theme: { chatMaxWidth: v } }, tr.toast.saved),
  });

  const typoCard = el('div', { className: 'card' }, [
    el('h3', { className: 'card-title', textContent: tr.theme.typographyTitle }),
    el('div', { className: 'grid-2' }, [
      el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.theme.fontSans }), sansInput]),
      el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.theme.fontMono }), monoInput]),
    ]),
    el('div', { className: 'grid-2' }, [
      makeRangeField(tr.theme.fontSize, cfg.theme.fontSize, 'px', 12, 18, 1, (v) =>
        patchConfig({ theme: { fontSize: v } }, tr.toast.saved)
      ),
      el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.theme.chatWidth }), widthSelect]),
    ]),
  ]);

  const glassCard = el('div', { className: 'card' }, [
    el('h3', { className: 'card-title', textContent: tr.theme.glassTitle }),
    makeToggleRow(tr.theme.glassEnable, '', cfg.theme.glassEnabled, (v) =>
      patchConfig({ theme: { glassEnabled: v } }, tr.toast.saved)
    ),
    el('div', { className: 'grid-2' }, [
      makeRangeField(tr.theme.glassBlur, cfg.theme.glassBlur, 'px', 0, 32, 1, (v) =>
        patchConfig({ theme: { glassBlur: v } }, tr.toast.saved)
      ),
      makeRangeField(tr.theme.surfaceOpacity, cfg.theme.surfaceOpacity, '', 0.18, 1, 0.02, (v) =>
        patchConfig({ theme: { surfaceOpacity: v } }, tr.toast.saved)
      ),
    ]),
  ]);

  const compCfg = cfg.composer || {};
  const ctxStyleSelect = makeCustomSelect({
    value: compCfg.contextMeterStyle || 'pill',
    options: [
      { value: 'pill', label: tr.theme.contextStylePill },
      { value: 'ring', label: tr.theme.contextStyleRing },
      { value: 'bar', label: tr.theme.contextStyleBar },
    ],
    onChange: (v) => patchConfig({ composer: { contextMeterStyle: v } }, tr.toast.saved),
  });

  const ctxMaxSelect = makeCustomSelect({
    value: String(compCfg.contextMaxTokensOverride || 0),
    options: [
      { value: '0', label: tr.theme.contextMaxAuto },
      { value: '128000', label: '128K' },
      { value: '200000', label: '200K' },
      { value: '512000', label: '512K' },
      { value: '1000000', label: '1M' },
    ],
    onChange: (v) => patchConfig({ composer: { contextMaxTokensOverride: Number(v) } }, tr.toast.saved),
  });

  const logoSpeedSelect = makeCustomSelect({
    value: cfg.theme.animatedLogoSpeed || 'normal',
    options: [
      { value: 'slow', label: tr.theme.speedSlow },
      { value: 'normal', label: tr.theme.speedNormal },
      { value: 'fast', label: tr.theme.speedFast },
    ],
    onChange: (v) => patchConfig({ theme: { animatedLogoSpeed: v } }, tr.toast.saved),
  });

  const composerCard = el('div', { className: 'card' }, [
    el('h3', { className: 'card-title', textContent: tr.theme.composerTitle }),
    makeToggleRow(tr.theme.animatedAppLogo, '', cfg.theme.animatedAppLogo !== false, (v) =>
      patchConfig({ theme: { animatedAppLogo: v } }, tr.toast.saved)
    ),
    el('div', { className: 'field-col' }, [
      el('span', { className: 'field-label', textContent: tr.theme.animatedLogoSpeed }),
      logoSpeedSelect,
    ]),
    makeToggleRow(tr.theme.showContextMeter, '', compCfg.showContextMeter !== false, (v) =>
      patchConfig({ composer: { showContextMeter: v } }, tr.toast.saved)
    ),
    el('div', { className: 'grid-2' }, [
      el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.theme.contextStyle }), ctxStyleSelect]),
      el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.theme.contextMaxOverride }), ctxMaxSelect]),
    ]),
    makeToggleRow(tr.theme.showModelLogos, '', compCfg.showModelLogos !== false, (v) =>
      patchConfig({ composer: { showModelLogos: v } }, tr.toast.saved)
    ),
    makeRangeField(tr.theme.modelLogoSize, compCfg.modelLogoSize || 16, 'px', 12, 22, 1, (v) =>
      patchConfig({ composer: { modelLogoSize: v } }, tr.toast.saved)
    ),
  ]);

  tabBody.appendChild(mainCard);
  tabBody.appendChild(presetsCard);
  tabBody.appendChild(typoCard);
  tabBody.appendChild(glassCard);
  tabBody.appendChild(composerCard);
}

function renderCssTab() {
  const tr = t();
  const cfg = state.payload.config;
  const editor = el('textarea', { className: 'textarea', spellcheck: 'false' });
  editor.value = state.customCssDraft;
  editor.addEventListener('input', () => {
    state.customCssDraft = editor.value;
  });
  editor.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab') {
      ev.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = `${editor.value.slice(0, start)}  ${editor.value.slice(end)}`;
      editor.selectionStart = editor.selectionEnd = start + 2;
      state.customCssDraft = editor.value;
    }
  });

  const card = el('div', { className: 'card' }, [
    el('div', null, [
      el('h3', { className: 'card-title', textContent: tr.css.title }),
      el('p', { className: 'card-desc', textContent: tr.css.desc }),
    ]),
    makeToggleRow(tr.css.enable, '', cfg.theme.customCssEnabled, (v) =>
      patchConfig({ theme: { customCssEnabled: v } }, tr.toast.saved)
    ),
    editor,
    el('div', { className: 'field-row' }, [
      el('button', {
        type: 'button',
        className: 'btn',
        textContent: tr.css.snippetBtn,
        onClick: () => {
          const snippet = `\nhtml[data-ag-atelier="on"] [data-testid="agent-input-box"] {\n  border-radius: 16px;\n}\n`;
          state.customCssDraft = `${state.customCssDraft}${snippet}`;
          editor.value = state.customCssDraft;
        },
      }),
      el('button', {
        type: 'button',
        className: 'btn primary',
        textContent: tr.css.saveBtn,
        onClick: async () => {
          const data = await apiJson('/api/custom-css', {
            method: 'PUT',
            body: JSON.stringify({ customCss: state.customCssDraft }),
          });
          applyPayload(data);
          showToast(tr.toast.cssSaved);
        },
      }),
    ]),
  ]);

  tabBody.appendChild(card);
}

async function refreshAutostartStatus() {
  state.autostartLoading = true;
  state.autostartError = '';
  if (state.activeTab === 'status') renderAll();
  try {
    state.autostart = await apiJson('/api/autostart/status');
  } catch (err) {
    state.autostart = null;
    state.autostartError = err.message || 'Unavailable';
  } finally {
    state.autostartLoading = false;
    if (state.activeTab === 'status') renderAll();
  }
}

async function runAutostartAction(action) {
  if (state.autostartBusy) return;
  const tr = t();
  state.autostartBusy = true;
  state.autostartError = '';
  renderAll();
  try {
    const endpoint = action === 'enable' ? '/api/autostart/enable' : '/api/autostart/disable';
    const data = await apiJson(endpoint, { method: 'POST' });
    state.autostart = data;
    showToast(action === 'enable' ? tr.toast.autostartEnabled : tr.toast.autostartDisabled);
  } catch (err) {
    state.autostartError = err.message || 'Action failed';
    showToast(state.autostartError);
  } finally {
    state.autostartBusy = false;
    renderAll();
  }
}

function buildAutostartCard(tr) {
  const st = state.autostart;
  const loading = state.autostartLoading && !st;
  const busy = state.autostartBusy;
  const supported = st ? st.supported !== false : !state.autostartError;
  const enabled = Boolean(st && st.enabled);

  let badgeClass = 'badge';
  let badgeText = tr.status.autostartLoading;
  if (!loading) {
    if (!supported) {
      badgeClass = 'badge warn';
      badgeText = tr.status.autostartUnsupported;
    } else if (enabled) {
      badgeClass = 'badge ok';
      badgeText = tr.status.autostartEnabled;
    } else {
      badgeClass = 'badge warn';
      badgeText = tr.status.autostartDisabled;
    }
  }

  const startupRegistered = Boolean(st && st.startupRegistered);
  const startupMethod = st?.startupMethod ? ` · ${st.startupMethod}` : '';
  const startupVal = loading
    ? '—'
    : startupRegistered
      ? `${tr.status.autostartStartupOn}${startupMethod}`
      : tr.status.autostartStartupOff;

  const shortcutCount = Number(st?.shortcutCount || 0);
  const patchedShortcuts = Number(st?.patchedShortcuts || 0);
  const shortcutVal = loading
    ? '—'
    : shortcutCount > 0
      ? `${patchedShortcuts} / ${shortcutCount}`
      : tr.status.autostartShortcutsNone;

  const desktopReady = Boolean(st && (st.daemonLockActive || st.antigravityExe || st.supported));
  const desktopVal = loading
    ? '—'
    : desktopReady
      ? tr.status.autostartDesktopReady
      : tr.status.autostartDesktopStandby;

  const shortcutsList = Array.isArray(st?.shortcuts) && st.shortcuts.length > 0
    ? el(
        'div',
        { className: 'autostart-shortcuts' },
        st.shortcuts.map((sc) =>
          el('div', { className: 'autostart-shortcut-row' }, [
            el('span', { className: 'autostart-shortcut-name', title: sc.path || '', textContent: sc.name || sc.path || 'Antigravity.lnk' }),
            el('div', { className: 'topbar-actions' }, [
              el('span', {
                className: `badge ${sc.hasCdpFlag ? 'ok' : ''}`,
                textContent: sc.hasCdpFlag ? `${tr.status.autostartCdpTag} ✓` : `${tr.status.autostartCdpTag} —`,
              }),
              sc.backedUp
                ? el('span', { className: 'badge accent', textContent: tr.status.autostartBackupTag })
                : null,
            ]),
          ])
        )
      )
    : null;

  const notesList =
    Array.isArray(st?.notes) && st.notes.length > 0
      ? el(
          'ul',
          { className: 'autostart-notes' },
          st.notes.map((note) => el('li', { textContent: String(note) }))
        )
      : null;

  const enableBtn = el('button', {
    type: 'button',
    className: 'btn primary',
    textContent: busy ? tr.status.autostartBusy : tr.status.autostartEnableBtn,
    onClick: () => runAutostartAction('enable'),
  });
  enableBtn.disabled = busy || loading || !supported;

  const disableBtn = el('button', {
    type: 'button',
    className: 'btn danger',
    textContent: busy ? tr.status.autostartBusy : tr.status.autostartDisableBtn,
    onClick: () => runAutostartAction('disable'),
  });
  disableBtn.disabled = busy || loading || !supported;

  const refreshBtn = el('button', {
    type: 'button',
    className: 'btn sm',
    textContent: tr.status.autostartRefreshBtn,
    onClick: () => refreshAutostartStatus(),
  });
  refreshBtn.disabled = busy || state.autostartLoading;

  return el('div', { className: 'card', id: 'autostart-card' }, [
    el('div', { className: 'field-row' }, [
      el('div', { className: 'field-col' }, [
        el('h3', { className: 'card-title', textContent: tr.status.autostartTitle }),
        el('p', { className: 'card-desc', textContent: tr.status.autostartDesc }),
      ]),
      el('span', { className: badgeClass, textContent: badgeText }),
    ]),
    el('div', { className: 'autostart-grid' }, [
      el('div', { className: 'autostart-stat' }, [
        el('span', { className: 'autostart-stat-label', textContent: tr.status.autostartStartupLabel }),
        el('span', { className: 'autostart-stat-val', textContent: startupVal }),
      ]),
      el('div', { className: 'autostart-stat' }, [
        el('span', { className: 'autostart-stat-label', textContent: tr.status.autostartShortcutsLabel }),
        el('span', { className: 'autostart-stat-val', textContent: shortcutVal }),
      ]),
      el('div', { className: 'autostart-stat' }, [
        el('span', { className: 'autostart-stat-label', textContent: tr.status.autostartDesktopLabel }),
        el('span', { className: 'autostart-stat-val', textContent: desktopVal }),
      ]),
    ]),
    shortcutsList,
    state.autostartError ? el('p', { className: 'field-hint', textContent: state.autostartError }) : null,
    notesList,
    el('div', { className: 'topbar-actions' }, [enableBtn, disableBtn, refreshBtn]),
  ]);
}

function renderStatusTab() {
  const tr = t();
  const cdp = state.payload.cdpStatus || {};
  const importInput = el('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    const data = await apiJson('/api/config/import', { method: 'POST', body: text });
    applyPayload(data);
    showToast(tr.toast.imported);
  });

  tabBody.appendChild(buildAutostartCard(tr));

  tabBody.appendChild(
    el('div', { className: 'card' }, [
      el('h3', { className: 'card-title', textContent: tr.status.cdpTitle }),
      el('p', { className: 'card-desc', textContent: tr.status.cdpGuide }),
      el('div', { className: 'field-row' }, [
        el('span', {
          className: `badge ${cdp.connected ? 'ok' : 'warn'}`,
          textContent: cdp.connected ? `${tr.cdpConnected} · Port ${cdp.port}` : cdp.lastError || tr.cdpDisconnected,
        }),
        el('div', { className: 'topbar-actions' }, [
          el('button', {
            type: 'button',
            className: 'btn',
            textContent: tr.status.reconnect,
            onClick: async () => {
              const res = await apiJson('/api/cdp/reconnect', { method: 'POST' });
              state.payload.cdpStatus = res.cdpStatus;
              renderAll();
              showToast(tr.toast.cdpReconnected);
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn danger',
            textContent: tr.status.remove,
            onClick: async () => {
              await apiJson('/api/cdp/remove', { method: 'POST' });
              showToast(tr.toast.cdpRemoved);
            },
          }),
        ]),
      ]),
    ])
  );

  tabBody.appendChild(
    el('div', { className: 'card' }, [
      el('h3', { className: 'card-title', textContent: tr.status.backupTitle }),
      el('div', { className: 'topbar-actions' }, [
        el('a', {
          className: 'btn',
          href: '/api/config/export',
          download: 'atelier-config.json',
          textContent: tr.status.exportBtn,
        }),
        el('button', {
          type: 'button',
          className: 'btn',
          textContent: tr.status.importBtn,
          onClick: () => importInput.click(),
        }),
        importInput,
      ]),
    ])
  );
}

export async function refreshWeScan() {
  try {
    state.weScan = await apiJson('/api/we/scan');
    renderAll();
  } catch (err) {
    showToast(err.message);
  }
}

export function formatWallpaperKind(kind, item = null) {
  if (item?.capturedFromWe) return 'WE captured';
  if (kind === 'scene-bundle') return 'live scene';
  if (kind === 'scene-spritesheet') return 'animated scene';
  if (kind === 'scene-image') return 'scene';
  return String(kind || '');
}

function renderAll() {
  if (!state.payload) return;
  renderTopbar();
  renderTabs();

  while (tabBody.firstChild) tabBody.removeChild(tabBody.firstChild);
  if (state.activeTab === 'theme') renderThemeTab();
  else if (state.activeTab === 'wallpaper') renderWallpaperTab(tabBody, state, { el, t, apiJson, patchConfig, applyPayload, showToast, refreshWeScan, makeToggleRow, makeRangeField, makeCustomSelect, formatWallpaperKind });
  else if (state.activeTab === 'css') renderCssTab();
  else renderStatusTab();
}

function connectEvents() {
  const es = new EventSource('/api/events');
  const onUpdate = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data && data.config) applyPayload(data);
    } catch {
      // Ignore
    }
  };
  es.addEventListener('config-updated', onUpdate);
  es.addEventListener('vault-updated', onUpdate);
  es.addEventListener('cdp-status', onUpdate);
}

async function refreshDesktopStatus() {
  if (state.desktopMode) return;
  try {
    state.desktopStatus = await apiJson('/api/studio/desktop-status');
    if (state.payload) renderTopbar();
  } catch {
    // Non-fatal
  }
}

async function init() {
  const initial = await apiJson('/api/config');
  state.customCssDraft = initial.customCss || '';
  applyPayload(initial);
  connectEvents();
  refreshWeScan();
  refreshAutostartStatus();
  refreshDesktopStatus();
}

init().catch((err) => showToast(err.message));
