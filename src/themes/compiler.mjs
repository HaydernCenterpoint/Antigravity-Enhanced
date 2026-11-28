import { sanitizeCss, validateConfig } from '../config/schema.mjs';
import { getPreset } from './presets.mjs';

function buildTokenDeclarations(preset, accentColor) {
  const tokens = { ...preset.tokens };
  if (accentColor) {
    tokens['--primary'] = accentColor;
    tokens['--link'] = accentColor;
    tokens['--atelier-accent'] = accentColor;
  } else {
    tokens['--atelier-accent'] = tokens['--primary'];
  }
  // Override Antigravity's native inline <html style="..."> surface aliases so every preset visibly applies.
  tokens['--content'] = tokens['--background'];
  tokens['--shell'] = tokens['--sidebar'];
  tokens['--glass'] = tokens['--card'];
  tokens['--card-border'] = tokens['--border'];
  tokens['--placeholder'] = tokens['--muted-foreground'];
  return Object.entries(tokens)
    .map(([key, value]) => `  ${key}: ${value} !important;`)
    .join('\n');
}

function resolveModePresets(theme) {
  const selected = getPreset(theme.preset);
  if (theme.mode === 'dark') {
    const darkPreset = selected.appearance === 'dark' ? selected : getPreset(theme.darkPreset);
    return { dark: darkPreset, light: null, forced: darkPreset };
  }
  if (theme.mode === 'light') {
    const lightPreset = selected.appearance === 'light' ? selected : getPreset(theme.lightPreset);
    return { dark: null, light: lightPreset, forced: lightPreset };
  }
  const dark = selected.appearance === 'dark' ? selected : getPreset(theme.darkPreset);
  const light = selected.appearance === 'light' ? selected : getPreset(theme.lightPreset);
  return { dark, light, forced: null };
}

const COMPILED_CSS_CACHE_MAX = 16;
const compiledCssCache = new Map();
const DEFAULT_FONT_SANS = '"Google Sans", "Google Sans Text", "Google Sans Flex", system-ui, sans-serif';
const DEFAULT_FONT_MONO = '"Google Sans Code", ui-monospace, monospace';

function compactBuiltInCss(css) {
  return String(css || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/-webkit-backdrop-filter:[^;]+;/g, '')
    .replace(/-ms-overflow-style:[^;]+;/g, '')
    .replace(/[ \t]*\r?\n[ \t]*/g, '\n')
    .replace(/\(\n/g, '(')
    .replace(/\n\)/g, ')')
    .replace(/,\n/g, ',')
    .replace(/[ \t]*\{[ \t]*\n?/g, '{')
    .replace(/;\n+/g, ';')
    .replace(/;[ \t]+/g, ';')
    .replace(/[ \t]*\n*\}/g, '}')
    .replace(/\}\n+/g, '}')
    .replace(/\n+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*!important/g, ' !important')
    .trim();
}

/**
 * Compiles the full scoped CSS stylesheet for Antigravity Atelier.
 */
