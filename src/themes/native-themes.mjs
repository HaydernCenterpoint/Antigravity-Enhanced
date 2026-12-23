import fs from 'node:fs';
import path from 'node:path';
import { getPreset, listPresets } from './presets.mjs';

/**
 * Reserved built-in Antigravity preset labels that are ignored if declared by a plugin.
 * Source: Antigravity native theme plugin specification.
 */
export const RESERVED_NATIVE_LABELS = Object.freeze({
  both: Object.freeze(['Default', 'Catppuccin', 'Everforest', 'Gruvbox Material']),
  light: Object.freeze(['Default Light', 'Legacy Light', 'One Light', 'Solarized Light']),
  dark: Object.freeze([
    'Default Dark',
    'Legacy Dark',
    'Dracula',
    'Monokai',
    'Nord',
    'One Dark Pro',
    'Solarized Dark',
    'Tokyo Night',
    'Vesper',
  ]),
});

const NATIVE_LABEL_OVERRIDES = Object.freeze({
  'tokyo-night': 'Tokyo Night Glass',
  dracula: 'Dracula Glass',
});

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;
const HEX8_RE = /^#[0-9a-fA-F]{8}$/;
const RGBA_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9]*\.?[0-9]+))?\s*\)$/i;

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
}

function byteHex(v) {
  return clampByte(v).toString(16).padStart(2, '0');
}

