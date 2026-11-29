import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  UsageStatsCollector,
  buildDailyHeatmap,
  computeStreaks,
  estimateTokensFromText,
  formatCompactNumber,
  formatLocalDateKey,
} from '../src/analytics/usage-stats.mjs';
import { AtelierInjector, getRuntimeBundle } from '../src/cdp/injector.mjs';
import { DEFAULT_CONFIG, mergeConfigPatch, validateConfig } from '../src/config/schema.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer } from '../src/server/http-server.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function writeTranscript(brainDir, convId, lines, extraFiles = {}) {
  const logsDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const filePath = path.join(logsDir, 'transcript.jsonl');
  const content = lines.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') + '\n';
  fs.writeFileSync(filePath, content, 'utf8');
  for (const [rel, body] of Object.entries(extraFiles)) {
    const dest = path.join(logsDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body, 'utf8');
  }
  return filePath;
}

function localNoonIso(year, month, day, hour = 12, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0).toISOString();
}

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function createWsFrameDecoder(onText, onClose) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;
      let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i % 4];
        payload = unmasked;
      }
      buf = buf.subarray(offset + maskLen + len);
      if (opcode === 0x8) {
        if (onClose) onClose();
        return;
      }
      if (opcode === 0x1) onText(payload.toString('utf8'));
    }
  };
}

test('formatCompactNumber formats K/M/B/T boundaries and invalid inputs cleanly', () => {
  assert.equal(formatCompactNumber(0), '0');
  assert.equal(formatCompactNumber(-50), '0');
  assert.equal(formatCompactNumber(Number.NaN), '0');
  assert.equal(formatCompactNumber(999), '999');
  assert.equal(formatCompactNumber(1000), '1K');
  assert.equal(formatCompactNumber(1500), '1.5K');
  assert.equal(formatCompactNumber(42300), '42.3K');
  assert.equal(formatCompactNumber(120400), '120K');
  assert.equal(formatCompactNumber(999999), '1M');
  assert.equal(formatCompactNumber(48200000), '48.2M');
  assert.equal(formatCompactNumber(350800000), '351M');
  assert.equal(formatCompactNumber(4095182285), '4.1B');
  assert.equal(formatCompactNumber(1250000000000), '1.3T');
});

test('estimateTokensFromText is deterministic and UTF-8 calibrated across ASCII and CJK', () => {
  assert.equal(estimateTokensFromText(''), 0);
  assert.equal(estimateTokensFromText('   \n\t '), 0);
  assert.equal(estimateTokensFromText(null), 0);
  assert.equal(estimateTokensFromText(undefined), 0);

  // 400 ASCII chars -> ~100 tokens (4 chars/token)
  assert.equal(estimateTokensFromText('a'.repeat(400)), 100);
  // 400 CJK 3-byte chars -> ~200 tokens (2 chars/token)
  assert.equal(estimateTokensFromText('你'.repeat(400)), 200);
  // Determinism check
  const sample = 'Xin chào Antigravity! Hello world 12345.';
  assert.equal(estimateTokensFromText(sample), estimateTokensFromText(sample));
  assert.equal(estimateTokensFromText(sample) > 0, true);
});

test('computeStreaks handles leap years, alive-from-yesterday streaks, breaks, duplicates, and invalid keys', () => {
  assert.deepEqual(computeStreaks([], { todayKey: '2026-11-29' }), {
    activeDays: 0,
    currentStreak: 0,
    longestStreak: 0,
    firstActiveDate: null,
    lastActiveDate: null,
  });

  // Leap-year continuous run ending today
  const leap = computeStreaks(
    ['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-02-29', 'bad-date', '2024-02-30'],
    { todayKey: '2024-03-01' }
  );
  assert.deepEqual(leap, {
    activeDays: 4,
    currentStreak: 4,
    longestStreak: 4,
    firstActiveDate: '2024-02-27',
    lastActiveDate: '2024-03-01',
  });

  // Yesterday active (today not yet active) keeps streak alive
  const aliveYesterday = computeStreaks(['2026-11-26', '2026-11-27', '2026-11-28'], {
    todayKey: '2026-11-29',
  });
  assert.equal(aliveYesterday.currentStreak, 3);
  assert.equal(aliveYesterday.longestStreak, 3);

  // Gap of 2 days breaks currentStreak while preserving longestStreak
  const broken = computeStreaks(
    ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-26', '2026-11-27'],
    { todayKey: '2026-11-29' }
  );
  assert.equal(broken.activeDays, 6);
  assert.equal(broken.currentStreak, 0);
  assert.equal(broken.longestStreak, 4);
  assert.equal(broken.firstActiveDate, '2026-11-01');
  assert.equal(broken.lastActiveDate, '2026-11-27');
});