export function compileThemeCss(rawConfig, customCss = '') {
  const config = validateConfig(rawConfig);
  const cleanCustomInput = typeof customCss === 'string' ? customCss : '';
  const cacheKey = `${JSON.stringify(config)}\0${cleanCustomInput}`;
  const cached = compiledCssCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const { theme, wallpaper, composer } = config;
  const parts = [];

  // Wallpaper rules work independently if wallpaper is enabled even when theme styling is minimal.
  const wpOpacity = wallpaper.opacity;
  const wpBlurPx = Number(wallpaper.blur) || 0;
  const wpBlur = `${wpBlurPx}px`;
  const wpDim = wallpaper.dim;
  const wpFit = wallpaper.fit;
  const logoDur = theme.animatedLogoSpeed === 'fast' ? '3s' : theme.animatedLogoSpeed === 'slow' ? '9s' : '5.5s';
  const wpMediaFrame =
    wpBlurPx > 0
      ? `  inset: calc(var(--atelier-wp-blur, 0px) * -1.4);
  width: calc(100% + var(--atelier-wp-blur, 0px) * 2.8);
  height: calc(100% + var(--atelier-wp-blur, 0px) * 2.8);
  filter: blur(var(--atelier-wp-blur, 0px));`
      : `  inset: 0;
  width: 100%;
  height: 100%;
  filter: none;`;

  parts.push(`/* Antigravity Atelier Compiled Stylesheet */
html {
  --atelier-wp-opacity: ${wpOpacity};
  --atelier-wp-blur: ${wpBlur};
  --atelier-wp-dim: ${wpDim};
  --atelier-wp-fit: ${wpFit};
  --atelier-model-logo-size: ${composer.modelLogoSize}px;
  --atelier-logo-dur: ${logoDur};
}

#ag-atelier-wallpaper-root {
  position: fixed;
  top: var(--atelier-wp-top, 0px);
  right: 0;
  bottom: 0;
  left: 0;
  z-index: -1;
  pointer-events: none;
  overflow: hidden;
  contain: strict;
  isolation: isolate;
  will-change: transform;
  transform: translateZ(0);
  background: var(--atelier-boot-bg, var(--body-background, var(--background, #090D16)));
  opacity: 0;
}

html[data-ag-atelier-wallpaper="on"]:not([data-ag-atelier-browser-hole="1"]) #ag-atelier-wallpaper-root {
  opacity: 1;
}

html:not([data-ag-atelier-hole-clipped="1"]) body[data-has-browser-hole="true"] #ag-atelier-wallpaper-root,
html:not([data-ag-atelier-hole-clipped="1"]) body[data-has-drawer-browser-hole="true"] #ag-atelier-wallpaper-root,
html[data-ag-atelier-browser-hole="1"] #ag-atelier-wallpaper-root {
  display: none !important;
}

#ag-atelier-wallpaper-root .ag-atelier-wp-ambient {
  position: absolute;
  inset: -32px;
  width: calc(100% + 64px);
  height: calc(100% + 64px);
  object-fit: cover;
  object-position: center center;
  filter: blur(28px) saturate(130%) brightness(0.55);
  opacity: var(--atelier-wp-opacity, 0.72);
  pointer-events: none;
  transform: translateZ(0) scale(1.06);
  backface-visibility: hidden;
  transition: opacity 160ms ease-out;
}

#ag-atelier-wallpaper-root .ag-atelier-wp-ambient[data-wp-entering="1"] {
  opacity: 0 !important;
}

html[data-ag-atelier="on"] #ag-atelier-wallpaper-root .ag-atelier-wp-media,
#ag-atelier-wallpaper-root .ag-atelier-wp-media {
  position: absolute;
${wpMediaFrame}
  object-fit: var(--atelier-wp-fit, cover);
  object-position: center center !important;
  border: 0;
  opacity: var(--atelier-wp-opacity, 0.32);
  pointer-events: none;
  transform: translateZ(0);
  backface-visibility: hidden;
  transition: opacity 160ms ease-out;
}

#ag-atelier-wallpaper-root canvas.ag-atelier-wp-media[data-pixel-art="1"] {
  image-rendering: crisp-edges;
  image-rendering: pixelated;
}

#ag-atelier-wallpaper-root .ag-atelier-wp-media[data-wp-entering="1"] {
  opacity: 0 !important;
}

#ag-atelier-wallpaper-root .ag-atelier-wp-media[data-wp-fit-mode="ambient-contain"] {
  object-fit: contain !important;
}

html[data-ag-atelier="on"] #ag-atelier-wallpaper-root[data-ag-desktop-backdrop="1"] .ag-atelier-wp-media,
#ag-atelier-wallpaper-root[data-ag-desktop-backdrop="1"] .ag-atelier-wp-media {
  inset: -32px;
  width: calc(100% + 64px);
  height: calc(100% + 64px);
  filter: blur(max(18px, var(--atelier-wp-blur, 0px))) saturate(1.18);
  object-fit: cover !important;
}

#ag-atelier-wallpaper-root .ag-atelier-wp-scrim {
  position: absolute;
  inset: 0;
  background: rgba(8, 10, 14, var(--atelier-wp-dim, 0.30));
  pointer-events: none;
}

html[data-ag-atelier-host-theme="light"] #ag-atelier-wallpaper-root .ag-atelier-wp-scrim {
  background: rgba(246, 248, 252, var(--atelier-wp-dim, 0.30));
}

html[data-ag-atelier-wallpaper="on"][data-ag-atelier-hole-clipped="1"] body:is([data-has-browser-hole="true"], [data-has-drawer-browser-hole="true"]) :is(
  .agy-shell,
  .agy-inset-shell,
  .agy-sheet,
  .browser-hole-opaque:not([data-has-browser-hole="true"]):not([data-browser-hole="true"]),
  .browser-hole-ancestor[data-has-browser-hole="true"]:not([data-testid="builtin-browser-pane"]) > :not([data-has-browser-hole="true"]):not([data-browser-hole]:not([data-browser-hole="false"])):not(.absolute):not(.fixed):not(.bg-sidebar):not(aside):not([class*="@container/titlebar"]):not([data-testid="overview-panel-host-gutter"]):not([data-side-panel-strip="true"]):not([data-ag-atelier-side-strip="1"]),
  [data-split-root="true"] > [data-split-fill-edge]:not([data-has-browser-hole="true"]),
  [data-main-content-body]:not([data-has-browser-hole="true"]),
  [data-main-content-header]:not([data-has-browser-hole="true"]),
  [data-tiling-pane]:not([data-has-browser-hole="true"]),
  [data-pane-id]:not([data-has-browser-hole="true"]),
  [data-tiling-pane] > [data-pane-id]:not([data-has-browser-hole="true"]) > :first-child,
  [data-testid="conversation-view"]
) {
  background: transparent !important;
}

html[data-ag-atelier-wallpaper="on"][data-ag-atelier-hole-clipped="1"] body:is([data-has-browser-hole="true"], [data-has-drawer-browser-hole="true"]) .agy-sheet[data-sheet-inset] :is([data-main-content-body], [data-side-panel-body], [data-side-panel-strip="true"]) {
  box-shadow: none !important;
}

html[data-ag-atelier-wallpaper="on"]:not([data-ag-atelier-browser-hole="1"]) {
  background: transparent !important;
  & > body:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]),
  & #root,
  & :is(.agy-shell, .agy-inset-shell, .agy-sheet, [data-main-content-body], [data-testid="main-content-body"], [data-testid="conversation-view"], .atelier-shell):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]),
  & .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]) > div.flex-1.min-h-0.flex.flex-col,
  & .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]) > div.flex-1.min-h-0.flex.flex-col > div.flex-1.min-w-0.h-full {
    background: transparent !important;
  }
  & [data-testid="conversation-view"]::before,
  & [data-testid="conversation-view"]::after,
  & [data-side-panel-body="true"]::before,
  & [data-side-panel-body="true"]::after {
    display: none !important;
  }
  & [data-testid="conversation-view"] [data-testid="autoscroll-viewport"],
  & [data-side-panel-body="true"] [data-testid="autoscroll-viewport"] {
    -webkit-mask-image: none !important;
    mask-image: none !important;
  }
  & :is(
    [data-testid="conversation-view"] [class*="bg-gradient-to-t"],
    [data-testid="conversation-view"] [class*="bg-linear-to-t"],
    [data-testid="conversation-view"] [class*="from-background"],
    [data-side-panel-body="true"] [class*="bg-gradient-to-t"],
    [data-side-panel-body="true"] [class*="bg-linear-to-t"],
    [data-side-panel-body="true"] [class*="from-background"],
    [data-ag-atelier-composer-dock="1"]
  ) {
    background: transparent !important;
  }
  & :is(
    [data-testid="conversation-view"] .pointer-events-none[style*="linear-gradient"],
    [data-testid="conversation-view"] .pointer-events-none.bottom-0[style*="gradient"],
    [data-side-panel-body="true"] .pointer-events-none[style*="linear-gradient"],
    [data-side-panel-body="true"] .pointer-events-none.bottom-0[style*="gradient"],
    [data-ag-atelier-hidden-scrim="1"]
  ) {
    background: transparent !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  & [data-testid="plugin-theme-home-wallpaper"] { display: none !important; }
  & .atelier-main { background: color-mix(in srgb, var(--background, #131314) 36%, transparent) !important; }
}

/* Composer Model Brand Logos & Context Meter */
.ag-atelier-model-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: var(--atelier-model-logo-size, 16px);
  height: var(--atelier-model-logo-size, 16px);
  margin-right: 5px;
  vertical-align: middle;
  pointer-events: none;
}

[data-testid="model-selector-trigger"] > .ag-atelier-model-logo,
.agy-model-trigger > .ag-atelier-model-logo,
.atelier-model-trigger > .ag-atelier-model-logo {
  margin-right: 1px;
}

.ag-atelier-model-logo svg {
  width: 100%;
  height: 100%;
  display: block;
}

@keyframes ag-atelier-ctx-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

#ag-atelier-telemetry-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  line-height: 0;
  margin-left: 4px;
  margin-right: 4px;
  flex-shrink: 0;
  vertical-align: middle;
  box-sizing: border-box;
  contain: layout style;
  animation: ag-atelier-ctx-fade-in 140ms ease-out both;
}

#ag-atelier-context-meter {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  margin: 0;
  line-height: 0;
  box-sizing: border-box;
  flex-shrink: 0;
  border-radius: 999px;
  cursor: pointer;
  user-select: none;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  outline: none;
  contain: layout style;
  transition: transform 150ms ease, filter 150ms ease;
}

#ag-atelier-context-meter:hover,
#ag-atelier-context-meter[aria-expanded="true"] {
  transform: scale(1.1);
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  filter: drop-shadow(0 0 5px rgba(255, 255, 255, 0.55));
}

#ag-atelier-context-meter .ag-atelier-ctx-ring {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  transform: rotate(-90deg);
}

#ag-atelier-context-meter .ag-atelier-ctx-track {
  fill: none;
  stroke: rgba(255, 255, 255, 0.24);
  stroke-width: 2.3;
}

#ag-atelier-context-meter .ag-atelier-ctx-arc {
  fill: none;
  stroke: rgba(255, 255, 255, 0.95);
  stroke-width: 2.3;
  stroke-linecap: round;
  transition: stroke-dashoffset 220ms ease;
}

html[data-ag-atelier-host-theme="light"] #ag-atelier-context-meter .ag-atelier-ctx-track {
  stroke: rgba(15, 23, 42, 0.20);
}

html[data-ag-atelier-host-theme="light"] #ag-atelier-context-meter .ag-atelier-ctx-arc {
  stroke: #0F172A;
}

@keyframes ag-atelier-pop-in {
  from {
    opacity: 0;
    transform: translateY(4px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

#ag-atelier-context-popover {
  position: fixed;
  z-index: 2147482900;
  width: 328px;
  padding: 16px 18px 14px;
  border-radius: 16px;
  box-sizing: border-box;
  contain: layout style;
  font-family: var(--font-sans, ${DEFAULT_FONT_SANS});
  background: color-mix(in srgb, var(--card, #141824) var(--atelier-surface-alpha, 42%), transparent);
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.16));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 22px 52px -12px rgba(0, 0, 0, 0.56);
  backdrop-filter: blur(var(--atelier-glass-blur, 22px)) saturate(170%);
  -webkit-backdrop-filter: blur(var(--atelier-glass-blur, 22px)) saturate(170%);
  color: var(--foreground, #F8FAFC);
  font-size: 12.5px;
  line-height: 1.4;
  animation: ag-atelier-pop-in 150ms cubic-bezier(0.2, 0, 0, 1);
}

html[data-ag-atelier-host-theme="light"] #ag-atelier-context-popover {
  background: color-mix(in srgb, var(--card, #FFFFFF) var(--atelier-surface-alpha, 56%), transparent);
  border-color: rgba(15, 23, 42, 0.14);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.68), 0 18px 42px -10px rgba(15, 23, 42, 0.18);
  color: #0F172A;
}

.ag-atelier-ctx-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.ag-atelier-ctx-pop-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.ag-atelier-ctx-spark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ag-atelier-ctx-pop-summary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: color-mix(in srgb, currentColor 76%, transparent);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
  cursor: pointer;
  white-space: nowrap;
  transition: color 140ms ease;
}

.ag-atelier-ctx-pop-summary:hover {
  color: currentColor;
}

.ag-atelier-ctx-pop-bar {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.20);
  overflow: hidden;
  display: flex;
  align-items: stretch;
  gap: 1.5px;
  margin-bottom: 14px;
}

.ag-atelier-ctx-bar-seg {
  height: 100%;
  min-width: 3px;
  border-radius: 999px;
  transition: width 220ms ease;
}

.ag-atelier-ctx-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ag-atelier-ctx-row {
  display: grid;
  grid-template-columns: 10px 1fr auto 48px;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
}

.ag-atelier-ctx-swatch {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex-shrink: 0;
}

.ag-atelier-ctx-swatch-free {
  background: rgba(148, 163, 184, 0.26);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
}

.ag-atelier-ctx-label {
  font-size: 12.5px;
  font-weight: 450;
  color: color-mix(in srgb, currentColor 92%, transparent);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ag-atelier-ctx-row-free .ag-atelier-ctx-label {
  color: color-mix(in srgb, currentColor 68%, transparent);
}

.ag-atelier-ctx-tok {
  font-size: 12px;
  font-weight: 450;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
  color: color-mix(in srgb, currentColor 62%, transparent);
  text-align: right;
  white-space: nowrap;
}

.ag-atelier-ctx-pct {
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
  color: color-mix(in srgb, currentColor 96%, transparent);
  text-align: right;
  white-space: nowrap;
}

.ag-atelier-ctx-row-free .ag-atelier-ctx-pct {
  color: color-mix(in srgb, currentColor 72%, transparent);
}

.ag-atelier-ctx-foot-section {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.09);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

html[data-ag-atelier-host-theme="light"] .ag-atelier-ctx-foot-section {
  border-top-color: rgba(15, 23, 42, 0.09);
}

.ag-atelier-ctx-acc {
  display: flex;
  flex-direction: column;
}

.ag-atelier-ctx-acc-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 0;
  border: 0;
  background: transparent;
  color: color-mix(in srgb, currentColor 74%, transparent);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  transition: color 140ms ease;
}

.ag-atelier-ctx-acc-btn:hover {
  color: currentColor;
}

.ag-atelier-ctx-acc-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ag-atelier-ctx-chev {
  flex-shrink: 0;
  opacity: 0.72;
  transition: transform 160ms ease, opacity 140ms ease;
}

.ag-atelier-ctx-acc.open .ag-atelier-ctx-acc-left .ag-atelier-ctx-chev {
  transform: rotate(90deg);
  opacity: 1;
}

.ag-atelier-ctx-acc-meta {
  font-size: 11.5px;
  font-weight: 450;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
  color: color-mix(in srgb, currentColor 58%, transparent);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 165px;
}

.ag-atelier-ctx-acc-body {
  padding: 2px 0 6px 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ag-atelier-ctx-detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
}

.ag-atelier-ctx-detail-k {
  color: color-mix(in srgb, currentColor 58%, transparent);
}

.ag-atelier-ctx-detail-v {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
  color: color-mix(in srgb, currentColor 90%, transparent);
  text-align: right;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 195px;
}

/* Animated Prismatic Antigravity "A" Logo */
@keyframes ag-atelier-a-glow {
  0%, 100% {
    filter: drop-shadow(0 0 3px rgba(66, 133, 244, 0.52)) drop-shadow(0 0 7px rgba(52, 168, 83, 0.28));
  }
  50% {
    filter: drop-shadow(0 0 4px rgba(234, 67, 53, 0.56)) drop-shadow(0 0 8px rgba(251, 188, 4, 0.34));
  }
}

.ag-atelier-animated-logo,
[data-testid="app-icon-new-conversation-button"].ag-atelier-animated-logo,
[data-testid="home-greeting"] .home-greeting-mark.ag-atelier-animated-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  animation: ag-atelier-a-glow var(--atelier-logo-dur, 5.5s) ease-in-out infinite;
}

.ag-atelier-animated-logo svg {
  overflow: visible;
}

/* Crisp High-Contrast Red Turbo Indicator */
[data-testid="permissions-selector-trigger"][data-ag-atelier-turbo="1"] svg:first-of-type {
  overflow: visible;
  color: #FF4D4F !important;
  fill: currentColor !important;
  filter: drop-shadow(0 0 4px rgba(239, 68, 68, 0.42));
  animation: none !important;
}

[data-testid="permissions-selector-trigger"][data-ag-atelier-turbo="1"] [data-ag-atelier-turbo-label="1"],
[data-testid="permissions-selector-trigger"][data-ag-atelier-turbo="1"] > span {
  background-image: none !important;
  -webkit-background-clip: border-box !important;
  background-clip: border-box !important;
  color: #FF4D4F !important;
  font-weight: 600;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.30);
  animation: none !important;
}

html[data-ag-atelier-host-theme="light"] [data-testid="permissions-selector-trigger"][data-ag-atelier-turbo="1"] svg:first-of-type,
html[data-ag-atelier-host-theme="light"] [data-testid="permissions-selector-trigger"][data-ag-atelier-turbo="1"] [data-ag-atelier-turbo-label="1"],
html[data-ag-atelier-host-theme="light"] [data-testid="permissions-selector-trigger"][data-ag-atelier-turbo="1"] > span {
  color: #DC2626 !important;
  text-shadow: none;
}

/* Sidebar 4-Dot Working/Loading Spinner -> Animated 4-Color Antigravity A-Logo Dots */
@keyframes ag-atelier-dot-cycle {
  0%, 100% {
    background-color: #4285F4;
    box-shadow: 0 0 5px rgba(66, 133, 244, 0.72);
    opacity: 1;
    transform: scale(1.08);
  }
  25% {
    background-color: #EA4335;
    box-shadow: 0 0 5px rgba(234, 67, 53, 0.72);
    opacity: 0.78;
    transform: scale(0.92);
  }
  50% {
    background-color: #FBBC05;
    box-shadow: 0 0 5px rgba(251, 188, 5, 0.72);
    opacity: 1;
    transform: scale(1.08);
  }
  75% {
    background-color: #34A853;
    box-shadow: 0 0 5px rgba(52, 168, 83, 0.72);
    opacity: 0.78;
    transform: scale(0.92);
  }
}

html[data-ag-atelier="on"] {
  & [data-testid="status-loading-spinner"] { opacity: 1 !important; }
  & [data-testid="status-loading-spinner"] [data-agent-state-dot] {
    animation: ag-atelier-dot-cycle 2.8s ease-in-out infinite !important;
    &:nth-child(1) { background-color: #4285F4 !important; animation-delay: 0s !important; }
    &:nth-child(2) { background-color: #EA4335 !important; animation-delay: -0.7s !important; }
    &:nth-child(3) { background-color: #FBBC05 !important; animation-delay: -1.4s !important; }
    &:nth-child(4) { background-color: #34A853 !important; animation-delay: -2.1s !important; }
  }
}

@media (prefers-reduced-motion: reduce) {
  #ag-atelier-telemetry-wrap,
  #ag-atelier-context-meter,
  .ag-atelier-animated-logo,
  [data-testid="app-icon-new-conversation-button"].ag-atelier-animated-logo,
  [data-testid="home-greeting"] .home-greeting-mark.ag-atelier-animated-logo,
  [data-testid="status-loading-spinner"] [data-agent-state-dot],
  .ag-atelier-effort-fill,
  .ag-atelier-effort-thumb,
  .ag-atelier-effort-label-btn.active.ag-atelier-max-effort-text,
  [data-ag-atelier-max-effort="1"] {
    animation: none !important;
  }
  #ag-atelier-wallpaper-root .ag-atelier-wp-media,
  #ag-atelier-wallpaper-root .ag-atelier-wp-ambient {
    transition: none;
  }
}

/* Eco Mode: 0% GPU CSS animation cost while Antigravity window is hidden/minimized */
html[data-ag-atelier-hidden="1"],
html[data-ag-atelier-hidden="1"] *,
html[data-ag-atelier-hidden="1"] *::before,
html[data-ag-atelier-hidden="1"] *::after {
  animation-play-state: paused !important;
}`);

  if (theme.enabled) {
    const modePresets = resolveModePresets(theme);
    const surfacePct = Math.round(theme.surfaceOpacity * 100);
    const sidebarPct = Math.max(16, surfacePct - 4);
    const chatWidth = theme.chatMaxWidth === 'full' ? '100%' : `${theme.chatMaxWidth}px`;
    const glassBlurVal = theme.glassEnabled ? `${theme.glassBlur}px` : '0px';

    if (modePresets.forced) {
      parts.push(`html[data-ag-atelier="on"] {
${buildTokenDeclarations(modePresets.forced, theme.accentColor)}
  color-scheme: ${modePresets.forced.appearance} !important;
}`);
    } else {
      parts.push(`html[data-ag-atelier="on"][data-ag-atelier-host-theme="dark"],
html[data-ag-atelier="on"]:not([data-ag-atelier-host-theme]) {
${buildTokenDeclarations(modePresets.dark, theme.accentColor)}
  color-scheme: dark !important;
}

html[data-ag-atelier="on"][data-ag-atelier-host-theme="light"] {
${buildTokenDeclarations(modePresets.light, theme.accentColor)}
  color-scheme: light !important;
}`);
    }

    const resolvedFontSans = theme.fontSans || DEFAULT_FONT_SANS;
    const resolvedFontMono = theme.fontMono || DEFAULT_FONT_MONO;
    const fontLines = [
      `  font-size: ${theme.fontSize}px;`,
      `  --font-sans: ${resolvedFontSans};`,
      `  --editor-font-family: ${resolvedFontMono};`,
      `  --font-mono: ${resolvedFontMono};`,
    ];

    const glassBlurDecl = theme.glassEnabled
      ? '  backdrop-filter: blur(var(--atelier-glass-blur)) saturate(165%) !important;\n  -webkit-backdrop-filter: blur(var(--atelier-glass-blur)) saturate(165%) !important;'
      : '';
    const menuGlassDecl = theme.glassEnabled
      ? '  backdrop-filter: blur(var(--atelier-glass-blur)) saturate(170%) !important;\n  -webkit-backdrop-filter: blur(var(--atelier-glass-blur)) saturate(170%) !important;'
      : '';
    const stickyFadeBlurDecl = theme.glassEnabled
      ? '  backdrop-filter: blur(min(var(--atelier-glass-blur, 18px), 20px)) saturate(160%);\n  -webkit-backdrop-filter: blur(min(var(--atelier-glass-blur, 18px), 20px)) saturate(160%);'
      : '';
    const envBarSel = '[data-ag-atelier-env-bar="1"]';

    parts.push(`html[data-ag-atelier="on"] {
  --max-conversation-width: ${chatWidth};
  --atelier-glass-blur: ${glassBlurVal};
  --atelier-surface-alpha: ${surfacePct}%;
  --atelier-sidebar-alpha: ${sidebarPct}%;
${fontLines.join('\n')}
}

html[data-ag-atelier="on"]:not([data-ag-atelier-wallpaper="on"]) {
  background-color: var(--background) !important;
  color: var(--foreground);
}

html[data-ag-atelier="on"] body,
html[data-ag-atelier="on"] body[data-agy-font] {
  --font-sans: ${resolvedFontSans} !important;
  color: var(--foreground) !important;
  font-family: var(--font-sans, ${DEFAULT_FONT_SANS}) !important;
}

html[data-ag-atelier="on"]:not([data-ag-atelier-wallpaper="on"]) body:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]) {
  background-color: var(--background) !important;
}

html[data-ag-atelier="on"] body:is([data-has-browser-hole="true"], [data-has-drawer-browser-hole="true"]) {
  background-color: transparent !important;
}

html[data-ag-atelier="on"] pre,
html[data-ag-atelier="on"] code {
  font-family: var(--font-mono, var(--editor-font-family, ${DEFAULT_FONT_MONO}));
}

html[data-ag-atelier="on"] [data-testid="agent-input-box"][data-ag-atelier-has-composer-card="1"],
html[data-ag-atelier="on"] .surface-composer,
html[data-ag-atelier="on"] .agy-user-bubble-frame,
html[data-ag-atelier="on"] [data-testid="overview-panel"] {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

html[data-ag-atelier="on"] [data-testid="agent-input-box"]:not([data-ag-atelier-has-composer-card="1"]),
html[data-ag-atelier="on"] .surface-composer-card,
html[data-ag-atelier="on"] .agy-composer,
html[data-ag-atelier="on"] [data-testid="user-message-bubble"],
html[data-ag-atelier="on"] .agy-user-bubble,
html[data-ag-atelier="on"] [data-testid="overview-panel-host-gutter"],
html[data-ag-atelier="on"] [data-ag-atelier-glass-card="1"],
html[data-ag-atelier="on"] .atelier-card,
html[data-ag-atelier="on"] .atelier-composer {
  background: color-mix(in srgb, var(--card) var(--atelier-surface-alpha), transparent) !important;
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.14)) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 14px 36px -10px rgba(0, 0, 0, 0.45) !important;
${glassBlurDecl}
}

html[data-ag-atelier="on"] .surface-composer-card > div,
html[data-ag-atelier="on"] [data-testid="agent-input-box"] [contenteditable="true"],
html[data-ag-atelier="on"] [data-testid="composer-footer"],
html[data-ag-atelier="on"] [data-testid="agent-input-footer"] {
  background: transparent !important;
}

/* Seamlessly docked frosted-glass tab wrapping New Conversation environment selectors (This Computer / Workspace / Local Checkout) */
html[data-ag-atelier="on"] {
  & [data-ag-atelier-env-dock-parent="1"] { gap: 0 !important; row-gap: 0 !important; }
  & [data-ag-atelier-env-bar-wrap="1"] { position: relative !important; z-index: 2 !important; margin: 0 !important; margin-bottom: -1px !important; padding: 0 !important; }
  & [data-testid="input-box-bottom-toolbar"][data-ag-atelier-env-toolbar="1"],
  & [data-ag-atelier-env-dock-parent="1"] [data-testid="input-box-bottom-toolbar"] { padding: 0 !important; margin: 0 !important; align-items: flex-end !important; min-height: 0 !important; }
  & [data-testid="input-box-bottom-toolbar"] > [data-ag-atelier-env-toolbar-row="1"] { padding: 0 !important; margin: 0 !important; align-items: flex-end !important; }
  & ${envBarSel} {
    display: inline-flex !important;
    align-items: center !important;
    width: fit-content !important;
    max-width: 100% !important;
    position: relative !important;
    z-index: 2 !important;
    border-radius: 16px 16px 0 0 !important;
    padding: 6px 12px !important;
    margin: 0 !important;
    background: color-mix(in srgb, var(--card) var(--atelier-surface-alpha), transparent) !important;
    border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.14)) !important;
    border-bottom: 0 !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10) !important;
${glassBlurDecl}
    & button { background: transparent !important; border: 0 !important; box-shadow: none !important; }
    & button:hover { background: rgba(255, 255, 255, 0.10) !important; }
  }
  & [data-ag-atelier-env-dock-parent="1"] > ${envBarSel},
  & .surface-composer > ${envBarSel} { margin-bottom: -1px !important; }
  & [data-ag-atelier-env-docked="1"] { border-top-left-radius: 0 !important; }
  & [data-ag-atelier-env-docked="1"][data-ag-atelier-env-full="1"] { border-top-right-radius: 0 !important; }
  &:not([data-ag-atelier-host-theme="light"]) ${envBarSel} {
    & :is(button, span, .material-symbols-outlined, [data-icon], [data-testid="location-selector-trigger"], [data-testid="project-selector-trigger"], button[aria-label="Select Environment"]) {
      color: rgba(255, 255, 255, 0.96) !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.30);
    }
    & svg { color: #FFFFFF !important; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35)); }
  }
  &[data-ag-atelier-host-theme="light"] ${envBarSel} {
    background: color-mix(in srgb, var(--card, #FFFFFF) var(--atelier-surface-alpha, 56%), transparent) !important;
    border-color: var(--glass-border, rgba(15, 23, 42, 0.14)) !important;
    border-bottom: 0 !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.68) !important;
    & button:hover { background: rgba(15, 23, 42, 0.08) !important; }
    & :is(button, span, svg, .material-symbols-outlined, [data-icon], [data-testid="location-selector-trigger"], [data-testid="project-selector-trigger"], button[aria-label="Select Environment"]) {
      color: #0F172A !important; text-shadow: none; filter: none;
    }
  }
}

html[data-ag-atelier="on"] :is(
  aside,
  [data-testid="sidebar-split"] > div:first-child,
  .agy-shell .bg-sidebar:not([data-testid="title-menu-bar"]):not([data-testid="project-header"]):not(.shrink-0),
  .atelier-sidebar
):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]) {
  background: color-mix(in srgb, var(--sidebar) var(--atelier-sidebar-alpha), transparent) !important;
  border-right: 0 !important;
  box-shadow: none !important;
${glassBlurDecl}
}

html[data-ag-atelier="on"] .agy-shell > .shrink-0.flex.bg-sidebar {
  background: #111114 !important;
  backdrop-filter: none !important;
  border-right: 0 !important;
  border-bottom: 0 !important;
  box-shadow: none !important;
}

html[data-ag-atelier="on"][data-ag-atelier-host-theme="light"] .agy-shell > .shrink-0.flex.bg-sidebar {
  background: var(--sidebar, #F5F5F7) !important;
}

html[data-ag-atelier="on"] [data-testid="title-menu-bar"] {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
}

html[data-ag-atelier="on"] [data-testid="conversation-list-sidebar"],
html[data-ag-atelier="on"] [data-testid="conversation-list-sidebar"] > div,
html[data-ag-atelier="on"] [data-testid="sidebar-split"] > div:first-child > div,
html:root[data-ag-atelier="on"] .agy-shell [data-testid="sidebar-split"] .bg-sidebar:not([data-testid="project-header"]):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]) {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
}

html:root[data-ag-atelier="on"] .agy-shell [data-testid="sidebar-split"] > div:first-child:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]) {
  border-right: 0 !important;
  box-shadow: none !important;
}

/* Frameless Sidebar Active Row, New Conversation, & Prominent Project Folder Headers (no box borders) */
html[data-ag-atelier="on"] {
  & :is(.agy-sidebar-row, [data-testid="conversation-row-history"], [data-testid="project-header"]) {
    & :is(.agy-row-actions, .agy-row-shortcut-badge, .agy-status-overflow) { background: transparent !important; background-image: none !important; }
    & :is(.agy-row-actions, .agy-row-shortcut-badge)::before {
      display: none !important; content: none !important; background: transparent !important; background-image: none !important;
    }
  }
  & :is(.agy-sidebar-row, [data-testid="conversation-row-history"]):is(:hover, :focus-within) > div:first-of-type {
    -webkit-mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 82px), transparent calc(100% - 54px));
    mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 82px), transparent calc(100% - 54px));
  }
  &:not([data-ag-atelier-host-theme="light"]) {
    & [data-testid="conversation-row-sidebar"][data-selected="true"] {
      background: rgba(255, 255, 255, 0.08) !important; border: 0 !important; box-shadow: none !important; --row-bg: rgba(255, 255, 255, 0.08) !important;
    }
    & [data-testid="conversation-row-sidebar"]:not([data-selected="true"]):hover { background: rgba(255, 255, 255, 0.05) !important; --row-bg: transparent !important; }
    & .agy-sidebar-row .agy-row-actions button { color: rgba(255, 255, 255, 0.86) !important; &:hover { color: #FFFFFF !important; background: rgba(255, 255, 255, 0.12) !important; } }
    & [data-testid="new-conversation-button"] {
      background: rgba(255, 255, 255, 0.07) !important; border: 0 !important; box-shadow: none !important; color: #FFFFFF !important;
      &:hover { background: rgba(255, 255, 255, 0.11) !important; }
    }
    & [data-testid="project-header"] {
      background: transparent !important; border: 0 !important; box-shadow: none !important; color: #FFFFFF !important; font-weight: 400 !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.34); margin-top: 6px;
      &:hover { background: rgba(255, 255, 255, 0.05) !important; }
      & span { color: #FFFFFF !important; font-weight: 400 !important; }
      & svg { color: #FFFFFF !important; opacity: 0.96 !important; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.34)); }
    }
    & [data-testid="project-header-icon"] svg { color: #FFFFFF !important; opacity: 0.96 !important; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.34)); }
  }
  &[data-ag-atelier-host-theme="light"] {
    & :is(.surface-composer-card, .agy-composer, [data-testid="user-message-bubble"], .agy-user-bubble, [data-ag-atelier-glass-card="1"], [data-radix-popper-content-wrapper] > *, [role="menu"], [role="listbox"]) {
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72), 0 14px 36px -10px rgba(15, 23, 42, 0.16) !important;
      color: var(--foreground, #0F172A) !important;
    }
    & [data-testid="conversation-row-sidebar"] {
      color: var(--foreground, #0F172A) !important;
      &[data-selected="true"] {
        background: rgba(15, 23, 42, 0.08) !important; border: 0 !important; box-shadow: none !important; --row-bg: rgba(15, 23, 42, 0.08) !important;
      }
      &:not([data-selected="true"]):hover { background: rgba(15, 23, 42, 0.05) !important; }
    }
    & [data-testid="new-conversation-button"] {
      background: rgba(15, 23, 42, 0.07) !important; border: 0 !important; box-shadow: none !important; color: var(--foreground, #0F172A) !important;
      &:hover { background: rgba(15, 23, 42, 0.11) !important; }
    }
    & [data-testid="project-header"] {
      background: transparent !important; border: 0 !important; box-shadow: none !important; color: var(--foreground, #0F172A) !important; font-weight: 400 !important; margin-top: 6px;
      & :is(span, svg) { color: var(--foreground, #0F172A) !important; font-weight: 400 !important; }
    }
    & [data-testid="project-header-icon"] svg { color: var(--foreground, #0F172A) !important; }
  }
}

/* Sidebar nav items (Automations, Customizations) + Flush single-layer frosted Automations & Customizations views */
html[data-ag-atelier="on"] {
  & [data-main-content-body] {
    --card-gap: 0px !important;
    --card-gap-right: 0px !important;
    margin: 0 !important;
    border-radius: 0 !important;
  }
  &:not([data-ag-atelier-host-theme="light"]) [data-testid="sidebar-navigation-items"] :is(button, a, [data-testid="automations-button"], [href="/customizations"]) {
    color: rgba(255, 255, 255, 0.94) !important;
    border: 0 !important;
    box-shadow: none !important;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.32);
    & :is(span, svg) { color: #FFFFFF !important; opacity: 0.96 !important; }
    &:is(:hover, [aria-current="page"], [data-status="active"]) { background: rgba(255, 255, 255, 0.08) !important; border: 0 !important; box-shadow: none !important; color: #FFFFFF !important; }
  }
  &[data-ag-atelier-host-theme="light"] [data-testid="sidebar-navigation-items"] :is(button, a, [data-testid="automations-button"], [href="/customizations"]) {
    color: #0F172A !important;
    border: 0 !important;
    box-shadow: none !important;
    & :is(span, svg) { color: #0F172A !important; }
  }
  & :is([data-testid="sidecars-view"], [data-main-content-body] > div > .bg-background) {
    background: color-mix(in srgb, var(--card, #121620) var(--atelier-surface-alpha, 42%), transparent) !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
${glassBlurDecl}
    & :is(.sticky.bg-background, .bg-background) {
      background: transparent !important;
      border-bottom: 0 !important;
      box-shadow: none !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
    & .sticky.top-0 {
      isolation: isolate;
      &::before {
        content: "";
        position: absolute;
        inset: 0 0 -28px 0;
        z-index: -1;
        pointer-events: none;
        background: linear-gradient(
          to bottom,
          color-mix(in srgb, var(--card, #0F1420) 86%, transparent) 0%,
          color-mix(in srgb, var(--card, #0F1420) 74%, transparent) 66%,
          transparent 100%
        );
${stickyFadeBlurDecl}
        -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 68%, transparent 100%);
        mask-image: linear-gradient(to bottom, #000 0%, #000 68%, transparent 100%);
      }
    }
    & :is(.overflow-y-auto, .overflow-auto, .custom-scrollbar) { scrollbar-width: none !important; }
    & :is(.overflow-y-auto, .overflow-auto, .custom-scrollbar)::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
    & :is(.agy-spotlight-card, .bg-card, [data-testid="customization-card"]) { background: rgba(255, 255, 255, 0.07) !important; border: 1px solid rgba(255, 255, 255, 0.12) !important; }
    & [data-testid="customization-card"]:hover { background: rgba(255, 255, 255, 0.12) !important; border-color: rgba(255, 255, 255, 0.20) !important; }
    & [data-testid="featured-carousel-stage"] .absolute.inset-0.-z-10 { background-color: transparent !important; }
    & :is(.agy-field, [data-testid="plugins-tabs"]) { background: rgba(255, 255, 255, 0.08) !important; border-color: rgba(255, 255, 255, 0.14) !important; }
    & [data-testid="plugins-tabs"] :is([data-status="active"], [aria-current="page"]) { background: rgba(255, 255, 255, 0.16) !important; }
    & :is([data-testid="sidecar-create-with-prompt"], .agy-button.bg-secondary) { background: rgba(255, 255, 255, 0.10) !important; border-color: rgba(255, 255, 255, 0.16) !important; }
  }
  &:not([data-ag-atelier-host-theme="light"]) :is([data-testid="sidecars-view"], [data-main-content-body] > div > .bg-background) {
    --foreground: #FFFFFF !important;
    --secondary-foreground: rgba(255, 255, 255, 0.90) !important;
    --muted-foreground: rgba(255, 255, 255, 0.84) !important;
    --placeholder: rgba(255, 255, 255, 0.72) !important;
    color: #FFFFFF !important;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
    & [data-testid="featured-carousel-headline"] { color: #FFFFFF !important; }
    & :is([data-testid="featured-carousel-description"], [data-testid="featured-carousel-eyebrow"]) { color: rgba(255, 255, 255, 0.88) !important; }
  }
  &[data-ag-atelier-host-theme="light"] :is([data-testid="sidecars-view"], [data-main-content-body] > div > .bg-background) {
    background: color-mix(in srgb, var(--card, #FFFFFF) var(--atelier-surface-alpha, 56%), transparent) !important;
    border: 0 !important;
    color: #0F172A !important;
    text-shadow: none;
    & .sticky.top-0::before {
      background: linear-gradient(
        to bottom,
        color-mix(in srgb, var(--card, #FFFFFF) 90%, transparent) 0%,
        color-mix(in srgb, var(--card, #FFFFFF) 78%, transparent) 66%,
        transparent 100%
      );
    }
    & :is(.agy-spotlight-card, .bg-card, [data-testid="customization-card"], .agy-field, [data-testid="plugins-tabs"]) { background: rgba(15, 23, 42, 0.05) !important; border-color: rgba(15, 23, 42, 0.12) !important; }
  }
}

html[data-ag-atelier="on"] {
  & :is([data-testid="sidebar-split"] > [data-split-sash="true"], [class*="@container/titlebar"], [data-side-panel-strip="true"], [data-ag-atelier-side-strip="1"], [data-testid="builtin-browser-pane"] > :not([data-has-browser-hole="true"]):not([data-browser-hole="true"])) {
    background: color-mix(in srgb, var(--sidebar) var(--atelier-sidebar-alpha), transparent) !important;
    border: 0 !important;
    box-shadow: none !important;
${glassBlurDecl}
  }
  & [data-testid="builtin-browser-pane"] > .flex-1 {
    background: transparent !important;
    backdrop-filter: none !important;
  }
  & :is(.agy-inset-shell [data-side-panel-body="true"], [data-side-panel-body="true"]) {
    --card-gap: 0px !important; --card-gap-right: 0px !important; margin-right: 0 !important; margin-bottom: 0 !important; border-radius: 0 !important;
  }
  & [data-side-panel-body="true"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]):not([data-ag-atelier-side-hole="1"]):not([data-ag-atelier-has-terminal="1"]) {
    background: color-mix(in srgb, var(--sidebar) var(--atelier-sidebar-alpha), transparent) !important;
    border: 0 !important; box-shadow: none !important;
${glassBlurDecl}
    & :is([data-testid="side-panel-new-tab-view"], [data-tiling-pane], [data-pane-id], .bg-background, .bg-card, .bg-sidebar, .bg-popover, .monaco-editor, .monaco-editor-background, .monaco-editor .margin):not([data-has-browser-hole="true"]):not([data-browser-hole="true"]) {
      background: transparent !important; background-color: transparent !important;
    }
    & :is([data-testid="new-tab-search-input"], input[type="text"]:not(.bg-transparent), input[type="search"]:not(.bg-transparent), textarea:not(.xterm-helper-textarea)):not(.xterm *) {
      background: rgba(255, 255, 255, 0.06) !important; border-color: var(--glass-border, rgba(255, 255, 255, 0.14)) !important;
    }
  }
  /* GPU-isolated backing for active Side Panel terminals (avoids nested backdrop-filter repaints over live xterm) */
  & [data-side-panel-body="true"][data-ag-atelier-has-terminal="1"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]):not([data-ag-atelier-side-hole="1"]) {
    background: color-mix(in srgb, var(--background, #0B0D14) 88%, transparent) !important;
    border: 0 !important; box-shadow: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important;
  }
  &[data-ag-atelier-host-theme="light"] {
    & [data-side-panel-body="true"][data-ag-atelier-has-terminal="1"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]):not([data-ag-atelier-side-hole="1"]) {
      background: color-mix(in srgb, var(--background, #F8FAFC) 92%, transparent) !important;
    }
    & [data-side-panel-body="true"]:not([data-has-browser-hole="true"]):not([data-ag-atelier-side-hole="1"]):not([data-ag-atelier-has-terminal="1"]) :is([data-testid="new-tab-search-input"], input[type="text"]:not(.bg-transparent), input[type="search"]:not(.bg-transparent), textarea:not(.xterm-helper-textarea)):not(.xterm *) {
      background: rgba(15, 23, 42, 0.05) !important; border-color: rgba(15, 23, 42, 0.14) !important;
    }
  }
  & [data-testid="terminal-tab-surface"] { isolation: isolate; contain: layout style; }
  & .xterm .xterm-helper-textarea { background: transparent !important; border: 0 !important; box-shadow: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; pointer-events: auto; }
  & [data-testid="sidecar-iframe-slot"] { border-radius: 0 !important; }
  & [data-hoisted-slot-rim="side"] { display: none !important; }
  & [data-testid="sidecar-iframe-slot"]:has(iframe[src*="swarm"]),
  & [data-testid="sidecar-iframe-slot"] iframe[src*="swarm"],
  & [data-testid="sidecar-iframe-slot"][data-sidecar-id="swarm/swarm_board"],
  & [data-testid="sidecar-iframe-slot"][data-sidecar-id="swarm/swarm_board"] .bg-background { background: transparent !important; background-color: transparent !important; }
}

/* Smooth Side Panel open/close animations (including active built-in browser tabs on Windows) + zero per-frame backdrop-filter stutter */
html[data-ag-atelier="on"] body[data-has-browser-hole="true"] [data-split-root="true"][data-testid="aux-pane-split"][data-has-browser-hole="true"]:not([data-ag-atelier-sash-drag="1"]):not([data-ag-atelier-aux-anim="opening"]) > :is(:first-child, :last-child),
html[data-ag-atelier="on"] body [data-split-root="true"][data-testid="aux-pane-split"][data-ag-atelier-aux-anim="closing"]:not([data-ag-atelier-sash-drag="1"]) > :is(:first-child, :last-child) {
  transition: width 360ms cubic-bezier(0.22, 1, 0.36, 1), visibility 360ms step-end !important;
}
html[data-ag-atelier="on"] body [data-split-root="true"][data-testid="aux-pane-split"][data-ag-atelier-aux-anim="opening"]:not([data-ag-atelier-sash-drag="1"]) > :is(:first-child, :last-child) {
  transition: width 380ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0ms step-start !important;
}
html[data-ag-atelier="on"] [data-testid="aux-pane-split"][data-ag-atelier-aux-anim="opening"] [data-testid="builtin-browser-placeholder"] {
  visibility: hidden !important;
}
html[data-ag-atelier="on"] body .agy-sheet [data-split-root="true"][data-testid="aux-pane-split"]:is([data-split-transition], [data-ag-atelier-aux-anim]) :is(
  [data-side-panel-body="true"],
  [data-side-panel-strip="true"],
  [data-testid="builtin-browser-pane"] > :first-child,
  [data-testid="user-message-bubble"],
  .surface-composer-card,
  [data-main-content-header],
  [data-main-content-header] > div
) {
  backdrop-filter: none !important;
}
@media (prefers-reduced-motion: reduce) {
  html[data-ag-atelier="on"] body [data-split-root="true"][data-testid="aux-pane-split"] > :is(:first-child, :last-child) {
    transition: none !important;
  }
}

html[data-ag-atelier="on"] {
  & :is(
    [data-side-panel-body="true"]:not([data-ag-atelier-has-terminal="1"]),
    [data-side-panel-body="true"]:not([data-ag-atelier-has-terminal="1"]) :is([data-testid="side-panel-new-tab-view"], [data-testid="autoscroll-viewport"], .overflow-y-auto, .overflow-auto, .overflow-x-auto),
    [data-testid="conversation-view"],
    [data-testid="autoscroll-viewport"],
    [data-ag-atelier-model-menu="1"],
    #ag-atelier-context-popover,
    [data-testid="conversation-list-sidebar"]
  ) {
    scrollbar-width: none !important;
    &::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
  }
  & :is([data-testid="overlay-scrollbar"], [data-testid="overlay-scrollbar-thumb"], [data-overlay-scrollbar-track]) {
    display: none !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  & [data-ag-atelier-aux-toggle-wrap="1"] { background: transparent !important; border: 0 !important; box-shadow: none !important; }
  & :is(
    [data-testid="right-cluster-fade"],
    [data-testid$="-cluster-fade"],
    [data-side-panel-strip="true"] :is([class*="bg-gradient-to-"], [class*="bg-linear-to-"], .pointer-events-none[style*="linear-gradient"]:not(.agy-hover-actions)),
    [class*="@container/titlebar"] .pointer-events-none[style*="linear-gradient"]
  ) {
    background: transparent !important;
    background-image: none !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  & :is([data-testid="titlebar-more-actions"], [data-testid="toggle-overview-panel"], [data-testid="toggle-aux-sidebar"], [data-ag-atelier-aux-toggle-wrap="1"] button) {
    background: transparent !important;
    border: 0 !important;
    box-shadow: none !important;
    backdrop-filter: none !important;
    &:hover { background: rgba(255, 255, 255, 0.10) !important; }
  }
  &[data-ag-atelier-host-theme="light"] :is([data-testid="titlebar-more-actions"], [data-testid="toggle-overview-panel"], [data-testid="toggle-aux-sidebar"], [data-ag-atelier-aux-toggle-wrap="1"] button):hover {
    background: rgba(15, 23, 42, 0.08) !important;
  }
  & :is([data-testid="sidebar-toggle"], [data-testid="sidebar-search-button"], button[aria-label="Go Back"], button[aria-label="Go Forward"], [data-testid="titlebar-more-actions"], [data-testid="toggle-overview-panel"], [data-testid="toggle-aux-sidebar"], [data-testid="side-panel-new-tab-button"]):disabled {
    opacity: 0.45 !important;
  }
  &:not([data-ag-atelier-host-theme="light"]) {
    & :is([data-testid="title-menu-bar"] button, [data-testid="sidebar-toggle"], [data-testid="sidebar-search-button"], button[aria-label="Go Back"], button[aria-label="Go Forward"], [data-testid="titlebar-more-actions"], [data-testid="toggle-overview-panel"], [data-testid="toggle-aux-sidebar"], [data-ag-atelier-aux-toggle-wrap="1"] button, [data-testid="side-panel-new-tab-button"], [class*="@container/titlebar"] :is(button, nav, [data-testid="breadcrumb-segment"])):not([data-testid="app-icon-new-conversation-button"]) {
      color: rgba(255, 255, 255, 0.96) !important;
    }
    & :is([data-testid="sidebar-toggle"], [data-testid="sidebar-search-button"], button[aria-label="Go Back"], button[aria-label="Go Forward"], [data-testid="titlebar-more-actions"], [data-testid="toggle-overview-panel"], [data-testid="toggle-aux-sidebar"], [data-ag-atelier-aux-toggle-wrap="1"] button, [data-testid="side-panel-new-tab-button"]) svg {
      color: #FFFFFF !important;
      filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.38));
    }
    & :is([data-side-panel-body="true"]:not([data-ag-atelier-has-terminal="1"]), [data-side-panel-strip="true"]) {
      --foreground: #FFFFFF !important;
      --secondary-foreground: rgba(255, 255, 255, 0.94) !important;
      --muted-foreground: rgba(255, 255, 255, 0.90) !important;
      --placeholder: rgba(255, 255, 255, 0.88) !important;
      color: rgba(255, 255, 255, 0.96) !important;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.30);
      & :is(.agy-aux-tab-title, .text-muted-foreground, .text-secondary-foreground):not(.text-transparent) {
        color: rgba(255, 255, 255, 0.94) !important;
      }
      & :is(.monaco-editor, .xterm, pre, .bg-foreground, .text-background, [data-testid="voice-live-pill"]) {
        text-shadow: none;
      }
      & :is(input, textarea:not(.xterm-helper-textarea))::placeholder { color: rgba(255, 255, 255, 0.88) !important; opacity: 1 !important; }
    }
  }
  &[data-ag-atelier-host-theme="light"] {
    & :is([data-testid="title-menu-bar"] button, [data-testid="sidebar-toggle"], [data-testid="sidebar-search-button"], button[aria-label="Go Back"], button[aria-label="Go Forward"], [data-testid="titlebar-more-actions"], [data-testid="toggle-overview-panel"], [data-testid="toggle-aux-sidebar"], [data-ag-atelier-aux-toggle-wrap="1"] button, [data-testid="side-panel-new-tab-button"], [class*="@container/titlebar"] [data-testid="breadcrumb-segment"]):not([data-testid="app-icon-new-conversation-button"]) {
      color: #0F172A !important;
    }
    & :is([data-side-panel-body="true"]:not([data-ag-atelier-has-terminal="1"]), [data-side-panel-strip="true"]) {
      --foreground: #0F172A !important;
      --secondary-foreground: rgba(15, 23, 42, 0.88) !important;
      --muted-foreground: rgba(15, 23, 42, 0.76) !important;
      --placeholder: rgba(15, 23, 42, 0.64) !important;
      color: #0F172A !important;
      & :is(input, textarea:not(.xterm-helper-textarea))::placeholder { color: rgba(15, 23, 42, 0.64) !important; opacity: 1 !important; }
    }
  }
}

/* Conversation & Side Question message footer timestamps, action icons, and summary labels */
html[data-ag-atelier="on"] {
  &:not([data-ag-atelier-host-theme="light"]) {
    & :is([data-testid="conversation-view"], [data-side-panel-body="true"]:not([data-ag-atelier-has-terminal="1"])) {
      & :is([data-testid="user-message-actions"] :is(span, button, time, .text-muted-foreground, .text-secondary-foreground), [data-ag-atelier-msg-actions="1"] :is(span, button, time, .text-muted-foreground, .text-secondary-foreground), button[aria-label="Copy"], button[data-testid="revert-button"], button[aria-label="Undo to this point"], button[aria-label="Good response"], button[aria-label="Bad response"]):not(:disabled) {
        color: rgba(255, 255, 255, 0.94) !important; opacity: 1 !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.42);
      }
      & :is([data-testid="user-message-actions"], [data-ag-atelier-msg-actions="1"], button[aria-label="Copy"], button[data-testid="revert-button"], button[aria-label="Undo to this point"], button[aria-label="Good response"], button[aria-label="Bad response"], [data-ag-atelier-muted-btn="1"]) svg:not(.bg-foreground *):not(.text-background *):not([data-testid="voice-live-pill"] *) {
        color: #FFFFFF !important; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.42));
      }
    }
    & [data-testid="conversation-view"] [data-testid="autoscroll-viewport"] :is(.text-muted-foreground, .text-secondary-foreground):not(pre):not(pre *):not(code):not(code *):not(.monaco-editor):not(.monaco-editor *):not(.xterm):not(.xterm *) {
      color: rgba(255, 255, 255, 0.94) !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.42);
    }
  }
  &[data-ag-atelier-host-theme="light"] :is([data-testid="conversation-view"], [data-side-panel-body="true"]:not([data-ag-atelier-has-terminal="1"])) :is([data-testid="user-message-actions"] :is(span, button, time, .text-muted-foreground, .text-secondary-foreground), [data-ag-atelier-msg-actions="1"] :is(span, button, time, .text-muted-foreground, .text-secondary-foreground), button[aria-label="Copy"], button[data-testid="revert-button"], button[aria-label="Undo to this point"], button[aria-label="Good response"], button[aria-label="Bad response"]):not(:disabled) {
    color: #0F172A !important;
  }
}

html[data-ag-atelier="on"] :is([data-radix-popper-content-wrapper] > *, [role="menu"], [role="listbox"], .atelier-popover) {
  background: color-mix(in srgb, var(--card) var(--atelier-surface-alpha), transparent) !important;
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.16)) !important;
  border-radius: 16px !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 20px 48px -12px rgba(0, 0, 0, 0.55) !important;
${menuGlassDecl}
}

@keyframes ag-m3-pop-in {
  from { opacity: 0; transform: scale(0.96) translateY(3px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

html[data-ag-atelier="on"] :is([role="menu"], [role="listbox"], [data-testid="overview-panel"], .agy-dialog, [role="dialog"]:not(#ag-atelier-context-popover), [role="alertdialog"]) {
  animation: ag-m3-pop-in 175ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (prefers-reduced-motion: reduce) {
  html[data-ag-atelier="on"] :is([role="menu"], [role="listbox"], [data-testid="overview-panel"], .agy-dialog, [role="dialog"]:not(#ag-atelier-context-popover), [role="alertdialog"]) {
    animation: none !important;
  }
}

/* Bright crisp white text & icons across dropdown menus, popovers, & Overview panel (inherited vars/text-shadow — zero universal descendant selector storms) */
html[data-ag-atelier="on"]:not([data-ag-atelier-host-theme="light"]) :is([data-radix-popper-content-wrapper] > *, [role="menu"], [role="listbox"], [data-testid="overview-panel"]) {
  --foreground: #FFFFFF !important;
  --secondary-foreground: rgba(255, 255, 255, 0.96) !important;
  --muted-foreground: rgba(255, 255, 255, 0.92) !important;
  color: #FFFFFF !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.30);
  & :is(.text-muted-foreground, .text-secondary-foreground) {
    color: rgba(255, 255, 255, 0.94) !important;
  }
}

/* Frosted glass + crisp high-contrast text on ALL Antigravity hover tooltips & info bubbles (inherited cascade — zero descendant selector storms) */
html[data-ag-atelier="on"] :is(
  [role="tooltip"],
  .compact-tooltip,
  [data-slot="tooltip-content"],
  [data-slot="hover-card-content"],
  [data-hover-card-popup],
  [data-radix-popper-content-wrapper] :is([data-state="delayed-open"], [data-state="instant-open"]),
  [data-base-ui-portal] [data-open][data-side]:not([role="presentation"]):not([role="menu"]):not([role="listbox"]):not([data-testid="model-selector-panel"]):not([data-ag-atelier-stealth-submenu="1"])
) {
  background: color-mix(in srgb, var(--card, #121620) var(--atelier-surface-alpha, 42%), transparent) !important;
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.18)) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 16px 40px -10px rgba(0, 0, 0, 0.56) !important;
${menuGlassDecl}
  & :is([data-arrow], [data-radix-popper-arrow], [data-slot="tooltip-arrow"]) { display: none !important; }
  html[data-ag-atelier="on"]:not([data-ag-atelier-host-theme="light"]) & {
    --foreground: #FFFFFF !important;
    --secondary-foreground: rgba(255, 255, 255, 0.96) !important;
    --muted-foreground: rgba(255, 255, 255, 0.90) !important;
    color: #FFFFFF !important;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.36);
  }
  html[data-ag-atelier="on"][data-ag-atelier-host-theme="light"] & {
    background: color-mix(in srgb, var(--card, #FFFFFF) var(--atelier-surface-alpha, 56%), transparent) !important;
    border-color: rgba(15, 23, 42, 0.14) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72), 0 14px 36px -10px rgba(15, 23, 42, 0.18) !important;
    color: #0F172A !important;
    text-shadow: none;
  }
}

/* Frosted glass + crisp text on ALL Antigravity modal dialogs (Delete Project, confirmations, alertdialogs, Settings modals) */
html[data-ag-atelier="on"] :is(
  .agy-dialog,
  [role="dialog"]:not(#ag-atelier-context-popover),
  [role="alertdialog"],
  [data-slot="dialog-content"],
  [data-slot="alert-dialog-content"]
) {
  background: color-mix(in srgb, var(--card, #121620) var(--atelier-surface-alpha, 42%), transparent) !important;
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.16)) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 24px 56px -12px rgba(0, 0, 0, 0.62) !important;
${menuGlassDecl}
  & :is(.bg-background, .bg-popover) { background: transparent !important; }
  & .agy-button.bg-secondary { background: rgba(255, 255, 255, 0.10) !important; border-color: rgba(255, 255, 255, 0.16) !important; }
  html[data-ag-atelier="on"]:not([data-ag-atelier-host-theme="light"]) & {
    --foreground: #FFFFFF !important;
    --secondary-foreground: rgba(255, 255, 255, 0.92) !important;
    --muted-foreground: rgba(255, 255, 255, 0.84) !important;
    color: #FFFFFF !important;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.30);
  }
  html[data-ag-atelier="on"][data-ag-atelier-host-theme="light"] & {
    background: color-mix(in srgb, var(--card, #FFFFFF) var(--atelier-surface-alpha, 58%), transparent) !important;
    border-color: rgba(15, 23, 42, 0.14) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.78), 0 20px 48px -12px rgba(15, 23, 42, 0.22) !important;
    color: #0F172A !important;
    text-shadow: none;
    & .agy-button.bg-secondary { background: rgba(15, 23, 42, 0.06) !important; border-color: rgba(15, 23, 42, 0.14) !important; }
  }
}

html[data-ag-atelier="on"] {
  & [role="menu"] [data-testid="model-selector-panel"],
  & [data-ag-atelier-model-menu="1"] [data-testid="model-selector-panel"] {
    background: transparent !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important;
  }
  &:not([data-ag-atelier-host-theme="light"]) [data-testid="model-selector-panel"] {
    --foreground: #FFFFFF !important; --secondary-foreground: rgba(255, 255, 255, 0.95) !important; --muted-foreground: rgba(255, 255, 255, 0.92) !important; color: rgba(255, 255, 255, 0.96) !important;
    & :is(.text-secondary-foreground, .text-muted-foreground, [role="menuitem"], [role="menuitemradio"], [role="option"], .ag-atelier-quota-head, .ag-atelier-quota-label, .ag-atelier-quota-vals, .ag-atelier-quota-syncing) {
      color: rgba(255, 255, 255, 0.95) !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
    }
    & :is(.opacity-50, .opacity-60, .opacity-70):not(.ag-atelier-inline-drawer):not([data-ag-atelier-stealth-submenu="1"]) { opacity: 0.90 !important; }
    & :is(.ag-atelier-quota-tab, .ag-atelier-effort-label-btn):not(.active) { color: rgba(255, 255, 255, 0.86) !important; }
  }
  &:not([data-ag-atelier-host-theme="light"]) [data-testid="model-selector-panel"] [data-testid="model-selector-header"] { color: #FFFFFF !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.30); }
  &[data-ag-atelier-host-theme="light"] [data-testid="model-selector-panel"] [data-testid="model-selector-header"] { color: #0F172A !important; }
  & [data-testid="model-selector-panel"] :is([role="separator"], hr) { display: none !important; height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; }
  & [data-testid="model-selector-panel"] {
    & > div:first-child > div[class*="overflow-y-auto"] { padding-bottom: 0 !important; }
    /* Visually collapse redundant native View Usage row while keeping it attached in DOM for stealthSyncRealQuota() */
    & :is([data-testid="model-selector-view-usage"], [data-ag-atelier-hidden-usage-row="1"]) {
      height: 0 !important; min-height: 0 !important; max-height: 0 !important; padding: 0 !important; margin: 0 !important; border: 0 !important; overflow: hidden !important; opacity: 0 !important; pointer-events: none !important; line-height: 0 !important; font-size: 0 !important;
    }
    & [data-ag-atelier-usage-footer="1"] { gap: 0 !important; row-gap: 0 !important; }
  }
  & [data-ag-atelier-model-menu="1"] :is([role="menuitem"], [role="menuitemradio"], [role="option"]) {
    border-radius: 10px !important; transition: background-color 140ms ease;
    &:hover { background: rgba(255, 255, 255, 0.09) !important; }
  }
}

[data-ag-atelier-stealth-submenu="1"],
[data-testid="model-selector-panel"][data-ag-atelier-stealth-usage="1"] .gap-0\\.5 :is([role="presentation"], [role="menu"])[data-nested] {
  opacity: 0 !important; pointer-events: none !important; visibility: hidden !important;
}

[data-testid="model-selector-panel"] .gap-px :is([role="presentation"], [role="menu"])[data-nested] {
  opacity: 0 !important; pointer-events: none !important;
}

[data-ag-atelier-effort-row="1"] > span.opacity-50:last-child,
[data-testid="model-selector-orchestrator"] > span.opacity-50:last-child {
  display: none !important;
}

[data-ag-atelier-effort-row="1"] > span.ml-auto {
  display: flex !important;
}

@keyframes ag-atelier-effort-flow {
  0% { background-position: 0% 50%; }
  100% { background-position: 200% 50%; }
}

.ag-atelier-inline-drawer {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  contain: layout style;
  transition: grid-template-rows 250ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
  overflow: hidden;
}

.ag-atelier-inline-drawer.open {
  grid-template-rows: 1fr;
  opacity: 1;
}

.ag-atelier-inline-drawer-inner {
  min-height: 0;
  overflow: hidden;
  font-family: var(--font-sans, ${DEFAULT_FONT_SANS});
}

.ag-atelier-effort-wrap {
  padding: 8px 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  user-select: none;
}

.ag-atelier-effort-track {
  position: relative;
  height: 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.22);
  cursor: pointer;
  touch-action: none;
  margin: 4px 6px 2px;
}

.ag-atelier-effort-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  background-image: linear-gradient(90deg, #4285F4 0%, #EA4335 25%, #FBBC05 50%, #34A853 75%, #4285F4 100%);
  background-size: 200% 100%;
  background-repeat: repeat-x;
  will-change: background-position;
  animation: ag-atelier-effort-flow 5s linear infinite;
  transition: width 220ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.ag-atelier-effort-track.dragging .ag-atelier-effort-fill,
.ag-atelier-effort-track.dragging .ag-atelier-effort-thumb {
  transition: none;
}

.ag-atelier-effort-stop {
  position: absolute;
  top: 50%;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.38);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.ag-atelier-effort-stop.reached {
  background: rgba(255, 255, 255, 0.92);
}

.ag-atelier-effort-thumb {
  position: absolute;
  top: 50%;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background-image: linear-gradient(135deg, #4285F4 0%, #EA4335 25%, #FBBC05 50%, #34A853 75%, #4285F4 100%);
  background-size: 200% 200%;
  background-repeat: repeat;
  animation:
    ag-atelier-effort-flow 5s linear infinite,
    ag-atelier-a-glow var(--atelier-logo-dur, 5.5s) ease-in-out infinite;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  transition: left 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms ease;
  pointer-events: none;
}

.ag-atelier-effort-thumb::after {
  content: "";
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: var(--card, #18191C);
}

.ag-atelier-effort-track.dragging .ag-atelier-effort-thumb,
.ag-atelier-effort-track:hover .ag-atelier-effort-thumb {
  transform: translate(-50%, -50%) scale(1.16);
}

.ag-atelier-effort-labels {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.ag-atelier-effort-label-btn {
  border: 0;
  padding: 2px 4px;
  border-radius: 6px;
  background: transparent;
  color: color-mix(in srgb, currentColor 58%, transparent);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  transition: color 150ms ease, background-color 150ms ease;
}

.ag-atelier-effort-label-btn:hover {
  color: currentColor;
  background: rgba(255, 255, 255, 0.06);
}

.ag-atelier-effort-label-btn.active {
  font-weight: 600;
  color: #FFFFFF !important;
  background-image: none;
}

html[data-ag-atelier-host-theme="light"] .ag-atelier-effort-label-btn.active {
  color: #0F172A !important;
}

/* Seamless 1-period 4-Color A-Logo Gradient ONLY for a model's highest effort tier (slider, menu row, & collapsed trigger) */
.ag-atelier-effort-label-btn.active.ag-atelier-max-effort-text,
.ag-atelier-max-effort-text,
[data-ag-atelier-max-effort="1"] {
  font-weight: 600 !important;
  opacity: 1 !important;
  background-image: linear-gradient(90deg, #4285F4 0%, #EA4335 25%, #FBBC05 50%, #34A853 75%, #4285F4 100%) !important;
  background-size: 200% 100% !important;
  background-repeat: repeat-x !important;
  -webkit-background-clip: text !important;
  background-clip: text !important;
  color: transparent !important;
  text-shadow: none !important;
  will-change: background-position;
  animation: ag-atelier-effort-flow 5s linear infinite !important;
}

html[data-ag-atelier="on"]:not([data-ag-atelier-host-theme="light"]) [data-testid="model-selector-trigger"] > span:not(.ag-atelier-model-logo) {
  color: rgba(255, 255, 255, 0.95);
}

.ag-atelier-orch-drawer-body {
  padding: 4px 6px 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ag-atelier-orch-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 6px;
  border-left: 1.5px solid rgba(255, 255, 255, 0.10);
}

.ag-atelier-orch-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: color-mix(in srgb, currentColor 82%, transparent);
  font-family: inherit;
  font-size: 12px;
  font-weight: 450;
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.ag-atelier-orch-item:hover {
  background: rgba(255, 255, 255, 0.08);
  color: currentColor;
}

.ag-atelier-orch-item.active {
  background: rgba(168, 199, 250, 0.14);
  color: currentColor;
  font-weight: 600;
}

.ag-atelier-orch-check {
  margin-left: auto;
  font-size: 11px;
  opacity: 0.9;
}

.ag-atelier-orch-chev {
  margin-left: auto;
  flex-shrink: 0;
  opacity: 0.62;
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
}

[data-testid="model-selector-orchestrator"][data-ag-atelier-drawer-open="1"] .ag-atelier-orch-chev {
  transform: rotate(180deg);
  opacity: 0.95;
}

#ag-atelier-model-quota-bar {
  position: relative;
  margin: 0;
  padding: 4px 8px 4px;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-family: var(--font-sans, ${DEFAULT_FONT_SANS});
  font-size: 11.5px;
  user-select: none;
}

.ag-atelier-quota-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--muted-foreground, #94A3B8);
}

.ag-atelier-quota-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.ag-atelier-quota-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  padding: 2px 7px;
  border-radius: 999px;
  background: transparent;
  color: color-mix(in srgb, currentColor 58%, transparent);
  font-family: inherit;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.ag-atelier-quota-tab-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  pointer-events: none;
}

.ag-atelier-quota-tab-logo svg {
  width: 100%;
  height: 100%;
  display: block;
}

.ag-atelier-quota-tab-sep {
  opacity: 0.7;
}

.ag-atelier-quota-tab:hover {
  color: currentColor;
}

.ag-atelier-quota-tab.active {
  background: rgba(168, 199, 250, 0.16);
  color: #A8C7FA;
  font-weight: 600;
}

.ag-atelier-quota-syncing {
  font-size: 11px;
  color: color-mix(in srgb, currentColor 60%, transparent);
  padding: 2px 0;
}

.ag-atelier-quota-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ag-atelier-quota-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
}

.ag-atelier-quota-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--foreground, #E2E8F0);
}

.ag-atelier-quota-vals {
  font-size: 11px;
  color: var(--secondary-foreground, #CBD5E1);
  white-space: nowrap;
}

.ag-atelier-quota-vals strong {
  font-weight: 600;
  color: var(--foreground, #F8FAFC);
}

.ag-atelier-quota-track {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.20);
  overflow: hidden;
}

.ag-atelier-quota-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4285F4, #34A853);
  transition: width 220ms ease;
}

.ag-atelier-quota-fill[data-level="warn"] {
  background: #FBBC05;
}

.ag-atelier-quota-fill[data-level="low"],
.ag-atelier-quota-fill[data-level="high"] {
  background: #EA4335;
}

html[data-ag-atelier="on"] .atelier-chat-column {
  max-width: var(--max-conversation-width, 860px);
}`);
  }

  const builtInCss = compactBuiltInCss(parts.join('\n'));
  const output =
    theme.customCssEnabled && cleanCustomInput && cleanCustomInput.trim()
      ? `${builtInCss}\n/* User Custom CSS */\n${sanitizeCss(cleanCustomInput)}`
      : builtInCss;
  if (compiledCssCache.size >= COMPILED_CSS_CACHE_MAX) {
    const oldestKey = compiledCssCache.keys().next().value;
    compiledCssCache.delete(oldestKey);
  }
  compiledCssCache.set(cacheKey, output);
  return output;
}

