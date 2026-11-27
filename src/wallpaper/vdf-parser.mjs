/**
 * Zero-dependency Valve KeyValues (VDF) text parser for Steam libraryfolders.vdf.
 */

function tokenizeVdf(text) {
  const tokens = [];
  const src = String(text || '');
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // Skip whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Skip // comments
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }

    if (ch === '{' || ch === '}') {
      tokens.push({ type: ch, value: ch });
      i++;
      continue;
    }

    if (ch === '"') {
      i++;
      let out = '';
      while (i < src.length) {
        const c = src[i];
        if (c === '\\' && i + 1 < src.length) {
          const next = src[i + 1];
          if (next === 'n') out += '\n';
          else if (next === 't') out += '\t';
          else out += next;
          i += 2;
          continue;
        }
        if (c === '"') {
          i++;
          break;
        }
        out += c;
        i++;
      }
      tokens.push({ type: 'string', value: out });
      continue;
    }

    // Unquoted token
    let raw = '';
    while (i < src.length && !/[\s{}"]/.test(src[i])) {
      raw += src[i];
      i++;
    }
    if (raw) {
      tokens.push({ type: 'string', value: raw });
    }
  }

  return tokens;
}

export function parseVdf(text) {
  const tokens = tokenizeVdf(text);
  let pos = 0;

  function parseObject() {
    const obj = {};
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.type === '}') {
        pos++;
        return obj;
      }
      if (tok.type !== 'string') {
        pos++;
        continue;
      }
      const key = tok.value;
      pos++;
      const next = tokens[pos];
      if (!next) break;

      if (next.type === '{') {
        pos++;
        obj[key] = parseObject();
      } else if (next.type === 'string') {
        obj[key] = next.value;
        pos++;
      } else {
        pos++;
      }
    }
    return obj;
  }

  return parseObject();
}

/**
 * Extracts Steam library root paths from libraryfolders.vdf content.
 */
export function extractSteamLibraryPaths(vdfText) {
  const parsed = parseVdf(vdfText);
  const root = parsed.libraryfolders || parsed.LibraryFolders || parsed;
  if (!root || typeof root !== 'object') return [];

  const paths = new Set();
  for (const [key, val] of Object.entries(root)) {
    if (!/^\d+$/.test(key)) continue;
    if (typeof val === 'string' && val.trim()) {
      paths.add(val.trim());
    } else if (val && typeof val === 'object' && typeof val.path === 'string' && val.path.trim()) {
      paths.add(val.path.trim());
    }
  }

  return [...paths];
}
