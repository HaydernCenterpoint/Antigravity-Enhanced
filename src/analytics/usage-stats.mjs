import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { detectModelBrand } from '../themes/model-brands.mjs';

const CACHE_SCHEMA_VERSION = 1;
const DEFAULT_TTL_MS = 60_000;
const DEFAULT_HEATMAP_DAYS = 224;
const MAX_TOP_MODELS = 8;
const STREAM_CHUNK_BYTES = 64 * 1024;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/**
 * Formats a Date (or timestamp) as a local-timezone YYYY-MM-DD calendar key.
 */
export function formatLocalDateKey(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Parses a YYYY-MM-DD key into an exact UTC day ordinal (DST-safe calendar arithmetic).
 */
function parseDateKeyToDayNum(dateKey) {
  const m = DATE_KEY_RE.exec(String(dateKey || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(utcMs / MS_PER_DAY);
}

/**
 * Converts a UTC day ordinal back to a YYYY-MM-DD key.
 */
function dayNumToDateKey(dayNum) {
  const d = new Date(dayNum * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Deterministic calibrated UTF-8 token estimator (~4 chars/token for ASCII/Latin,
 * ~2 chars/token for CJK/multi-byte scripts). Zero external dependencies.
 */
export function estimateTokensFromText(text) {
  if (text === null || text === undefined) return 0;
  const str = typeof text === 'string' ? text : String(text);
  const trimmed = str.trim();
  if (!trimmed) return 0;
  const charLen = trimmed.length;
  const byteLen = Buffer.byteLength(trimmed, 'utf8');
  // ASCII: (L + L) / 8 = L / 4 (4.0 chars/tok); 3-byte CJK: (L + 3L) / 8 = L / 2 (2.0 chars/tok)
  return Math.max(1, Math.round((charLen + byteLen) / 8));
}

/**
 * Formats integer counts compactly (0 -> "0", 1500 -> "1.5K", 48200000 -> "48.2M", 4095000000 -> "4.1B").
 */
export function formatCompactNumber(value) {
  const n = Math.max(0, Math.round(Number(value) || 0));
  if (n < 1000) return String(n);

  const tiers = [
    { divisor: 1e12, suffix: 'T' },
    { divisor: 1e9, suffix: 'B' },
    { divisor: 1e6, suffix: 'M' },
    { divisor: 1e3, suffix: 'K' },
  ];

  for (let i = 0; i < tiers.length; i++) {
    const { divisor, suffix } = tiers[i];
    if (n < divisor) continue;
    const scaled = n / divisor;
    if (scaled >= 100 || Number.isInteger(scaled)) {
      const rounded = Math.round(scaled);
      if (rounded >= 1000 && i > 0) {
        return `1${tiers[i - 1].suffix}`;
      }
      return `${rounded}${suffix}`;
    }
    const fixed = scaled.toFixed(1).replace(/\.0$/, '');
    if (fixed === '1000' && i > 0) {
      return `1${tiers[i - 1].suffix}`;
    }
    return `${fixed}${suffix}`;
  }

  return String(n);
}

/**
 * Computes active day count, current consecutive streak, longest consecutive streak,
 * and first/last active dates from an iterable of YYYY-MM-DD local date keys.
 */
export function computeStreaks(activeDateKeys, options = {}) {
  const todayKey =
    typeof options.todayKey === 'string' && parseDateKeyToDayNum(options.todayKey) !== null
      ? options.todayKey
      : formatLocalDateKey(options.now instanceof Date ? options.now : new Date());
  const todayDayNum = parseDateKeyToDayNum(todayKey);

  const dayNumsSet = new Set();
  if (activeDateKeys && typeof activeDateKeys[Symbol.iterator] === 'function') {
    for (const rawKey of activeDateKeys) {
      const dayNum = parseDateKeyToDayNum(rawKey);
      if (dayNum !== null) dayNumsSet.add(dayNum);
    }
  }

  if (dayNumsSet.size === 0) {
    return {
      activeDays: 0,
      currentStreak: 0,
      longestStreak: 0,
      firstActiveDate: null,
      lastActiveDate: null,
    };
  }

  const sorted = Array.from(dayNumsSet).sort((a, b) => a - b);
  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) {
      run++;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 1;
    }
  }

  // Current streak remains alive if active today OR active yesterday (not yet broken today)
  let currentStreak = 0;
  if (todayDayNum !== null) {
    let cursor = null;
    if (dayNumsSet.has(todayDayNum)) {
      cursor = todayDayNum;
    } else if (dayNumsSet.has(todayDayNum - 1)) {
      cursor = todayDayNum - 1;
    }
    while (cursor !== null && dayNumsSet.has(cursor)) {
      currentStreak++;
      cursor--;
    }
  }

  return {
    activeDays: sorted.length,
    currentStreak,
    longestStreak,
    firstActiveDate: dayNumToDateKey(sorted[0]),
    lastActiveDate: dayNumToDateKey(sorted[sorted.length - 1]),
  };
}

/**
 * Builds a chronologically ordered daily activity heatmap ending on todayKey
 * with quartile-calibrated intensity levels (0..4).
 */
export function buildDailyHeatmap(dailyActivity, options = {}) {
  const rawDays = Number(options.days);
  const days = Number.isInteger(rawDays) && rawDays >= 1 ? Math.min(366, rawDays) : DEFAULT_HEATMAP_DAYS;
  const todayKey =
    typeof options.todayKey === 'string' && parseDateKeyToDayNum(options.todayKey) !== null
      ? options.todayKey
      : formatLocalDateKey(options.now instanceof Date ? options.now : new Date());
  const todayDayNum = parseDateKeyToDayNum(todayKey);

  const lookup = (key) => {
    if (!dailyActivity) return null;
    if (dailyActivity instanceof Map) return dailyActivity.get(key) || null;
    if (typeof dailyActivity === 'object') return dailyActivity[key] || null;
    return null;
  };

  const entries = [];
  let hasAnyTokens = false;

  for (let i = days - 1; i >= 0; i--) {
    const date = dayNumToDateKey(todayDayNum - i);
    const raw = lookup(date);
    const tokens = Math.max(0, Math.round(Number(raw?.tokens) || 0));
    const turns = Math.max(0, Math.round(Number(raw?.turns) || 0));
    const conversations = Math.max(0, Math.round(Number(raw?.conversations) || 0));
    if (tokens > 0) hasAnyTokens = true;
    entries.push({ date, tokens, turns, conversations, level: 0 });
  }

  const metricOf = (item) => (hasAnyTokens ? item.tokens : item.turns > 0 ? item.turns : item.conversations);
  const positiveVals = entries
    .map(metricOf)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (positiveVals.length === 0) {
    return entries;
  }

  const maxVal = positiveVals[positiveVals.length - 1];
  const useQuartiles = positiveVals.length >= 4;
  const q25 = useQuartiles ? positiveVals[Math.floor((positiveVals.length - 1) * 0.25)] : 0;
  const q50 = useQuartiles ? positiveVals[Math.floor((positiveVals.length - 1) * 0.5)] : 0;
  const q75 = useQuartiles ? positiveVals[Math.floor((positiveVals.length - 1) * 0.75)] : 0;
  const quartilesDistinct = useQuartiles && q25 < q75;

  for (const item of entries) {
    const isActive = item.tokens > 0 || item.turns > 0 || item.conversations > 0;
    if (!isActive) {
      item.level = 0;
      continue;
    }
    const v = metricOf(item);
    if (v <= 0) {
      item.level = 1;
      continue;
    }
    if (quartilesDistinct) {
      if (v <= q25) item.level = 1;
      else if (v <= q50) item.level = 2;
      else if (v <= q75) item.level = 3;
      else item.level = 4;
    } else {
      const ratio = v / maxVal;
      if (ratio <= 0.25) item.level = 1;
      else if (ratio <= 0.5) item.level = 2;
      else if (ratio <= 0.75) item.level = 3;
      else item.level = 4;
    }
  }

  return entries;
}

function toNonNegInt(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function extractExplicitTokenUsage(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const usage = obj.usage && typeof obj.usage === 'object'
    ? obj.usage
    : obj.token_usage && typeof obj.token_usage === 'object'
      ? obj.token_usage
      : null;

  const hasDirectField =
    obj.input_tokens !== undefined ||
    obj.output_tokens !== undefined ||
    obj.cache_read_tokens !== undefined ||
    obj.cache_creation_tokens !== undefined ||
    obj.cache_write_tokens !== undefined ||
    obj.thinking_tokens !== undefined ||
    obj.reasoning_tokens !== undefined ||
    obj.thoughts_token_count !== undefined ||
    obj.tool_tokens !== undefined ||
    obj.prompt_tokens !== undefined ||
    obj.completion_tokens !== undefined;

  const hasNestedField =
    usage !== null &&
    (usage.input_tokens !== undefined ||
      usage.output_tokens !== undefined ||
      usage.prompt_tokens !== undefined ||
      usage.completion_tokens !== undefined ||
      usage.cache_read_tokens !== undefined ||
      usage.cache_read_input_tokens !== undefined ||
      usage.total_tokens !== undefined);

  if (!hasDirectField && !hasNestedField) return null;

  const src = hasDirectField ? obj : usage;
  const input = toNonNegInt(src.input_tokens ?? src.prompt_tokens ?? usage?.input_tokens ?? usage?.prompt_tokens);
  const output = toNonNegInt(
    src.output_tokens ?? src.completion_tokens ?? usage?.output_tokens ?? usage?.completion_tokens
  );
  const cacheRead = toNonNegInt(
    src.cache_read_tokens ??
      src.cache_read_input_tokens ??
      usage?.cache_read_tokens ??
      usage?.cache_read_input_tokens
  );
  const cacheCreation = toNonNegInt(
    src.cache_creation_tokens ??
      src.cache_write_tokens ??
      src.cache_creation_input_tokens ??
      usage?.cache_creation_tokens ??
      usage?.cache_write_tokens
  );
  const thinking = toNonNegInt(
    src.thinking_tokens ??
      src.reasoning_tokens ??
      src.thoughts_token_count ??
      usage?.thinking_tokens ??
      usage?.reasoning_tokens ??
      usage?.thoughts_token_count
  );
  const tool = toNonNegInt(src.tool_tokens ?? usage?.tool_tokens);

  let total = input + output + cacheRead + cacheCreation + thinking + tool;
  if (total === 0 && usage && toNonNegInt(usage.total_tokens) > 0) {
    total = toNonNegInt(usage.total_tokens);
    return { input: total, output: 0, cacheRead: 0, cacheCreation: 0, thinking: 0, tool: 0, total };
  }

  return { input, output, cacheRead, cacheCreation, thinking, tool, total };
}

function estimateAssistantPayloadTokens(obj) {
  let out = 0;
  if (typeof obj.content === 'string' && obj.content) {
    out += estimateTokensFromText(obj.content);
  }
  if (typeof obj.thinking === 'string' && obj.thinking) {
    out += estimateTokensFromText(obj.thinking);
  }
  if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
    try {
      out += estimateTokensFromText(JSON.stringify(obj.tool_calls));
    } catch {
      out += obj.tool_calls.length * 16;
    }
  }
  return out;
}

function isIgnorableFilterStub(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.thinking || (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0)) return false;
  if (obj.error) return true;
  const content = typeof obj.content === 'string' ? obj.content : '';
  return /^this request was blocked\b/i.test(content.trim());
}

/**
 * Streams a UTF-8 file line-by-line synchronously using a fixed 64 KiB buffer
 * so arbitrarily large transcripts never spike heap memory.
 */
function forEachLineSync(filePath, onLine) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
  const decoder = new StringDecoder('utf8');
  let carry = '';
  try {
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, STREAM_CHUNK_BYTES, null);
      if (bytesRead <= 0) break;
      const chunk = carry + decoder.write(buf.subarray(0, bytesRead));
      let start = 0;
      let nl = chunk.indexOf('\n');
      while (nl !== -1) {
        onLine(chunk.slice(start, nl));
        start = nl + 1;
        nl = chunk.indexOf('\n', start);
      }
      carry = chunk.slice(start);
    }
    const tail = carry + decoder.end();
    if (tail) onLine(tail);
  } finally {
    fs.closeSync(fd);
  }
}

