import { DICT, LANGUAGES } from './i18n.js';
import {
  animateTabEntrance,
  applyDynamicAccent,
  initMaterialRipples,
  prefersReducedMotion,
  setMenuOpen,
  syncVerticalNavIndicator,
} from './m3-motion.js';
import { renderWallpaperTab } from './wallpaper-ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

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

function makeSvgIcon(className, paths) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const node = document.createElementNS(SVG_NS, spec.tag || 'path');
    for (const [attr, val] of Object.entries(spec)) {
      if (attr === 'tag') continue;
      node.setAttribute(attr, String(val));
    }
    svg.appendChild(node);
  }
  return svg;
}

function makeNavIcon(id) {
  if (id === 'theme') {
    return makeSvgIcon('nav-icon', [
      { d: 'M12 3L3 8l9 5 9-5-9-5z' },
      { d: 'M3 12.5l9 5 9-5' },
      { d: 'M3 17l9 5 9-5' },
    ]);
  }
  if (id === 'wallpaper') {
    return makeSvgIcon('nav-icon', [
      { tag: 'rect', x: '3', y: '4', width: '18', height: '16', rx: '2.5' },
      { tag: 'circle', cx: '8.5', cy: '9.5', r: '1.5' },
      { d: 'M21 15l-4.5-4.5L7 20' },
    ]);
  }
  if (id === 'css') {
    return makeSvgIcon('nav-icon', [
      { d: 'M8 7l-5 5 5 5' },
      { d: 'M16 7l5 5-5 5' },
      { d: 'M14 4l-4 16' },
    ]);
  }
  return makeSvgIcon('nav-icon', [
    { d: 'M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6l7-3z' },
    { d: 'M8.5 12h2l1.5-2.5 2 5 1.5-2.5h1' },
  ]);
}

function makeDesktopWindowSvg(className) {
  return makeSvgIcon(className, [
    { tag: 'rect', x: '3', y: '4', width: '18', height: '14', rx: '2.5' },
    { d: 'M8 21h8M12 18v3' },
  ]);
}

function makeUpdateIconSvg(className = 'sidebar-update-icon') {
  return makeSvgIcon(className, [
    { d: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' },
    { d: 'M3 3v5h5' },
    { d: 'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16' },
    { d: 'M16 16h5v5' },
  ]);
}

function makeSunMoonIcon(isLight) {
  if (isLight) {
    return makeSvgIcon('studio-theme-icon', [
      { d: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z' },
    ]);
  }
  return makeSvgIcon('studio-theme-icon', [
    { tag: 'circle', cx: '12', cy: '12', r: '4' },
    { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41' },
  ]);
}

function getStudioSurfaceMode() {
  try {
    return localStorage.getItem('ag_studio_surface_mode') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyStudioSurfaceMode(mode) {
  const next = mode === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.studioTheme = next;
  try {
    localStorage.setItem('ag_studio_surface_mode', next);
  } catch {
    // Ignore storage errors
  }
  try {
    if (window.chrome?.webview?.postMessage) {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'studio-theme', mode: next }));
    }
  } catch {
    // Browser mode without WebView2 bridge
  }
}

applyStudioSurfaceMode(getStudioSurfaceMode());

function makeCheckSvg(className = 'm3-check-svg') {
  return makeSvgIcon(className, [{ d: 'M5 12.5l4.2 4.2L19 7' }]);
}

function makeCodeChipSvg() {
  return makeSvgIcon('m3-chip-icon', [
    { d: 'M8 7l-5 5 5 5' },
    { d: 'M16 7l5 5-5 5' },
  ]);
}

function makeChevronSvg() {
  return makeSvgIcon('m3-dropdown-chevron', [{ d: 'M6 9l6 6 6-6' }]);
}

function closeAllDropdowns(except = null) {
  for (const node of document.querySelectorAll('.m3-dropdown.open')) {
    if (node !== except) {
      setMenuOpen(node, false);
    }
  }
}

document.addEventListener('click', (ev) => {
  const host = ev.target?.closest?.('.m3-dropdown');
  if (!host) closeAllDropdowns();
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
        const willOpen = !wrap.classList.contains('open') || wrap.classList.contains('is-closing');
        closeAllDropdowns(willOpen ? wrap : null);
        setMenuOpen(wrap, willOpen);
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

export function makeConnectedGroup({ value, options, onChange, ariaLabel = '' }) {
  const group = el(
    'div',
    { className: 'm3-connected-group', role: 'group', 'aria-label': ariaLabel || undefined },
    options.map((opt) => {
      const active = String(opt.value) === String(value);
      return el(
        'button',
        {
          type: 'button',
          className: `seg-btn${active ? ' active' : ''}`,
          'aria-pressed': active ? 'true' : 'false',
          onClick: () => {
            if (String(opt.value) !== String(value)) {
              onChange(opt.value);
            }
          },
        },
        [
          el('span', { className: 'seg-check', 'aria-hidden': 'true' }, [makeCheckSvg('seg-check-icon')]),
          el('span', { textContent: opt.label }),
        ]
      );
    })
  );
  return group;
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTemplate(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) =>
    vars && vars[key] !== undefined ? String(vars[key]) : ''
  );
}

function detectDesktopHostMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('desktop') === '1') return true;
  } catch {
    // Ignore malformed query string
  }
  return /AntigravityEnhancedDesktop\//i.test(navigator.userAgent || '');
}

const IS_DESKTOP_HOST = detectDesktopHostMode();
document.documentElement.dataset.desktopMode = IS_DESKTOP_HOST ? 'desktop' : 'browser';

const NAV_TABS = ['theme', 'wallpaper', 'css', 'status'];

export const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp';
export const VIDEO_ACCEPT = '.mp4,.webm,.mov,.m4v,.mkv';
export const ALL_MEDIA_ACCEPT = `${IMAGE_ACCEPT},${VIDEO_ACCEPT}`;
export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTS = new Set(
  ALL_MEDIA_ACCEPT.split(',').map((ext) => ext.trim().toLowerCase())
);

const state = {
  activeTab: 'theme',
  payload: null,
  presetFilter: 'all',
  weScan: null,
  weSearch: '',
  weFilter: 'all',
  lookupResult: null,
  customCssDraft: '',
  capturingId: '',
  optimizingId: '',
  upload: {
    active: false,
    autoApply: true,
    fileName: '',
    fileIndex: 0,
    totalFiles: 0,
    loadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  },
  advisor: null,
  advisorLoading: false,
  advisorError: '',
  advisorProfile: 'auto',
  perf: null,
  perfLoading: false,
  usageStats: null,
  usageStatsLoading: false,
  usageStatsError: '',
  autostart: null,
  autostartLoading: false,
  autostartBusy: false,
  autostartError: '',
  desktopMode: IS_DESKTOP_HOST,
  desktopStatus: null,
  openingDesktopApp: false,
  checkingUpdate: false,
  applyingUpdate: false,
  updateRestarting: false,
  rollingBack: false,
  confirmRollback: false,
  releaseNotesExpanded: false,
  _restartWatcherTimer: null,
  _restartConfirmTimer: null,
  _restartStartedAt: 0,
};

const studioShell = document.getElementById('atelier-app');
const railToggleBtn = document.getElementById('rail-toggle-btn');
const sidebarNav = document.getElementById('sidebar-nav');
const sidebarFooter = document.getElementById('sidebar-footer');
const paneHeaderCopy = document.querySelector('.pane-header-copy');
const paneTitle = document.getElementById('pane-title');
const paneSubtitle = document.getElementById('pane-subtitle');
const paneActions = document.getElementById('pane-actions');
const studioProgress = document.getElementById('studio-progress');
const tabBody = document.getElementById('tab-body');
const toastContainer = document.getElementById('toast-container');

initMaterialRipples(document);

if (railToggleBtn && studioShell) {
  railToggleBtn.addEventListener('click', () => {
    const collapsed = studioShell.classList.toggle('rail-collapsed');
    railToggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    requestAnimationFrame(() => syncVerticalNavIndicator(sidebarNav));
  });
}

window.addEventListener('resize', () => syncVerticalNavIndicator(sidebarNav));

// Prevent browser/WebView2 navigation when dropping media files outside the dropzone
window.addEventListener('dragover', (ev) => {
  if (ev.dataTransfer?.types && Array.from(ev.dataTransfer.types).includes('Files')) {
    ev.preventDefault();
  }
});
window.addEventListener('drop', (ev) => {
  if (ev.dataTransfer?.types && Array.from(ev.dataTransfer.types).includes('Files')) {
    ev.preventDefault();
  }
});

function syncLinearProgress() {
  if (!studioProgress) return;
  const busy = Boolean(
    state.upload.active ||
      state.advisorLoading ||
      state.perfLoading ||
      state.autostartLoading ||
      state.autostartBusy ||
      state.capturingId ||
      state.optimizingId ||
      state.checkingUpdate ||
      state.applyingUpdate ||
      state.rollingBack
  );
  studioProgress.classList.toggle('active', busy);
  studioProgress.setAttribute('aria-hidden', busy ? 'false' : 'true');
}

function getFileExtension(fileName) {
  const clean = String(fileName || '').trim();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot).toLowerCase() : '';
}

