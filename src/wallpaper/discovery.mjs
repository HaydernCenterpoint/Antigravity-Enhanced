import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractSteamLibraryPaths } from './vdf-parser.mjs';

export const WALLPAPER_ENGINE_APP_ID = '431960';

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

/**
 * Verifies that targetPath resolves inside parentDir (anti-path-traversal).
 */
export function isPathInside(parentDir, targetPath) {
  const parentResolved = path.resolve(parentDir);
  const childResolved = path.resolve(targetPath);
  const rel = path.relative(parentResolved, childResolved);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function addUniqueExistingDir(set, candidate) {
  if (!candidate || typeof candidate !== 'string') return;
  const resolved = path.resolve(candidate);
  try {
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      set.add(resolved);
    }
  } catch {
    // Ignore inaccessible paths
  }
}

function getDefaultSteamCandidates(platform = process.platform, env = process.env) {
  const list = [];
  if (env.STEAM_PATH) list.push(env.STEAM_PATH);

  if (platform === 'win32') {
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = env.ProgramFiles || 'C:\\Program Files';
    list.push(path.join(pf86, 'Steam'), path.join(pf, 'Steam'), 'D:\\Steam', 'E:\\Steam', 'D:\\SteamLibrary', 'E:\\SteamLibrary');
  } else if (platform === 'darwin') {
    const home = os.homedir();
    list.push(path.join(home, 'Library', 'Application Support', 'Steam'));
  } else {
    const home = os.homedir();
    list.push(
      path.join(home, '.local', 'share', 'Steam'),
      path.join(home, '.steam', 'steam'),
      path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam')
    );
  }
  return list;
}

/**
 * Discovers Steam library roots from OS defaults, libraryfolders.vdf, and user customPaths.
 */
export function discoverSteamRoots(options = {}) {
  const {
    autoDiscover = true,
    customPaths = [],
    defaultRoots = null,
    platform = process.platform,
    env = process.env,
  } = options;

  const discovered = new Set();
  const candidates = [];

  if (autoDiscover) {
    candidates.push(...(Array.isArray(defaultRoots) ? defaultRoots : getDefaultSteamCandidates(platform, env)));
  }

  for (const c of candidates) {
    addUniqueExistingDir(discovered, c);
  }

  // Parse libraryfolders.vdf inside any discovered Steam root to find secondary drives.
  for (const root of [...discovered]) {
    const vdfCandidates = [
      path.join(root, 'steamapps', 'libraryfolders.vdf'),
      path.join(root, 'config', 'libraryfolders.vdf'),
    ];
    for (const vdfPath of vdfCandidates) {
      try {
        if (!fs.existsSync(vdfPath)) continue;
        const vdfText = fs.readFileSync(vdfPath, 'utf8');
        const extraRoots = extractSteamLibraryPaths(vdfText);
        for (const extra of extraRoots) {
          addUniqueExistingDir(discovered, extra);
        }
      } catch {
        // Ignore malformed or unreadable VDF
      }
    }
  }

  const extraCustomDirs = [];
  for (const raw of customPaths) {
    if (!raw || typeof raw !== 'string') continue;
    const resolved = path.resolve(raw);
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        // Check if user passed a Steam root vs direct projects/workshop directory
        if (fs.existsSync(path.join(resolved, 'steamapps'))) {
          discovered.add(resolved);
        } else {
          extraCustomDirs.push(resolved);
        }
      }
    } catch {
      // Ignore
    }
  }

  return {
    steamRoots: [...discovered],
    extraCustomDirs,
  };
}

/**
 * Reads Wallpaper Engine's config.json (read-only) to find currently active desktop wallpaper IDs/paths.
 */
export function readActiveDesktopWallpaper(weInstallDir) {
  const activeIds = new Set();
  const activePaths = new Set();
  const cfgPath = path.join(weInstallDir, 'config.json');

  try {
    if (!fs.existsSync(cfgPath)) return { activeIds, activePaths };
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const textDump = JSON.stringify(parsed);

    // Match workshop IDs inside paths like .../431960/123456789/project.json
    const idMatches = textDump.matchAll(/431960[\\/]+(\d{5,15})/g);
    for (const match of idMatches) {
      activeIds.add(match[1]);
    }

    // Also inspect general.user.selectedwallpapers / monitors recursively
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      for (const [k, v] of Object.entries(node)) {
        if (k === 'file' && typeof v === 'string' && v.trim()) {
          activePaths.add(path.normalize(v.trim()).toLowerCase());
        } else if (v && typeof v === 'object') {
          walk(v);
        }
      }
    };
    walk(parsed);
  } catch {
    // Non-fatal: config.json format can vary across WE versions
  }

  return { activeIds, activePaths };
}

