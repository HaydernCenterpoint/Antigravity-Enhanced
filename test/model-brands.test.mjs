import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectModelBrand,
  estimateTokensFromText,
  extractModelNameOffset,
  formatTokenCount,
} from '../src/themes/model-brands.mjs';

test('detectModelBrand identifies major model families and context windows', () => {
  const gem = detectModelBrand('Orchestrator Gemini 4 Neon Extra High');
  assert.equal(gem.id, 'gemini');
  assert.equal(gem.contextWindow, 1000000);

  const claude = detectModelBrand('Claude 4 Opus 1M');
  assert.equal(claude.id, 'claude');
  assert.equal(claude.contextWindow, 1000000);

  const claudeStd = detectModelBrand('Claude 3.7 Sonnet');
  assert.equal(claudeStd.id, 'claude');
  assert.equal(claudeStd.contextWindow, 200000);

  const gpt = detectModelBrand('GPT-5.2 Codex');
  assert.equal(gpt.id, 'openai');
  assert.equal(gpt.contextWindow, 400000);

  assert.equal(detectModelBrand('DeepSeek R1').id, 'deepseek');
  assert.equal(detectModelBrand('Qwen 3 Coder').id, 'qwen');
  assert.equal(detectModelBrand('Llama 4 Scout').id, 'llama');
  assert.equal(detectModelBrand('Grok 3').id, 'grok');
  assert.equal(detectModelBrand('Mistral Large').id, 'mistral');
  assert.equal(detectModelBrand('Gemini 4 Helium Extra').id, 'gemini');
  assert.equal(detectModelBrand('Gemini 4 Argon').id, 'gemini');
  assert.equal(detectModelBrand('Orchestrator (Neon)').id, 'gemini');
  assert.equal(detectModelBrand('Orchestrator (Carbon)').id, 'gemini');
  assert.equal(detectModelBrand('Neon Skyline').id, 'generic');
  assert.equal(detectModelBrand('Unknown Custom Local').id, 'generic');
});

test('extractModelNameOffset splits role prefix from model name', () => {
  const str = 'Orchestrator Gemini 4 Neon Extra High';
  const offset = extractModelNameOffset(str);
  assert.equal(str.slice(offset), 'Gemini 4 Neon Extra High');
  assert.equal(extractModelNameOffset('Claude 4 Sonnet'), 0);
});

test('formatTokenCount and estimateTokensFromText format accurately', () => {
  assert.equal(formatTokenCount(0), '0');
  assert.equal(formatTokenCount(850), '850');
  assert.equal(formatTokenCount(42300), '42.3K');
  assert.equal(formatTokenCount(128000), '128K');
  assert.equal(formatTokenCount(1000000), '1M');
  assert.equal(estimateTokensFromText(380, 300), 200);
});
