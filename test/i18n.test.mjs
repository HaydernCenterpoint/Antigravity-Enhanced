import assert from 'node:assert/strict';
import test from 'node:test';
import { DICT, LANGUAGES } from '../studio/i18n.js';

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