function parseHexRgb(hex) {
  const clean = String(hex || '').trim();
  if (!HEX6_RE.test(clean) && !HEX8_RE.test(clean)) return null;
  const n = Number.parseInt(clean.slice(1, 7), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Converts a CSS #rrggbb or rgba(r, g, b, a) color string to #rrggbb or #rrggbbaa.
 */
export function cssColorToHex(raw, alphaScale = 1, maxAlpha = 1) {
  const str = String(raw || '').trim();
  if (HEX6_RE.test(str)) {
    return str.toLowerCase();
  }
  if (HEX8_RE.test(str)) {
    const rgb = str.slice(0, 7).toLowerCase();
    const baseA = Number.parseInt(str.slice(7, 9), 16) / 255;
    const nextA = Math.max(0, Math.min(maxAlpha, baseA * alphaScale));
    return `${rgb}${byteHex(nextA * 255)}`;
  }
  const m = RGBA_RE.exec(str);
  if (!m) return null;
  const r = clampByte(m[1]);
  const g = clampByte(m[2]);
  const b = clampByte(m[3]);
  const rawA = m[4] !== undefined ? Number(m[4]) : 1;
  const a = Math.max(0, Math.min(maxAlpha, (Number.isFinite(rawA) ? rawA : 1) * alphaScale));
  const rgbHex = `#${byteHex(r)}${byteHex(g)}${byteHex(b)}`;
  return a >= 0.999 ? rgbHex : `${rgbHex}${byteHex(a * 255)}`;
}

function withAlphaHex(hex6, alpha) {
  const clean = String(hex6 || '').trim().toLowerCase();
  if (!HEX6_RE.test(clean)) return '#38bdf82e';
  return `${clean}${byteHex(Math.max(0, Math.min(1, alpha)) * 255)}`;
}

function mixHex(hexA, hexB, weightB) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return String(hexA || '#090d16').toLowerCase();
  const t = Math.max(0, Math.min(1, weightB));
  const r = Math.round(a.r + (b.r - a.r) * t);
  const g = Math.round(a.g + (b.g - a.g) * t);
  const bl = Math.round(a.b + (b.b - a.b) * t);
  return `#${byteHex(r)}${byteHex(g)}${byteHex(bl)}`;
}

export function hexLuminance(hex) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0;
  const channels = [rgb.r, rgb.g, rgb.b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function contrastRatio(hexA, hexB) {
  const la = hexLuminance(hexA);
  const lb = hexLuminance(hexB);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Nudges a foreground/accent color toward white (dark mode) or ink (light mode)
 * until it satisfies minRatio against every reference background.
 */
function ensureContrast(hex, backgrounds, minRatio, mode) {
  let candidate = String(hex || '').trim().toLowerCase();
  if (!HEX6_RE.test(candidate)) {
    candidate = mode === 'light' ? '#1e293b' : '#e2e8f0';
  }
  const target = mode === 'light' ? '#0b0f19' : '#f8fafc';
  const passes = (c) => backgrounds.every((bg) => contrastRatio(c, bg) >= minRatio);
  if (passes(candidate)) return candidate;
  for (let step = 1; step <= 24; step++) {
    const mixed = mixHex(candidate, target, step / 24);
    if (passes(mixed)) return mixed;
  }
  return target;
}

export function isReservedNativeLabel(label, mode = 'dark') {
  const clean = String(label || '').trim().toLowerCase();
  if (!clean) return true;
  const modeKey = String(mode || 'dark').toLowerCase() === 'light' ? 'light' : 'dark';
  const combined = [...RESERVED_NATIVE_LABELS.both, ...RESERVED_NATIVE_LABELS[modeKey]];
  return combined.some((reserved) => reserved.toLowerCase() === clean);
}

export function resolveNativeThemeLabel(preset) {
  if (NATIVE_LABEL_OVERRIDES[preset.id]) {
    return NATIVE_LABEL_OVERRIDES[preset.id];
  }
  const baseLabel = String(preset.name?.en || preset.id).trim();
  const mode = preset.appearance === 'light' ? 'light' : 'dark';
  if (isReservedNativeLabel(baseLabel, mode)) {
    return `${baseLabel} Glass`;
  }
  return baseLabel;
}

const DARK_STATUS = Object.freeze({
  success: '#4ade80',
  warning: '#fbbf24',
  error: '#f87171',
});

const LIGHT_STATUS = Object.freeze({
  success: '#15803d',
  warning: '#b45309',
  error: '#b91c1c',
});

const PRESET_SYNTAX_OVERRIDES = Object.freeze({
  'midnight-glass': {
    keyword: '#7dd3fc',
    function: '#60a5fa',
    string: '#6ee7b7',
    number: '#fcd34d',
    className: '#c4b5fd',
    property: '#93c5fd',
    tag: '#f472b6',
  },
  'obsidian-slate': {
    keyword: '#a5b4fc',
    function: '#818cf8',
    string: '#6ee7b7',
    number: '#fbbf24',
    className: '#c084fc',
    property: '#93c5fd',
    tag: '#f472b6',
  },
  'tokyo-night': {
    keyword: '#bb9af7',
    function: '#7aa2f7',
    string: '#9ece6a',
    number: '#ff9e64',
    className: '#2ac3de',
    property: '#73daca',
    tag: '#f7768e',
  },
  sakura: {
    keyword: '#f472b6',
    function: '#f9a8d4',
    string: '#86efac',
    number: '#fcd34d',
    className: '#d8b4fe',
    property: '#fbcfe8',
    tag: '#fb7185',
  },
  crimson: {
    keyword: '#fb7185',
    function: '#fda4af',
    string: '#86efac',
    number: '#fbbf24',
    className: '#c4b5fd',
    property: '#fecdd3',
    tag: '#f43f5e',
  },
  'catppuccin-mocha': {
    keyword: '#cba6f7',
    function: '#89b4fa',
    string: '#a6e3a1',
    number: '#fab387',
    className: '#f9e2af',
    property: '#94e2d5',
    tag: '#f38ba8',
  },
  dracula: {
    keyword: '#ff79c6',
    function: '#50fa7b',
    string: '#f1fa8c',
    number: '#bd93f9',
    className: '#8be9fd',
    property: '#8be9fd',
    tag: '#ff79c6',
  },
  'rose-pine': {
    keyword: '#31748f',
    function: '#ebbcba',
    string: '#f6c177',
    number: '#c4a7e7',
    className: '#9ccfd8',
    property: '#c4a7e7',
    tag: '#eb6f92',
  },
  gruvbox: {
    keyword: '#fb4934',
    function: '#b8bb26',
    string: '#fabd2f',
    number: '#d3869b',
    className: '#8ec07c',
    property: '#83a598',
    tag: '#fe8019',
  },
  cyberpunk: {
    keyword: '#ff5eb1',
    function: '#00e5ff',
    string: '#a3ff8f',
    number: '#ffd166',
    className: '#c084fc',
    property: '#67e8f9',
    tag: '#ff6b9d',
  },
  emerald: {
    keyword: '#34d399',
    function: '#6ee7b7',
    string: '#fde047',
    number: '#fb923c',
    className: '#67e8f9',
    property: '#a7f3d0',
    tag: '#f472b6',
  },
  amethyst: {
    keyword: '#c084fc',
    function: '#a78bfa',
    string: '#6ee7b7',
    number: '#fbbf24',
    className: '#67e8f9',
    property: '#ddd6fe',
    tag: '#f472b6',
  },
  'frosted-daylight': {
    keyword: '#1d4ed8',
    function: '#0369a1',
    string: '#15803d',
    number: '#b45309',
    className: '#6d28d9',
    property: '#0f766e',
    tag: '#be123c',
  },
  'warm-paper': {
    keyword: '#9f4120',
    function: '#1d4ed8',
    string: '#166534',
    number: '#92400e',
    className: '#6b21a8',
    property: '#0f766e',
    tag: '#b91c1c',
  },
  'nord-snow': {
    keyword: '#3b5b84',
    function: '#2b6cb0',
    string: '#2f7a4d',
    number: '#9c4221',
    className: '#6b46c1',
    property: '#2c7a7b',
    tag: '#9b2c2c',
  },
  'sakura-day': {
    keyword: '#be185d',
    function: '#7e22ce',
    string: '#15803d',
    number: '#b45309',
    className: '#1d4ed8',
    property: '#9d174d',
    tag: '#dc2626',
  },
});

function buildSyntaxPalette(preset, backgrounds) {
  const mode = preset.appearance === 'light' ? 'light' : 'dark';
  const t = preset.tokens;
  const o = PRESET_SYNTAX_OVERRIDES[preset.id] || {};
  const isDark = mode === 'dark';

  const comment = ensureContrast(t['--muted-foreground'], backgrounds, 3.5, mode);
  const punctuation = ensureContrast(t['--secondary-foreground'], backgrounds, 4.5, mode);
  const keyword = ensureContrast(o.keyword || t['--primary'], backgrounds, 4.5, mode);
  const fn = ensureContrast(o.function || t['--link'], backgrounds, 4.5, mode);
  const str = ensureContrast(o.string || (isDark ? '#86efac' : '#15803d'), backgrounds, 4.5, mode);
  const num = ensureContrast(o.number || (isDark ? '#fbbf24' : '#b45309'), backgrounds, 4.5, mode);
  const cls = ensureContrast(o.className || (isDark ? '#c4b5fd' : '#6d28d9'), backgrounds, 4.5, mode);
  const prop = ensureContrast(o.property || fn, backgrounds, 4.5, mode);
  const tag = ensureContrast(o.tag || (isDark ? '#f87171' : '#be123c'), backgrounds, 4.5, mode);
  const deleted = ensureContrast(isDark ? '#f87171' : '#b91c1c', backgrounds, 4.5, mode);
  const inserted = ensureContrast(isDark ? '#4ade80' : '#15803d', backgrounds, 4.5, mode);

  return {
    comment,
    punctuation,
    property: prop,
    deleted,
    inserted,
    tag,
    constant: num,
    number: num,
    string: str,
    attrName: prop,
    builtin: cls,
    operator: punctuation,
    variable: ensureContrast(t['--foreground'], backgrounds, 4.5, mode),
    attrValue: str,
    keyword,
    function: fn,
    className: cls,
    regex: tag,
  };
}

/**
 * Converts a single Antigravity Enhanced preset into a native Antigravity v44.9.1+
 * `themes/<id>.json` theme definition strictly adhering to the theme plugin schema.
 */
export function buildNativeTheme(presetOrId) {
  const preset = typeof presetOrId === 'string' ? getPreset(presetOrId) : presetOrId;
  const mode = preset.appearance === 'light' ? 'light' : 'dark';
  const t = preset.tokens;

  const background = cssColorToHex(t['--background']) || (mode === 'light' ? '#f3f6fb' : '#090d16');
  const card = cssColorToHex(t['--card']) || (mode === 'light' ? '#ffffff' : '#111827');
  const sidebar = cssColorToHex(t['--sidebar']) || background;
  const surfaces = [background, card];

  const foreground = ensureContrast(t['--foreground'], surfaces, 4.5, mode);
  const primary = cssColorToHex(t['--primary']) || (mode === 'light' ? '#2563eb' : '#38bdf8');
  const primaryForeground = ensureContrast(t['--primary-foreground'], [primary], 4.5, mode);
  const link = ensureContrast(t['--link'], surfaces, 4.5, mode);
  const codeForeground = ensureContrast(
    mode === 'dark' ? mixHex(link, foreground, 0.25) : mixHex(primary, foreground, 0.2),
    surfaces,
    4.5,
    mode
  );

  const statusBase = mode === 'light' ? LIGHT_STATUS : DARK_STATUS;
  const success = ensureContrast(statusBase.success, surfaces, 4.5, mode);
  const warning = ensureContrast(statusBase.warning, surfaces, 4.5, mode);
  const error = ensureContrast(statusBase.error, surfaces, 4.5, mode);

  const border =
    cssColorToHex(t['--border']) || (mode === 'light' ? '#0f172a1c' : '#94a3b829');
  const cardBorder =
    cssColorToHex(t['--glass-border']) || (mode === 'light' ? '#0f172a18' : '#ffffff24');
  const borderStrong =
    cssColorToHex(t['--border'], 1.9, 0.38) || (mode === 'light' ? '#0f172a36' : '#94a3b852');
  const cardBorderStrong =
    cssColorToHex(t['--glass-border'], 1.9, 0.42) || (mode === 'light' ? '#0f172a33' : '#ffffff4d');

  const sidebarStrong =
    mode === 'dark' ? mixHex(sidebar, '#000000', 0.22) : mixHex(sidebar, '#0f172a', 0.04);
  const cardStrong =
    cssColorToHex(t['--secondary']) ||
    (mode === 'dark' ? mixHex(card, '#ffffff', 0.06) : mixHex(card, '#0f172a', 0.02));
  const homeGlow = withAlphaHex(primary, mode === 'dark' ? 0.18 : 0.14);

  return {
    id: preset.id,
    label: resolveNativeThemeLabel(preset),
    mode,
    seeds: {
      background,
      foreground,
      primary,
      primaryForeground,
      codeForeground,
      sidebar,
      card,
      homeGlow,
      border,
      cardBorder,
      link,
      success,
      warning,
      error,
      sidebarStrong,
      cardStrong,
      borderStrong,
      cardBorderStrong,
    },
    syntax: buildSyntaxPalette(preset, surfaces),
  };
}

/**
 * Builds native Antigravity theme definitions for all 16 presets (sorted by id).
 */
export function buildAllNativeThemes() {
  return listPresets()
    .map((preset) => buildNativeTheme(preset))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Writes all native theme JSON files into `<targetThemesDir>/<id>.json` and prunes stale files.
 */
export function writeNativeThemes(targetThemesDir) {
  const dir = path.resolve(targetThemesDir);
  fs.mkdirSync(dir, { recursive: true });
  const themes = buildAllNativeThemes();
  const expectedFiles = new Set();

  for (const theme of themes) {
    const fileName = `${theme.id}.json`;
    expectedFiles.add(fileName);
    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, `${JSON.stringify(theme, null, 2)}\n`, 'utf8');
  }

  for (const entry of fs.readdirSync(dir)) {
    if (entry.endsWith('.json') && !expectedFiles.has(entry)) {
      fs.rmSync(path.join(dir, entry), { force: true });
    }
  }

  return { dir, count: themes.length, ids: themes.map((t) => t.id) };
}