test('buildDailyHeatmap generates 84 chronological days with quartile intensity levels 0..4', () => {
  const empty = buildDailyHeatmap({}, { days: 84, todayKey: '2026-11-29' });
  assert.equal(empty.length, 84);
  assert.equal(empty[0].date, '2026-09-07');
  assert.equal(empty[83].date, '2026-11-29');
  assert.equal(empty.every((d) => d.level === 0 && d.tokens === 0 && d.turns === 0 && d.conversations === 0), true);

  const activity = new Map([
    ['2026-11-22', { tokens: 1000, turns: 2, conversations: 1 }],
    ['2026-11-23', { tokens: 5000, turns: 5, conversations: 1 }],
    ['2026-11-24', { tokens: 12000, turns: 10, conversations: 2 }],
    ['2026-11-25', { tokens: 25000, turns: 18, conversations: 2 }],
    ['2026-11-26', { tokens: 60000, turns: 30, conversations: 3 }],
    ['2026-11-27', { tokens: 120000, turns: 50, conversations: 4 }],
    ['2026-11-28', { tokens: 300000, turns: 80, conversations: 5 }],
    ['2026-11-29', { tokens: 800000, turns: 120, conversations: 6 }],
  ]);
  const grid = buildDailyHeatmap(activity, { days: 84, todayKey: '2026-11-29' });
  assert.equal(grid.length, 84);
  const byDate = new Map(grid.map((c) => [c.date, c]));
  assert.equal(byDate.get('2026-11-21').level, 0);
  assert.equal(byDate.get('2026-11-22').level, 1);
  assert.equal(byDate.get('2026-11-29').level, 4);
  const activeLevels = new Set(grid.filter((c) => c.level > 0).map((c) => c.level));
  assert.deepEqual([...activeLevels].sort(), [1, 2, 3, 4]);

  // Turns-only fallback when tokens === 0
  const turnsOnly = buildDailyHeatmap(
    { '2026-11-29': { tokens: 0, turns: 4, conversations: 1 } },
    { days: 7, todayKey: '2026-11-29' }
  );
  assert.equal(turnsOnly.length, 7);
  assert.equal(turnsOnly[6].level, 4);
});

