import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildAllNativeThemes,
  contrastRatio,
  isReservedNativeLabel,
} from '../src/themes/native-themes.mjs';
import { listPresets } from '../src/themes/presets.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const THEMES_DIR = path.resolve(__dirname, '..', 'themes');

const CORE_SEED_KEYS = ['background', 'foreground', 'primary', 'primaryForeground', 'codeForeground'];
const EXTRA_SEED_KEYS = [
  'sidebar',
  'card',
  'homeGlow',
  'border',
  'cardBorder',
  'link',
  'success',
  'warning',
  'error',
  'sidebarStrong',
  'cardStrong',
  'borderStrong',
  'cardBorderStrong',
];
const SYNTAX_KEYS = [
  'comment',
  'punctuation',
  'property',
  'deleted',
  'inserted',
  'tag',
  'constant',
  'number',
  'string',
  'attrName',
  'builtin',
  'operator',
  'variable',
  'attrValue',
  'keyword',
  'function',
  'className',
  'regex',
];

const OPAQUE_HEX_RE = /^#[0-9a-f]{6}$/i;
const HEX_OR_ALPHA_RE = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;

test('themes/*.json ships all 16 presets strictly matching Antigravity v44.9.1 native theme plugin schema & WCAG AA', () => {
  assert.equal(fs.existsSync(THEMES_DIR), true, 'themes/ directory must exist');
  const expectedThemes = buildAllNativeThemes();
  const presets = listPresets();
  assert.equal(expectedThemes.length, presets.length);
  assert.ok(expectedThemes.length <= 32, 'Antigravity theme plugin limit is 32 themes per plugin');

  const files = fs
    .readdirSync(THEMES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  assert.equal(files.length, expectedThemes.length);

  const seenModeLabels = new Set();

  for (const expected of expectedThemes) {
    const filePath = path.join(THEMES_DIR, `${expected.id}.json`);
    assert.equal(fs.existsSync(filePath), true, `Missing themes/${expected.id}.json`);
    const raw = fs.readFileSync(filePath, 'utf8');
    assert.ok(Buffer.byteLength(raw, 'utf8') <= 64 * 1024, `${expected.id}.json exceeds 64 KiB`);

    const parsed = JSON.parse(raw);
    assert.deepEqual(parsed, expected, `themes/${expected.id}.json is out of sync with buildAllNativeThemes()`);

    // Strictly no unknown top-level keys
    const allowedTopKeys = new Set(['id', 'label', 'mode', 'seeds', 'syntax', 'wallpapers']);
    for (const k of Object.keys(parsed)) {
      assert.equal(allowedTopKeys.has(k), true, `Unknown top-level field "${k}" in ${expected.id}.json`);
    }

    assert.equal(parsed.id, expected.id);
    assert.equal(parsed.mode === 'dark' || parsed.mode === 'light', true);
    assert.equal(isReservedNativeLabel(parsed.label, parsed.mode), false, `Reserved label "${parsed.label}" in ${expected.id}.json`);

    const modeLabelKey = `${parsed.mode}:${parsed.label.toLowerCase()}`;
    assert.equal(seenModeLabels.has(modeLabelKey), false, `Duplicate mode+label "${modeLabelKey}"`);
    seenModeLabels.add(modeLabelKey);

    // Core seeds must be strictly opaque #rrggbb
    for (const key of CORE_SEED_KEYS) {
      assert.match(parsed.seeds[key], OPAQUE_HEX_RE, `${expected.id} core seed ${key} must be opaque #rrggbb`);
    }
    // Extra seeds must be valid #rrggbb or #rrggbbaa
    for (const key of EXTRA_SEED_KEYS) {
      assert.match(parsed.seeds[key], HEX_OR_ALPHA_RE, `${expected.id} extra seed ${key} invalid hex`);
    }
    // All 18 Prism syntax keys must be valid #rrggbb
    for (const key of SYNTAX_KEYS) {
      assert.match(parsed.syntax[key], OPAQUE_HEX_RE, `${expected.id} syntax.${key} must be #rrggbb`);
    }

    // WCAG AA contrast checks per theme/SKILL.md
    const { background, card, foreground, primary, primaryForeground, codeForeground, link, success, warning, error } =
      parsed.seeds;
    assert.ok(contrastRatio(foreground, background) >= 4.5, `${expected.id} fg/bg contrast`);
    assert.ok(contrastRatio(foreground, card) >= 4.5, `${expected.id} fg/card contrast`);
    assert.ok(contrastRatio(primaryForeground, primary) >= 4.5, `${expected.id} primaryFg/primary contrast`);
    for (const [name, color] of [
      ['codeForeground', codeForeground],
      ['link', link],
      ['success', success],
      ['warning', warning],
      ['error', error],
    ]) {
      assert.ok(contrastRatio(color, background) >= 3.0, `${expected.id} ${name}/bg contrast`);
      assert.ok(contrastRatio(color, card) >= 3.0, `${expected.id} ${name}/card contrast`);
    }
    assert.ok(contrastRatio(parsed.syntax.comment, background) >= 3.0, `${expected.id} comment/bg contrast`);
    assert.ok(contrastRatio(parsed.syntax.comment, card) >= 3.0, `${expected.id} comment/card contrast`);
  }
});
