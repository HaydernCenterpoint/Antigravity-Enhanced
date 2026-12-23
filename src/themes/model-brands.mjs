export const MODEL_BRANDS = Object.freeze({
  gemini: Object.freeze({
    id: 'gemini',
    label: 'Google Gemini',
    accent: '#4285F4',
    contextWindow: 1000000,
  }),
  claude: Object.freeze({
    id: 'claude',
    label: 'Anthropic Claude',
    accent: '#D97757',
    contextWindow: 200000,
  }),
  openai: Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    accent: '#10A37F',
    contextWindow: 200000,
  }),
  deepseek: Object.freeze({
    id: 'deepseek',
    label: 'DeepSeek',
    accent: '#4D6BFE',
    contextWindow: 128000,
  }),
  qwen: Object.freeze({
    id: 'qwen',
    label: 'Qwen',
    accent: '#6366F1',
    contextWindow: 256000,
  }),
  llama: Object.freeze({
    id: 'llama',
    label: 'Meta Llama',
    accent: '#0668E1',
    contextWindow: 128000,
  }),
  grok: Object.freeze({
    id: 'grok',
    label: 'xAI Grok',
    accent: '#E2E8F0',
    contextWindow: 256000,
  }),
  mistral: Object.freeze({
    id: 'mistral',
    label: 'Mistral',
    accent: '#F97316',
    contextWindow: 128000,
  }),
  generic: Object.freeze({
    id: 'generic',
    label: 'AI Model',
    accent: '#94A3B8',
    contextWindow: 200000,
  }),
});

const ROLE_PREFIX_RE = /^(?:orchestrator|agent|planner|assistant|worker)\s+/i;

const BRAND_RULES = [
  { id: 'gemini', re: /\b(?:gemini|gemma|imagen|veo|lyria)\b|\borchestrator\s*\(\s*(?:neon|carbon|helium|hydrogen|argon)\s*\)/i },
  { id: 'claude', re: /\b(?:claude|opus|sonnet|haiku|anthropic)\b/i },
  { id: 'openai', re: /\b(?:gpt|openai|chatgpt|codex|o1|o3|o4)(?:-[a-z0-9.]+)?\b/i },
  { id: 'deepseek', re: /\b(?:deepseek)\b/i },
  { id: 'qwen', re: /\b(?:qwen)\b/i },
  { id: 'llama', re: /\b(?:llama|meta)\b/i },
  { id: 'grok', re: /\b(?:grok|xai)\b/i },
  { id: 'mistral', re: /\b(?:mistral|codestral|devstral|mixtral)\b/i },
];

/**
 * Detects the model brand and default context window from a model label or trigger string.
 */
export function detectModelBrand(text) {
  const src = String(text || '').trim();
  if (!src) return { ...MODEL_BRANDS.generic };

  for (const rule of BRAND_RULES) {
    if (rule.re.test(src)) {
      const base = { ...MODEL_BRANDS[rule.id] };
      if (rule.id === 'claude' && /\b1m\b/i.test(src)) {
        base.contextWindow = 1000000;
      } else if (rule.id === 'openai' && /\b(?:gpt-5|codex)\b/i.test(src)) {
        base.contextWindow = 400000;
      }
      return base;
    }
  }

  return { ...MODEL_BRANDS.generic };
}

/**
 * Returns the character index where the model name begins after leading role prefixes
 * such as "Orchestrator Gemini 4 Neon Extra High".
 */
export function extractModelNameOffset(text) {
  const raw = String(text || '');
  const leadingSpaces = raw.length - raw.trimStart().length;
  const trimmed = raw.slice(leadingSpaces);

  const roleMatch = ROLE_PREFIX_RE.exec(trimmed);
  if (roleMatch) {
    return leadingSpaces + roleMatch[0].length;
  }

  for (const rule of BRAND_RULES) {
    const m = rule.re.exec(trimmed);
    if (m && m.index > 0) {
      return leadingSpaces + m.index;
    }
  }

  return leadingSpaces;
}

/**
 * Formats integer token counts compactly (e.g., 0 -> "0", 42300 -> "42.3K", 1000000 -> "1M").
 */
export function formatTokenCount(count) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  if (n >= 1000000) {
    const m = n / 1000000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (n >= 1000) {
    const k = n / 1000;
    return k >= 100 || Number.isInteger(k) ? `${Math.round(k)}K` : `${k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(n);
}

/**
 * Estimates token counts from prose (~3.8 chars/token) and code (~3.0 chars/token) lengths.
 */
export function estimateTokensFromText(proseChars = 0, codeChars = 0) {
  const p = Math.max(0, Number(proseChars) || 0);
  const c = Math.max(0, Number(codeChars) || 0);
  return Math.round(p / 3.8 + c / 3.0);
}