function shouldFastSkipLine(line) {
  if (!line || line.length < 2) return true;
  const trimmedStart = line[0] === '{' ? line : line.trimStart();
  if (!trimmedStart || trimmedStart[0] !== '{') return true;
  // Fast-skip bulky non-billing Antigravity log records (tool outputs, system prompts, checkpoints)
  // unless they unexpectedly carry token usage fields.
  if (
    trimmedStart.includes('"type":"GENERIC"') ||
    trimmedStart.includes('"type": "GENERIC"') ||
    trimmedStart.includes('"type":"EPHEMERAL_MESSAGE"') ||
    trimmedStart.includes('"type": "EPHEMERAL_MESSAGE"') ||
    trimmedStart.includes('"type":"SYSTEM_MESSAGE"') ||
    trimmedStart.includes('"type": "SYSTEM_MESSAGE"') ||
    trimmedStart.includes('"type":"CHECKPOINT"') ||
    trimmedStart.includes('"type": "CHECKPOINT"') ||
    trimmedStart.includes('"type":"ERROR_MESSAGE"') ||
    trimmedStart.includes('"type": "ERROR_MESSAGE"')
  ) {
    if (
      !trimmedStart.includes('_tokens') &&
      !trimmedStart.includes('token_count') &&
      !trimmedStart.includes('"usage"') &&
      !trimmedStart.includes('"token_usage"')
    ) {
      return true;
    }
  }
  return false;
}