function uploadSingleFileXhr(file, { apply = true, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/wallpapers/upload?apply=${apply ? '1' : '0'}`, true);
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.responseType = 'text';

    xhr.upload.onprogress = (ev) => {
      const total = ev.lengthComputable && ev.total > 0 ? ev.total : Number(file.size || 0);
      const loaded = Math.min(Number(ev.loaded || 0), total > 0 ? total : Number(ev.loaded || 0));
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
      if (typeof onProgress === 'function') {
        onProgress({ loaded, total, percent });
      }
    };

    xhr.onload = () => {
      let data = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) {
        resolve(data);
        return;
      }
      reject(new Error(data?.error || `HTTP ${xhr.status}`));
    };

    xhr.onerror = () => reject(new Error('Network error'));
    xhr.onabort = () => reject(new Error('Upload canceled'));
    xhr.send(file);
  });
}

export function syncUploadProgressDom() {
  const up = state.upload;
  const tr = t();
  const fillEl = document.getElementById('wp-upload-bar-fill');
  const trackEl = document.getElementById('wp-upload-progress-track');
  const pctEl = document.getElementById('wp-upload-pct');
  const bytesEl = document.getElementById('wp-upload-bytes');
  const fileEl = document.getElementById('wp-upload-file');

  const pct = Math.max(0, Math.min(100, Math.round(Number(up.percent || 0))));
  if (fillEl) {
    fillEl.style.width = `${pct}%`;
  }
  if (trackEl) {
    trackEl.setAttribute('aria-valuenow', String(pct));
  }
  if (pctEl) {
    pctEl.textContent = `${pct}%`;
  }
  if (bytesEl) {
    bytesEl.textContent = `${formatBytes(up.loadedBytes)} / ${formatBytes(up.totalBytes)}`;
  }
  if (fileEl) {
    fileEl.textContent =
      up.totalFiles > 1
        ? formatTemplate(tr.wp.uploadProgressFile, {
            index: up.fileIndex,
            total: up.totalFiles,
            name: up.fileName,
          })
        : up.fileName || tr.wp.uploadUploading;
  }
}

export async function uploadLocalWallpapers(fileList) {
  if (state.upload.active) return;
  const rawFiles = Array.from(fileList || []).filter(Boolean);
  if (rawFiles.length === 0) return;

  const tr = t();
  const validFiles = [];
  for (const file of rawFiles) {
    const ext = getFileExtension(file.name);
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      showToast(formatTemplate(tr.wp.uploadUnsupported, { name: file.name }));
      continue;
    }
    if (Number(file.size || 0) > MAX_UPLOAD_BYTES) {
      showToast(formatTemplate(tr.wp.uploadTooLarge, { name: file.name }));
      continue;
    }
    validFiles.push(file);
  }
  if (validFiles.length === 0) return;

  state.upload.active = true;
  state.upload.totalFiles = validFiles.length;
  state.upload.fileIndex = 1;
  state.upload.fileName = validFiles[0].name;
  state.upload.loadedBytes = 0;
  state.upload.totalBytes = Number(validFiles[0].size || 0);
  state.upload.percent = 0;
  renderAll();
  syncUploadProgressDom();

  let lastPayload = null;
  let lastSucceededName = '';
  let lastApplied = false;
  let successCount = 0;

  try {
    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      const shouldApply = Boolean(state.upload.autoApply) && i === validFiles.length - 1;
      state.upload.fileIndex = i + 1;
      state.upload.fileName = file.name;
      state.upload.loadedBytes = 0;
      state.upload.totalBytes = Number(file.size || 0);
      state.upload.percent = 0;
      syncUploadProgressDom();

      try {
        const data = await uploadSingleFileXhr(file, {
          apply: shouldApply,
          onProgress: ({ loaded, total, percent }) => {
            state.upload.loadedBytes = loaded;
            state.upload.totalBytes = total;
            state.upload.percent = percent;
            syncUploadProgressDom();
          },
        });
        state.upload.loadedBytes = Number(file.size || state.upload.totalBytes || 0);
        state.upload.percent = 100;
        syncUploadProgressDom();
        lastPayload = data;
        lastSucceededName = data?.item?.title || file.name;
        lastApplied = shouldApply;
        successCount += 1;
      } catch (err) {
        showToast(
          formatTemplate(tr.toast.wpUploadError, {
            name: file.name,
            error: err?.message || tr.wp.uploadFailed,
          })
        );
      }
    }
  } finally {
    state.upload.active = false;
    state.upload.fileName = '';
    state.upload.fileIndex = 0;
    state.upload.totalFiles = 0;
    state.upload.loadedBytes = 0;
    state.upload.totalBytes = 0;
    state.upload.percent = 0;

    if (lastPayload) {
      applyPayload(lastPayload);
      refreshAdvisor(true);
      refreshPerf();
    } else {
      renderAll();
    }
  }

  if (successCount === 1) {
    showToast(
      formatTemplate(lastApplied ? tr.toast.wpUploadedApplied : tr.toast.wpUploaded, {
        name: lastSucceededName,
      })
    );
  } else if (successCount > 1) {
    showToast(formatTemplate(tr.toast.wpUploadedMulti, { n: successCount }));
  }
}

let hiddenUploadInput = null;

export function openLocalMediaPicker(kind = 'all') {
  if (state.upload.active) return;
  if (!hiddenUploadInput) {
    hiddenUploadInput = el('input', {
      type: 'file',
      multiple: 'true',
      accept: ALL_MEDIA_ACCEPT,
      style: { display: 'none' },
    });
    hiddenUploadInput.addEventListener('change', () => {
      const files = Array.from(hiddenUploadInput.files || []);
      hiddenUploadInput.value = '';
      if (files.length > 0) {
        uploadLocalWallpapers(files);
      }
    });
    document.body.appendChild(hiddenUploadInput);
  }
  hiddenUploadInput.accept =
    kind === 'image' ? IMAGE_ACCEPT : kind === 'video' ? VIDEO_ACCEPT : ALL_MEDIA_ACCEPT;
  hiddenUploadInput.multiple = true;
  hiddenUploadInput.click();
}

function normalizeLang(code) {
  return DICT[code] ? code : 'vi';
}

function t() {
  return DICT[normalizeLang(state.payload?.config?.ui?.language)];
}

export function showToast(message) {
  const node = el('div', { className: 'toast', role: 'status', textContent: message });
  toastContainer.appendChild(node);
  requestAnimationFrame(() => node.classList.add('is-visible'));
  setTimeout(() => {
    if (prefersReducedMotion()) {
      node.remove();
      return;
    }
    node.classList.remove('is-visible');
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 220);
  }, 3000);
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
    if (patch?.wallpaper || patch?.theme) {
      refreshAdvisor();
      refreshPerf();
    }
    if (toastMsg) showToast(toastMsg);
  } catch (err) {
    showToast(err.message);
  }
}

export function applyPayload(payload, opts = {}) {
  const prevCss = state.payload?.customCss;
  state.payload = payload;
  if (typeof payload.customCss === 'string' && prevCss !== payload.customCss) {
    state.customCssDraft = payload.customCss;
  }
  const activePreset = (payload.presets || []).find((p) => p.id === payload.config?.theme?.preset);
  const dynamicSeed =
    payload.config?.theme?.accentColor ||
    activePreset?.tokens?.['--primary'] ||
    (activePreset?.swatches && activePreset.swatches[2]) ||
    '#A8C7FA';
  applyDynamicAccent(dynamicSeed);
  renderAll(opts);
}

function switchTab(id) {
  if (!NAV_TABS.includes(id)) return;
  const prevIdx = NAV_TABS.indexOf(state.activeTab);
  const nextIdx = NAV_TABS.indexOf(id);
  const changed = state.activeTab !== id;
  state.activeTab = id;
  renderAll({ tabChanged: changed, direction: nextIdx >= prevIdx ? 1 : -1 });
  if (changed) {
    const scroller = tabBody.parentElement;
    if (scroller) scroller.scrollTop = 0;
  }
  if (id === 'wallpaper') {
    if (!state.weScan) refreshWeScan();
    if (!state.advisor && !state.advisorLoading) refreshAdvisor();
  } else if (id === 'status') {
    if (!state.autostart && !state.autostartLoading) refreshAutostartStatus();
    if (!state.usageStats && !state.usageStatsLoading) refreshUsageStats();
    refreshPerf();
  }
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    closeAllDropdowns();
    return;
  }
  if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
    const idx = Number(ev.key) - 1;
    if (idx >= 0 && idx < NAV_TABS.length) {
      ev.preventDefault();
      switchTab(NAV_TABS[idx]);
    }
  }
});

function renderSidebarNav() {
  const tr = t();
  const vaultCount = Array.isArray(state.payload?.vault) ? state.payload.vault.length : 0;
  const defs = [
    ['theme', tr.tabs.theme, 'Alt+1', ''],
    ['wallpaper', tr.tabs.wallpaper, 'Alt+2', vaultCount > 0 ? String(vaultCount) : ''],
    ['css', tr.tabs.css, 'Alt+3', ''],
    ['status', tr.tabs.status, 'Alt+4', ''],
  ];

  // Update existing nav items in place so the sliding .nav-active-pill animates cleanly without teardown
  const existingBtns = sidebarNav.querySelectorAll(':scope > .nav-item');
  if (existingBtns.length === defs.length) {
    defs.forEach(([id, label, kbd, badge], idx) => {
      const btn = existingBtns[idx];
      const active = state.activeTab === id;
      btn.className = `nav-item${active ? ' active' : ''}`;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.title = `${label} (${kbd})`;
      const lblEl = btn.querySelector('.nav-label');
      if (lblEl) lblEl.textContent = label;
      let badgeEl = btn.querySelector('.nav-badge');
      if (badge) {
        if (!badgeEl) {
          badgeEl = el('span', { className: 'nav-badge', textContent: badge });
          btn.insertBefore(badgeEl, btn.querySelector('.nav-kbd'));
        } else {
          badgeEl.textContent = badge;
        }
      } else if (badgeEl) {
        badgeEl.remove();
      }
    });
    requestAnimationFrame(() => syncVerticalNavIndicator(sidebarNav));
    return;
  }

  while (sidebarNav.firstChild) sidebarNav.removeChild(sidebarNav.firstChild);
  for (const [id, label, kbd, badge] of defs) {
    const active = state.activeTab === id;
    sidebarNav.appendChild(
      el(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `nav-item${active ? ' active' : ''}`,
          title: `${label} (${kbd})`,
          onClick: () => switchTab(id),
        },
        [
          makeNavIcon(id),
          el('span', { className: 'nav-label', textContent: label }),
          badge ? el('span', { className: 'nav-badge', textContent: badge }) : null,
          el('span', { className: 'nav-kbd', textContent: kbd }),
        ]
      )
    );
  }
  requestAnimationFrame(() => syncVerticalNavIndicator(sidebarNav));
}

function renderSidebarFooter() {
  const tr = t();
  const cfg = state.payload.config;
  const lang = normalizeLang(cfg.ui.language);
  const currentLangOpt = LANGUAGES.find((l) => l.code === lang) || LANGUAGES[0];
  const cdp = state.payload.cdpStatus || {};
  document.documentElement.lang = lang;

  while (sidebarFooter.firstChild) sidebarFooter.removeChild(sidebarFooter.firstChild);

  // External browser only: offer launching the desktop window; never show any status pill inside desktop mode
  if (!state.desktopMode && state.desktopStatus?.supported) {
    const openBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn sm desktop-open-btn',
        title: tr.openDesktopBtn,
        onClick: async () => {
          if (state.openingDesktopApp) return;
          state.openingDesktopApp = true;
          renderSidebarFooter();
          try {
            const res = await apiJson('/api/studio/open', { method: 'POST' });
            showToast(res.focused ? tr.toast.desktopFocused : tr.toast.desktopOpened);
          } catch (err) {
            showToast(err.message);
          } finally {
            state.openingDesktopApp = false;
            renderSidebarFooter();
          }
        },
      },
      [
        makeDesktopWindowSvg('desktop-open-icon'),
        el('span', {
          className: 'desktop-open-label',
          textContent: state.openingDesktopApp ? tr.openingDesktopBtn : tr.openDesktopBtn,
        }),
      ]
    );
    openBtn.disabled = state.openingDesktopApp;
    sidebarFooter.appendChild(openBtn);
  }

  const updateStatus = state.payload?.updateStatus || null;
  const busyUpdate = Boolean(
    state.applyingUpdate ||
      state.updateRestarting ||
      state.rollingBack ||
      updateStatus?.state === 'downloading' ||
      updateStatus?.state === 'applying' ||
      updateStatus?.state === 'restarting'
  );
  const showSidebarUpdate = Boolean(
    busyUpdate ||
      (updateStatus &&
        (updateStatus.restartRequired || (updateStatus.updateAvailable && !updateStatus.isSkipped)))
  );
  if (showSidebarUpdate) {
    const pct = Number(updateStatus?.progress || 0);
    const labelText =
      state.updateRestarting || updateStatus?.state === 'restarting'
        ? tr.status.restartingBtn
        : busyUpdate
          ? pct > 0 && pct < 100
            ? `${tr.status.updatingBtn} ${Math.round(pct)}%`
            : tr.status.updatingBtn
          : updateStatus?.restartRequired
            ? tr.status.restartToUpdateBtn
            : updateStatus?.latestVersion && updateStatus.latestVersion !== updateStatus.currentVersion
              ? formatTemplate(tr.status.updateVersionBtn, { version: updateStatus.latestVersion })
              : tr.status.updateBtn;
    const updateBtn = el(
      'button',
      {
        type: 'button',
        id: 'sidebar-update-btn',
        className: `sidebar-update-btn${busyUpdate ? ' is-busy' : ''}`,
        title: labelText,
        onClick: () => applyAppUpdate(),
      },
      [
        makeUpdateIconSvg('sidebar-update-icon'),
        el('span', { className: 'sidebar-update-label', textContent: labelText }),
      ]
    );
    updateBtn.disabled = busyUpdate;
    sidebarFooter.appendChild(updateBtn);
  }

  const targetCount = Number(cdp.targetCount || 0);
  const cdpShort = cdp.connected
    ? formatTemplate(tr.cdpShortConnected, { n: targetCount })
    : tr.cdpShortOffline;
  sidebarFooter.appendChild(
    el(
      'button',
      {
        type: 'button',
        className: 'cdp-status-btn',
        title: cdp.connected ? `${tr.cdpConnected} (${targetCount})` : tr.cdpDisconnected,
        onClick: () => switchTab('status'),
      },
      [
        el('span', { className: `status-dot${cdp.connected ? ' ok' : ''}` }),
        el('span', { className: 'cdp-status-text', textContent: cdpShort }),
      ]
    )
  );

  const langPicker = el('div', { className: 'm3-dropdown lang-picker' });
  const langTrigger = el(
    'button',
    {
      type: 'button',
      className: 'm3-dropdown-trigger lang-trigger',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      title: `${currentLangOpt.abbr} · ${currentLangOpt.name}`,
      onClick: (ev) => {
        ev.stopPropagation();
        const willOpen = !langPicker.classList.contains('open') || langPicker.classList.contains('is-closing');
        closeAllDropdowns(willOpen ? langPicker : null);
        setMenuOpen(langPicker, willOpen);
      },
    },
    [
      el('span', { className: 'lang-trigger-code', textContent: currentLangOpt.abbr }),
      makeChevronSvg(),
    ]
  );
  const langMenu = el(
    'div',
    { className: 'm3-dropdown-menu lang-menu', role: 'listbox', 'aria-label': 'Language' },
    LANGUAGES.map((opt) => {
      const isActive = opt.code === lang;
      return el(
        'button',
        {
          type: 'button',
          role: 'option',
          className: `m3-dropdown-item lang-option${isActive ? ' active' : ''}`,
          'aria-selected': isActive ? 'true' : 'false',
          'data-lang-code': opt.code,
          onClick: () => {
            closeAllDropdowns();
            if (opt.code !== lang) {
              patchConfig({ ui: { language: opt.code } });
            }
          },
        },
        [
          el('span', { className: 'lang-opt-left' }, [
            el('span', { className: 'lang-opt-abbr', textContent: opt.abbr }),
            el('span', { className: 'lang-opt-name', textContent: opt.name }),
          ]),
          isActive ? el('span', { className: 'm3-dropdown-check', textContent: '✓' }) : null,
        ]
      );
    })
  );
  langPicker.appendChild(langTrigger);
  langPicker.appendChild(langMenu);

  sidebarFooter.appendChild(
    el('div', { className: 'sidebar-footer-row' }, [
      langPicker,
      el('button', {
        type: 'button',
        className: 'btn-reset-quiet',
        title: tr.resetTitle,
        textContent: tr.resetBtn,
        onClick: async () => {
          try {
            const data = await apiJson('/api/config/reset', { method: 'POST' });
            applyPayload(data);
            refreshAdvisor();
            refreshPerf();
            showToast(tr.toast.resetDone);
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    ])
  );
}

async function saveCustomCss() {
  const tr = t();
  try {
    const data = await apiJson('/api/custom-css', {
      method: 'PUT',
      body: JSON.stringify({ customCss: state.customCssDraft }),
    });
    applyPayload(data);
    showToast(tr.toast.cssSaved);
  } catch (err) {
    showToast(err.message);
  }
}

async function resetCustomCss() {
  const tr = t();
  try {
    state.customCssDraft = '';
    const data = await apiJson('/api/custom-css', {
      method: 'PUT',
      body: JSON.stringify({ customCss: '' }),
    });
    applyPayload(data);
    showToast(tr.toast.cssReset);
  } catch (err) {
    showToast(err.message);
  }
}

async function triggerReinject(force = true) {
  const tr = t();
  try {
    const res = await apiJson('/api/cdp/reconnect', {
      method: 'POST',
      body: JSON.stringify({ force }),
    });
    state.payload.cdpStatus = res.cdpStatus;
    renderAll();
    refreshPerf();
    showToast(tr.toast.cdpReconnected);
  } catch (err) {
    showToast(err.message);
  }
}

function renderPaneHeader() {
  const tr = t();
  paneTitle.textContent = tr.tabs[state.activeTab] || '';
  paneSubtitle.textContent = tr.paneSubtitles[state.activeTab] || '';

  while (paneActions.firstChild) paneActions.removeChild(paneActions.firstChild);

  const curSurface = document.documentElement.dataset.studioTheme === 'light' ? 'light' : 'dark';
  paneActions.appendChild(
    el(
      'button',
      {
        type: 'button',
        className: 'm3-icon-btn studio-theme-btn',
        id: 'studio-theme-toggle',
        'aria-label': curSurface === 'light' ? 'Switch to dark surface' : 'Switch to light surface',
        title: curSurface === 'light' ? 'Dark Mode' : 'Light Mode',
        onClick: () => {
          const next = document.documentElement.dataset.studioTheme === 'light' ? 'dark' : 'light';
          applyStudioSurfaceMode(next);
          renderPaneHeader();
        },
      },
      [makeSunMoonIcon(curSurface === 'light')]
    )
  );

  if (state.activeTab === 'theme') {
    paneActions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn sm',
        textContent: tr.actions.reinjectNow,
        onClick: () => triggerReinject(true),
      })
    );
  } else if (state.activeTab === 'wallpaper') {
    paneActions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn sm',
        textContent: tr.wp.rescan,
        onClick: () => {
          refreshWeScan(true);
          refreshAdvisor(true);
        },
      })
    );
    const uploadHeaderBtn = el('button', {
      type: 'button',
      className: 'btn primary sm',
      textContent: state.upload.active ? tr.wp.uploadUploading : tr.wp.uploadLocal,
      onClick: () => openLocalMediaPicker('all'),
    });
    uploadHeaderBtn.disabled = state.upload.active;
    paneActions.appendChild(uploadHeaderBtn);
  } else if (state.activeTab === 'css') {
    paneActions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn sm quiet-danger',
        textContent: tr.actions.resetCss,
        onClick: resetCustomCss,
      })
    );
    paneActions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn primary sm',
        textContent: tr.actions.applyCss,
        onClick: saveCustomCss,
      })
    );
  } else if (state.activeTab === 'status') {
    paneActions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn sm',
        textContent: tr.actions.refresh,
        onClick: () => {
          refreshPerf();
          refreshAutostartStatus();
          refreshUsageStats(true);
        },
      })
    );
    paneActions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn primary sm',
        textContent: tr.actions.reinjectNow,
        onClick: () => triggerReinject(true),
      })
    );
  }
}

export function makeToggleRow(label, desc, checked, onChange) {
  const input = el('input', { type: 'checkbox', className: 'm3-switch-input' });
  input.checked = Boolean(checked);
  input.addEventListener('change', () => onChange(input.checked));
  const control = el('span', { className: 'm3-switch-control' }, [
    input,
    el('span', { className: 'm3-switch-track', 'aria-hidden': 'true' }, [
      el('span', { className: 'm3-switch-thumb' }, [makeCheckSvg('m3-switch-icon')]),
    ]),
  ]);
  return el('label', { className: 'field-row' }, [
    el('div', { className: 'field-col' }, [
      el('span', { className: 'field-label', textContent: label }),
      desc ? el('span', { className: 'field-hint', textContent: desc }) : null,
    ]),
    control,
  ]);
}

export function makeRangeField(label, value, unit, min, max, step, onCommit) {
  const fmt = (raw) => {
    const num = Number(raw);
    if (!Number.isFinite(num)) return `${raw}${unit}`;
    if (step < 1) return `${num.toFixed(2)}${unit}`;
    return `${num}${unit}`;
  };
  const calcPct = (raw) => {
    const span = Math.max(0.0001, Number(max) - Number(min));
    const pct = ((Number(raw) - Number(min)) / span) * 100;
    return `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
  };
  const initialLabel = fmt(value);
  const initialPct = calcPct(value);
  const valEl = el('span', { className: 'numeric-readout', textContent: initialLabel });
  const tooltip = el('span', { className: 'm3-slider-tooltip', textContent: initialLabel, 'aria-hidden': 'true' });
  const slider = el('input', {
    type: 'range',
    className: 'm3-slider',
    min: String(min),
    max: String(max),
    step: String(step),
  });
  slider.value = String(value);
  const wrap = el('div', { className: 'm3-slider-wrap' }, [tooltip, slider]);
  wrap.style.setProperty('--pct', initialPct);
  slider.style.setProperty('--pct', initialPct);

  slider.addEventListener('pointerdown', () => wrap.classList.add('is-dragging'));
  const endDrag = () => wrap.classList.remove('is-dragging');
  slider.addEventListener('pointerup', endDrag);
  slider.addEventListener('pointercancel', endDrag);
  slider.addEventListener('blur', endDrag);

  slider.addEventListener('input', () => {
    const formatted = fmt(slider.value);
    const pct = calcPct(slider.value);
    valEl.textContent = formatted;
    tooltip.textContent = formatted;
    wrap.style.setProperty('--pct', pct);
    slider.style.setProperty('--pct', pct);
  });
  slider.addEventListener('change', () => {
    endDrag();
    onCommit(Number(slider.value));
  });

  return el('div', { className: 'field-col' }, [
    el('div', { className: 'field-row' }, [el('span', { className: 'field-label', textContent: label }), valEl]),
    wrap,
  ]);
}