test('UsageStatsCollector parses exact transcripts, avoids double-counting, caches incrementally (<5ms warm), and updates on file change', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-usage-stats-'));
  const brainDir = path.join(tmpDir, 'brain');
  const dataDir = path.join(tmpDir, 'data');
  const fixedNow = new Date(2026, 10, 29, 15, 0, 0); // 2026-11-29 15:00 local

  try {
    // Conversation 1 (user conversation spanning Nov 27 & Nov 29, plus duplicate step_index & transcript_full.jsonl that MUST NOT be double-counted)
    const conv1Path = writeTranscript(
      brainDir,
      '11111111-1111-1111-1111-111111111111',
      [
        { step_index: 1, type: 'USER_INPUT', created_at: localNoonIso(2026, 11, 27, 10), content: 'Build analytics' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          created_at: localNoonIso(2026, 11, 27, 10, 5),
          model: 'gemini-4-neon-xhigh',
          input_tokens: 10000,
          cache_read_tokens: 90000,
          output_tokens: 2000,
          thinking_tokens: 500,
        },
        // Duplicate step_index in same file -> must be ignored
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          created_at: localNoonIso(2026, 11, 27, 10, 5),
          model: 'gemini-4-neon-xhigh',
          input_tokens: 10000,
          cache_read_tokens: 90000,
          output_tokens: 2000,
        },
        // Safety filter stub inside exact conv -> must NOT degrade tokenSource to hybrid
        {
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          created_at: localNoonIso(2026, 11, 27, 10, 8),
          content: "This request was blocked by Gemini's filters.",
        },
        // Bulky GENERIC tool output -> fast-skipped
        { step_index: 4, type: 'GENERIC', created_at: localNoonIso(2026, 11, 27, 10, 9), content: 'tool output' },
        // Corrupt JSON line -> skipped cleanly
        '{not valid json',
        {
          step_index: 5,
          type: 'PLANNER_RESPONSE',
          created_at: localNoonIso(2026, 11, 29, 9, 0),
          model: 'claude-4-sonnet',
          input_tokens: 5000,
          cache_read_tokens: 45000,
          output_tokens: 1000,
        },
      ],
      {
        'transcript_full.jsonl': JSON.stringify({
          type: 'PLANNER_RESPONSE',
          created_at: localNoonIso(2026, 11, 29, 9, 0),
          model: 'gemini-4-neon-xhigh',
          input_tokens: 999999,
          output_tokens: 999999,
        }),
        'chunks/chunk-0.jsonl': JSON.stringify({
          type: 'PLANNER_RESPONSE',
          created_at: localNoonIso(2026, 11, 29, 9, 0),
          input_tokens: 888888,
        }),
      }
    );

    // Conversation 2 (subagent/swarm worker on Nov 28 — no USER_INPUT, real independent API tokens)
    writeTranscript(brainDir, '22222222-2222-2222-2222-222222222222', [
      { step_index: 1, type: 'SYSTEM_MESSAGE', created_at: localNoonIso(2026, 11, 28, 11), content: 'Swarm brief' },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        created_at: localNoonIso(2026, 11, 28, 11, 2),
        model: 'gemini-4-neon-xhigh',
        input_tokens: 4000,
        cache_read_tokens: 36000,
        output_tokens: 1500,
      },
    ]);

    // Conversation 3 (older conversation 20 days ago on Nov 9 + aborted USER_INPUT-only conv on Nov 10)
    writeTranscript(brainDir, '33333333-3333-3333-3333-333333333333', [
      { step_index: 1, type: 'USER_INPUT', created_at: localNoonIso(2026, 11, 9, 14), content: 'Old task' },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        created_at: localNoonIso(2026, 11, 9, 14, 1),
        model: 'gemini-4-neon-xhigh',
        input_tokens: 2000,
        cache_read_tokens: 8000,
        output_tokens: 500,
      },
    ]);
    writeTranscript(brainDir, '44444444-4444-4444-4444-444444444444', [
      { step_index: 1, type: 'USER_INPUT', created_at: localNoonIso(2026, 11, 10, 14), content: 'Cancelled draft' },
    ]);

    const collector = new UsageStatsCollector({
      brainDir,
      dataDir,
      ttlMs: 60_000,
      nowFn: () => fixedNow,
    });

    const stats = collector.getStats();
    assert.equal(stats.version, 1);
    assert.equal(stats.source, 'local-transcripts');
    assert.equal(stats.tokenSource, 'exact');
    assert.equal(stats.available, true);
    assert.equal(stats.activeDays, 5); // Nov 9, 10, 27, 28, 29
    assert.equal(stats.currentStreak, 3); // Nov 27, 28, 29
    assert.equal(stats.longestStreak, 3);
    assert.equal(stats.firstActiveDate, '2026-11-09');
    assert.equal(stats.lastActiveDate, '2026-11-29');
    assert.equal(stats.totalConversations, 4);
    assert.equal(stats.userConversations, 3);
    assert.equal(stats.totalTurns, 4);

    // Exact token totals:
    // input: 10000 + 5000 + 4000 + 2000 = 21000
    // output: 2000 + 1000 + 1500 + 500 = 5000
    // cacheRead: 90000 + 45000 + 36000 + 8000 = 179000
    // thinking: 500
    // total: 205500
    assert.equal(stats.tokens.input, 21000);
    assert.equal(stats.tokens.output, 5000);
    assert.equal(stats.tokens.cacheRead, 179000);
    assert.equal(stats.tokens.thinking, 500);
    assert.equal(stats.tokens.total, 205500);
    assert.equal(stats.tokens.cacheHitRate, 89.5);
    assert.equal(stats.tokens.today, 51000);
    assert.equal(stats.tokens.last7d, 195000); // Nov 27 (102500) + Nov 28 (41500) + Nov 29 (51000)
    assert.equal(stats.tokens.last30d, 205500);
    assert.equal(stats.tokens.formatted.total, '206K');
    assert.equal(stats.tokens.formatted.today, '51K');

    assert.equal(stats.today.date, '2026-11-29');
    assert.equal(stats.today.tokens, 51000);
    assert.equal(stats.today.turns, 1);
    assert.equal(stats.today.conversations, 1);

    assert.equal(stats.last7d.activeDays, 3);
    assert.equal(stats.last7d.conversations, 2); // conv1 + conv2
    assert.equal(stats.last30d.activeDays, 5);
    assert.equal(stats.last30d.conversations, 4);

    // Top models sorted by tokens descending
    assert.equal(stats.topModels.length, 2);
    assert.equal(stats.topModels[0].model, 'gemini-4-neon-xhigh');
    assert.equal(stats.topModels[0].brand, 'gemini');
    assert.equal(stats.topModels[0].tokens, 154500);
    assert.equal(stats.topModels[1].model, 'claude-4-sonnet');
    assert.equal(stats.topModels[1].brand, 'claude');
    assert.equal(stats.topModels[1].tokens, 51000);

    // Heatmap contract (default 224 days = 32 weeks)
    assert.equal(stats.heatmapDays, 224);
    assert.equal(stats.heatmap.length, 224);
    assert.equal(stats.heatmap[223].date, '2026-11-29');
    assert.equal(stats.heatmap[223].tokens, 51000);
    assert.equal(stats.cache.filesScanned, 4);
    assert.equal(stats.cache.filesParsed, 4);
    assert.equal(stats.cache.cached, false);

    // Disk cache file exists and contains ZERO raw file paths or conversation UUIDs
    const cacheFile = path.join(dataDir, 'usage-stats-cache.json');
    assert.equal(fs.existsSync(cacheFile), true);
    const cacheText = fs.readFileSync(cacheFile, 'utf8');
    assert.equal(cacheText.includes('11111111-1111'), false);
    assert.equal(cacheText.includes(tmpDir), false);

    // Warm RAM call is < 5ms and marks cached: true
    const t0 = performance.now();
    const warm = collector.getStats();
    const warmMs = performance.now() - t0;
    assert.equal(warm.cache.cached, true);
    assert.equal(warm.cache.filesParsed, 0);
    assert.equal(warm.tokens.total, 205500);
    assert.equal(warmMs < 5, true, `Expected warm getStats < 5ms, got ${warmMs.toFixed(2)}ms`);

    // Fresh collector instance reuses disk cache with 0 files parsed
    const restarted = new UsageStatsCollector({
      brainDir,
      dataDir,
      ttlMs: 60_000,
      nowFn: () => fixedNow,
    });
    const fromDisk = restarted.getStats();
    assert.equal(fromDisk.cache.filesScanned, 4);
    assert.equal(fromDisk.cache.filesParsed, 0);
    assert.equal(fromDisk.tokens.total, 205500);

    // Append 1 new turn to conv1 -> refresh: true parses ONLY that 1 modified file
    fs.appendFileSync(
      conv1Path,
      JSON.stringify({
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        created_at: localNoonIso(2026, 11, 29, 14, 0),
        model: 'claude-4-sonnet',
        input_tokens: 1000,
        output_tokens: 500,
        cache_read_tokens: 3500,
      }) + '\n',
      'utf8'
    );
    const refreshed = restarted.getStats({ refresh: true });
    assert.equal(refreshed.cache.filesParsed, 1);
    assert.equal(refreshed.tokens.total, 210500);
    assert.equal(refreshed.tokens.today, 56000);
    assert.equal(refreshed.totalTurns, 5);

    collector.stop();
    restarted.stop();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('UsageStatsCollector handles estimated-only, hybrid, missing brainDir, and corrupt disk cache gracefully', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-usage-edge-'));
  const brainDir = path.join(tmpDir, 'brain');
  const dataDir = path.join(tmpDir, 'data');
  const fixedNow = new Date(2026, 10, 29, 12, 0, 0);

  try {
    // 1. Missing brainDir -> zero throws, available: false, 84-day empty heatmap
    const missingCollector = new UsageStatsCollector({
      brainDir: path.join(tmpDir, 'does-not-exist'),
      dataDir,
      nowFn: () => fixedNow,
    });
    const emptyStats = missingCollector.getStats();
    assert.equal(emptyStats.available, false);
    assert.equal(emptyStats.activeDays, 0);
    assert.equal(emptyStats.tokens.total, 0);
    assert.equal(emptyStats.tokenSource, 'exact');
    assert.equal(emptyStats.heatmap.length, 224);
    assert.equal(emptyStats.firstActiveDate, null);

    // 2. Corrupt disk cache recovers cleanly
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'usage-stats-cache.json'), '{broken json!!!', 'utf8');

    // Text-only transcript (no explicit token fields) -> tokenSource: 'estimated'
    writeTranscript(brainDir, 'est-conv-1', [
      { type: 'USER_INPUT', created_at: localNoonIso(2026, 11, 29, 10), content: 'a'.repeat(400) },
      {
        type: 'PLANNER_RESPONSE',
        created_at: localNoonIso(2026, 11, 29, 10, 1),
        model: 'gpt-5-codex',
        content: 'b'.repeat(800),
      },
    ]);

    const estCollector = new UsageStatsCollector({ brainDir, dataDir, nowFn: () => fixedNow });
    const estStats = estCollector.getStats();
    assert.equal(estStats.available, true);
    assert.equal(estStats.tokenSource, 'estimated');
    assert.equal(estStats.tokens.input, 100);
    assert.equal(estStats.tokens.output, 200);
    assert.equal(estStats.tokens.total, 300);
    assert.equal(estStats.topModels[0].brand, 'openai');

    // 3. Add an exact-token transcript -> tokenSource transitions to 'hybrid'
    writeTranscript(brainDir, 'exact-conv-2', [
      {
        type: 'PLANNER_RESPONSE',
        created_at: localNoonIso(2026, 11, 29, 11, 0),
        model: 'gemini-4-neon-xhigh',
        input_tokens: 1000,
        output_tokens: 500,
      },
    ]);
    const hybridStats = estCollector.getStats({ refresh: true });
    assert.equal(hybridStats.tokenSource, 'hybrid');
    assert.equal(hybridStats.tokens.total, 1800);
    assert.equal(hybridStats.totalTurns, 2);

    estCollector.stop();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('config schema validates and merges ui.homeStatsCard (default true)', () => {
  assert.equal(DEFAULT_CONFIG.ui.homeStatsCard, true);
  assert.equal(validateConfig({}).ui.homeStatsCard, true);
  assert.equal(validateConfig({ ui: { homeStatsCard: false } }).ui.homeStatsCard, false);
  assert.equal(validateConfig({ ui: { homeStatsCard: 'false' } }).ui.homeStatsCard, false);
  assert.equal(validateConfig({ ui: { homeStatsCard: 'true' } }).ui.homeStatsCard, true);
  assert.equal(validateConfig({ ui: { homeStatsCard: 'invalid' } }).ui.homeStatsCard, true);

  const off = mergeConfigPatch(DEFAULT_CONFIG, { ui: { homeStatsCard: false } });
  assert.equal(off.ui.homeStatsCard, false);
  const preserved = mergeConfigPatch(off, { theme: { fontSize: 16 } });
  assert.equal(preserved.ui.homeStatsCard, false);
  assert.equal(preserved.theme.fontSize, 16);
});

