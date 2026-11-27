const WORKSHOP_ID_RE = /^\d{1,15}$/;
const STEAM_API_URL = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/';

/**
 * Extracts a numeric Steam Workshop ID from a URL, steam:// URI, or raw numeric string.
 */
export function parseWorkshopInput(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (WORKSHOP_ID_RE.test(trimmed)) {
    return trimmed;
  }

  // steam://url/CommunityFilePage/123456789
  const steamProtoMatch = /^steam:\/\/url\/CommunityFilePage\/(\d{1,15})/i.exec(trimmed);
  if (steamProtoMatch) {
    return steamProtoMatch[1];
  }

  try {
    const parsed = new URL(trimmed);
    const idParam = parsed.searchParams.get('id');
    if (idParam && WORKSHOP_ID_RE.test(idParam)) {
      return idParam;
    }
  } catch {
    // Fallback regex for partial URL strings
    const idMatch = /[?&]id=(\d{1,15})(?:&|$|#)/.exec(trimmed);
    if (idMatch) return idMatch[1];
  }

  return null;
}

/**
 * Queries Steam's public GetPublishedFileDetails API for a validated Workshop item ID.
 */
export async function fetchWorkshopMetadata(workshopId, options = {}) {
  if (!WORKSHOP_ID_RE.test(String(workshopId || ''))) {
    throw new Error('Invalid Steam Workshop ID');
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch implementation unavailable');
  }

  const body = new URLSearchParams({
    itemcount: '1',
    'publishedfileids[0]': String(workshopId),
  });

  const res = await fetchImpl(STEAM_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`Steam API returned HTTP ${res.status}`);
  }

  const json = await res.json();
  const detail = json?.response?.publishedfiledetails?.[0];
  if (!detail || detail.result !== 1) {
    throw new Error('Workshop item not found or private');
  }

  const appId = String(detail.consumer_app_id || '');
  const tags = Array.isArray(detail.tags)
    ? detail.tags.map((t) => t?.tag).filter((t) => typeof t === 'string').slice(0, 10)
    : [];

  return {
    workshopId: String(workshopId),
    appId,
    isWallpaperEngine: !appId || appId === '431960',
    title: typeof detail.title === 'string' && detail.title.trim() ? detail.title.trim() : `Workshop ${workshopId}`,
    description: typeof detail.description === 'string' ? detail.description.trim().slice(0, 400) : '',
    previewUrl: typeof detail.preview_url === 'string' ? detail.preview_url : '',
    fileSize: Number(detail.file_size || 0),
    tags,
    steamUrl: `https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`,
    steamUri: `steam://url/CommunityFilePage/${workshopId}`,
  };
}