function classifyProjectType(project, folderDir, safeFileAbs, safePreviewAbs) {
  const declared = String(project.type || '').trim().toLowerCase();
  const fileExt = safeFileAbs ? path.extname(safeFileAbs).toLowerCase() : '';
  const previewExt = safePreviewAbs ? path.extname(safePreviewAbs).toLowerCase() : '';

  if (declared === 'video' || VIDEO_EXTS.has(fileExt)) {
    return 'video';
  }
  if (declared === 'web' || fileExt === '.html' || fileExt === '.htm') {
    if (safeFileAbs && fs.existsSync(safeFileAbs)) return 'web';
  }
  if (declared === 'scene' || fileExt === '.json' || fileExt === '.pkg') {
    return 'scene';
  }
  if (IMAGE_EXTS.has(fileExt)) {
    return 'image';
  }
  if (IMAGE_EXTS.has(previewExt)) {
    return 'scene';
  }
  // Fallback: check if index.html exists
  if (fs.existsSync(path.join(folderDir, 'index.html'))) {
    return 'web';
  }
  return 'other';
}

function resolveSafeChild(folderDir, relName) {
  if (!relName || typeof relName !== 'string') return '';
  const cleaned = relName.trim().replace(/^[/\\]+/, '');
  if (!cleaned) return '';
  const candidate = path.resolve(folderDir, cleaned);
  if (!isPathInside(folderDir, candidate)) return '';
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  } catch {
    return '';
  }
  return '';
}

function findFallbackPreview(folderDir) {
  for (const name of ['preview.gif', 'preview.jpg', 'preview.jpeg', 'preview.png', 'preview.webp']) {
    const p = path.join(folderDir, name);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function readWallpaperEntry(folderDir, sourceKind, activeDesktop, installedSourceKeys) {
  const projectPath = path.join(folderDir, 'project.json');
  if (!fs.existsSync(projectPath)) return null;

  let project;
  try {
    project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  } catch {
    return null;
  }
  if (!project || typeof project !== 'object') return null;

  const folderName = path.basename(folderDir);
  const workshopId = sourceKind === 'workshop' && /^\d{1,15}$/.test(folderName)
    ? folderName
    : (typeof project.workshopid === 'string' && /^\d{1,15}$/.test(project.workshopid) ? project.workshopid : '');

  const safeFileAbs = resolveSafeChild(folderDir, project.file);
  const safePreviewAbs = resolveSafeChild(folderDir, project.preview) || findFallbackPreview(folderDir);
  const type = classifyProjectType(project, folderDir, safeFileAbs, safePreviewAbs);

  let sizeBytes = 0;
  try {
    if (safeFileAbs) sizeBytes = fs.statSync(safeFileAbs).size;
    else if (safePreviewAbs) sizeBytes = fs.statSync(safePreviewAbs).size;
  } catch {
    sizeBytes = 0;
  }

  const sourceKey = workshopId ? `we-ws-${workshopId}` : `we-${sourceKind}-${folderName}`;
  const normalizedProjectPath = path.normalize(projectPath).toLowerCase();
  const activeOnDesktop =
    (workshopId && activeDesktop.activeIds.has(workshopId)) ||
    activeDesktop.activePaths.has(normalizedProjectPath);

  const tags = Array.isArray(project.tags)
    ? project.tags.filter((t) => typeof t === 'string').slice(0, 10)
    : [];

  return {
    id: sourceKey,
    sourceKey,
    workshopId,
    sourceKind,
    title: typeof project.title === 'string' && project.title.trim() ? project.title.trim() : folderName,
    description: typeof project.description === 'string' ? project.description.trim().slice(0, 400) : '',
    type,
    declaredType: String(project.type || type).toLowerCase(),
    tags,
    contentRating: typeof project.contentrating === 'string' ? project.contentrating : 'Everyone',
    folderDir,
    filePath: safeFileAbs,
    fileName: safeFileAbs ? path.basename(safeFileAbs) : '',
    previewPath: safePreviewAbs,
    sizeBytes,
    activeOnDesktop,
    installedInVault: installedSourceKeys.has(sourceKey),
    installable: Boolean(safeFileAbs || safePreviewAbs),
  };
}

function collectSubdirs(parentDir) {
  const dirs = [];
  try {
    if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) return dirs;
    const entries = fs.readdirSync(parentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        dirs.push(path.join(parentDir, entry.name));
      }
    }
  } catch {
    // Ignore unreadable dirs
  }
  return dirs;
}