function renderThemeTab() {
  const tr = t();
  const cfg = state.payload.config;
  const lang = normalizeLang(cfg.ui.language);
  const presets = state.payload.presets || [];

  // 1. Compact Master Switches Strip
  const masterPanel = el('section', { className: 'panel panel-compact' }, [
    el('div', { className: 'toggle-grid-2' }, [
      makeToggleRow(tr.theme.enableTitle, tr.theme.enableDesc, cfg.theme.enabled, (v) =>
        patchConfig({ theme: { enabled: v } }, tr.toast.saved)
      ),
      makeToggleRow(tr.theme.quickLauncher, tr.theme.quickLauncherDesc, cfg.ui.showQuickLauncher, (v) =>
        patchConfig({ ui: { showQuickLauncher: v } }, tr.toast.saved)
      ),
    ]),
  ]);

  // 2. 16-Preset M3 Expressive Gallery + Appearance Mode & Custom Accent
  const darkCount = presets.filter((p) => p.appearance !== 'light').length;
  const lightCount = presets.filter((p) => p.appearance === 'light').length;
  if (!['all', 'dark', 'light'].includes(state.presetFilter)) {
    state.presetFilter = 'all';
  }

  const presetFilterDefs = [
    { value: 'all', label: formatTemplate(tr.theme.presetFilterAll, { n: presets.length }) },
    { value: 'dark', label: formatTemplate(tr.theme.presetFilterDark, { n: darkCount }) },
    { value: 'light', label: formatTemplate(tr.theme.presetFilterLight, { n: lightCount }) },
  ];

  const presetGridWrap = el('div', { className: 'preset-grid-host' });

  function buildPresetCard(p) {
    const rawSwatches =
      Array.isArray(p.swatches) && p.swatches.length > 0
        ? p.swatches.slice(0, 4)
        : [
            p.tokens?.['--background'] || '#0F131D',
            p.tokens?.['--card'] || '#181E2C',
            p.tokens?.['--primary'] || '#A8C7FA',
            p.tokens?.['--foreground'] || '#E6EDF7',
          ];
    const swatches = rawSwatches.map((hex) =>
      el('span', { className: 'swatch-chip', style: { background: hex } })
    );
    const isLight = p.appearance === 'light';
    const toneLabel = isLight ? tr.theme.toneLight : tr.theme.toneDark;
    const isActive = cfg.theme.preset === p.id;
    const pName =
      typeof p.name === 'string'
        ? p.name
        : p.name?.[lang] || p.name?.en || p.name?.vi || p.id;
    const pDesc =
      typeof p.description === 'string'
        ? p.description
        : p.description?.[lang] || p.description?.en || p.description?.vi || '';
    const accentHex = p.tokens?.['--primary'] || rawSwatches[2] || '#A8C7FA';

    return el(
      'button',
      {
        type: 'button',
        className: `preset-card${isActive ? ' active' : ''}`,
        'aria-pressed': isActive ? 'true' : 'false',
        'data-preset-id': p.id,
        'data-appearance': isLight ? 'light' : 'dark',
        style: { '--preset-accent': accentHex },
        onClick: () => {
          if (!cfg.theme.accentColor && accentHex) {
            applyDynamicAccent(accentHex);
          }
          patchConfig(
            {
              theme: {
                preset: p.id,
                mode: isLight ? 'light' : 'dark',
                ...(isLight ? { lightPreset: p.id } : { darkPreset: p.id }),
              },
            },
            tr.toast.saved
          );
        },
      },
      [
        el('div', { className: 'preset-card-top' }, [
          el('span', { className: `preset-tone ${isLight ? 'is-light' : 'is-dark'}` }, [
            el('span', { className: 'preset-tone-dot', 'aria-hidden': 'true' }),
            el('span', { textContent: toneLabel }),
          ]),
          el('span', { className: 'preset-check-badge', 'aria-hidden': 'true' }, [
            makeCheckSvg('m3-check-xs'),
          ]),
        ]),
        el('div', { className: 'swatch-strip', 'aria-hidden': 'true' }, swatches),
        el('div', { className: 'preset-card-copy' }, [
          el('span', { className: 'preset-name', title: pName, textContent: pName }),
          el('div', { className: 'preset-desc', textContent: pDesc }),
        ]),
      ]
    );
  }

  function renderPresetGrid() {
    while (presetGridWrap.firstChild) presetGridWrap.removeChild(presetGridWrap.firstChild);
    const filtered = presets.filter((p) => {
      if (state.presetFilter === 'dark') return p.appearance !== 'light';
      if (state.presetFilter === 'light') return p.appearance === 'light';
      return true;
    });
    if (filtered.length === 0) {
      presetGridWrap.appendChild(el('p', { className: 'panel-desc', textContent: tr.theme.presetsEmpty }));
      return;
    }
    presetGridWrap.appendChild(
      el('div', { className: 'preset-grid' }, filtered.map((p) => buildPresetCard(p)))
    );
  }

  const presetFilterSeg = el(
    'div',
    { className: 'preset-filter-seg', role: 'group', 'aria-label': tr.theme.presetsTitle },
    presetFilterDefs.map((def) => {
      const isAct = state.presetFilter === def.value;
      return el(
        'button',
        {
          type: 'button',
          className: `seg-btn${isAct ? ' active' : ''}`,
          'aria-pressed': isAct ? 'true' : 'false',
          'data-preset-filter': def.value,
          onClick: () => {
            if (state.presetFilter === def.value) return;
            state.presetFilter = def.value;
            const btns = presetFilterSeg.querySelectorAll('button');
            btns.forEach((btn, idx) => {
              const active = presetFilterDefs[idx].value === state.presetFilter;
              btn.className = `seg-btn${active ? ' active' : ''}`;
              btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            renderPresetGrid();
          },
        },
        [
          el('span', { className: 'seg-check', 'aria-hidden': 'true' }, [makeCheckSvg('seg-check-icon')]),
          el('span', { textContent: def.label }),
        ]
      );
    })
  );

  renderPresetGrid();

  const modeSelect = makeConnectedGroup({
    value: cfg.theme.mode,
    ariaLabel: tr.theme.modeTitle,
    options: [
      { value: 'auto', label: tr.theme.modeAuto },
      { value: 'dark', label: tr.theme.modeDark },
      { value: 'light', label: tr.theme.modeLight },
    ],
    onChange: (v) => {
      const nextTheme = { mode: v };
      if (v === 'dark' && cfg.theme.darkPreset) nextTheme.preset = cfg.theme.darkPreset;
      else if (v === 'light' && cfg.theme.lightPreset) nextTheme.preset = cfg.theme.lightPreset;
      patchConfig({ theme: nextTheme }, tr.toast.saved);
    },
  });

  const colorPicker = el('input', {
    type: 'color',
    className: 'color-input',
    value: cfg.theme.accentColor || '#7AB0F6',
    'aria-label': tr.theme.accentTitle,
  });
  colorPicker.addEventListener('change', () =>
    patchConfig({ theme: { accentColor: colorPicker.value.toUpperCase() } }, tr.toast.saved)
  );

  const presetsPanel = el('section', { className: 'panel', id: 'presets-panel' }, [
    el('div', { className: 'preset-panel-head' }, [
      el('h2', { className: 'panel-title', textContent: tr.theme.presetsTitle }),
      presetFilterSeg,
    ]),
    presetGridWrap,
    el('hr', { className: 'panel-divider' }),
    el('div', { className: 'grid-2' }, [
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.modeTitle }),
        modeSelect,
      ]),
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.accentTitle }),
        el('div', { className: 'accent-row' }, [
          colorPicker,
          el('span', {
            className: 'meta-tag mono',
            textContent: cfg.theme.accentColor || tr.theme.accentPresetDefault,
          }),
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

  // 3. Paired 2-column Typography & Frosted Glass panels
  const sansInput = el('input', {
    type: 'text',
    className: 'input',
    value: cfg.theme.fontSans,
    placeholder: "'Google Sans', 'Google Sans Flex', sans-serif",
  });
  sansInput.addEventListener('change', () => patchConfig({ theme: { fontSans: sansInput.value } }, tr.toast.saved));

  const monoInput = el('input', {
    type: 'text',
    className: 'input',
    value: cfg.theme.fontMono,
    placeholder: "'Google Sans Code', ui-monospace, monospace",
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

  const typoPanel = el('section', { className: 'panel' }, [
    el('h2', { className: 'panel-title', textContent: tr.theme.typographyTitle }),
    el('div', { className: 'field-col' }, [
      el('span', { className: 'field-label', textContent: tr.theme.fontSans }),
      sansInput,
    ]),
    el('div', { className: 'field-col' }, [
      el('span', { className: 'field-label', textContent: tr.theme.fontMono }),
      monoInput,
    ]),
    el('div', { className: 'grid-2' }, [
      makeRangeField(tr.theme.fontSize, cfg.theme.fontSize, 'px', 12, 18, 1, (v) =>
        patchConfig({ theme: { fontSize: v } }, tr.toast.saved)
      ),
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.chatWidth }),
        widthSelect,
      ]),
    ]),
  ]);

  const glassPanel = el('section', { className: 'panel' }, [
    el('h2', { className: 'panel-title', textContent: tr.theme.glassTitle }),
    makeToggleRow(tr.theme.glassEnable, '', cfg.theme.glassEnabled, (v) =>
      patchConfig({ theme: { glassEnabled: v } }, tr.toast.saved)
    ),
    makeRangeField(tr.theme.glassBlur, cfg.theme.glassBlur, 'px', 0, 32, 1, (v) =>
      patchConfig({ theme: { glassBlur: v } }, tr.toast.saved)
    ),
    makeRangeField(tr.theme.surfaceOpacity, cfg.theme.surfaceOpacity, '', 0.18, 1, 0.02, (v) =>
      patchConfig({ theme: { surfaceOpacity: v } }, tr.toast.saved)
    ),
  ]);

  // 4. Composer Bar & Identity Panel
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

  const logoSpeedSelect = makeConnectedGroup({
    value: cfg.theme.animatedLogoSpeed || 'normal',
    ariaLabel: tr.theme.animatedLogoSpeed,
    options: [
      { value: 'slow', label: tr.theme.speedSlow },
      { value: 'normal', label: tr.theme.speedNormal },
      { value: 'fast', label: tr.theme.speedFast },
    ],
    onChange: (v) => patchConfig({ theme: { animatedLogoSpeed: v } }, tr.toast.saved),
  });

  const composerPanel = el('section', { className: 'panel' }, [
    el('h2', { className: 'panel-title', textContent: tr.theme.composerTitle }),
    el('div', { className: 'toggle-grid-3' }, [
      makeToggleRow(tr.theme.animatedAppLogo, '', cfg.theme.animatedAppLogo !== false, (v) =>
        patchConfig({ theme: { animatedAppLogo: v } }, tr.toast.saved)
      ),
      makeToggleRow(tr.theme.showContextMeter, '', compCfg.showContextMeter !== false, (v) =>
        patchConfig({ composer: { showContextMeter: v } }, tr.toast.saved)
      ),
      makeToggleRow(tr.theme.showModelLogos, '', compCfg.showModelLogos !== false, (v) =>
        patchConfig({ composer: { showModelLogos: v } }, tr.toast.saved)
      ),
    ]),
    el('hr', { className: 'panel-divider' }),
    el('div', { className: 'grid-2' }, [
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.animatedLogoSpeed }),
        logoSpeedSelect,
      ]),
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.contextStyle }),
        ctxStyleSelect,
      ]),
      el('div', { className: 'field-col' }, [
        el('span', { className: 'field-label', textContent: tr.theme.contextMaxOverride }),
        ctxMaxSelect,
      ]),
      makeRangeField(tr.theme.modelLogoSize, compCfg.modelLogoSize || 16, 'px', 12, 22, 1, (v) =>
        patchConfig({ composer: { modelLogoSize: v } }, tr.toast.saved)
      ),
    ]),
  ]);

  tabBody.appendChild(masterPanel);
  tabBody.appendChild(presetsPanel);
  tabBody.appendChild(el('div', { className: 'workspace-grid-2' }, [typoPanel, glassPanel]));
  tabBody.appendChild(composerPanel);
}

