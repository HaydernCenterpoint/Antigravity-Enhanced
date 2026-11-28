import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DICT, LANGUAGES } from '../studio/i18n.js';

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

  // Verify Quick Panel embedded I18N contains audioSync & sceneMotion for all 6 languages
  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  const audioSyncMatches = runtimeSrc.match(/\baudioSync\s*:\s*'[^']+'/g) || [];
  const sceneMotionMatches = runtimeSrc.match(/\bsceneMotion\s*:\s*'[^']+'/g) || [];
  assert.equal(audioSyncMatches.length >= 6, true, `Expected >=6 audioSync translations in in-app-runtime.js, got ${audioSyncMatches.length}`);
  assert.equal(sceneMotionMatches.length >= 6, true, `Expected >=6 sceneMotion translations in in-app-runtime.js, got ${sceneMotionMatches.length}`);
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