const compiledSwarmCssCache = new Map();

/**
 * Compiles the frosted-glass + animated 4-color Antigravity border stylesheet
 * injected into the Swarm sidecar iframe (`plugin://swarm--swarm_board-*`).
 */
export function compileSwarmCss(rawConfig) {
  const config = validateConfig(rawConfig);
  const { theme } = config;
  if (!theme.enabled) {
    return '';
  }

  const cacheKey = JSON.stringify(theme);
  const cached = compiledSwarmCssCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const surfacePct = Math.round(theme.surfaceOpacity * 100);
  const glassBlurVal = theme.glassEnabled ? `${theme.glassBlur}px` : '0px';
  const logoDur = theme.animatedLogoSpeed === 'fast' ? '3s' : theme.animatedLogoSpeed === 'slow' ? '9s' : '5.5s';
  const stickyGlassDecl = theme.glassEnabled
    ? '  backdrop-filter: blur(min(var(--atelier-glass-blur, 18px), 16px)) saturate(160%) !important;\n  -webkit-backdrop-filter: blur(min(var(--atelier-glass-blur, 18px), 16px)) saturate(160%) !important;'
    : '';
  const resolvedFontSans = theme.fontSans || DEFAULT_FONT_SANS;
  const resolvedFontMono = theme.fontMono || DEFAULT_FONT_MONO;

  const output = `/* Antigravity Atelier Swarm UI Stylesheet */
@property --ag-swarm-angle {
  syntax: '<angle>';
  initial-value: 0deg;
  inherits: false;
}

@keyframes ag-swarm-orbit {
  from {
    --ag-swarm-angle: 0deg;
  }
  to {
    --ag-swarm-angle: 360deg;
  }
}

html {
  --atelier-surface-alpha: ${surfacePct}%;
  --atelier-glass-blur: ${glassBlurVal};
  --atelier-logo-dur: ${logoDur};
  --font-sans: ${resolvedFontSans};
  --font-mono: ${resolvedFontMono};
}

body {
  font-family: var(--font-sans, ${DEFAULT_FONT_SANS});
}

pre,
code {
  font-family: var(--font-mono, ${DEFAULT_FONT_MONO});
}

html,
body,
#root,
#loading,
.loading,
#board,
.board,
.main,
.ov-plain,
.ov-frame,
.pane,
.o2,
.header {
  background: transparent !important;
  background-color: transparent !important;
}

.header {
  border-bottom: 1px solid rgba(255, 255, 255, 0.12) !important;
${stickyGlassDecl}
}

html[data-theme="light"] .header {
  border-bottom-color: rgba(15, 23, 42, 0.12) !important;
}

.toolbar,
.toolbar.stuck {
  background: transparent !important;
  background-color: transparent !important;
  box-shadow: none !important;
  clip-path: none !important;
${stickyGlassDecl}
}

.ov-plain {
  border: 0 !important;
}

html,
body,
* {
  scrollbar-width: none !important;
  -ms-overflow-style: none !important;
}

::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}

html:not([data-theme="light"]) {
  --sw-bg: transparent !important;
  --sw-card: rgba(255, 255, 255, 0.06) !important;
  --sw-secondary: rgba(255, 255, 255, 0.11) !important;
  --sw-muted: rgba(255, 255, 255, 0.07) !important;
  --sw-fg: rgba(255, 255, 255, 0.96) !important;
  --sw-fg-2: rgba(255, 255, 255, 0.90) !important;
  --sw-fg-muted: rgba(255, 255, 255, 0.82) !important;
  --sw-fg-faint: rgba(255, 255, 255, 0.72) !important;
  --sw-border: rgba(255, 255, 255, 0.12) !important;
  --sw-card-border: rgba(255, 255, 255, 0.14) !important;
  --sw-line: rgba(255, 255, 255, 0.12) !important;
  --sw-fill: rgba(255, 255, 255, 0.10) !important;
  --sw-field: rgba(255, 255, 255, 0.08) !important;
  --sw-hover: rgba(255, 255, 255, 0.10) !important;
  --sw-press: rgba(255, 255, 255, 0.16) !important;
  color: rgba(255, 255, 255, 0.96) !important;
}

html:not([data-theme="light"]) .pane .o2 {
  --o2-card: rgba(255, 255, 255, 0.06) !important;
  --o2-border: rgba(255, 255, 255, 0.14) !important;
  --o2-fg: rgba(255, 255, 255, 0.96) !important;
  --o2-fg2: rgba(255, 255, 255, 0.88) !important;
  --o2-muted: rgba(255, 255, 255, 0.80) !important;
  --o2-faint: rgba(255, 255, 255, 0.72) !important;
  --o2-secondary: rgba(255, 255, 255, 0.11) !important;
  --o2-hover: rgba(255, 255, 255, 0.10) !important;
}

html:not([data-theme="light"]) body {
  color: rgba(255, 255, 255, 0.96) !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
}

html:not([data-theme="light"]) :is(
  .swarm-title,
  .live,
  .tab,
  .tab-count,
  .o2-h,
  .o2-glbl,
  .o2-goal > b,
  .o2-goal > p,
  .o2-runh,
  .o2-runt,
  .o2-runnote,
  .o2-progh,
  .o2-tht,
  .o2-lb b,
  .o2-lb p,
  .o2-cb b,
  .o2-cb p,
  .o2-who,
  .o2-m > span:last-child,
  .msg-author,
  .msg-to,
  .msg-body,
  .ts
) {
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
}

html:not([data-theme="light"]) .tab.active,
html:not([data-theme="light"]) .tab:hover,
html:not([data-theme="light"]) .swarm-title {
  color: #FFFFFF !important;
}

html:not([data-theme="light"]) .icon {
  color: rgba(255, 255, 255, 0.94);
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.30));
}

html:not([data-theme="light"]) .search input::placeholder {
  color: rgba(255, 255, 255, 0.76) !important;
}

html[data-theme="light"] {
  --sw-bg: transparent !important;
  --sw-card: rgba(255, 255, 255, 0.55) !important;
  --sw-fg: #0F172A !important;
  --sw-fg-2: rgba(15, 23, 42, 0.86) !important;
  --sw-fg-muted: rgba(15, 23, 42, 0.72) !important;
  --sw-fg-faint: rgba(15, 23, 42, 0.58) !important;
  --sw-border: rgba(15, 23, 42, 0.12) !important;
  --sw-card-border: rgba(15, 23, 42, 0.14) !important;
  --sw-line: rgba(15, 23, 42, 0.12) !important;
  color: #0F172A !important;
}

html[data-theme="light"] .pane .o2 {
  --o2-card: rgba(255, 255, 255, 0.55) !important;
  --o2-border: rgba(15, 23, 42, 0.14) !important;
  --o2-fg: #0F172A !important;
  --o2-fg2: rgba(15, 23, 42, 0.86) !important;
  --o2-muted: rgba(15, 23, 42, 0.72) !important;
}

section.o2-goal,
section.o2-run,
section.o2-prog,
section.o2-th,
div.o2-lead,
.o2-card,
article.msg[data-testid="swarm-message"],
.search,
.jump,
.gif-modal-card {
  background: rgba(255, 255, 255, 0.06) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 14px !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 8px 24px -10px rgba(0, 0, 0, 0.36) !important;
}

.o2-m .o2-tile {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 10px !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10) !important;
}

article.msg[data-testid="swarm-message"] {
  margin-bottom: 8px;
}

html[data-theme="light"] :is(
  section.o2-goal,
  section.o2-run,
  section.o2-prog,
  section.o2-th,
  div.o2-lead,
  .o2-card,
  article.msg[data-testid="swarm-message"],
  .search,
  .jump,
  .gif-modal-card
) {
  background: rgba(255, 255, 255, 0.55) !important;
  border-color: rgba(15, 23, 42, 0.14) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72), 0 8px 22px -10px rgba(15, 23, 42, 0.16) !important;
}

html[data-theme="light"] .o2-m .o2-tile {
  border-color: rgba(15, 23, 42, 0.14) !important;
}

section.o2-th.done {
  background: rgba(255, 255, 255, 0.035) !important;
  border-color: rgba(255, 255, 255, 0.10) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06) !important;
}

html[data-theme="light"] section.o2-th.done {
  background: rgba(255, 255, 255, 0.38) !important;
  border-color: rgba(15, 23, 42, 0.10) !important;
}

/* Animated 4-Color Antigravity Border on Active / Working Task Cards & Tiles */
section.o2-th.running,
section.o2-run,
.o2-br.running .o2-card {
  position: relative !important;
  isolation: isolate;
  overflow: visible !important;
  border-color: transparent !important;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.14),
    0 0 14px -2px rgba(66, 133, 244, 0.30),
    0 0 22px -6px rgba(234, 67, 53, 0.20),
    0 10px 26px -10px rgba(0, 0, 0, 0.44) !important;
}

.o2-m.working .o2-tile,
.o2-m.needs_you .o2-tile {
  position: relative !important;
  isolation: isolate;
  border-color: transparent !important;
  box-shadow:
    0 0 12px -2px rgba(66, 133, 244, 0.34),
    0 0 18px -5px rgba(52, 168, 83, 0.24) !important;
}

section.o2-th.running::before,
section.o2-run::before,
.o2-br.running .o2-card::before,
.o2-m.working .o2-tile::before,
.o2-m.needs_you .o2-tile::before {
  content: "";
  position: absolute;
  inset: -1px;
  top: -1px;
  right: -1px;
  bottom: -1px;
  left: -1px;
  width: auto;
  height: auto;
  z-index: 2;
  border-radius: inherit;
  padding: 1.5px;
  background: conic-gradient(from var(--ag-swarm-angle, 0deg), #4285F4, #EA4335, #FBBC05, #34A853, #4285F4);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
  animation: ag-swarm-orbit var(--atelier-logo-dur, 5.5s) linear infinite;
}

.o2-m.working .o2-tile::before,
.o2-m.needs_you .o2-tile::before {
  inset: 0;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}

@media (prefers-reduced-motion: reduce) {
  section.o2-th.running::before,
  section.o2-run::before,
  .o2-br.running .o2-card::before,
  .o2-m.working .o2-tile::before,
  .o2-m.needs_you .o2-tile::before {
    animation: none !important;
  }
}`;

  if (compiledSwarmCssCache.size >= COMPILED_CSS_CACHE_MAX) {
    const oldestKey = compiledSwarmCssCache.keys().next().value;
    compiledSwarmCssCache.delete(oldestKey);
  }
  compiledSwarmCssCache.set(cacheKey, output);
  return output;
}