function renderCssTab() {
  const tr = t();
  const cfg = state.payload.config;
  const savedCss = state.payload.customCss || '';

  const statsEl = el('span', { className: 'numeric-readout' });
  const syncTag = el('span', { className: 'meta-tag' });

  function updateCssMetrics() {
    const text = state.customCssDraft || '';
    const lineCount = text.length === 0 ? 0 : text.split('\n').length;
    const byteCount = new TextEncoder().encode(text).length;
    statsEl.textContent = `${lineCount} ${tr.css.linesUnit} · ${formatBytes(byteCount)}`;
    const dirty = text !== savedCss;
    syncTag.className = `meta-tag ${dirty ? 'warn' : 'ok'}`;
    syncTag.textContent = dirty ? tr.css.unsaved : tr.css.savedState;
  }

  const editor = el('textarea', {
    className: 'textarea',
    spellcheck: 'false',
    placeholder: '/* Custom rules scoped to html[data-ag-atelier="on"] */',
  });
  editor.value = state.customCssDraft;
  editor.addEventListener('input', () => {
    state.customCssDraft = editor.value;
    updateCssMetrics();
  });
  editor.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab') {
      ev.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = `${editor.value.slice(0, start)}  ${editor.value.slice(end)}`;
      editor.selectionStart = editor.selectionEnd = start + 2;
      state.customCssDraft = editor.value;
      updateCssMetrics();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      saveCustomCss();
    }
  });

  function appendSnippet(code) {
    const prefix = state.customCssDraft && !state.customCssDraft.endsWith('\n') ? '\n\n' : state.customCssDraft ? '\n' : '';
    state.customCssDraft = `${state.customCssDraft}${prefix}${code.trim()}\n`;
    editor.value = state.customCssDraft;
    updateCssMetrics();
    editor.focus();
  }

  const snippets = [
    {
      label: tr.css.snippetBtn,
      code: `html[data-ag-atelier="on"] [data-testid="agent-input-box"] {\n  border-radius: 16px;\n}`,
    },
    {
      label: tr.css.snippetScrollbar,
      code: `html[data-ag-atelier="on"] ::-webkit-scrollbar {\n  width: 0;\n  height: 0;\n}`,
    },
    {
      label: tr.css.snippetCompact,
      code: `html[data-ag-atelier="on"] [data-testid="message-content"] {\n  line-height: 1.5;\n}`,
    },
    {
      label: tr.css.snippetBorders,
      code: `html[data-ag-atelier="on"] .atelier-surface {\n  border-color: rgba(255, 255, 255, 0.1);\n}`,
    },
  ];

  updateCssMetrics();

  const panel = el('section', { className: 'panel' }, [
    el('div', { className: 'css-meta-strip' }, [
      makeToggleRow(tr.css.enable, '', cfg.theme.customCssEnabled, (v) =>
        patchConfig({ theme: { customCssEnabled: v } }, tr.toast.saved)
      ),
      el('div', { className: 'inline-group' }, [statsEl, syncTag]),
    ]),
    el('div', { className: 'css-snippets-row' }, [
      el('span', { className: 'field-hint', textContent: `${tr.css.snippetsLabel}:` }),
      ...snippets.map((s) =>
        el(
          'button',
          {
            type: 'button',
            className: 'm3-chip',
            onClick: () => appendSnippet(s.code),
          },
          [makeCodeChipSvg(), el('span', { textContent: s.label })]
        )
      ),
    ]),
    editor,
    el('div', { className: 'field-row-wrap' }, [
      el('span', { className: 'field-hint', textContent: `${tr.css.desc} · ${tr.css.shortcutHint}` }),
    ]),
  ]);

  tabBody.appendChild(panel);
}