test('AtelierServer exposes GET /api/usage/stats with ?refresh=1, loopback/Antigravity CORS, foreign-origin 403, and optional config snapshot', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-usage-http-'));
  const dataDir = path.join(tmpDir, 'data');
  const brainDir = path.join(tmpDir, 'brain');
  let server = null;

  try {
    const convPath = writeTranscript(brainDir, 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb', [
      { type: 'USER_INPUT', created_at: new Date().toISOString(), content: 'Hello Antigravity' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: new Date().toISOString(),
        model: 'gemini-4-neon-xhigh',
        input_tokens: 2500,
        cache_read_tokens: 22500,
        output_tokens: 600,
      },
    ]);

    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
      brainDir,
    });
    const { url: baseUrl } = await server.listen(0);

    // 1. Antigravity renderer origin succeeds with matching CORS header
    const agRes = await fetch(`${baseUrl}/api/usage/stats`, {
      headers: { Origin: 'vscode-file://vscode-app' },
    });
    assert.equal(agRes.status, 200);
    assert.equal(agRes.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    assert.equal(agRes.headers.get('vary'), 'Origin');
    const agJson = await agRes.json();
    assert.equal(agJson.available, true);
    assert.equal(agJson.tokenSource, 'exact');
    assert.equal(agJson.tokens.total, 25600);
    assert.equal(agJson.activeDays, 1);
    assert.equal(agJson.currentStreak, 1);
    assert.equal(agJson.heatmap.length, 224);
    assert.equal(agJson.today.date, formatLocalDateKey(new Date()));

    // 2. Foreign origin is blocked with 403
    const evilRes = await fetch(`${baseUrl}/api/usage/stats`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(evilRes.status, 403);

    // 3. Append new turn -> ?refresh=1 reflects updated totals immediately
    fs.appendFileSync(
      convPath,
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        created_at: new Date().toISOString(),
        model: 'gemini-4-neon-xhigh',
        input_tokens: 400,
        output_tokens: 100,
      }) + '\n',
      'utf8'
    );
    const refreshRes = await fetch(`${baseUrl}/api/usage/stats?refresh=1`, {
      headers: { Origin: baseUrl },
    });
    assert.equal(refreshRes.status, 200);
    assert.equal(refreshRes.headers.get('access-control-allow-origin'), baseUrl);
    const refreshed = await refreshRes.json();
    assert.equal(refreshed.tokens.total, 26100);
    assert.equal(refreshed.totalTurns, 2);

    // 4. Default /api/config stays lean (no volatile usageStats); ?includeUsageStats=1 includes snapshot
    const cfgDefault = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(cfgDefault.config.ui.homeStatsCard, true);
    assert.equal('usageStats' in cfgDefault, false);

    const cfgWithStats = await (await fetch(`${baseUrl}/api/config?includeUsageStats=1`)).json();
    assert.equal(cfgWithStats.usageStats.tokens.total, 26100);
  } finally {
    if (server) await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AtelierInjector conditionally bundles home-stats-widget.js and tears down __AG_ATELIER_HOME_STATS__ on disable & removeFromPort', async () => {
  const injector = new AtelierInjector();

  assert.equal(injector.needsHomeStats({ config: { ui: { homeStatsCard: true } } }), true);
  assert.equal(injector.needsHomeStats({ config: { ui: {} } }), true);
  assert.equal(injector.needsHomeStats({ config: { ui: { homeStatsCard: false } } }), false);
  assert.equal(injector.needsHomeStats(null), false);

  const withoutWidget = getRuntimeBundle({ includeHomeStats: false });
  const withWidget = getRuntimeBundle({ includeHomeStats: true });
  assert.equal(withoutWidget.includeHomeStats, false);
  assert.equal(withWidget.includeHomeStats, true);
  assert.equal(getRuntimeBundle({ includeHomeStats: true }), withWidget); // SHA-256 cached reuse

  const widgetPath = path.join(REPO_ROOT, 'src', 'runtime', 'home-stats-widget.js');
  if (fs.existsSync(widgetPath)) {
    const widgetSource = fs.readFileSync(widgetPath, 'utf8');
    assert.notEqual(withWidget.version, withoutWidget.version);
    assert.equal(withWidget.bytes > withoutWidget.bytes, true);
    assert.equal(withWidget.source.includes(widgetSource), true);
    assert.equal(withoutWidget.source.includes(widgetSource), false);
    const widgetIdx = withWidget.source.indexOf(widgetSource);
    const runtimeIdx = withWidget.source.indexOf('G.__AG_ATELIER__ = {');
    assert.equal(widgetIdx >= 0, true);
    assert.equal(runtimeIdx > widgetIdx, true);
  }

  // Teardown snippet is emitted in buildRuntimeOnlySource (so toggling homeStatsCard off destroys live widget)
  const runtimeOnly = injector.buildRuntimeOnlySource(withoutWidget);
  assert.equal(runtimeOnly.includes('window.__AG_ATELIER_HOME_STATS__.destroy?.()'), true);
  assert.equal(runtimeOnly.includes('delete window.__AG_ATELIER_HOME_STATS__'), true);

  // Mock CDP removeFromPort invokes __AG_ATELIER_HOME_STATS__.destroy?.()
  const evalExprs = [];
  const wsSockets = new Set();
  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'win-1',
            type: 'page',
            title: 'Antigravity',
            url: 'app://antigravity/index.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/win-1`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.on(
      'data',
      createWsFrameDecoder((text) => {
        const msg = JSON.parse(text);
        if (msg.method === 'Runtime.evaluate') evalExprs.push(String(msg.params?.expression || ''));
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: { result: { value: true } } })));
      })
    );
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const res = await injector.removeFromPort(port);
    assert.equal(res.removedCount, 1);
    assert.equal(
      evalExprs.some(
        (e) =>
          e.includes('window.__AG_ATELIER_HOME_STATS__.destroy?.()') &&
          e.includes('delete window.__AG_ATELIER_HOME_STATS__')
      ),
      true
    );
  } finally {
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('src/analytics/usage-stats.mjs hygiene: zero HTML sinks, zero PII, zero external npm dependencies', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'analytics', 'usage-stats.mjs'), 'utf8');
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/.test(src), false);
  const currentUser = os.userInfo().username;
  assert.equal(/[A-Z]:\\Users\\/i.test(src), false);
  if (currentUser && currentUser.length >= 3) {
    assert.equal(src.toLowerCase().includes(currentUser.toLowerCase()), false);
  }
  const imports = [...src.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  for (const spec of imports) {
    assert.equal(
      spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../'),
      true,
      `Unexpected external import: ${spec}`
    );
  }
});
