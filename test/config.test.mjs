import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG, SUPPORTED_LANGUAGES, sanitizeCss, sanitizeFontStack, validateConfig } from '../src/config/schema.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import { DICT } from '../studio/i18n.js';

test('validateConfig clamps ranges, sanitizes fonts/hex, and fills composer defaults', () => {
  const validated = validateConfig({
    ui: { language: 'en', studioPort: 99999 },
    theme: {
      preset: 'unknown-preset',
      accentColor: 'not-a-hex',
      fontSans: 'Inter; } body { display:none',
      fontSize: 40,
      glassBlur: -5,
      surfaceOpacity: 0.1,
      chatMaxWidth: '9999',
      animatedAppLogo: false,
      animatedLogoSpeed: 'invalid-speed',
    },
    wallpaper: { opacity: 2, blur: 50, dim: 0.99, fit: 'stretch' },
    composer: {
      showContextMeter: false,
      contextMeterStyle: 'ring',
      contextMaxTokensOverride: 9999999,
      modelLogoSize: 50,
    },
  });

  assert.equal(validated.ui.language, 'en');
  for (const code of SUPPORTED_LANGUAGES) {
    assert.equal(validateConfig({ ui: { language: code } }).ui.language, code);
  }
  assert.equal(validateConfig({ ui: { language: 'xx' } }).ui.language, 'vi');
  assert.equal(validated.ui.studioPort, 65535);
  assert.equal(validated.theme.preset, DEFAULT_CONFIG.theme.preset);
  assert.equal(validated.theme.accentColor, '');
  assert.equal(validated.theme.fontSans.includes('{'), false);
  assert.equal(validated.theme.fontSize, 18);
  assert.equal(validated.theme.glassBlur, 0);
  assert.equal(validated.theme.surfaceOpacity, 0.18);
  assert.equal(validated.theme.chatMaxWidth, '1400');
  assert.equal(validated.theme.animatedAppLogo, false);
  assert.equal(validated.theme.animatedLogoSpeed, 'normal');
  assert.equal(validated.wallpaper.opacity, 1);
  assert.equal(validated.wallpaper.blur, 24);
  assert.equal(validated.wallpaper.dim, 0.85);
  assert.equal(validated.wallpaper.fit, 'cover');
  assert.equal(DEFAULT_CONFIG.wallpaper.opacity, 0.72);
  assert.equal(DEFAULT_CONFIG.wallpaper.blur, 0);
  assert.equal(DEFAULT_CONFIG.wallpaper.dim, 0.16);
  assert.equal(validated.composer.showContextMeter, false);
  assert.equal(validated.composer.contextMeterStyle, 'ring');
  assert.equal(validated.composer.contextMaxTokensOverride, 2000000);
  assert.equal(validated.composer.modelLogoSize, 22);
});

test('sanitizeFontStack and sanitizeCss neutralize dangerous tokens', () => {
  assert.equal(sanitizeFontStack('Roboto, url(https://evil.test)'), 'Roboto, https://evil.test)');
  const css = sanitizeCss('body { color: red; } </STYLE><script>alert(1)</script>');
  assert.equal(css.toLowerCase().includes('</style'), false);
});

test('ConfigStore loads defaults, updates atomically, recovers corrupt JSON, and exports/imports', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cfg-'));
  try {
    const store = new ConfigStore({ dataDir: tempDir });
    const first = store.load();
    assert.equal(first.config.theme.preset, 'midnight-glass');
    assert.equal(fs.existsSync(store.paths.configPath), true);

    const updated = store.update({
      theme: { preset: 'tokyo-night', accentColor: '#38bdf8' },
      composer: { contextMeterStyle: 'bar', modelLogoSize: 18 },
    });
    assert.equal(updated.theme.preset, 'tokyo-night');
    assert.equal(updated.theme.accentColor, '#38BDF8');
    assert.equal(updated.composer.contextMeterStyle, 'bar');
    assert.equal(updated.composer.modelLogoSize, 18);

    store.writeCustomCss('.test { opacity: 0.9; }');
    const exported = store.exportPayload();
    assert.equal(exported.config.theme.preset, 'tokyo-night');
    assert.equal(exported.customCss, '.test { opacity: 0.9; }');

    // Corrupt config.json and verify recovery + backup
    fs.writeFileSync(store.paths.configPath, '{broken json', 'utf8');
    const recovered = store.load();
    assert.equal(recovered.warnings.length, 1);
    assert.equal(recovered.config.theme.preset, 'midnight-glass');
    const brokenFiles = fs.readdirSync(tempDir).filter((f) => f.startsWith('config.json.broken.'));
    assert.equal(brokenFiles.length, 1);

    // Re-import exported payload
    const reimported = store.importPayload(exported);
    assert.equal(reimported.config.theme.preset, 'tokyo-night');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Studio i18n dictionary maintains 100% key parity between English and Vietnamese', () => {
  function assertParity(a, b, trail = '') {
    const keysA = Object.keys(a).sort();
    const keysB = Object.keys(b).sort();
    assert.deepEqual(keysA, keysB, `Key mismatch at ${trail || 'root'}`);
    for (const k of keysA) {
      const nextTrail = trail ? `${trail}.${k}` : k;
      if (typeof a[k] === 'object' && a[k] !== null) {
        assert.equal(typeof b[k], 'object', `Expected object at ${nextTrail}`);
        assertParity(a[k], b[k], nextTrail);
      } else {
        assert.equal(typeof a[k], 'string', `Expected string at vi.${nextTrail}`);
        assert.equal(typeof b[k], 'string', `Expected string at en.${nextTrail}`);
        assert.equal(a[k].trim().length > 0, true, `Empty string at vi.${nextTrail}`);
        assert.equal(b[k].trim().length > 0, true, `Empty string at en.${nextTrail}`);
      }
    }
  }
  assertParity(DICT.vi, DICT.en);
});