async function refreshPerf() {
  state.perfLoading = true;
  try {
    state.perf = await apiJson('/api/perf');
  } catch {
    // Non-fatal if daemon hasn't loaded /api/perf yet
  } finally {
    state.perfLoading = false;
    if (state.payload && state.activeTab === 'status') renderAll();
  }
}

async function refreshUsageStats(force = false) {
  if (state.usageStatsLoading && !force) return;
  state.usageStatsLoading = true;
  state.usageStatsError = '';
  if (state.payload && state.activeTab === 'status') renderAll();
  try {
    state.usageStats = await apiJson(force ? '/api/usage/stats?refresh=1' : '/api/usage/stats');
  } catch (err) {
    state.usageStatsError = err?.message || 'Unavailable';
  } finally {
    state.usageStatsLoading = false;
    if (state.payload && state.activeTab === 'status') renderAll();
  }
}

function formatCompactCount(val) {
  const n = Math.max(0, Number(val) || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

function buildUsageStatsCard(tr) {
  const cfg = state.payload.config;
  const stats = state.usageStats;
  const loading = Boolean(state.usageStatsLoading);
  const hasStats = Boolean(stats && stats.available !== false);

  let sourceTagClass = 'meta-tag';
  let sourceTagText = tr.status.usageLoading;
  if (!loading || stats) {
    if (!hasStats) {
      sourceTagClass = 'meta-tag warn';
      sourceTagText = tr.status.usageEmpty;
    } else if (stats.tokenSource === 'exact') {
      sourceTagClass = 'meta-tag ok';
      sourceTagText = tr.status.usageSourceExact;
    } else if (stats.tokenSource === 'hybrid') {
      sourceTagClass = 'meta-tag accent';
      sourceTagText = tr.status.usageSourceHybrid;
    } else {
      sourceTagClass = 'meta-tag';
      sourceTagText = tr.status.usageSourceEstimated;
    }
  }

  const refreshBtn = el('button', {
    type: 'button',
    className: 'btn sm',
    id: 'btn-refresh-usage-stats',
    textContent: loading ? tr.status.usageRefreshing : tr.actions.refresh,
    onClick: () => refreshUsageStats(true),
  });
  refreshBtn.disabled = loading;

  const activeDaysVal = hasStats
    ? formatTemplate(tr.status.usageDaysVal, { n: Number(stats.activeDays || 0) })
    : '—';
  const activeDaysSub =
    hasStats && stats.firstActiveDate
      ? formatTemplate(tr.status.usageSince, { date: stats.firstActiveDate })
      : '—';

  const streakVal = hasStats
    ? formatTemplate(tr.status.usageDaysVal, { n: Number(stats.currentStreak || 0) })
    : '—';
  const streakSub = hasStats
    ? formatTemplate(tr.status.usageBestStreak, { n: Number(stats.longestStreak || 0) })
    : '—';

  const totalFmt =
    stats?.tokens?.formatted?.total || formatCompactCount(stats?.tokens?.total || 0);
  const todayFmt =
    stats?.tokens?.formatted?.today || formatCompactCount(stats?.tokens?.today || 0);
  const last7dFmt =
    stats?.tokens?.formatted?.last7d || formatCompactCount(stats?.tokens?.last7d || 0);
  const last30dFmt =
    stats?.tokens?.formatted?.last30d || formatCompactCount(stats?.tokens?.last30d || 0);

  const tokensVal = hasStats
    ? `${stats.tokenSource === 'estimated' ? '~' : ''}${totalFmt}`
    : '—';
  const tokensSub = hasStats
    ? formatTemplate(tr.status.usageTodaySub, { n: todayFmt })
    : '—';

  const convVal = hasStats ? formatCompactCount(stats.totalConversations || 0) : '—';
  const turnsSub = hasStats
    ? formatTemplate(tr.status.usageTurnsSub, { n: formatCompactCount(stats.totalTurns || 0) })
    : '—';

  const heatmapRaw = Array.isArray(stats?.heatmap) && stats.heatmap.length > 0
    ? stats.heatmap.slice(-224)
    : Array.from({ length: 224 }, () => ({ date: '', tokens: 0, turns: 0, conversations: 0, level: 0 }));

  const heatmapCells = heatmapRaw.map((day) => {
    const lvl = Math.max(0, Math.min(4, Math.round(Number(day?.level) || 0)));
    const tip = day?.date
      ? formatTemplate(tr.status.usageHeatmapTip, {
          date: day.date,
          tokens: formatCompactCount(day.tokens || 0),
          turns: formatCompactCount(day.turns || 0),
        })
      : '';
    return el('span', {
      className: 'usage-heatmap-cell',
      'data-level': String(lvl),
      'data-date': day?.date || '',
      title: tip || null,
    });
  });

  const legendCells = [0, 1, 2, 3, 4].map((lvl) =>
    el('span', { className: 'usage-heatmap-cell legend', 'data-level': String(lvl), 'aria-hidden': 'true' })
  );

  const topModels = Array.isArray(stats?.topModels) ? stats.topModels.slice(0, 3) : [];
  const footerLeft =
    topModels.length > 0
      ? el('div', { className: 'inline-group usage-models-list' }, [
          el('span', { className: 'field-hint', textContent: `${tr.status.usageTopModels}:` }),
          ...topModels.map((m) =>
            el('span', {
              className: 'meta-tag mono',
              textContent: `${m.model}${Number.isFinite(Number(m.sharePct)) ? ` · ${Math.round(Number(m.sharePct))}%` : ''}`,
            })
          ),
        ])
      : el('span', { className: 'field-hint', textContent: state.usageStatsError || tr.status.usageEmpty });

  const footerRight = hasStats
    ? el('span', {
        className: 'field-hint mono',
        textContent: `7d: ${last7dFmt} · 30d: ${last30dFmt}`,
      })
    : null;

  return el('section', { className: 'panel', id: 'usage-stats-card' }, [
    el('div', { className: 'panel-head' }, [
      el('div', null, [
        el('h2', { className: 'panel-title', textContent: tr.status.usageTitle }),
        el('p', { className: 'panel-desc', textContent: tr.status.usageDesc }),
      ]),
      el('div', { className: 'inline-group' }, [
        el('span', { className: sourceTagClass, textContent: sourceTagText }),
        refreshBtn,
      ]),
    ]),
    makeToggleRow(
      tr.status.usageHomeToggle,
      tr.status.usageHomeToggleDesc,
      cfg.ui?.homeStatsCard !== false,
      (v) => patchConfig({ ui: { homeStatsCard: v } }, tr.toast.saved)
    ),
    el('hr', { className: 'panel-divider' }),
    el('div', { className: 'telemetry-grid' }, [
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.usageActiveDays }),
        el('span', { className: 'stat-value', textContent: activeDaysVal }),
        el('span', { className: 'stat-sub', textContent: activeDaysSub }),
      ]),
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.usageStreak }),
        el('span', { className: 'stat-value', textContent: streakVal }),
        el('span', { className: 'stat-sub', textContent: streakSub }),
      ]),
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.usageTotalTokens }),
        el('span', { className: 'stat-value', textContent: tokensVal }),
        el('span', { className: 'stat-sub', textContent: tokensSub }),
      ]),
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.usageConversations }),
        el('span', { className: 'stat-value', textContent: convVal }),
        el('span', { className: 'stat-sub', textContent: turnsSub }),
      ]),
    ]),
    el('div', { className: 'usage-heatmap-box' }, [
      el('div', { className: 'usage-heatmap-head' }, [
        el('span', { className: 'stat-label', textContent: tr.status.usageHeatmapTitle }),
        el('div', { className: 'usage-heatmap-legend' }, [
          el('span', { className: 'usage-legend-label', textContent: tr.status.usageHeatmapLess }),
          ...legendCells,
          el('span', { className: 'usage-legend-label', textContent: tr.status.usageHeatmapMore }),
        ]),
      ]),
      el('div', { className: 'usage-heatmap-scroll' }, [
        el('div', { className: 'usage-heatmap-grid', id: 'usage-heatmap-grid' }, heatmapCells),
      ]),
    ]),
    el('div', { className: 'usage-footer-row' }, [footerLeft, footerRight]),
  ]);
}