function makeEmptyDayBucket() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreation: 0,
    thinking: 0,
    tool: 0,
    turns: 0,
  };
}

function makeEmptyModelBucket() {
  return {
    turns: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreation: 0,
    thinking: 0,
    tool: 0,
  };
}

function parseTimestampToDayKey(rawTs, fallbackMtimeMs) {
  if (typeof rawTs === 'string' && rawTs) {
    const ms = Date.parse(rawTs);
    if (Number.isFinite(ms)) return formatLocalDateKey(ms);
  } else if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
    return formatLocalDateKey(ms);
  }
  if (Number.isFinite(fallbackMtimeMs) && fallbackMtimeMs > 0) {
    return formatLocalDateKey(fallbackMtimeMs);
  }
  return '';
}

/**
 * Parses a single Antigravity transcript.jsonl file read-only into an anonymous summary
 * (daily buckets, model buckets, exact vs estimated turn counts). Never stores PII or text.
 */
function parseTranscriptFile(filePath, stat) {
  const days = Object.create(null);
  const models = Object.create(null);
  const seenPlannerSteps = new Set();
  const fallbackUserInputs = [];
  const fallbackAssistantTurns = [];

  let hasUserInput = false;
  let exactTurns = 0;
  let estimatedTurns = 0;

  const ensureDay = (dayKey) => {
    if (!dayKey) return null;
    if (!days[dayKey]) days[dayKey] = makeEmptyDayBucket();
    return days[dayKey];
  };

  const addModelUsage = (modelName, usage) => {
    const clean = typeof modelName === 'string' ? modelName.trim().slice(0, 120) : '';
    if (!clean) return;
    if (!models[clean]) models[clean] = makeEmptyModelBucket();
    const m = models[clean];
    m.turns += 1;
    m.input += usage.input;
    m.output += usage.output;
    m.cacheRead += usage.cacheRead;
    m.cacheCreation += usage.cacheCreation;
    m.thinking += usage.thinking;
    m.tool += usage.tool;
  };

  forEachLineSync(filePath, (rawLine) => {
    if (shouldFastSkipLine(rawLine)) return;
    let obj;
    try {
      obj = JSON.parse(rawLine);
    } catch {
      return;
    }
    if (!obj || typeof obj !== 'object') return;

    const type = typeof obj.type === 'string' ? obj.type : '';
    const role = typeof obj.role === 'string' ? obj.role.toLowerCase() : '';
    const tsRaw = obj.created_at ?? obj.timestamp ?? obj.createdAt;
    const dayKey = parseTimestampToDayKey(tsRaw, stat.mtimeMs);

    if (type === 'USER_INPUT' || role === 'user') {
      hasUserInput = true;
      ensureDay(dayKey);
      const text = typeof obj.content === 'string' ? obj.content : '';
      const est = estimateTokensFromText(text);
      if (est > 0) {
        fallbackUserInputs.push({ dayKey, tokens: est });
      }
      return;
    }

    const explicit = extractExplicitTokenUsage(obj);
    const isModelTurn = type === 'PLANNER_RESPONSE' || role === 'assistant' || role === 'model';

    if (!isModelTurn && !explicit) return;

    // Deduplicate repeated step_index within the same transcript file if present
    if (isModelTurn && Number.isInteger(obj.step_index)) {
      if (seenPlannerSteps.has(obj.step_index)) return;
      seenPlannerSteps.add(obj.step_index);
    }

    if (explicit) {
      const bucket = ensureDay(dayKey);
      if (bucket) {
        bucket.input += explicit.input;
        bucket.output += explicit.output;
        bucket.cacheRead += explicit.cacheRead;
        bucket.cacheCreation += explicit.cacheCreation;
        bucket.thinking += explicit.thinking;
        bucket.tool += explicit.tool;
        bucket.turns += 1;
      }
      addModelUsage(obj.model, explicit);
      exactTurns += 1;
      return;
    }

    // Model response without explicit token counters
    if (isModelTurn) {
      if (isIgnorableFilterStub(obj)) {
        // Count the active day without fabricating tokens or degrading exact tokenSource
        ensureDay(dayKey);
        return;
      }
      const estOut = estimateAssistantPayloadTokens(obj);
      fallbackAssistantTurns.push({
        dayKey,
        output: estOut,
        model: typeof obj.model === 'string' ? obj.model : '',
        hasSubstantivePayload: Boolean(obj.thinking || (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0)),
      });
    }
  });

  // Apply deterministic text estimation when a transcript has assistant/model turns
  // lacking explicit token counters (never fabricate tokens for aborted prompts with no reply).
  if (exactTurns === 0 && fallbackAssistantTurns.length > 0) {
    for (const u of fallbackUserInputs) {
      const bucket = ensureDay(u.dayKey);
      if (bucket) bucket.input += u.tokens;
    }
    for (const a of fallbackAssistantTurns) {
      const bucket = ensureDay(a.dayKey);
      if (bucket) {
        bucket.output += a.output;
        bucket.turns += 1;
      }
      addModelUsage(a.model, {
        input: 0,
        output: a.output,
        cacheRead: 0,
        cacheCreation: 0,
        thinking: 0,
        tool: 0,
      });
      estimatedTurns += 1;
    }
  } else if (exactTurns > 0 && fallbackAssistantTurns.length > 0) {
    for (const a of fallbackAssistantTurns) {
      if (!a.hasSubstantivePayload && a.output === 0) continue;
      if (a.hasSubstantivePayload) {
        const bucket = ensureDay(a.dayKey);
        if (bucket) {
          bucket.output += a.output;
          bucket.turns += 1;
        }
        addModelUsage(a.model, {
          input: 0,
          output: a.output,
          cacheRead: 0,
          cacheCreation: 0,
          thinking: 0,
          tool: 0,
        });
        estimatedTurns += 1;
      }
    }
  }

  return {
    mtimeMs: Math.trunc(stat.mtimeMs),
    size: stat.size,
    hasUserInput,
    exactTurns,
    estimatedTurns,
    days,
    models,
  };
}

