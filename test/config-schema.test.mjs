import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUDIO_VISUALIZER_MODES,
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

test('validateConfig and mergeConfigPatch validate Music Sync, Live Scene Motion, Parallax, and translateHostUi fields', () => {
  assert.deepEqual(AUDIO_VISUALIZER_MODES, ['auto', 'bars', 'ring', 'glow', 'off']);
  assert.equal(DEFAULT_CONFIG.ui.translateHostUi, true);
  assert.equal(DEFAULT_CONFIG.ui.autoUpdate, true);
  assert.equal(DEFAULT_CONFIG.wallpaper.audioSync, true);
  assert.equal(DEFAULT_CONFIG.wallpaper.audioSensitivity, 1.2);
  assert.equal(DEFAULT_CONFIG.wallpaper.audioVisualizer, 'auto');
  assert.equal(DEFAULT_CONFIG.wallpaper.sceneMotion, true);
  assert.equal(DEFAULT_CONFIG.wallpaper.parallax, true);

  const def = validateConfig({});
  assert.equal(def.ui.translateHostUi, true);
  assert.equal(def.ui.autoUpdate, true);
  assert.equal(validateConfig({ ui: { autoUpdate: false } }).ui.autoUpdate, false);
  assert.equal(validateConfig({ ui: { autoUpdate: 'invalid' } }).ui.autoUpdate, true);
  assert.equal(def.wallpaper.audioSync, true);
  assert.equal(def.wallpaper.audioSensitivity, 1.2);
  assert.equal(def.wallpaper.audioVisualizer, 'auto');
  assert.equal(def.wallpaper.sceneMotion, true);
  assert.equal(def.wallpaper.parallax, true);

  // Clamping, 2-decimal rounding, enum fallback, and boolean coercion
  assert.equal(validateConfig({ wallpaper: { audioSensitivity: 0.01 } }).wallpaper.audioSensitivity, 0.2);
  assert.equal(validateConfig({ wallpaper: { audioSensitivity: 9.9 } }).wallpaper.audioSensitivity, 3);
  assert.equal(validateConfig({ wallpaper: { audioSensitivity: 1.456 } }).wallpaper.audioSensitivity, 1.46);
  assert.equal(validateConfig({ wallpaper: { audioSensitivity: 'bad' } }).wallpaper.audioSensitivity, 1.2);

  for (const mode of AUDIO_VISUALIZER_MODES) {
    assert.equal(validateConfig({ wallpaper: { audioVisualizer: mode } }).wallpaper.audioVisualizer, mode);
  }
  assert.equal(validateConfig({ wallpaper: { audioVisualizer: 'invalid-viz' } }).wallpaper.audioVisualizer, 'auto');

  const patched = mergeConfigPatch(DEFAULT_CONFIG, {
    ui: { translateHostUi: false, autoUpdate: false },
    wallpaper: {
      audioSync: false,
      audioSensitivity: 2.35,
      audioVisualizer: 'ring',
      sceneMotion: false,
      parallax: false,
    },
  });
  assert.equal(patched.ui.translateHostUi, false);
  assert.equal(patched.ui.autoUpdate, false);
  assert.equal(patched.wallpaper.audioSync, false);
  assert.equal(patched.wallpaper.audioSensitivity, 2.35);
  assert.equal(patched.wallpaper.audioVisualizer, 'ring');
  assert.equal(patched.wallpaper.sceneMotion, false);
  assert.equal(patched.wallpaper.parallax, false);

  // Partial patch preserves previously set audio/scene/update values
  const next = mergeConfigPatch(patched, { wallpaper: { audioVisualizer: 'glow' } });
  assert.equal(next.ui.translateHostUi, false);
  assert.equal(next.ui.autoUpdate, false);
  assert.equal(next.wallpaper.audioSync, false);
  assert.equal(next.wallpaper.audioSensitivity, 2.35);
  assert.equal(next.wallpaper.audioVisualizer, 'glow');
  assert.equal(next.wallpaper.sceneMotion, false);
  assert.equal(next.wallpaper.parallax, false);
});

test('validateConfig and mergeConfigPatch validate ui.updateChannel and ui.updateRestartAntigravity', () => {
  const def = validateConfig({});
  assert.equal(def.ui.updateChannel, 'latest');
  assert.equal(def.ui.updateRestartAntigravity, false);

  assert.equal(validateConfig({ ui: { updateChannel: 'stable' } }).ui.updateChannel, 'stable');
  assert.equal(validateConfig({ ui: { updateChannel: 'nightly' } }).ui.updateChannel, 'latest');
  assert.equal(validateConfig({ ui: { updateRestartAntigravity: true } }).ui.updateRestartAntigravity, true);

  const patched = mergeConfigPatch(def, {
    ui: { updateChannel: 'stable', updateRestartAntigravity: true },
  });
  assert.equal(patched.ui.updateChannel, 'stable');
  assert.equal(patched.ui.updateRestartAntigravity, true);

  const next = mergeConfigPatch(patched, { ui: { autoUpdate: false } });
  assert.equal(next.ui.autoUpdate, false);
  assert.equal(next.ui.updateChannel, 'stable');
  assert.equal(next.ui.updateRestartAntigravity, true);
});