export async function refreshAdvisor(force = false) {
  state.advisorLoading = true;
  state.advisorError = '';
  try {
    state.advisor = await apiJson(force ? '/api/advisor?refresh=1' : '/api/advisor');
  } catch (err) {
    state.advisorError = err?.message || 'Unavailable';
  } finally {
    state.advisorLoading = false;
    if (state.payload && state.activeTab === 'wallpaper') renderAll();
  }
}

async function refreshAutostartStatus() {
  state.autostartLoading = true;
  state.autostartError = '';
  if (state.payload && state.activeTab === 'status') renderAll();
  try {
    state.autostart = await apiJson('/api/autostart/status');
  } catch (err) {
    state.autostart = null;
    state.autostartError = err.message || 'Unavailable';
  } finally {
    state.autostartLoading = false;
    if (state.payload && state.activeTab === 'status') renderAll();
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

function buildTelemetryPanel(tr) {
  const perf = state.perf;
  const cfg = state.payload.config;
  const ecoOn = perf ? Boolean(perf.ecoMode) : cfg.wallpaper?.ecoMode !== false;

  const ramVal = perf && Number.isFinite(Number(perf.daemonRssMb)) ? `${Number(perf.daemonRssMb).toFixed(1)} MB` : '—';
  const heapSub =
    perf && Number.isFinite(Number(perf.heapUsedMb))
      ? formatTemplate(tr.status.perfHeapSub, { mb: Number(perf.heapUsedMb).toFixed(1) })
      : '—';

  const bundleVal =
    perf && Number.isFinite(Number(perf.runtimeBundleBytes))
      ? `${(Number(perf.runtimeBundleBytes) / 1024).toFixed(1)} KB`
      : '—';

  let pollVal = '—';
  if (perf && Number.isFinite(Number(perf.cdpPollIntervalMs))) {
    const ms = Number(perf.cdpPollIntervalMs);
    pollVal = ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
  }
  const pollSub = perf
    ? formatTemplate(tr.status.perfPollSub, {
        injects: Number(perf.injectCount || 0),
        noops: Number(perf.noopReconcileCount || 0),
      })
    : '—';

  const ecoVal = ecoOn ? tr.status.perfEcoOn : tr.status.perfEcoOff;
  const thumbSub = perf
    ? formatTemplate(tr.status.perfThumbsSub, { n: Number(perf.thumbCacheCount || 0) })
    : '—';

  const fallbackActiveWp =
    cfg.wallpaper?.enabled && cfg.wallpaper?.activeId
      ? (state.payload.vault || []).find((item) => item.id === cfg.wallpaper.activeId) || null
      : null;
  const activeWp = perf?.activeWallpaper || fallbackActiveWp;
  const activeWpText = activeWp
    ? `${activeWp.title || activeWp.id} · ${formatWallpaperKind(activeWp.kind, activeWp)}${activeWp.sizeBytes ? ` · ${formatBytes(activeWp.sizeBytes)}` : ''}`
    : tr.status.perfActiveNone;

  const ffmpegTag =
    perf && typeof perf.ffmpegAvailable === 'boolean'
      ? el('span', {
          className: `meta-tag ${perf.ffmpegAvailable ? 'ok' : 'warn'}`,
          textContent: perf.ffmpegAvailable ? tr.status.perfFfmpegReady : tr.status.perfFfmpegMissing,
        })
      : null;

  return el('section', { className: 'panel', id: 'perf-telemetry-panel' }, [
    el('div', { className: 'panel-head' }, [
      el('div', null, [
        el('h2', { className: 'panel-title', textContent: tr.status.perfTitle }),
        el('p', { className: 'panel-desc', textContent: tr.status.perfDesc }),
      ]),
      el('div', { className: 'inline-group' }, [
        ffmpegTag,
        activeWp?.ecoOptimized ? el('span', { className: 'meta-tag ok', textContent: tr.wp.ecoBadge }) : null,
      ]),
    ]),
    el('div', { className: 'telemetry-grid' }, [
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.perfDaemonRam }),
        el('span', { className: 'stat-value', textContent: ramVal }),
        el('span', { className: 'stat-sub', textContent: heapSub }),
      ]),
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.perfBundle }),
        el('span', { className: 'stat-value', textContent: bundleVal }),
        el('span', { className: 'stat-sub', textContent: tr.status.perfBundleSub }),
      ]),
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.perfPoll }),
        el('span', { className: 'stat-value', textContent: pollVal }),
        el('span', { className: 'stat-sub', textContent: pollSub }),
      ]),
      el('div', { className: 'stat-tile' }, [
        el('span', { className: 'stat-label', textContent: tr.status.perfEco }),
        el('span', { className: 'stat-value', textContent: ecoVal }),
        el('span', { className: 'stat-sub', textContent: thumbSub }),
      ]),
    ]),
    el('div', { className: 'field-row-wrap' }, [
      el('span', { className: 'field-hint', textContent: `${tr.status.perfActiveWp}: ${activeWpText}` }),
    ]),
  ]);
}