/**
 * Scans Steam Workshop 431960, Wallpaper Engine defaultprojects/myprojects, and custom folders.
 */
export function scanWallpaperEngineLibrary(options = {}) {
  const {
    autoDiscover = true,
    customPaths = [],
    defaultRoots = null,
    installedSourceKeys = new Set(),
    platform = process.platform,
    env = process.env,
  } = options;

  const { steamRoots, extraCustomDirs } = discoverSteamRoots({
    autoDiscover,
    customPaths,
    defaultRoots,
    platform,
    env,
  });

  const activeDesktop = { activeIds: new Set(), activePaths: new Set() };
  const workshopDirs = [];
  const scanTargets = [];
  const warnings = [];

  for (const root of steamRoots) {
    const wsDir = path.join(root, 'steamapps', 'workshop', 'content', WALLPAPER_ENGINE_APP_ID);
    if (fs.existsSync(wsDir)) {
      workshopDirs.push(wsDir);
      for (const itemDir of collectSubdirs(wsDir)) {
        scanTargets.push({ dir: itemDir, sourceKind: 'workshop' });
      }
    }

    const weInstallDir = path.join(root, 'steamapps', 'common', 'wallpaper_engine');
    if (fs.existsSync(weInstallDir)) {
      const desk = readActiveDesktopWallpaper(weInstallDir);
      for (const id of desk.activeIds) activeDesktop.activeIds.add(id);
      for (const p of desk.activePaths) activeDesktop.activePaths.add(p);

      for (const sub of ['defaultprojects', 'myprojects']) {
        const projDir = path.join(weInstallDir, 'projects', sub);
        for (const itemDir of collectSubdirs(projDir)) {
          scanTargets.push({ dir: itemDir, sourceKind: sub === 'defaultprojects' ? 'default' : 'myproject' });
        }
      }
    }
  }

  for (const customDir of extraCustomDirs) {
    if (fs.existsSync(path.join(customDir, 'project.json'))) {
      scanTargets.push({ dir: customDir, sourceKind: 'custom' });
    } else {
      for (const itemDir of collectSubdirs(customDir)) {
        scanTargets.push({ dir: itemDir, sourceKind: 'custom' });
      }
    }
  }

  const seenDirs = new Set();
  const items = [];
  for (const target of scanTargets) {
    const resolvedDir = path.resolve(target.dir);
    if (seenDirs.has(resolvedDir)) continue;
    seenDirs.add(resolvedDir);
    const entry = readWallpaperEntry(resolvedDir, target.sourceKind, activeDesktop, installedSourceKeys);
    if (entry) items.push(entry);
  }

  // Sort: desktop-active first, then installed, then videos/web, then alphabetical title
  const typeWeight = { video: 0, web: 1, image: 2, scene: 3, other: 4 };
  items.sort((a, b) => {
    if (a.activeOnDesktop !== b.activeOnDesktop) return a.activeOnDesktop ? -1 : 1;
    if (a.installedInVault !== b.installedInVault) return a.installedInVault ? -1 : 1;
    const tw = (typeWeight[a.type] ?? 9) - (typeWeight[b.type] ?? 9);
    if (tw !== 0) return tw;
    return a.title.localeCompare(b.title);
  });

  if (steamRoots.length === 0 && extraCustomDirs.length === 0) {
    warnings.push('No Steam or Wallpaper Engine directories discovered automatically.');
  }

  const stats = {
    total: items.length,
    video: items.filter((i) => i.type === 'video').length,
    web: items.filter((i) => i.type === 'web').length,
    scene: items.filter((i) => i.type === 'scene').length,
    image: items.filter((i) => i.type === 'image').length,
    installed: items.filter((i) => i.installedInVault).length,
  };

  return {
    steamRoots,
    workshopDirs,
    extraCustomDirs,
    items,
    stats,
    warnings,
  };
}