function hashFileKey(name) {
  return crypto.createHash('sha256').update(String(name || '')).digest('hex').slice(0, 16);
}

function bucketTotalTokens(b) {
  if (!b) return 0;
  return (
    (Number(b.input) || 0) +
    (Number(b.output) || 0) +
    (Number(b.cacheRead) || 0) +
    (Number(b.cacheCreation) || 0) +
    (Number(b.thinking) || 0) +
    (Number(b.tool) || 0)
  );
}

/**
 * Read-only local Antigravity Activity + Active Days + Total Token Usage collector
 * with mtime/size incremental disk caching and sub-5ms warm reads.
 */
export class UsageStatsCollector {
  constructor(options = {}) {
    this.brainDir = options.brainDir
      ? path.resolve(options.brainDir)
      : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
    this.cachePath = options.cachePath
      ? path.resolve(options.cachePath)
      : options.dataDir
        ? path.join(path.resolve(options.dataDir), 'usage-stats-cache.json')
        : '';
    const rawTtl = Number(options.ttlMs);
    this.ttlMs = Number.isFinite(rawTtl) && rawTtl >= 0 ? rawTtl : DEFAULT_TTL_MS;
    const rawDays = Number(options.heatmapDays);
    this.heatmapDays = Number.isInteger(rawDays) && rawDays >= 1 ? Math.min(366, rawDays) : DEFAULT_HEATMAP_DAYS;
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => new Date();

    this._fileCache = null; // { version, timezoneOffsetMin, files: { [hash]: summary } }
    this._snapshot = null;
    this._snapshotTs = 0;
    this._snapshotTodayKey = '';
    this._bgRefreshScheduled = false;
    this._bgImmediate = null;
    this._periodicTimer = null;
  }

