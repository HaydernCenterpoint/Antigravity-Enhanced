import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile } from '../config/store.mjs';
import { analyzeWallpaperAudioAndMotion, isPathInside } from './discovery.mjs';
import { parseImageHeader, probeMediaMetadata, resolveVideoProfile } from './resource-advisor.mjs';
import { extractSceneBundle } from './scene-pkg-extractor.mjs';
import {
  ECO_RECOMMENDED_BYTES,
  convertSpritesheetToVideo,
  findFfmpegPath,
  generateThumbnailFile,
  transcodeEcoVideo,
} from './video-optimizer.mjs';
import { captureWallpaperScene } from './we-capture.mjs';

export const SCENE_EXTRACTOR_VERSION = 8;
const MAX_SCENE_STATIC_WIDTH = 2560;
const MAX_SCENE_STATIC_HEIGHT = 1440;

const VALID_AUDIO_STYLES = new Set([
  'none',
  'bars',
  'ring',
  'wave',
  'scripted-bars',
  'effects-only',
  'web-audio',
]);

export function isMotionWallpaperKind(kind) {
  return (
    kind === 'video' ||
    kind === 'web' ||
    kind === 'scene-live' ||
    kind === 'scene-spritesheet' ||
    kind === 'scene-bundle'
  );
}

function normalizeAudioMeta(raw, fallbackSupported = false, kind = '') {
  const supported = Boolean(raw?.supported ?? fallbackSupported);
  const rawType = String(raw?.visualizerType || '').toLowerCase();
  const visualizerType =
    !supported
      ? 'none'
      : rawType === 'bars' || rawType === 'ring' || rawType === 'pulse' || rawType === 'none'
        ? rawType
        : 'pulse';

  const rawStyle = String(raw?.style || '').toLowerCase();
  let style = 'none';
  if (supported) {
    if (VALID_AUDIO_STYLES.has(rawStyle) && rawStyle !== 'none') {
      style = rawStyle;
    } else if (kind === 'web') {
      style = 'web-audio';
    } else if (visualizerType === 'ring') {
      style = 'ring';
    } else if (visualizerType === 'bars') {
      style = 'bars';
    } else {
      style = 'effects-only';
    }
  }

  const rawWidgetCount = Number(raw?.widgetCount);
  const widgetCount = !supported
    ? 0
    : Number.isFinite(rawWidgetCount) && rawWidgetCount >= 0
      ? Math.round(rawWidgetCount)
      : 0;

  const colors = !supported
    ? []
    : Array.isArray(raw?.colors)
      ? raw.colors.filter((c) => typeof c === 'string' && /^#[0-9A-F]{6}$/i.test(c)).map((c) => c.toUpperCase())
      : [];

  const rawCount = Number(raw?.barCount);
  const barCount = !supported
    ? 0
    : Number.isFinite(rawCount) && rawCount > 0
      ? Math.min(200, Math.max(1, Math.round(rawCount)))
      : style === 'effects-only' || style === 'web-audio'
        ? 0
        : visualizerType === 'ring'
          ? 64
          : visualizerType === 'bars'
            ? 48
            : 0;

  const rawPos = String(raw?.position || '').toLowerCase();
  const position =
    rawPos === 'bottom' || rawPos === 'center' || rawPos === 'edges'
      ? rawPos
      : visualizerType === 'ring'
        ? 'center'
        : visualizerType === 'pulse'
          ? 'edges'
          : 'bottom';

  return { supported, style, visualizerType, widgetCount, colors, barCount, position };
}

function resolveAudioMotionMetadata(weItem, kind) {
  const hasMotion = isMotionWallpaperKind(kind);
  if (weItem && typeof weItem.supportsAudioSync === 'boolean' && weItem.audioMeta) {
    return {
      supportsAudioSync: Boolean(weItem.supportsAudioSync),
      supportsMediaIntegration: Boolean(weItem.supportsMediaIntegration),
      hasMotion,
      audioMeta: normalizeAudioMeta(weItem.audioMeta, weItem.supportsAudioSync, kind),
    };
  }
  const folderDir = weItem?.folderDir || weItem?.sourceDir || '';
  if (folderDir && fs.existsSync(folderDir)) {
    const analyzed = analyzeWallpaperAudioAndMotion({
      folderDir,
      type: weItem?.type || weItem?.originalType || kind,
      previewPath: weItem?.previewPath || '',
      peekScene: (weItem?.type || weItem?.originalType) === 'scene',
    });
    return {
      supportsAudioSync: analyzed.supportsAudioSync,
      supportsMediaIntegration: analyzed.supportsMediaIntegration,
      hasMotion,
      audioMeta: normalizeAudioMeta(analyzed.audioMeta, analyzed.supportsAudioSync, kind),
    };
  }
  return {
    supportsAudioSync: false,
    supportsMediaIntegration: false,
    hasMotion,
    audioMeta: normalizeAudioMeta(null, false, kind),
  };
}

export const MAX_VIDEO_BYTES = 512 * 1024 * 1024; // 512 MiB
export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024; // 512 MiB
const MAX_WEB_FILES = 500;
const MAX_WEB_TOTAL_BYTES = 150 * 1024 * 1024;

export const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv']);
export const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp']);

const MIME_MAP = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

export function getMimeType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

function createUploadError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

/**
 * Validates an uploaded filename against path traversal, null bytes, control chars,
 * and strict image/video extension allowlists.
 */
export function validateUploadFilename(rawFilename, { videosOnly = false } = {}) {
  if (typeof rawFilename !== 'string') {
    throw createUploadError(400, 'Missing or invalid filename', 'INVALID_FILENAME');
  }
  const trimmed = rawFilename.trim();
  if (!trimmed || trimmed.length > 255) {
    throw createUploadError(400, 'Missing or invalid filename', 'INVALID_FILENAME');
  }
  if (
    trimmed.includes('\0') ||
    /[\x00-\x1f\x7f]/.test(trimmed) ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes(':') ||
    trimmed === '.' ||
    trimmed === '..' ||
    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)
  ) {
    throw createUploadError(400, 'Invalid filename: path traversal or forbidden characters are not allowed', 'INVALID_FILENAME');
  }

  const ext = path.extname(trimmed).toLowerCase();
  const baseTitle = path.basename(trimmed, ext).trim();
  if (!ext || !baseTitle || baseTitle === '.' || baseTitle === '..') {
    throw createUploadError(400, `Unsupported or invalid filename: ${trimmed}`, 'INVALID_FILENAME');
  }

  const isVideo = ALLOWED_VIDEO_EXTS.has(ext);
  const isImage = !videosOnly && ALLOWED_IMAGE_EXTS.has(ext);
  if (!isVideo && !isImage) {
    const allowedList = videosOnly
      ? [...ALLOWED_VIDEO_EXTS].join(', ')
      : [...ALLOWED_IMAGE_EXTS, ...ALLOWED_VIDEO_EXTS].join(', ');
    throw createUploadError(
      400,
      `Unsupported media format "${ext}". Supported formats: ${allowedList}`,
      'UNSUPPORTED_FORMAT'
    );
  }

  return {
    filename: trimmed,
    ext,
    kind: isVideo ? 'video' : 'image',
    isVideo,
    isImage,
    baseTitle: baseTitle.slice(0, 80),
  };
}

