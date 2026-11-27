import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DARK_PRESET_IDS,
  DEFAULT_CONFIG,
  LIGHT_PRESET_IDS,
  PRESET_IDS,
  mergeConfigPatch,
  validateConfig,
} from '../src/config/schema.mjs';
import { listPresets } from '../src/themes/presets.mjs';

test('schema exports all 16 presets partitioned cleanly into 12 dark and 4 light IDs', () => {
  const presets = listPresets();
  assert.equal(presets.length, 16);
  assert.equal(PRESET_IDS.length, 16);
  assert.equal(DARK_PRESET_IDS.length, 12);
  assert.equal(LIGHT_PRESET_IDS.length, 4);
  assert.deepEqual(
    PRESET_IDS,
    presets.map((p) => p.id)
  );

  // Backward compatibility: all 6 original preset IDs remain valid
  for (const legacyId of [
    'midnight-glass',
    'obsidian-slate',
    'tokyo-night',
    'frosted-daylight',
    'warm-paper',
    'nord-snow',
  ]) {
    assert.equal(PRESET_IDS.includes(legacyId), true, `Missing legacy preset ${legacyId}`);
  }

  // All 10 new iconic preset IDs are registered
  for (const iconicId of [
    'sakura',
    'crimson',
    'catppuccin-mocha',
    'dracula',
    'rose-pine',
    'gruvbox',
    'cyberpunk',
    'emerald',
    'amethyst',
    'sakura-day',
  ]) {
    assert.equal(PRESET_IDS.includes(iconicId), true, `Missing new preset ${iconicId}`);
  }
});

test('validateConfig and mergeConfigPatch accept every dark and light preset and infer darkPreset/lightPreset', () => {
  for (const id of DARK_PRESET_IDS) {
    const cfg = validateConfig({ theme: { preset: id } });
    assert.equal(cfg.theme.preset, id);
    assert.equal(cfg.theme.darkPreset, id);
    assert.equal(cfg.theme.lightPreset, DEFAULT_CONFIG.theme.lightPreset);
  }

  for (const id of LIGHT_PRESET_IDS) {
    const cfg = validateConfig({ theme: { preset: id } });
    assert.equal(cfg.theme.preset, id);
    assert.equal(cfg.theme.lightPreset, id);
    assert.equal(cfg.theme.darkPreset, DEFAULT_CONFIG.theme.darkPreset);
  }

  const patched = mergeConfigPatch(DEFAULT_CONFIG, {
    theme: { preset: 'sakura', darkPreset: 'sakura', lightPreset: 'sakura-day' },
  });
  assert.equal(patched.theme.preset, 'sakura');
  assert.equal(patched.theme.darkPreset, 'sakura');
  assert.equal(patched.theme.lightPreset, 'sakura-day');

  // Unknown preset falls back cleanly to default
  const fallback = validateConfig({ theme: { preset: 'nonexistent', darkPreset: 'sakura-day', lightPreset: 'crimson' } });
  assert.equal(fallback.theme.preset, DEFAULT_CONFIG.theme.preset);
  assert.equal(fallback.theme.darkPreset, DEFAULT_CONFIG.theme.darkPreset);
  assert.equal(fallback.theme.lightPreset, DEFAULT_CONFIG.theme.lightPreset);
});