  _now() {
    const d = this.nowFn();
    return d instanceof Date ? d : new Date(d);
  }

  _loadDiskCache(tzOffsetMin) {
    if (this._fileCache && this._fileCache.timezoneOffsetMin === tzOffsetMin) {
      return this._fileCache;
    }
    const empty = { version: CACHE_SCHEMA_VERSION, timezoneOffsetMin: tzOffsetMin, files: Object.create(null) };
    if (!this.cachePath) {
      this._fileCache = empty;
      return this._fileCache;
    }
    try {
      if (!fs.existsSync(this.cachePath)) {
        this._fileCache = empty;
        return this._fileCache;
      }
      const raw = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
      if (
        raw &&
        typeof raw === 'object' &&
        raw.version === CACHE_SCHEMA_VERSION &&
        raw.timezoneOffsetMin === tzOffsetMin &&
        raw.files &&
        typeof raw.files === 'object' &&
        !Array.isArray(raw.files)
      ) {
        const files = Object.create(null);
        for (const [k, v] of Object.entries(raw.files)) {
          if (v && typeof v === 'object' && typeof v.size === 'number' && typeof v.mtimeMs === 'number') {
            files[k] = v;
          }
        }
        this._fileCache = { version: CACHE_SCHEMA_VERSION, timezoneOffsetMin: tzOffsetMin, files };
        return this._fileCache;
      }
    } catch {
      // Corrupt or unreadable cache file: cleanly rebuild
    }
    this._fileCache = empty;
    return this._fileCache;
  }

  _saveDiskCache(cacheObj) {
    if (!this.cachePath) return;
    try {
      const dir = path.dirname(this.cachePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.cachePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(cacheObj), 'utf8');
      try {
        fs.renameSync(tmpPath, this.cachePath);
      } catch {
        // Fallback on Windows if target is transiently locked by another reader
        fs.writeFileSync(this.cachePath, JSON.stringify(cacheObj), 'utf8');
        try {
          fs.rmSync(tmpPath, { force: true });
        } catch {
          // Non-fatal
        }
      }
    } catch {
      // Non-fatal disk cache write failure
    }
  }