function moveOrCopyFile(srcPath, destPath, moveFile) {
  if (moveFile) {
    try {
      fs.renameSync(srcPath, destPath);
      return;
    } catch {
      fs.copyFileSync(srcPath, destPath);
      try {
        fs.rmSync(srcPath, { force: true });
      } catch {
        // Non-fatal temp cleanup
      }
      return;
    }
  }
  fs.copyFileSync(srcPath, destPath);
}

function sanitizeId(raw) {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || `wp-${crypto.randomBytes(4).toString('hex')}`;
}

function copyDirectorySafely(srcRoot, destRoot) {
  const state = { files: 0, totalBytes: 0 };

  function walk(srcDir, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue; // Reject symlinks
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (!isPathInside(srcRoot, srcPath) || !isPathInside(destRoot, destPath)) {
        throw new Error('Path traversal blocked while copying web wallpaper');
      }
      if (entry.isDirectory()) {
        walk(srcPath, destPath);
      } else if (entry.isFile()) {
        state.files++;
        if (state.files > MAX_WEB_FILES) {
          throw new Error(`Web wallpaper exceeds ${MAX_WEB_FILES} file limit`);
        }
        const stat = fs.statSync(srcPath);
        state.totalBytes += stat.size;
        if (state.totalBytes > MAX_WEB_TOTAL_BYTES) {
          throw new Error('Web wallpaper exceeds 150 MiB total size limit');
        }
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  walk(srcRoot, destRoot);
  return state;
}

export class WallpaperVault {
  constructor(wallpapersDir) {
    this.wallpapersDir = path.resolve(wallpapersDir);
    this.vaultPath = path.join(this.wallpapersDir, 'vault.json');
    this.items = [];
  }

  load() {
    fs.mkdirSync(this.wallpapersDir, { recursive: true });
    if (!fs.existsSync(this.vaultPath)) {
      this.items = [];
      this.save();
      return this.list();
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.vaultPath, 'utf8'));
      const list = Array.isArray(raw?.items) ? raw.items : [];
      this.items = list.filter((item) => item && typeof item.id === 'string' && fs.existsSync(path.join(this.wallpapersDir, item.id)));
    } catch {
      this.items = [];
      this.save();
    }
    return this.list();
  }

  save() {
    atomicWriteFile(this.vaultPath, `${JSON.stringify({ version: 1, items: this.items }, null, 2)}\n`);
  }

  enrichItem(item) {
    if (!item || typeof item !== 'object') return null;
    const copy = structuredClone(item);
    const sizeBytes = Math.max(0, Number(copy.sizeBytes) || 0);
    const ecoOptimized = Boolean(copy.ecoOptimized);
    copy.sizeBytes = sizeBytes;
    copy.ecoOptimized = ecoOptimized;
    copy.convertedToVideo = Boolean(copy.convertedToVideo);
    copy.ecoRecommended = Boolean(copy.kind === 'video' && !ecoOptimized && sizeBytes > ECO_RECOMMENDED_BYTES);
    copy.hasMotion = typeof copy.hasMotion === 'boolean' ? copy.hasMotion : isMotionWallpaperKind(copy.kind);
    copy.supportsAudioSync = Boolean(copy.supportsAudioSync || copy.audioMeta?.supported);
    copy.supportsMediaIntegration = Boolean(copy.supportsMediaIntegration);
    copy.audioMeta = normalizeAudioMeta(copy.audioMeta, copy.supportsAudioSync, copy.kind);
    if (copy.kind === 'scene-live' && !copy.manifestRel) {
      copy.manifestRel = 'scene-bundle.json';
    }
    return copy;
  }

  list() {
    return this.items.map((item) => this.enrichItem(item));
  }

  get(id) {
    return this.items.find((i) => i.id === id) || null;
  }

  findBySourceKey(sourceKey) {
    return this.items.find((i) => i.sourceKey === sourceKey) || null;
  }

  sourceKeySet() {
    return new Set(this.items.map((i) => i.sourceKey).filter(Boolean));
  }

  /**
   * Installs a scanned Wallpaper Engine item into the local Vault.
   */
  installFromWallpaperEngine(weItem) {
    if (!weItem || !weItem.folderDir || !weItem.sourceKey) {
      throw new Error('Invalid Wallpaper Engine item');
    }

    const vaultId = sanitizeId(weItem.sourceKey);
    const targetDir = path.join(this.wallpapersDir, vaultId);
    if (!isPathInside(this.wallpapersDir, targetDir)) {
      throw new Error('Invalid target directory');
    }

    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });

    let kind = 'image';
    let mediaRel = '';
    let manifestRel = '';
    let previewRel = '';
    let sizeBytes = 0;
    let width = 0;
    let height = 0;
    let spritesheet = null;
    let bundlePath = '';
    let assetDir = '';
    let sceneStats = null;
    let filePath = '';
    let sourceDir = weItem.folderDir || '';
    let extractorVersion = 0;
    let extractedAudioMotion = null;

    try {
      if (weItem.previewPath && fs.existsSync(weItem.previewPath)) {
        const previewExt = path.extname(weItem.previewPath).toLowerCase() || '.jpg';
        previewRel = `preview${previewExt}`;
        fs.copyFileSync(weItem.previewPath, path.join(targetDir, previewRel));
      }

      if (weItem.type === 'video' && weItem.filePath && fs.existsSync(weItem.filePath)) {
        const ext = path.extname(weItem.filePath).toLowerCase();
        if (!ALLOWED_VIDEO_EXTS.has(ext)) {
          throw new Error(`Unsupported video extension: ${ext}`);
        }
        const stat = fs.statSync(weItem.filePath);
        if (stat.size > MAX_VIDEO_BYTES) {
          throw new Error('Video exceeds 512 MiB limit');
        }
        mediaRel = `media${ext}`;
        fs.copyFileSync(weItem.filePath, path.join(targetDir, mediaRel));
        kind = 'video';
        sizeBytes = stat.size;
      } else if (weItem.type === 'web' && weItem.filePath && fs.existsSync(weItem.filePath)) {
        const webDest = path.join(targetDir, 'web');
        const copied = copyDirectorySafely(weItem.folderDir, webDest);
        const relInsideFolder = path.relative(weItem.folderDir, weItem.filePath).replace(/\\/g, '/');
        mediaRel = `web/${relInsideFolder}`;
        kind = 'web';
        sizeBytes = copied.totalBytes;
      } else if (weItem.type === 'image' && weItem.filePath && fs.existsSync(weItem.filePath)) {
        const ext = path.extname(weItem.filePath).toLowerCase();
        if (!ALLOWED_IMAGE_EXTS.has(ext)) {
          throw new Error(`Unsupported image extension: ${ext}`);
        }
        mediaRel = `media${ext}`;
        fs.copyFileSync(weItem.filePath, path.join(targetDir, mediaRel));
        kind = 'image';
        sizeBytes = fs.statSync(weItem.filePath).size;
      } else if (weItem.type === 'scene' && weItem.folderDir) {
        let extracted = null;
        try {
          extracted = extractSceneBundle(weItem.folderDir, targetDir);
        } catch {
          extracted = null;
        }

        if (extracted && extracted.mediaRel) {
          kind = extracted.kind;
          mediaRel = extracted.mediaRel;
          filePath = extracted.filePath || path.join(targetDir, mediaRel);
          manifestRel = extracted.manifestRel || '';
          bundlePath = extracted.bundlePath || '';
          assetDir = extracted.assetDir || '';
          sceneStats = extracted.sceneStats || null;
          spritesheet = extracted.spritesheet || null;
          sizeBytes = extracted.sizeBytes || 0;
          width = extracted.width || 0;
          height = extracted.height || 0;
          extractorVersion = SCENE_EXTRACTOR_VERSION;
          extractedAudioMotion = {
            supportsAudioSync: Boolean(extracted.supportsAudioSync),
            supportsMediaIntegration: Boolean(extracted.supportsMediaIntegration),
            hasMotion: isMotionWallpaperKind(kind),
            audioMeta: normalizeAudioMeta(extracted.audioMeta, extracted.supportsAudioSync, kind),
          };
        } else if (previewRel) {
          mediaRel = previewRel;
          kind = 'scene-preview';
          sizeBytes = fs.statSync(path.join(targetDir, previewRel)).size;
        } else {
          throw new Error('Wallpaper has no extractable scene artwork or preview image');
        }
      } else if (previewRel) {
        mediaRel = previewRel;
        kind = 'scene-preview';
        sizeBytes = fs.statSync(path.join(targetDir, previewRel)).size;
      } else {
        throw new Error('Wallpaper has no playable video, web entry, or preview image');
      }
    } catch (err) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      throw err;
    }

    const audioMotion = extractedAudioMotion || resolveAudioMotionMetadata(weItem, kind);

    const record = {
      id: vaultId,
      sourceKey: weItem.sourceKey,
      workshopId: weItem.workshopId || '',
      title: weItem.title || vaultId,
      kind,
      originalType: weItem.type,
      mediaRel,
      ...(manifestRel ? { manifestRel } : {}),
      previewRel: previewRel || mediaRel,
      sizeBytes,
      supportsAudioSync: audioMotion.supportsAudioSync,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      hasMotion: audioMotion.hasMotion,
      audioMeta: audioMotion.audioMeta,
      ...(filePath ? { filePath } : {}),
      ...(sourceDir ? { sourceDir } : {}),
      ...(width > 0 && height > 0 ? { width, height } : {}),
      ...(spritesheet ? { spritesheet } : {}),
      ...(bundlePath ? { bundlePath } : {}),
      ...(assetDir ? { assetDir } : {}),
      ...(sceneStats ? { sceneStats } : {}),
      ...(extractorVersion > 0 ? { extractorVersion } : {}),
      installedAt: new Date().toISOString(),
    };

    this.items = [record, ...this.items.filter((i) => i.id !== vaultId)];
    this.save();
    return this.enrichItem(record);
  }

  /**
   * Installs a user-uploaded local video or image (from either a Buffer or a streamed temp filePath)
   * into the Vault. Synchronous so both direct callers and streaming HTTP handlers work cleanly.
   */
  installFromUpload({ filename, buffer, filePath, title, moveFile = false, maxBytes = MAX_UPLOAD_BYTES }) {
    const validated = validateUploadFilename(filename);
    const limitBytes = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : MAX_UPLOAD_BYTES;
    const limitMb = Math.round((limitBytes / (1024 * 1024)) * 10) / 10;

    let sizeBytes = 0;
    const useFile = typeof filePath === 'string' && filePath.length > 0;
    if (useFile) {
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        throw createUploadError(400, 'Uploaded temporary file not found', 'EMPTY_UPLOAD');
      }
      if (!stat.isFile() || stat.size <= 0) {
        throw createUploadError(400, 'Empty upload payload', 'EMPTY_UPLOAD');
      }
      if (stat.size > limitBytes) {
        throw createUploadError(413, `Uploaded file exceeds ${limitMb} MiB limit`, 'PAYLOAD_TOO_LARGE');
      }
      sizeBytes = stat.size;
    } else {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw createUploadError(400, 'Empty upload payload', 'EMPTY_UPLOAD');
      }
      if (buffer.length > limitBytes) {
        throw createUploadError(413, `Uploaded file exceeds ${limitMb} MiB limit`, 'PAYLOAD_TOO_LARGE');
      }
      sizeBytes = buffer.length;
    }

    const vaultId = `local-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const targetDir = path.join(this.wallpapersDir, vaultId);
    if (!isPathInside(this.wallpapersDir, targetDir)) {
      throw createUploadError(400, 'Invalid target directory', 'INVALID_PATH');
    }

    const mediaRel = `media${validated.ext}`;
    const destPath = path.join(targetDir, mediaRel);
    fs.mkdirSync(targetDir, { recursive: true });
    try {
      if (useFile) {
        moveOrCopyFile(filePath, destPath, moveFile);
      } else {
        fs.writeFileSync(destPath, buffer);
      }
    } catch (err) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      throw err;
    }

    let width = 0;
    let height = 0;
    if (validated.isImage) {
      try {
        const header = parseImageHeader(destPath);
        if (header?.width > 0 && header?.height > 0) {
          width = header.width;
          height = header.height;
        }
      } catch {
        // Non-fatal header parse error
      }
    }

    const record = {
      id: vaultId,
      sourceKey: vaultId,
      workshopId: '',
      title: (typeof title === 'string' && title.trim()) ? title.trim().slice(0, 100) : validated.baseTitle,
      kind: validated.kind,
      originalType: validated.kind,
      mediaRel,
      previewRel: validated.isImage ? mediaRel : '',
      sizeBytes,
      supportsAudioSync: false,
      supportsMediaIntegration: false,
      hasMotion: validated.isVideo,
      audioMeta: normalizeAudioMeta(null, false),
      filePath: destPath,
      ...(width > 0 && height > 0 ? { width, height } : {}),
      installedAt: new Date().toISOString(),
    };

    this.items = [record, ...this.items];
    this.save();
    return this.enrichItem(record);
  }

  /**
   * Automatically extracts a crisp 1-second / 1st-frame JPEG preview (`preview.jpg`, max ~640px wide)
   * for an uploaded video item via ffmpeg when available. Non-fatal graceful fallback if ffmpeg is
   * absent or fails.
   */
  async generateVideoPreview(vaultId, options = {}) {
    const existing = this.get(vaultId);
    if (!existing) return null;
    if (existing.kind !== 'video') return this.enrichItem(existing);

    const media = this.resolveMediaFile(vaultId, '');
    if (!media) return this.enrichItem(existing);

    const itemDir = path.join(this.wallpapersDir, vaultId);
    const previewRel = 'preview.jpg';
    const previewPath = path.join(itemDir, previewRel);
    if (!isPathInside(this.wallpapersDir, itemDir) || !isPathInside(itemDir, previewPath)) {
      return this.enrichItem(existing);
    }

    const customGenFn = typeof options.thumbGenFn === 'function' ? options.thumbGenFn : null;
    if (!customGenFn && !findFfmpegPath({ ffmpegPath: options.ffmpegPath })) {
      return this.enrichItem(existing);
    }

    const maxWidth = options.maxWidth ?? 640;
    const quality = options.quality ?? 4;
    const timeoutMs = options.timeoutMs ?? 12000;
    const seekSec = options.seekSec ?? 1;

    try {
      if (customGenFn) {
        await customGenFn({
          inputPath: media.filePath,
          outputPath: previewPath,
          ffmpegPath: options.ffmpegPath,
          maxWidth,
          quality,
          seekSec,
          timeoutMs,
        });
      } else {
        await generateThumbnailFile({
          inputPath: media.filePath,
          outputPath: previewPath,
          ffmpegPath: options.ffmpegPath,
          maxWidth,
          quality,
          seekSec,
          fallbackToFirstFrame: true,
          timeoutMs,
        });
      }

      if (fs.existsSync(previewPath) && fs.statSync(previewPath).size >= 128) {
        existing.previewRel = previewRel;
        this.save();
      } else if (fs.existsSync(previewPath)) {
        fs.rmSync(previewPath, { force: true });
      }
    } catch {
      // Non-fatal fallback: keep video item playable even when ffmpeg fails or file is synthetic
      try {
        if (fs.existsSync(previewPath) && fs.statSync(previewPath).size < 128) {
          fs.rmSync(previewPath, { force: true });
        }
      } catch {
        // Ignore cleanup error
      }
    }

    return this.enrichItem(existing);
  }

  /**
   * Attaches a user-supplied video loop (Buffer or streamed temp filePath) to a Vault item.
   */
  attachCustomVideo(vaultId, { filename, buffer, filePath, moveFile = false, maxBytes = MAX_VIDEO_BYTES }) {
    const existing = this.get(vaultId);
    if (!existing) throw createUploadError(404, 'Wallpaper not found in vault', 'NOT_FOUND');

    const validated = validateUploadFilename(filename, { videosOnly: true });
    const limitBytes = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : MAX_VIDEO_BYTES;
    const limitMb = Math.round((limitBytes / (1024 * 1024)) * 10) / 10;

    let sizeBytes = 0;
    const useFile = typeof filePath === 'string' && filePath.length > 0;
    if (useFile) {
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        throw createUploadError(400, 'Empty video payload', 'EMPTY_UPLOAD');
      }
      if (!stat.isFile() || stat.size <= 0) throw createUploadError(400, 'Empty video payload', 'EMPTY_UPLOAD');
      if (stat.size > limitBytes) {
        throw createUploadError(413, `Video exceeds ${limitMb} MiB limit`, 'PAYLOAD_TOO_LARGE');
      }
      sizeBytes = stat.size;
    } else {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw createUploadError(400, 'Empty video payload', 'EMPTY_UPLOAD');
      }
      if (buffer.length > limitBytes) {
        throw createUploadError(413, `Video exceeds ${limitMb} MiB limit`, 'PAYLOAD_TOO_LARGE');
      }
      sizeBytes = buffer.length;
    }

    const targetDir = path.join(this.wallpapersDir, vaultId);
    if (!isPathInside(this.wallpapersDir, targetDir)) {
      throw createUploadError(400, 'Invalid vault item directory', 'INVALID_PATH');
    }
    fs.mkdirSync(targetDir, { recursive: true });
    const mediaRel = `custom-video${validated.ext}`;
    const destPath = path.join(targetDir, mediaRel);
    if (useFile) {
      moveOrCopyFile(filePath, destPath, moveFile);
    } else {
      fs.writeFileSync(destPath, buffer);
    }

    existing.kind = 'video';
    existing.mediaRel = mediaRel;
    existing.filePath = destPath;
    existing.sizeBytes = sizeBytes;
    existing.hasCustomVideo = true;
    existing.hasMotion = true;
    existing.ecoOptimized = false;
    delete existing.originalMediaRel;
    delete existing.originalSizeBytes;
    delete existing.ecoSizeBytes;
    delete existing.savedBytes;
    delete existing.spritesheet;
    delete existing.manifestRel;
    delete existing.bundlePath;
    delete existing.assetDir;
    delete existing.sceneStats;
    this.save();
    return this.enrichItem(existing);
  }

  remove(vaultId) {
    const existing = this.get(vaultId);
    if (!existing) return false;
    const targetDir = path.join(this.wallpapersDir, vaultId);
    if (isPathInside(this.wallpapersDir, targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    this.items = this.items.filter((i) => i.id !== vaultId);
    this.save();
    return true;
  }

  /**
   * Captures a pixel-exact seamless MP4 loop directly from Wallpaper Engine (`-playInWindow`)
   * and upgrades the vault item to `kind: 'video'` with `capturedFromWe: true`.
   */
  async captureSceneWithWallpaperEngine(vaultId, options = {}) {
    const existing = this.get(vaultId);
    if (!existing) throw new Error('Wallpaper not found in vault');

    const sceneDir = options.sourceDir || existing.sourceDir || '';
    if (!sceneDir || !fs.existsSync(sceneDir)) {
      throw new Error('Wallpaper Engine scene source directory not found');
    }

    const itemDir = path.join(this.wallpapersDir, vaultId);
    if (!isPathInside(this.wallpapersDir, itemDir)) {
      throw new Error('Invalid vault item directory');
    }
    fs.mkdirSync(itemDir, { recursive: true });

    const mediaRel = 'we-capture.mp4';
    const outputPath = path.join(itemDir, mediaRel);
    const captureFn = options.captureFn || captureWallpaperScene;
    const result = await captureFn({
      ...options,
      sceneDir,
      outputPath,
      durationSec: options.durationSec ?? 10,
      fps: options.fps ?? 30,
      width: options.width ?? 1920,
      height: options.height ?? 1080,
    });

    existing.kind = 'video';
    existing.mediaRel = mediaRel;
    existing.filePath = outputPath;
    existing.sourceDir = sceneDir;
    existing.sizeBytes = result.sizeBytes;
    existing.width = result.width;
    existing.height = result.height;
    existing.capturedFromWe = true;
    existing.hasMotion = true;
    existing.extractorVersion = SCENE_EXTRACTOR_VERSION;
    existing.ecoOptimized = false;
    delete existing.originalMediaRel;
    delete existing.originalSizeBytes;
    delete existing.ecoSizeBytes;
    delete existing.savedBytes;
    delete existing.spritesheet;
    delete existing.manifestRel;
    delete existing.bundlePath;
    delete existing.assetDir;
    delete existing.sceneStats;

    // Clean up any leftover synthetic v3 bundle artifacts
    const staleBundle = path.join(itemDir, 'scene-bundle.json');
    if (fs.existsSync(staleBundle)) fs.rmSync(staleBundle, { force: true });
    const staleAssets = path.join(itemDir, 'assets');
    if (fs.existsSync(staleAssets)) fs.rmSync(staleAssets, { recursive: true, force: true });

    this.save();
    return this.enrichItem(existing);
  }

  /**
   * Non-destructively converts a video, scene-spritesheet, animated GIF/WebP, or WE scene/web
   * wallpaper into a hardware-decoded Eco H.264 MP4 proxy (`eco-media.mp4`), preserving the
   * exact original kind/file/metadata so 1-click revert works for every type.
   */
  async convertWallpaperToVideo(vaultId, options = {}) {
    const existing = this.get(vaultId);
    if (!existing) {
      const err = new Error('Wallpaper not found in vault');
      err.code = 'NOT_FOUND';
      throw err;
    }

    const itemDir = path.join(this.wallpapersDir, vaultId);
    if (!isPathInside(this.wallpapersDir, itemDir)) {
      const err = new Error('Invalid vault item directory');
      err.code = 'INVALID_PATH';
      throw err;
    }

    const sourceKind = existing.originalKind || existing.kind;
    const origRel = existing.originalMediaRel || existing.mediaRel;
    const origPath = path.resolve(itemDir, origRel);
    if (!isPathInside(itemDir, origPath) || !fs.existsSync(origPath)) {
      const err = new Error('Original wallpaper file not found on disk');
      err.code = 'NOT_FOUND';
      throw err;
    }

    const origStat = fs.statSync(origPath);
    const profile = resolveVideoProfile(options.profile, options.hardware);
    const maxWidth = options.maxWidth ?? profile.maxWidth;
    const maxHeight = options.maxHeight ?? profile.maxHeight;
    const fps = options.fps ?? profile.fps;
    const crf = options.crf ?? profile.crf;
    const ecoRel = 'eco-media.mp4';
    const ecoPath = path.join(itemDir, ecoRel);

    const transcodeFn = typeof options.transcodeFn === 'function' ? options.transcodeFn : transcodeEcoVideo;
    const spritesheetFn =
      typeof options.spritesheetFn === 'function' ? options.spritesheetFn : convertSpritesheetToVideo;
    let result = null;
    let strategy = '';

    if (sourceKind === 'video') {
      strategy = 'video-eco-transcode';
      result = await transcodeFn({
        inputPath: origPath,
        outputPath: ecoPath,
        profile: profile.id,
        hardware: options.hardware,
        ffmpegPath: options.ffmpegPath,
        maxWidth,
        maxHeight,
        fps,
        crf,
        preset: options.preset,
        timeoutMs: options.timeoutMs,
      });
    } else if (sourceKind === 'scene-spritesheet') {
      const ss = existing.originalSpritesheet || existing.spritesheet;
      if (!ss || !Array.isArray(ss.frames) || ss.frames.length === 0) {
        const err = new Error('Spritesheet frame metadata is missing');
        err.code = 'INVALID_SOURCE';
        throw err;
      }
      strategy = 'spritesheet-to-video';
      result = await spritesheetFn({
        inputPath: origPath,
        spritesheet: ss,
        outputPath: ecoPath,
        profile: profile.id,
        hardware: options.hardware,
        ffmpegPath: options.ffmpegPath,
        maxWidth,
        maxHeight,
        fps,
        crf,
        preset: options.preset,
        timeoutMs: options.timeoutMs,
      });
    } else {
      const meta = probeMediaMetadata(origPath, { ...existing, kind: sourceKind }, { cachePath: null });
      if (meta?.isAnimatedImage) {
        strategy = 'animated-image-to-video';
        result = await transcodeFn({
          inputPath: origPath,
          outputPath: ecoPath,
          profile: profile.id,
          hardware: options.hardware,
          ffmpegPath: options.ffmpegPath,
          maxWidth,
          maxHeight,
          fps,
          crf,
          preset: options.preset,
          timeoutMs: options.timeoutMs,
        });
      } else if (
        (sourceKind === 'web' ||
          sourceKind === 'scene-live' ||
          sourceKind === 'scene-image' ||
          sourceKind === 'scene-preview' ||
          sourceKind === 'scene-bundle') &&
        (options.sourceDir || existing.sourceDir)
      ) {
        const sceneDir = options.sourceDir || existing.sourceDir;
        if (!sceneDir || !fs.existsSync(sceneDir)) {
          const err = new Error('Wallpaper Engine source directory not found on disk');
          err.code = 'MISSING_SCENE_SOURCE';
          throw err;
        }
        strategy = sourceKind === 'web' ? 'web-capture-video' : 'we-scene-capture-video';
        const rawCapturePath = path.join(itemDir, `we-capture-raw-${process.pid}-${Date.now()}.mp4`);
        const captureFn = typeof options.captureFn === 'function' ? options.captureFn : captureWallpaperScene;
        try {
          await captureFn({
            ...options,
            sceneDir,
            outputPath: rawCapturePath,
            durationSec: options.durationSec ?? 10,
            fps,
            width: maxWidth,
            height: maxHeight,
          });
          result = await transcodeFn({
            inputPath: rawCapturePath,
            outputPath: ecoPath,
            profile: profile.id,
            hardware: options.hardware,
            ffmpegPath: options.ffmpegPath,
            maxWidth,
            maxHeight,
            fps,
            crf,
            preset: options.preset,
            timeoutMs: options.timeoutMs,
          });
        } finally {
          if (fs.existsSync(rawCapturePath)) {
            try {
              fs.rmSync(rawCapturePath, { force: true });
            } catch {
              // Ignore temp cleanup
            }
          }
        }
      } else {
        const err = new Error(`Wallpaper kind "${sourceKind}" cannot be converted to Eco video without an animated or Wallpaper Engine source`);
        err.code = 'UNSUPPORTED_KIND';
        throw err;
      }
    }

    if (!existing.originalKind) existing.originalKind = existing.kind;
    if (!existing.originalMediaRel) existing.originalMediaRel = origRel;
    if (!existing.originalSizeBytes) existing.originalSizeBytes = origStat.size;
    if (sourceKind === 'scene-spritesheet' && existing.spritesheet && !existing.originalSpritesheet) {
      existing.originalSpritesheet = existing.spritesheet;
    }
    if (sourceKind === 'scene-live' && existing.manifestRel && !existing.originalManifestRel) {
      existing.originalManifestRel = existing.manifestRel;
    }

    existing.kind = 'video';
    existing.mediaRel = ecoRel;
    existing.filePath = ecoPath;
    existing.sizeBytes = result.ecoSizeBytes;
    existing.ecoSizeBytes = result.ecoSizeBytes;
    existing.savedBytes = Math.max(0, existing.originalSizeBytes - result.ecoSizeBytes);
    existing.ecoOptimized = true;
    existing.convertedToVideo = true;
    existing.hasMotion = true;
    existing.videoProfile = profile.id;
    existing.conversionStrategy = strategy;
    delete existing.spritesheet;
    delete existing.manifestRel;

    this.save();
    return this.enrichItem(existing);
  }

  /**
   * Non-destructively transcodes a video vault item to an Eco proxy (`eco-media.mp4`),
   * keeping the original file on disk so users can revert at any time.
   */
  async optimizeVideoForEco(vaultId, options = {}) {
    const existing = this.get(vaultId);
    if (!existing) {
      const err = new Error('Wallpaper not found in vault');
      err.code = 'NOT_FOUND';
      throw err;
    }
    const sourceKind = existing.originalKind || existing.kind;
    if (sourceKind !== 'video') {
      const err = new Error('Eco optimization only applies to video wallpapers');
      err.code = 'NOT_VIDEO';
      throw err;
    }
    return this.convertWallpaperToVideo(vaultId, options);
  }

  /**
   * Reverts an Eco-optimized or video-converted item back to its preserved original source file and kind.
   */
  revertEcoOptimization(vaultId) {
    const existing = this.get(vaultId);
    if (!existing) {
      const err = new Error('Wallpaper not found in vault');
      err.code = 'NOT_FOUND';
      throw err;
    }
    if ((!existing.ecoOptimized && !existing.convertedToVideo) || !existing.originalMediaRel) {
      return { reverted: false, item: this.enrichItem(existing) };
    }

    const itemDir = path.join(this.wallpapersDir, vaultId);
    if (!isPathInside(this.wallpapersDir, itemDir)) {
      const err = new Error('Invalid vault item directory');
      err.code = 'INVALID_PATH';
      throw err;
    }

    const origPath = path.resolve(itemDir, existing.originalMediaRel);
    if (!isPathInside(itemDir, origPath) || !fs.existsSync(origPath)) {
      const err = new Error('Original wallpaper file not found for revert');
      err.code = 'NOT_FOUND';
      throw err;
    }

    const origStat = fs.statSync(origPath);
    const ecoPath = path.join(itemDir, 'eco-media.mp4');
    if (existing.originalKind) {
      existing.kind = existing.originalKind;
    }
    if (existing.originalSpritesheet) {
      existing.spritesheet = existing.originalSpritesheet;
    }
    if (existing.originalManifestRel) {
      existing.manifestRel = existing.originalManifestRel;
    }
    existing.mediaRel = existing.originalMediaRel;
    existing.filePath = origPath;
    existing.sizeBytes = origStat.size;
    existing.ecoOptimized = false;
    existing.convertedToVideo = false;
    existing.hasMotion = isMotionWallpaperKind(existing.kind);
    delete existing.originalKind;
    delete existing.originalMediaRel;
    delete existing.originalSizeBytes;
    delete existing.originalSpritesheet;
    delete existing.originalManifestRel;
    delete existing.ecoSizeBytes;
    delete existing.savedBytes;
    delete existing.videoProfile;
    delete existing.conversionStrategy;

    if (ecoPath !== origPath && fs.existsSync(ecoPath)) {
      try {
        fs.rmSync(ecoPath, { force: true });
      } catch {
        // Non-fatal cleanup error
      }
    }

    this.save();
    return { reverted: true, item: this.enrichItem(existing) };
  }

  /**
   * Non-destructively upgrades legacy scene-preview, v1-v3 scene-bundle, and v4/v5 scene-image /
   * scene-spritesheet vault entries to extractorVersion 6 (`scene-live` with exact v5 `baseImage` +
   * `scene-bundle.json`, pure single-layer `scene-spritesheet`, `video` for primary flags&32, or
   * static `scene-image`). Also backfills `supportsAudioSync`, `supportsMediaIntegration`,
   * `hasMotion`, and `audioMeta` for existing `video`/`web`/`scene-spritesheet`/`capturedFromWe` items.
   * Never overwrites `capturedFromWe`, `hasCustomVideo`, or native `video`/`web` media files.
   * Idempotent and O(1) on already-upgraded v6 items.
   */
  upgradeScenePreviews(weItems = []) {
    const weList = Array.isArray(weItems) ? weItems : [];
    let upgraded = 0;
    let dirty = false;

    const findMatch = (item) =>
      weList.find(
        (w) =>
          w &&
          w.folderDir &&
          ((item.sourceKey && w.sourceKey === item.sourceKey) ||
            (item.workshopId && w.workshopId === item.workshopId))
      ) || null;

    const hasScenePkgInDir = (dir) => {
      if (!dir || typeof dir !== 'string') return false;
      try {
        return (
          fs.existsSync(path.join(dir, 'scene.pkg')) ||
          fs.existsSync(path.join(dir, 'gifscene.pkg')) ||
          fs.existsSync(path.join(dir, 'scene.json'))
        );
      } catch {
        return false;
      }
    };

    for (const item of this.items) {
      if (!item || typeof item !== 'object') continue;
      const match = findMatch(item);

      const backfillAudioMotion = () => {
        const needsBackfill =
          typeof item.supportsAudioSync !== 'boolean' ||
          typeof item.supportsMediaIntegration !== 'boolean' ||
          typeof item.hasMotion !== 'boolean' ||
          !item.audioMeta ||
          typeof item.audioMeta.visualizerType !== 'string' ||
          typeof item.audioMeta.style !== 'string' ||
          typeof item.audioMeta.widgetCount !== 'number';
        if (!needsBackfill) return;

        const sourceDir = match?.folderDir || item.sourceDir || '';
        const meta = resolveAudioMotionMetadata(
          match || (sourceDir ? { folderDir: sourceDir, type: item.originalType || item.kind } : null),
          item.kind
        );
        item.supportsAudioSync = meta.supportsAudioSync;
        item.supportsMediaIntegration = meta.supportsMediaIntegration;
        item.hasMotion = meta.hasMotion;
        item.audioMeta = meta.audioMeta;
        if (!item.sourceDir && sourceDir) item.sourceDir = sourceDir;
        dirty = true;
      };

      if (item.hasCustomVideo || item.capturedFromWe) {
        backfillAudioMotion();
        continue;
      }

      const isLegacyPreview =
        item.kind === 'scene-preview' ||
        (item.originalType === 'scene' && item.mediaRel === item.previewRel);
      const isSceneImage = item.kind === 'scene-image';
      const isSceneSpritesheet = item.kind === 'scene-spritesheet';
      const isSceneBundle = item.kind === 'scene-bundle';
      const isSceneLive = item.kind === 'scene-live';

      if (!isLegacyPreview && !isSceneImage && !isSceneSpritesheet && !isSceneBundle && !isSceneLive) {
        backfillAudioMotion();
        continue;
      }

      const itemDir = path.join(this.wallpapersDir, item.id);
      if (!isPathInside(this.wallpapersDir, itemDir)) {
        backfillAudioMotion();
        continue;
      }

      const currentVersion = Number(item.extractorVersion) || 0;
      const isOversizedStatic =
        isSceneImage &&
        ((Number(item.width) || 0) > MAX_SCENE_STATIC_WIDTH ||
          (Number(item.height) || 0) > MAX_SCENE_STATIC_HEIGHT);
      const isBrokenSpritesheet =
        isSceneSpritesheet &&
        (!item.spritesheet || !Array.isArray(item.spritesheet.frames) || item.spritesheet.frames.length === 0);
      const isBrokenLiveScene =
        isSceneLive &&
        (!item.manifestRel || !fs.existsSync(path.join(itemDir, item.manifestRel)));

      if (
        !isLegacyPreview &&
        !isSceneBundle &&
        currentVersion >= SCENE_EXTRACTOR_VERSION &&
        !isOversizedStatic &&
        !isBrokenSpritesheet &&
        !isBrokenLiveScene
      ) {
        backfillAudioMotion();
        continue;
      }

      const sourceDir =
        match?.folderDir ||
        (item.sourceDir && hasScenePkgInDir(item.sourceDir) ? item.sourceDir : '');
      if (!sourceDir || !hasScenePkgInDir(sourceDir)) {
        backfillAudioMotion();
        continue;
      }

      try {
        fs.mkdirSync(itemDir, { recursive: true });
        const oldMediaRel = item.mediaRel;

        const extracted = extractSceneBundle(sourceDir, itemDir);
        if (!extracted || !extracted.mediaRel) {
          backfillAudioMotion();
          continue;
        }

        const mediaRel = extracted.mediaRel;
        const absPath = extracted.filePath || path.join(itemDir, mediaRel);

        // Remove stale scene-bg.* file if extension changed (never delete previewRel)
        if (
          oldMediaRel &&
          oldMediaRel !== mediaRel &&
          oldMediaRel !== item.previewRel &&
          oldMediaRel.startsWith('scene-bg.')
        ) {
          const oldPath = path.resolve(itemDir, oldMediaRel);
          if (isPathInside(itemDir, oldPath) && fs.existsSync(oldPath)) {
            fs.rmSync(oldPath, { force: true });
          }
        }

        // Remove leftover bundle artifacts when scene is not scene-live (e.g. static scene-image, pure spritesheet, or video)
        if (extracted.kind !== 'scene-live') {
          const staleBundle = path.join(itemDir, 'scene-bundle.json');
          if (fs.existsSync(staleBundle)) fs.rmSync(staleBundle, { force: true });
          const staleAssets = path.join(itemDir, 'assets');
          if (fs.existsSync(staleAssets)) fs.rmSync(staleAssets, { recursive: true, force: true });
        }

        item.kind = extracted.kind;
        item.mediaRel = mediaRel;
        item.filePath = absPath;
        item.sourceDir = sourceDir;
        item.sizeBytes = extracted.sizeBytes || 0;
        item.extractorVersion = SCENE_EXTRACTOR_VERSION;
        item.supportsAudioSync = Boolean(extracted.supportsAudioSync);
        item.supportsMediaIntegration = Boolean(extracted.supportsMediaIntegration);
        item.hasMotion = isMotionWallpaperKind(extracted.kind);
        item.audioMeta = normalizeAudioMeta(extracted.audioMeta, extracted.supportsAudioSync, extracted.kind);
        if (extracted.width > 0 && extracted.height > 0) {
          item.width = extracted.width;
          item.height = extracted.height;
        }

        if (extracted.kind === 'scene-live') {
          item.manifestRel = extracted.manifestRel || 'scene-bundle.json';
          if (extracted.bundlePath) item.bundlePath = extracted.bundlePath;
          if (extracted.assetDir) item.assetDir = extracted.assetDir;
          else delete item.assetDir;
          if (extracted.sceneStats) item.sceneStats = extracted.sceneStats;
          delete item.spritesheet;
        } else {
          delete item.manifestRel;
          delete item.bundlePath;
          delete item.assetDir;
          delete item.sceneStats;
          if (
            extracted.kind === 'scene-spritesheet' &&
            extracted.spritesheet &&
            Array.isArray(extracted.spritesheet.frames) &&
            extracted.spritesheet.frames.length > 0
          ) {
            item.spritesheet = extracted.spritesheet;
          } else {
            delete item.spritesheet;
          }
        }

        upgraded++;
        dirty = true;
      } catch {
        // Non-fatal: keep existing media
      }
    }

    if (dirty) {
      this.save();
    }
    return upgraded;
  }

  /**
   * Resolves a Vault media relative path safely inside the item's directory.
   */
  resolveMediaFile(vaultId, relPath) {
    const item = this.get(vaultId);
    if (!item) return null;
    const itemDir = path.join(this.wallpapersDir, item.id);
    const cleaned = String(relPath || item.mediaRel).replace(/^[/\\]+/, '');
    const candidate = path.resolve(itemDir, cleaned);
    if (!isPathInside(itemDir, candidate)) return null;
    try {
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return null;
      return {
        filePath: candidate,
        mimeType: getMimeType(candidate),
      };
    } catch {
      return null;
    }
  }

  /**
   * Resolves a scene-bundle.json file safely inside the item's directory.
   */
  resolveBundleFile(vaultId) {
    const item = this.get(vaultId);
    if (!item) return null;
    const itemDir = path.join(this.wallpapersDir, item.id);
    const candidates = [];
    if (item.manifestRel && typeof item.manifestRel === 'string') {
      candidates.push(path.resolve(itemDir, item.manifestRel.replace(/^[/\\]+/, '')));
    }
    if (item.bundlePath && typeof item.bundlePath === 'string') {
      candidates.push(path.resolve(item.bundlePath));
    }
    candidates.push(path.join(itemDir, 'scene-bundle.json'));

    for (const candidate of candidates) {
      if (!isPathInside(itemDir, candidate)) continue;
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            filePath: candidate,
            mimeType: 'application/json; charset=utf-8',
          };
        }
      } catch {
        // Ignore
      }
    }
    return null;
  }

  /**
   * Resolves a single extracted scene asset filename strictly inside the item's assetDir
   * (or the item's exact `mediaRel` baseImage when requested by basename).
   */
  resolveAssetFile(vaultId, filename) {
    const item = this.get(vaultId);
    if (!item) return null;
    if (!filename || typeof filename !== 'string') return null;
    if (filename.includes('/') || filename.includes('\\') || filename.includes('..') || filename.includes('\0')) {
      return null;
    }

    const itemDir = path.join(this.wallpapersDir, item.id);
    const assetDirs = [];
    if (item.assetDir && typeof item.assetDir === 'string') {
      const resolvedDir = path.resolve(item.assetDir);
      if (isPathInside(itemDir, resolvedDir)) assetDirs.push(resolvedDir);
    }
    const defaultAssetDir = path.join(itemDir, 'assets');
    if (!assetDirs.includes(defaultAssetDir)) assetDirs.push(defaultAssetDir);

    for (const dir of assetDirs) {
      const candidate = path.resolve(dir, filename);
      if (!isPathInside(dir, candidate)) continue;
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            filePath: candidate,
            mimeType: getMimeType(candidate),
          };
        }
      } catch {
        // Ignore
      }
    }

    // Allow resolving exact baseImage filename (e.g. scene-bg.png) cleanly from itemDir
    if (item.mediaRel && filename === item.mediaRel) {
      const baseCandidate = path.resolve(itemDir, filename);
      if (isPathInside(itemDir, baseCandidate)) {
        try {
          if (fs.existsSync(baseCandidate) && fs.statSync(baseCandidate).isFile()) {
            return {
              filePath: baseCandidate,
              mimeType: getMimeType(baseCandidate),
            };
          }
        } catch {
          // Ignore
        }
      }
    }
    return null;
  }
}

/**
 * Watches Steam 431960 Workshop directories for newly subscribed wallpapers.
 */
export function createWorkshopWatcher(workshopDirs, onChange) {
  const watchers = [];
  let timer = null;

  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      onChange();
    }, 500);
  };

  for (const dir of workshopDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const w = fs.watch(dir, { persistent: false }, trigger);
      w.on('error', () => {});
      watchers.push(w);
    } catch {
      // Ignore watch failures
    }
  }

  return {
    close() {
      clearTimeout(timer);
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // Ignore
        }
      }
    },
  };
}