function buildAutostartCard(tr) {
  const st = state.autostart;
  const loading = state.autostartLoading && !st;
  const busy = state.autostartBusy;
  const supported = st ? st.supported !== false : !state.autostartError;
  const enabled = Boolean(st && st.enabled);

  let tagClass = 'meta-tag';
  let tagText = tr.status.autostartLoading;
  if (!loading) {
    if (!supported) {
      tagClass = 'meta-tag warn';
      tagText = tr.status.autostartUnsupported;
    } else if (enabled) {
      tagClass = 'meta-tag ok';
      tagText = tr.status.autostartEnabled;
    } else {
      tagClass = 'meta-tag warn';
      tagText = tr.status.autostartDisabled;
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

  const shortcutsList =
    Array.isArray(st?.shortcuts) && st.shortcuts.length > 0
      ? el(
          'div',
          { className: 'autostart-shortcuts' },
          st.shortcuts.map((sc) =>
            el('div', { className: 'autostart-shortcut-row' }, [
              el('span', {
                className: 'autostart-shortcut-name',
                title: sc.path || '',
                textContent: sc.name || sc.path || 'Antigravity.lnk',
              }),
              el('div', { className: 'inline-group' }, [
                el('span', {
                  className: `meta-tag ${sc.hasCdpFlag ? 'ok' : ''}`,
                  textContent: sc.hasCdpFlag ? `${tr.status.autostartCdpTag} ✓` : `${tr.status.autostartCdpTag} —`,
                }),
                sc.backedUp
                  ? el('span', { className: 'meta-tag accent', textContent: tr.status.autostartBackupTag })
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
    className: 'btn primary sm',
    textContent: busy ? tr.status.autostartBusy : tr.status.autostartEnableBtn,
    onClick: () => runAutostartAction('enable'),
  });
  enableBtn.disabled = busy || loading || !supported;

  const disableBtn = el('button', {
    type: 'button',
    className: 'btn quiet-danger sm',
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

  return el('section', { className: 'panel', id: 'autostart-card' }, [
    el('div', { className: 'panel-head' }, [
      el('div', null, [
        el('h2', { className: 'panel-title', textContent: tr.status.autostartTitle }),
        el('p', { className: 'panel-desc', textContent: tr.status.autostartDesc }),
      ]),
      el('span', { className: tagClass, textContent: tagText }),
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
    el('div', { className: 'inline-group' }, [enableBtn, disableBtn, refreshBtn]),
  ]);
}

function stopRestartReconnectWatcher() {
  if (state._restartWatcherTimer) {
    clearTimeout(state._restartWatcherTimer);
    state._restartWatcherTimer = null;
  }
}

function finishReconnectReload() {
  stopRestartReconnectWatcher();
  state.updateRestarting = false;
  state.applyingUpdate = false;
  state.rollingBack = false;
  showToast(t().toast.updateReconnectedToast);
  setTimeout(() => {
    window.location.reload();
  }, 350);
}

function startRestartReconnectWatcher() {
  stopRestartReconnectWatcher();
  state.updateRestarting = true;
  state._restartStartedAt = Date.now();
  const startedAt = state._restartStartedAt;
  const maxWaitMs = 25000;

  const poll = async () => {
    if (!state.updateRestarting) return;
    if (Date.now() - startedAt > maxWaitMs) {
      stopRestartReconnectWatcher();
      state.updateRestarting = false;
      showToast(t().toast.updateReconnectTimeoutToast);
      renderAll();
      return;
    }
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.ok === true) {
          finishReconnectReload();
          return;
        }
      }
    } catch {
      // Daemon still restarting; keep polling
    }
    state._restartWatcherTimer = setTimeout(poll, 600);
  };

  state._restartWatcherTimer = setTimeout(poll, 1200);
}

async function checkForAppUpdates() {
  if (state.checkingUpdate || state.applyingUpdate || state.rollingBack) return;
  const tr = t();
  state.checkingUpdate = true;
  renderAll();
  try {
    const status = await apiJson('/api/update/check', { method: 'POST' });
    if (state.payload && status && typeof status === 'object') {
      state.payload.updateStatus = status;
    }
    if (status?.updateAvailable || status?.restartRequired) {
      const ver = status.latestVersion ? `v${status.latestVersion}` : status.latestSha?.slice(0, 7) || '';
      showToast(formatTemplate(tr.toast.updateFoundToast, { version: ver || 'latest' }));
    } else if (status?.error) {
      showToast(status.error);
    } else {
      showToast(tr.toast.upToDateToast);
    }
  } catch (err) {
    showToast(err?.message || tr.toast.updateFailedToast);
  } finally {
    state.checkingUpdate = false;
    renderAll();
  }
}

async function applyAppUpdate() {
  if (state.applyingUpdate || state.updateRestarting || state.rollingBack) return;
  const tr = t();
  const restartAg = Boolean(state.payload?.config?.ui?.updateRestartAntigravity);
  state.applyingUpdate = true;
  state.confirmRollback = false;
  renderAll();
  showToast(tr.toast.updateApplyingToast);
  try {
    const res = await apiJson('/api/update/apply', {
      method: 'POST',
      body: JSON.stringify({ restartAntigravity: restartAg }),
    });
    if (state.payload && res?.status && typeof res.status === 'object') {
      state.payload.updateStatus = res.status;
    }
    if (res?.restarting) {
      showToast(tr.toast.updateRestartingToast);
      startRestartReconnectWatcher();
    } else {
      showToast(tr.toast.saved);
    }
  } catch (err) {
    showToast(err?.message || tr.toast.updateFailedToast);
  } finally {
    state.applyingUpdate = false;
    renderAll();
  }
}

async function skipAppUpdate(clear = false) {
  const tr = t();
  try {
    const status = await apiJson('/api/update/skip', {
      method: 'POST',
      body: JSON.stringify(clear ? { clear: true } : {}),
    });
    if (state.payload && status && typeof status === 'object') {
      state.payload.updateStatus = status;
    }
    if (!clear && status?.skippedVersion) {
      showToast(formatTemplate(tr.toast.updateSkippedToast, { version: status.skippedVersion }));
    } else {
      showToast(tr.toast.saved);
    }
    renderAll();
  } catch (err) {
    showToast(err?.message || tr.toast.updateFailedToast);
  }
}

async function ackAppUpdate() {
  try {
    const status = await apiJson('/api/update/ack', { method: 'POST' });
    if (state.payload && status && typeof status === 'object') {
      state.payload.updateStatus = status;
    }
    renderAll();
  } catch (err) {
    showToast(err?.message || t().toast.updateFailedToast);
  }
}

async function rollbackAppUpdate() {
  if (state.rollingBack || state.applyingUpdate || state.updateRestarting) return;
  const tr = t();
  const restartAg = Boolean(state.payload?.config?.ui?.updateRestartAntigravity);
  state.rollingBack = true;
  state.confirmRollback = false;
  if (state._restartConfirmTimer) {
    clearTimeout(state._restartConfirmTimer);
    state._restartConfirmTimer = null;
  }
  renderAll();
  try {
    const res = await apiJson('/api/update/rollback', {
      method: 'POST',
      body: JSON.stringify({ restartAntigravity: restartAg, restartDaemon: true }),
    });
    if (state.payload && res?.status && typeof res.status === 'object') {
      state.payload.updateStatus = res.status;
    }
    if (res?.restarting) {
      showToast(tr.toast.updateRollbackDoneToast);
      startRestartReconnectWatcher();
    } else {
      showToast(tr.toast.updateRollbackDoneToast);
    }
  } catch (err) {
    showToast(err?.message || tr.toast.updateFailedToast);
  } finally {
    state.rollingBack = false;
    renderAll();
  }
}

function getUpdateStageLabel(tr, stage, stateName) {
  const s = tr.status;
  if (stage === 'checking' || stateName === 'checking') return s.updateStageChecking;
  if (stage === 'downloading' || stateName === 'downloading') return s.updateStageDownloading;
  if (stage === 'verifying') return s.updateStageVerifying;
  if (stage === 'backing-up') return s.updateStageBackingUp;
  if (stage === 'extracting') return s.updateStageExtracting;
  if (stage === 'applying') return s.updateStageApplying;
  if (stage === 'rebuilding') return s.updateStageRebuilding;
  if (stage === 'restarting' || stateName === 'restarting') return s.updateStageRestarting;
  if (stage === 'rolling-back') return s.updateStageRollingBack;
  return s.updatingBtn;
}

function formatUpdateTimestamp(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function buildUpdateCard(tr) {
  const cfg = state.payload.config;
  const us = state.payload.updateStatus || {};
  const currentVer = us.currentVersion || '1.2.0';
  const latestVer = us.latestVersion || currentVer;
  const restartAg = Boolean(cfg.ui?.updateRestartAntigravity);
  const channel = cfg.ui?.updateChannel || us.channel || 'latest';
  const hasUpdate = Boolean(us.updateAvailable || us.restartRequired);
  const busy = Boolean(
    state.applyingUpdate ||
      state.updateRestarting ||
      state.rollingBack ||
      us.state === 'downloading' ||
      us.state === 'applying' ||
      us.state === 'restarting'
  );

  let statusClass = 'meta-tag ok';
  let statusLabel = tr.status.upToDateTag;
  if (state.checkingUpdate || us.state === 'checking') {
    statusClass = 'meta-tag';
    statusLabel = tr.status.checkingUpdateBtn;
  } else if (state.rollingBack || us.stage === 'rolling-back') {
    statusClass = 'meta-tag accent';
    statusLabel = tr.status.updateRollingBackBtn;
  } else if (state.updateRestarting || us.state === 'restarting') {
    statusClass = 'meta-tag accent';
    statusLabel = tr.status.restartingBtn;
  } else if (busy) {
    statusClass = 'meta-tag accent';
    statusLabel = tr.status.updatingBtn;
  } else if (us.restartRequired) {
    statusClass = 'meta-tag accent';
    statusLabel = tr.status.restartRequiredTag;
  } else if (us.updateAvailable) {
    statusClass = us.isSkipped ? 'meta-tag' : 'meta-tag accent';
    statusLabel = us.isSkipped
      ? formatTemplate(tr.status.updateSkippedLabel, { version: us.skippedVersion || latestVer })
      : `${tr.status.updateAvailableTag}${latestVer && latestVer !== currentVer ? ` · v${latestVer}` : ''}`;
  } else if (us.rateLimitResetAt) {
    statusClass = 'meta-tag warn';
    statusLabel = tr.status.updateRateLimitedTag;
  } else if (us.error) {
    statusClass = 'meta-tag warn';
    statusLabel = tr.toast.updateFailedToast;
  }

  const checkBtn = el('button', {
    type: 'button',
    className: 'btn sm',
    id: 'btn-check-updates',
    textContent: state.checkingUpdate ? tr.status.checkingUpdateBtn : tr.status.checkUpdateBtn,
    onClick: () => checkForAppUpdates(),
  });
  checkBtn.disabled = state.checkingUpdate || busy;

  const applyLabel =
    state.updateRestarting || us.state === 'restarting'
      ? tr.status.restartingBtn
      : busy
        ? tr.status.updatingBtn
        : us.restartRequired
          ? tr.status.restartToUpdateBtn
          : !restartAg
            ? `${tr.status.updateHotReloadBtn}${latestVer && latestVer !== currentVer ? ` v${latestVer}` : ''}`
            : latestVer && latestVer !== currentVer
              ? formatTemplate(tr.status.updateVersionBtn, { version: latestVer })
              : tr.status.updateBtn;

  const applyBtn = hasUpdate
    ? el('button', {
        type: 'button',
        className: 'btn primary sm',
        id: 'btn-apply-update',
        textContent: applyLabel,
        onClick: () => applyAppUpdate(),
      })
    : null;
  if (applyBtn) applyBtn.disabled = busy;

  const skipBtn =
    us.updateAvailable && !us.isSkipped && !us.restartRequired && !busy
      ? el('button', {
          type: 'button',
          className: 'btn sm',
          id: 'btn-skip-update',
          textContent: tr.status.updateSkipBtn,
          onClick: () => skipAppUpdate(false),
        })
      : null;

  let rollbackBtn = null;
  if (us.canRollback && !busy) {
    const prevVer = us.rollbackInfo?.previousVersion || us.rollbackInfo?.previousSha?.slice(0, 7) || '?';
    rollbackBtn = el('button', {
      type: 'button',
      className: `btn sm${state.confirmRollback ? ' quiet-danger' : ''}`,
      id: 'btn-rollback-update',
      textContent: state.confirmRollback
        ? formatTemplate(tr.status.updateRollbackConfirmBtn, { version: prevVer })
        : tr.status.updateRollbackBtn,
      onClick: () => {
        if (!state.confirmRollback) {
          state.confirmRollback = true;
          if (state._restartConfirmTimer) clearTimeout(state._restartConfirmTimer);
          state._restartConfirmTimer = setTimeout(() => {
            state._restartConfirmTimer = null;
            if (state.confirmRollback) {
              state.confirmRollback = false;
              renderAll();
            }
          }, 5000);
          renderAll();
        } else {
          rollbackAppUpdate();
        }
      },
    });
  }

  const justUpdatedBanner =
    us.justUpdated && (us.justUpdated.toVersion || us.justUpdated.toSha)
      ? el('div', { className: 'update-banner-ok', id: 'update-just-updated-banner' }, [
          el('span', {
            className: 'update-banner-text',
            textContent: formatTemplate(tr.status.updateJustUpdatedBanner, {
              version: us.justUpdated.toVersion || us.justUpdated.toSha?.slice(0, 7) || currentVer,
            }),
          }),
          el('button', {
            type: 'button',
            className: 'btn sm',
            id: 'btn-ack-update',
            textContent: tr.status.updateDismissBtn,
            onClick: () => ackAppUpdate(),
          }),
        ])
      : null;

  const pct = Math.max(0, Math.min(100, Math.round(Number(us.progress || 0))));
  const dlBytes = Number(us.downloadedBytes || 0);
  const totBytes = Number(us.totalBytes || 0);
  const bytesText =
    dlBytes > 0
      ? totBytes > 0
        ? `${formatBytes(dlBytes)} / ${formatBytes(totBytes)}`
        : formatBytes(dlBytes)
      : '';
  const progressBox = busy
    ? el('div', { className: 'update-progress-wrap', id: 'update-progress-wrap' }, [
        el('div', { className: 'update-progress-head' }, [
          el('span', {
            id: 'update-progress-stage',
            textContent: getUpdateStageLabel(tr, us.stage, us.state),
          }),
          el('span', {
            className: 'mono',
            id: 'update-progress-pct',
            textContent: `${pct}%${bytesText ? ` · ${bytesText}` : ''}`,
          }),
        ]),
        el('div', { className: 'update-progress-track', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, [
          el('div', { className: 'update-progress-fill', id: 'update-progress-fill', style: { width: `${pct}%` } }),
        ]),
      ])
    : null;

  const safeReleaseUrl =
    typeof us.releaseUrl === 'string' && /^https:\/\/github\.com\//i.test(us.releaseUrl)
      ? us.releaseUrl
      : '';
  const shaDiff =
    us.currentSha && us.latestSha && us.currentSha !== us.latestSha
      ? `${us.currentSha.slice(0, 7)} → ${us.latestSha.slice(0, 7)}`
      : '';
  const showNotes = Boolean((us.updateAvailable || us.restartRequired) && (us.releaseNotes || shaDiff || safeReleaseUrl));
  let notesBox = null;
  if (showNotes) {
    const rawLines = String(us.releaseNotes || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const visibleLines = state.releaseNotesExpanded ? rawLines : rawLines.slice(0, 4);
    notesBox = el('div', { className: 'update-notes-box', id: 'update-notes-box' }, [
      el('div', { className: 'update-notes-head' }, [
        el('span', { className: 'update-notes-title', textContent: tr.status.updateReleaseNotes }),
        shaDiff ? el('span', { className: 'meta-tag mono', textContent: shaDiff }) : null,
        safeReleaseUrl
          ? el('a', {
              className: 'update-github-link',
              href: safeReleaseUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              textContent: tr.status.updateViewGithub,
            })
          : null,
      ]),
      visibleLines.length > 0
        ? el(
            'div',
            { className: 'update-notes-body' },
            visibleLines.map((line) => el('div', { className: 'update-notes-line', textContent: line }))
          )
        : null,
      rawLines.length > 4
        ? el('button', {
            type: 'button',
            className: 'update-notes-toggle',
            textContent: state.releaseNotesExpanded ? '−' : `+${rawLines.length - 4}`,
            onClick: () => {
              state.releaseNotesExpanded = !state.releaseNotesExpanded;
              renderAll();
            },
          })
        : null,
    ]);
  }

  const dirtyList =
    Array.isArray(us.dirtyFiles) && us.dirtyFiles.length > 0
      ? el('div', { className: 'update-banner-err' }, [
          el('div', { className: 'update-dirty-title', textContent: tr.status.updateDirtyFilesLabel }),
          el(
            'ul',
            { className: 'update-dirty-list' },
            us.dirtyFiles.slice(0, 6).map((f) => el('li', { className: 'mono', textContent: f }))
          ),
        ])
      : null;

  const errorBanner =
    us.error && !dirtyList
      ? el('div', { className: 'update-banner-err' }, [
          el('span', { textContent: String(us.error) }),
        ])
      : null;

  const checkedTime = formatUpdateTimestamp(us.lastCheckedAt);
  const metaRow = el('div', { className: 'update-meta-row' }, [
    el('span', {
      className: 'field-hint',
      textContent: checkedTime
        ? formatTemplate(tr.status.updateLastChecked, { time: checkedTime })
        : tr.status.updateLastCheckedNever,
    }),
    us.isSkipped
      ? el('span', { className: 'inline-group' }, [
          el('span', {
            className: 'meta-tag',
            textContent: formatTemplate(tr.status.updateSkippedLabel, {
              version: us.skippedVersion || latestVer,
            }),
          }),
          el('button', {
            type: 'button',
            className: 'btn sm',
            id: 'btn-unskip-update',
            textContent: tr.status.updateUndoSkipBtn,
            onClick: () => skipAppUpdate(true),
          }),
        ])
      : null,
  ]);

  const channelRow = el('div', { className: 'update-channel-row' }, [
    el('span', { className: 'toggle-label', textContent: tr.status.updateChannelLabel }),
    makeConnectedGroup({
      value: channel,
      ariaLabel: tr.status.updateChannelLabel,
      options: [
        { value: 'latest', label: tr.status.updateChannelLatest },
        { value: 'stable', label: tr.status.updateChannelStable },
      ],
      onChange: (v) => patchConfig({ ui: { updateChannel: v } }, tr.toast.saved),
    }),
  ]);

  return el('section', { className: 'panel', id: 'update-card' }, [
    el('div', { className: 'panel-head' }, [
      el('div', null, [
        el('div', { className: 'inline-group' }, [
          el('h2', { className: 'panel-title', textContent: tr.status.updateTitle }),
          el('span', { className: 'meta-tag mono', textContent: `v${currentVer}` }),
          us.currentSha ? el('span', { className: 'meta-tag mono', textContent: us.currentSha.slice(0, 7) }) : null,
          el('span', {
            className: 'meta-tag',
            textContent: us.installMode === 'git' ? tr.status.updateInstallModeGit : tr.status.updateInstallModeZip,
          }),
        ]),
        el('p', { className: 'panel-desc', textContent: tr.status.autoUpdateDesc }),
      ]),
      el('span', { className: statusClass, textContent: statusLabel }),
    ]),
    justUpdatedBanner,
    progressBox,
    notesBox,
    dirtyList,
    errorBanner,
    channelRow,
    makeToggleRow(tr.status.autoUpdateTitle, '', cfg.ui?.autoUpdate !== false, (v) =>
      patchConfig({ ui: { autoUpdate: v } }, tr.toast.saved)
    ),
    makeToggleRow(tr.status.updateRestartAgTitle, tr.status.updateRestartAgDesc, restartAg, (v) =>
      patchConfig({ ui: { updateRestartAntigravity: v } }, tr.toast.saved)
    ),
    metaRow,
    el('div', { className: 'inline-group' }, [applyBtn, checkBtn, skipBtn, rollbackBtn]),
  ]);
}

function renderStatusTab() {
  const tr = t();
  const cdp = state.payload.cdpStatus || {};
  const importInput = el('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const data = await apiJson('/api/config/import', { method: 'POST', body: text });
      applyPayload(data);
      refreshAdvisor();
      refreshPerf();
      showToast(tr.toast.imported);
    } catch (err) {
      showToast(err.message);
    }
  });

  tabBody.appendChild(buildUsageStatsCard(tr));
  tabBody.appendChild(buildTelemetryPanel(tr));

  const cdpCard = el('section', { className: 'panel' }, [
    el('div', { className: 'panel-head' }, [
      el('h2', { className: 'panel-title', textContent: tr.status.cdpTitle }),
      el('span', {
        className: `meta-tag ${cdp.connected ? 'ok' : 'warn'}`,
        textContent: cdp.connected ? `${tr.cdpConnected} · Port ${cdp.port}` : cdp.lastError || tr.cdpDisconnected,
      }),
    ]),
    el('p', { className: 'panel-desc', textContent: tr.status.cdpGuide }),
    el('div', { className: 'inline-group' }, [
      el('button', {
        type: 'button',
        className: 'btn sm',
        textContent: tr.status.reconnect,
        onClick: () => triggerReinject(true),
      }),
      el('button', {
        type: 'button',
        className: 'btn quiet-danger sm',
        textContent: tr.status.remove,
        onClick: async () => {
          try {
            await apiJson('/api/cdp/remove', { method: 'POST' });
            refreshPerf();
            showToast(tr.toast.cdpRemoved);
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    ]),
  ]);

  const backupCard = el('section', { className: 'panel' }, [
    el('div', null, [
      el('h2', { className: 'panel-title', textContent: tr.status.backupTitle }),
      el('p', { className: 'panel-desc', textContent: tr.status.backupDesc }),
    ]),
    el('div', { className: 'inline-group' }, [
      el('a', {
        className: 'btn sm',
        href: '/api/config/export',
        download: 'atelier-config.json',
        textContent: tr.status.exportBtn,
      }),
      el('button', {
        type: 'button',
        className: 'btn sm',
        textContent: tr.status.importBtn,
        onClick: () => importInput.click(),
      }),
      importInput,
    ]),
  ]);

  tabBody.appendChild(
    el('div', { className: 'workspace-grid-status' }, [
      buildAutostartCard(tr),
      el('div', { className: 'stack-col' }, [buildUpdateCard(tr), cdpCard, backupCard]),
    ])
  );
}

export async function refreshWeScan(force = false) {
  try {
    state.weScan = await apiJson(force ? '/api/we/scan?refresh=1' : '/api/we/scan');
    if (state.payload) renderAll();
  } catch (err) {
    showToast(err.message);
  }
}

export function formatWallpaperKind(kind, item = null) {
  if (item?.capturedFromWe) return 'WE captured';
  if (kind === 'scene-live' || kind === 'scene-bundle') return 'Live scene';
  if (kind === 'scene-spritesheet') return 'Animated scene';
  if (kind === 'scene-image' || kind === 'scene-preview') return 'Scene';
  if (kind === 'video') return 'Video';
  if (kind === 'image') return 'Image';
  if (kind === 'web') return 'Web';
  return String(kind || '');
}

function renderAll(opts = {}) {
  if (!state.payload) return;
  const tabChanged = Boolean(opts.tabChanged);
  renderSidebarNav();
  renderSidebarFooter();
  renderPaneHeader();
  syncLinearProgress();

  if (tabChanged && paneHeaderCopy && !prefersReducedMotion()) {
    paneHeaderCopy.classList.remove('title-swap');
    void paneHeaderCopy.offsetWidth;
    paneHeaderCopy.classList.add('title-swap');
  }

  while (tabBody.firstChild) tabBody.removeChild(tabBody.firstChild);
  if (state.activeTab === 'theme') {
    renderThemeTab();
  } else if (state.activeTab === 'wallpaper') {
    renderWallpaperTab(tabBody, state, {
      el,
      t,
      apiJson,
      patchConfig,
      applyPayload,
      showToast,
      refreshWeScan,
      refreshAdvisor,
      refreshPerf,
      uploadLocalWallpapers,
      openLocalMediaPicker,
      makeToggleRow,
      makeRangeField,
      makeCustomSelect,
      makeConnectedGroup,
      makeCheckSvg,
      formatWallpaperKind,
      formatBytes,
      formatTemplate,
    });
  } else if (state.activeTab === 'css') {
    renderCssTab();
  } else {
    renderStatusTab();
  }

  if (tabChanged) {
    animateTabEntrance(tabBody, opts.direction ?? 1);
  } else {
    tabBody.classList.remove('pane-enter-down', 'pane-enter-up');
  }
}

function connectEvents() {
  const es = new EventSource('/api/events');
  const onUpdate = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data && data.config) {
        applyPayload(data);
        if (state.activeTab === 'status') refreshPerf();
      }
    } catch {
      // Ignore malformed SSE event
    }
  };
  es.addEventListener('config-updated', onUpdate);
  es.addEventListener('vault-updated', (ev) => {
    onUpdate(ev);
    refreshAdvisor();
  });
  es.addEventListener('cdp-status', onUpdate);
  es.addEventListener('connected', () => {
    if (state.updateRestarting && state._restartStartedAt && Date.now() - state._restartStartedAt > 1000) {
      finishReconnectReload();
    }
  });
  es.addEventListener('update-status', (ev) => {
    try {
      const status = JSON.parse(ev.data);
      if (state.payload && status && typeof status === 'object') {
        state.payload.updateStatus = status;
        if (status.state !== 'restarting' && status.state !== 'downloading' && status.state !== 'applying') {
          state.applyingUpdate = false;
          state.rollingBack = false;
        }
        renderSidebarFooter();
        const fillEl = document.getElementById('update-progress-fill');
        if (
          fillEl &&
          (status.state === 'downloading' || status.state === 'applying' || status.state === 'restarting')
        ) {
          const pct = Math.max(0, Math.min(100, Math.round(Number(status.progress || 0))));
          fillEl.style.width = `${pct}%`;
          const stageEl = document.getElementById('update-progress-stage');
          const pctEl = document.getElementById('update-progress-pct');
          if (stageEl) stageEl.textContent = getUpdateStageLabel(t(), status.stage, status.state);
          if (pctEl) {
            const dl = Number(status.downloadedBytes || 0);
            const tot = Number(status.totalBytes || 0);
            const bText = dl > 0 ? (tot > 0 ? `${formatBytes(dl)} / ${formatBytes(tot)}` : formatBytes(dl)) : '';
            pctEl.textContent = `${pct}%${bText ? ` · ${bText}` : ''}`;
          }
        } else if (state.activeTab === 'status') {
          renderAll();
        }
      }
    } catch {
      // Ignore malformed SSE update-status event
    }
  });
}

async function refreshDesktopStatus() {
  if (state.desktopMode) return;
  try {
    state.desktopStatus = await apiJson('/api/studio/desktop-status');
    if (state.payload) renderSidebarFooter();
  } catch {
    // Non-fatal
  }
}

setInterval(() => {
  if (!document.hidden && state.activeTab === 'status' && state.payload) {
    refreshPerf();
  }
}, 10000);

async function init() {
  const initial = await apiJson('/api/config');
  state.customCssDraft = initial.customCss || '';
  applyPayload(initial);
  connectEvents();
  refreshWeScan();
  refreshAdvisor();
  refreshPerf();
  refreshUsageStats();
  refreshAutostartStatus();
  refreshDesktopStatus();
}

init().catch((err) => showToast(err.message));