  _scanAndBuild({ forceReparse = false } = {}) {
    const nowDate = this._now();
    const nowMs = nowDate.getTime();
    const todayKey = formatLocalDateKey(nowDate);
    const todayDayNum = parseDateKeyToDayNum(todayKey);
    const tzOffsetMin = nowDate.getTimezoneOffset();

    const cache = this._loadDiskCache(tzOffsetMin);
    const prevFiles = forceReparse ? Object.create(null) : cache.files;
    const nextFiles = Object.create(null);

    let available = false;
    let filesScanned = 0;
    let filesParsed = 0;
    let cacheDirty = forceReparse;

    try {
      if (this.brainDir && fs.existsSync(this.brainDir)) {
        const statDir = fs.statSync(this.brainDir);
        if (statDir.isDirectory()) {
          available = true;
          const entries = fs.readdirSync(this.brainDir, { withFileTypes: true });
          for (const ent of entries) {
            if (!ent.isDirectory()) continue;
            const transcriptPath = path.join(
              this.brainDir,
              ent.name,
              '.system_generated',
              'logs',
              'transcript.jsonl'
            );
            let st;
            try {
              st = fs.statSync(transcriptPath);
            } catch {
              continue;
            }
            if (!st.isFile()) continue;

            filesScanned++;
            const key = hashFileKey(ent.name);
            const mtimeTrunc = Math.trunc(st.mtimeMs);
            const cachedEntry = prevFiles[key];

            if (cachedEntry && cachedEntry.size === st.size && cachedEntry.mtimeMs === mtimeTrunc) {
              nextFiles[key] = cachedEntry;
              continue;
            }

            try {
              nextFiles[key] = parseTranscriptFile(transcriptPath, st);
              filesParsed++;
              cacheDirty = true;
            } catch {
              // Skip unreadable/corrupted file cleanly without throwing
            }
          }
        }
      }
    } catch {
      // Missing or unreadable brainDir: degrade gracefully
    }

    const prevKeyCount = Object.keys(prevFiles).length;
    const nextKeyCount = Object.keys(nextFiles).length;
    if (prevKeyCount !== nextKeyCount) {
      cacheDirty = true;
    }

    const updatedCache = {
      version: CACHE_SCHEMA_VERSION,
      timezoneOffsetMin: tzOffsetMin,
      files: nextFiles,
    };
    this._fileCache = updatedCache;
    if (cacheDirty) {
      this._saveDiskCache(updatedCache);
    }

    // Aggregate across all per-file summaries
    const dailyAgg = new Map(); // dateKey -> { tokens, input, output, cacheRead, cacheCreation, thinking, tool, turns, conversations }
    const modelAgg = new Map(); // modelName -> { turns, tokens, input, output, cacheRead }

    let totalConversations = 0;
    let userConversations = 0;
    let totalTurns = 0;
    let totalExactTurns = 0;
    let totalEstimatedTurns = 0;

    let totalInput = 0;
    let totalOutput = 0;
    let totalCacheRead = 0;
    let totalCacheCreation = 0;
    let totalThinking = 0;
    let totalTool = 0;

    let last7dConvs = 0;
    let last30dConvs = 0;
    const cutoff7dDayNum = todayDayNum - 6;
    const cutoff30dDayNum = todayDayNum - 29;

    for (const summary of Object.values(nextFiles)) {
      const dayEntries = summary.days && typeof summary.days === 'object' ? Object.entries(summary.days) : [];
      if (dayEntries.length === 0) continue;

      totalConversations++;
      if (summary.hasUserInput) userConversations++;
      totalExactTurns += toNonNegInt(summary.exactTurns);
      totalEstimatedTurns += toNonNegInt(summary.estimatedTurns);

      let activeIn7d = false;
      let activeIn30d = false;

      for (const [dayKey, b] of dayEntries) {
        const dayNum = parseDateKeyToDayNum(dayKey);
        if (dayNum === null) continue;

        const inp = toNonNegInt(b.input);
        const out = toNonNegInt(b.output);
        const cr = toNonNegInt(b.cacheRead);
        const cc = toNonNegInt(b.cacheCreation);
        const th = toNonNegInt(b.thinking);
        const tl = toNonNegInt(b.tool);
        const turns = toNonNegInt(b.turns);
        const tok = inp + out + cr + cc + th + tl;

        totalInput += inp;
        totalOutput += out;
        totalCacheRead += cr;
        totalCacheCreation += cc;
        totalThinking += th;
        totalTool += tl;
        totalTurns += turns;

        let dBucket = dailyAgg.get(dayKey);
        if (!dBucket) {
          dBucket = {
            tokens: 0,
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheCreation: 0,
            thinking: 0,
            tool: 0,
            turns: 0,
            conversations: 0,
          };
          dailyAgg.set(dayKey, dBucket);
        }
        dBucket.tokens += tok;
        dBucket.input += inp;
        dBucket.output += out;
        dBucket.cacheRead += cr;
        dBucket.cacheCreation += cc;
        dBucket.thinking += th;
        dBucket.tool += tl;
        dBucket.turns += turns;
        dBucket.conversations += 1;

        if (dayNum >= cutoff7dDayNum && dayNum <= todayDayNum) activeIn7d = true;
        if (dayNum >= cutoff30dDayNum && dayNum <= todayDayNum) activeIn30d = true;
      }

      if (activeIn7d) last7dConvs++;
      if (activeIn30d) last30dConvs++;

      if (summary.models && typeof summary.models === 'object') {
        for (const [modelName, mb] of Object.entries(summary.models)) {
          const turns = toNonNegInt(mb.turns);
          const inp = toNonNegInt(mb.input);
          const out = toNonNegInt(mb.output);
          const cr = toNonNegInt(mb.cacheRead);
          const tok = bucketTotalTokens(mb);
          let agg = modelAgg.get(modelName);
          if (!agg) {
            agg = { turns: 0, tokens: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
            modelAgg.set(modelName, agg);
          }
          agg.turns += turns;
          agg.tokens += tok;
          agg.inputTokens += inp;
          agg.outputTokens += out;
          agg.cacheReadTokens += cr;
        }
      }
    }

    const totalTokens =
      totalInput + totalOutput + totalCacheRead + totalCacheCreation + totalThinking + totalTool;
    const promptDenom = totalInput + totalCacheRead + totalCacheCreation;
    const cacheHitRate = promptDenom > 0 ? Math.round((totalCacheRead / promptDenom) * 1000) / 10 : 0;

    let tokenSource = 'exact';
    if (totalExactTurns > 0 && totalEstimatedTurns > 0) {
      tokenSource = 'hybrid';
    } else if (totalExactTurns === 0 && totalEstimatedTurns > 0) {
      tokenSource = 'estimated';
    }

    // Window aggregates (today, 7d, 30d)
    const todayRaw = dailyAgg.get(todayKey);
    const todayStats = {
      date: todayKey,
      tokens: todayRaw ? todayRaw.tokens : 0,
      inputTokens: todayRaw ? todayRaw.input : 0,
      outputTokens: todayRaw ? todayRaw.output : 0,
      cacheReadTokens: todayRaw ? todayRaw.cacheRead : 0,
      turns: todayRaw ? todayRaw.turns : 0,
      conversations: todayRaw ? todayRaw.conversations : 0,
    };

    let last7dTokens = 0;
    let last7dTurns = 0;
    let last7dActiveDays = 0;
    let last30dTokens = 0;
    let last30dTurns = 0;
    let last30dActiveDays = 0;

    for (const [dayKey, d] of dailyAgg.entries()) {
      const dayNum = parseDateKeyToDayNum(dayKey);
      if (dayNum === null || dayNum > todayDayNum) continue;
      if (dayNum >= cutoff7dDayNum) {
        last7dTokens += d.tokens;
        last7dTurns += d.turns;
        last7dActiveDays++;
      }
      if (dayNum >= cutoff30dDayNum) {
        last30dTokens += d.tokens;
        last30dTurns += d.turns;
        last30dActiveDays++;
      }
    }

    const streaks = computeStreaks(dailyAgg.keys(), { todayKey });
    const heatmap = buildDailyHeatmap(dailyAgg, { days: this.heatmapDays, todayKey });

    // Top models sorted by tokens desc, then turns desc, then model name asc
    let totalModelTokens = 0;
    let totalModelTurns = 0;
    for (const agg of modelAgg.values()) {
      totalModelTokens += agg.tokens;
      totalModelTurns += agg.turns;
    }

    const topModels = Array.from(modelAgg.entries())
      .map(([model, agg]) => ({
        model,
        brand: detectModelBrand(model).id,
        turns: agg.turns,
        tokens: agg.tokens,
        inputTokens: agg.inputTokens,
        outputTokens: agg.outputTokens,
        cacheReadTokens: agg.cacheReadTokens,
        sharePct:
          totalModelTokens > 0
            ? Math.round((agg.tokens / totalModelTokens) * 1000) / 10
            : totalModelTurns > 0
              ? Math.round((agg.turns / totalModelTurns) * 1000) / 10
              : 0,
      }))
      .sort((a, b) => b.tokens - a.tokens || b.turns - a.turns || a.model.localeCompare(b.model))
      .slice(0, MAX_TOP_MODELS);

    const snapshot = {
      version: CACHE_SCHEMA_VERSION,
      source: 'local-transcripts',
      tokenSource,
      available,
      activeDays: streaks.activeDays,
      currentStreak: streaks.currentStreak,
      longestStreak: streaks.longestStreak,
      firstActiveDate: streaks.firstActiveDate,
      lastActiveDate: streaks.lastActiveDate,
      totalConversations,
      userConversations,
      totalTurns,
      tokens: {
        total: totalTokens,
        input: totalInput,
        output: totalOutput,
        cacheRead: totalCacheRead,
        cacheCreation: totalCacheCreation,
        thinking: totalThinking,
        tool: totalTool,
        cacheHitRate,
        today: todayStats.tokens,
        last7d: last7dTokens,
        last30d: last30dTokens,
        formatted: {
          total: formatCompactNumber(totalTokens),
          input: formatCompactNumber(totalInput),
          output: formatCompactNumber(totalOutput),
          cacheRead: formatCompactNumber(totalCacheRead),
          today: formatCompactNumber(todayStats.tokens),
          last7d: formatCompactNumber(last7dTokens),
          last30d: formatCompactNumber(last30dTokens),
        },
      },
      today: todayStats,
      last7d: {
        days: 7,
        activeDays: last7dActiveDays,
        tokens: last7dTokens,
        turns: last7dTurns,
        conversations: last7dConvs,
      },
      last30d: {
        days: 30,
        activeDays: last30dActiveDays,
        tokens: last30dTokens,
        turns: last30dTurns,
        conversations: last30dConvs,
      },
      topModels,
      heatmap,
      heatmapDays: this.heatmapDays,
      cache: {
        filesScanned,
        filesParsed,
        cached: false,
      },
      updatedAt: nowDate.toISOString(),
    };

    this._snapshot = snapshot;
    this._snapshotTs = nowMs;
    this._snapshotTodayKey = todayKey;
    return snapshot;
  }

  /**
   * Schedules a non-blocking incremental refresh on the next event-loop turn.
   */
  scheduleBackgroundRefresh() {
    if (this._bgRefreshScheduled) return;
    this._bgRefreshScheduled = true;
    this._bgImmediate = setImmediate(() => {
      this._bgImmediate = null;
      this._bgRefreshScheduled = false;
      try {
        this._scanAndBuild({ forceReparse: false });
      } catch {
        // Non-fatal background refresh error
      }
    });
    this._bgImmediate.unref?.();
  }

  /**
   * Starts optional periodic background refreshes (unref'd timer so Node exits cleanly).
   */
  startPeriodicRefresh(intervalMs = null) {
    const ms = Number.isFinite(Number(intervalMs)) && Number(intervalMs) >= 5000 ? Number(intervalMs) : Math.max(5000, this.ttlMs);
    this.stop();
    this._periodicTimer = setInterval(() => {
      this.scheduleBackgroundRefresh();
    }, ms);
    this._periodicTimer.unref?.();
  }

  /**
   * Stops any scheduled background/periodic timers cleanly.
   */
  stop() {
    if (this._bgImmediate) {
      clearImmediate(this._bgImmediate);
      this._bgImmediate = null;
      this._bgRefreshScheduled = false;
    }
    if (this._periodicTimer) {
      clearInterval(this._periodicTimer);
      this._periodicTimer = null;
    }
  }

  /**
   * Returns local Antigravity usage statistics.
   * - Within TTL: answers from RAM snapshot in <1ms.
   * - Stale (past TTL) without `refresh: true`: returns stale snapshot immediately and triggers non-blocking refresh.
   * - Cold start or `refresh: true`: performs incremental mtime/size scan synchronously and updates disk cache.
   */
  getStats({ refresh = false, forceReparse = false } = {}) {
    const nowDate = this._now();
    const nowMs = nowDate.getTime();
    const todayKey = formatLocalDateKey(nowDate);

    if (refresh || forceReparse || !this._snapshot) {
      return this._scanAndBuild({ forceReparse: Boolean(forceReparse) });
    }

    const sameDay = this._snapshotTodayKey === todayKey;
    const isFresh = sameDay && nowMs - this._snapshotTs < this.ttlMs;
    if (!isFresh) {
      if (!sameDay) {
        // Day rolled over midnight: recompute synchronously so today/heatmap/streak stay accurate
        return this._scanAndBuild({ forceReparse: false });
      }
      this.scheduleBackgroundRefresh();
    }

    return {
      ...this._snapshot,
      cache: {
        ...this._snapshot.cache,
        filesParsed: 0,
        cached: true,
      },
    };
  }
}
