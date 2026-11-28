import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { VIDEO_PROFILES, resolveVideoProfile } from './resource-advisor.mjs';
import { decodePngToRgba } from './scene-pkg-extractor.mjs';

export const ECO_RECOMMENDED_BYTES = 15 * 1024 * 1024; // 15 MiB
export const THUMB_THRESHOLD_BYTES = 250 * 1024; // 250 KiB
export { VIDEO_PROFILES, resolveVideoProfile };

const ALLOWED_PRESETS = new Set(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']);

let cachedFfmpegPath = null;
let cachedFfmpegCheckedAt = 0;
const FFMPEG_PROBE_TTL_MS = 60000;

/**
 * Discovers system `ffmpeg` binary without external dependencies or hardcoded personal paths.
 */
export function findFfmpegPath(options = {}) {
  const env = options.env || process.env;
  const force = options.force === true;
  if (typeof options.ffmpegPath === 'string') {
    return options.ffmpegPath && fs.existsSync(options.ffmpegPath) ? options.ffmpegPath : '';
  }

  const now = Date.now();
  if (!force && !options.env && cachedFfmpegPath !== null && now - cachedFfmpegCheckedAt < FFMPEG_PROBE_TTL_MS) {
    if (!cachedFfmpegPath || fs.existsSync(cachedFfmpegPath)) {
      return cachedFfmpegPath;
    }
  }

  let found = '';
  if (process.platform === 'win32') {
    const localApp = env.LOCALAPPDATA || '';
    const wingetCandidate = localApp ? path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe') : '';
    if (wingetCandidate && fs.existsSync(wingetCandidate)) {
      found = wingetCandidate;
    } else {
      try {
        const out = execFileSync('where.exe', ['ffmpeg'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
          windowsHide: true,
        });
        found =
          out
            .split(/\r?\n/)
            .map((s) => s.trim())
            .find((s) => s && fs.existsSync(s)) || '';
      } catch {
        found = '';
      }
    }
  } else {
    for (const candidate of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg']) {
      if (fs.existsSync(candidate)) {
        found = candidate;
        break;
      }
    }
    if (!found) {
      try {
        const out = execFileSync('which', ['ffmpeg'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
        }).trim();
        if (out && fs.existsSync(out)) found = out;
      } catch {
        found = '';
      }
    }
  }

  if (!options.env) {
    cachedFfmpegPath = found;
    cachedFfmpegCheckedAt = now;
  }
  return found;
}

export function isFfmpegAvailable(options = {}) {
  return Boolean(findFfmpegPath(options));
}

function buildScaleFilter(maxWidth, maxHeight, fps) {
  const safeW = Math.max(640, Math.min(3840, Math.round(Number(maxWidth) || 1920))) & ~1;
  const safeFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 30)));
  if (Number(maxHeight) > 0) {
    const safeH = Math.max(360, Math.min(2160, Math.round(Number(maxHeight)))) & ~1;
    return `scale='min(${safeW},iw)':'min(${safeH},ih)':force_original_aspect_ratio=decrease:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=${safeFps}`;
  }
  return `scale='min(${safeW},iw)':-2:flags=lanczos,fps=${safeFps}`;
}

/**
 * Builds deterministic, faststart H.264 Eco transcode arguments (strips silent audio,
 * caps resolution/fps per selected VIDEO_PROFILES preset, yuv420p + faststart).
 */
export function buildEcoVideoArgs(inputPath, outputPath, options = {}) {
  const prof = options.profile ? resolveVideoProfile(options.profile, options.hardware) : null;
  const maxWidth = Number(options.maxWidth) || prof?.maxWidth || 1920;
  const maxHeight = Number(options.maxHeight) || prof?.maxHeight || 0;
  const fps = Math.max(15, Math.min(60, Math.round(Number(options.fps) || prof?.fps || 30)));
  const crf = Math.max(18, Math.min(32, Math.round(Number(options.crf) || prof?.crf || 23)));
  const preset = ALLOWED_PRESETS.has(options.preset) ? options.preset : 'fast';

  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    path.resolve(inputPath),
    '-map',
    '0:v:0',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    buildScaleFilter(maxWidth, maxHeight, fps),
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-y',
    path.resolve(outputPath),
  ];
}

/**
 * Builds ffmpeg arguments to pipe cropped raw RGBA frames from a spritesheet into an Eco H.264 MP4.
 */
export function buildSpritesheetVideoArgs({
  frameWidth,
  frameHeight,
  inputFps,
  outputPath,
  profile,
  hardware,
  maxWidth,
  maxHeight,
  fps,
  crf,
  preset,
}) {
  const prof = profile ? resolveVideoProfile(profile, hardware) : null;
  const safeMaxW = Number(maxWidth) || prof?.maxWidth || 1920;
  const safeMaxH = Number(maxHeight) || prof?.maxHeight || 1080;
  const targetFps = Math.max(15, Math.min(60, Math.round(Number(fps) || prof?.fps || 30)));
  const safeInFps = Math.max(1, Math.min(60, Math.round(Number(inputFps) || 15)));
  const outFps = Math.min(targetFps, safeInFps);
  const safeCrf = Math.max(18, Math.min(32, Math.round(Number(crf) || prof?.crf || 23)));
  const safePreset = ALLOWED_PRESETS.has(preset) ? preset : 'fast';

  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${Math.max(2, Math.round(frameWidth))}x${Math.max(2, Math.round(frameHeight))}`,
    '-r',
    String(safeInFps),
    '-i',
    'pipe:0',
    '-an',
    '-vf',
    `scale='min(${safeMaxW},iw)':'min(${safeMaxH},ih)':force_original_aspect_ratio=decrease:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=${outFps}`,
    '-c:v',
    'libx264',
    '-preset',
    safePreset,
    '-crf',
    String(safeCrf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-y',
    path.resolve(outputPath),
  ];
}

/**
 * Builds ffmpeg arguments to extract a single JPEG thumbnail from any video or large image.
 */
export function buildThumbnailArgs(inputPath, outputPath, options = {}) {
  const maxWidth = Math.max(120, Math.min(960, Math.round(Number(options.maxWidth) || 480))) & ~1;
  const quality = Math.max(2, Math.min(12, Math.round(Number(options.quality) || 4)));
  const rawSeek = Number(options.seekSec);
  const seekSec = Number.isFinite(rawSeek) && rawSeek > 0 ? Math.min(10, rawSeek) : 0;

  return [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(seekSec > 0 ? ['-ss', String(seekSec)] : []),
    '-i',
    path.resolve(inputPath),
    '-map',
    '0:v:0',
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${maxWidth},iw)':-2:flags=lanczos`,
    '-q:v',
    String(quality),
    '-y',
    path.resolve(outputPath),
  ];
}

function runFfmpegAtomic({ ffmpegPath, args, tmpPath, outputPath, minBytes = 256, timeoutMs = 180000, onStdin = null }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const proc = spawn(ffmpegPath, args, {
      stdio: [onStdin ? 'pipe' : 'ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

    let stderr = '';
    let settled = false;

    const cleanupTmp = () => {
      try {
        if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        proc.kill();
      } catch {
        // Ignore
      }
      cleanupTmp();
      reject(err);
    };

    const timer = setTimeout(() => {
      const err = new Error(`ffmpeg timed out after ${timeoutMs}ms`);
      err.code = 'FFMPEG_TIMEOUT';
      fail(err);
    }, timeoutMs);
    timer.unref?.();

    proc.stderr?.on('data', (chunk) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });

    if (onStdin && proc.stdin) {
      proc.stdin.on('error', () => {
        // Ignore EPIPE when ffmpeg exits early; close handler reports stderr
      });
      Promise.resolve()
        .then(() => onStdin(proc.stdin))
        .then(() => {
          try {
            proc.stdin.end();
          } catch {
            // Ignore
          }
        })
        .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
    }

    proc.on('error', (err) => {
      fail(new Error(`ffmpeg spawn failed: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (settled) return;
      clearTimeout(timer);
      if (code !== 0) {
        const err = new Error(`ffmpeg exited with code ${code}: ${stderr.trim() || 'unknown error'}`);
        err.code = 'FFMPEG_FAILED';
        fail(err);
        return;
      }
      try {
        if (!fs.existsSync(tmpPath)) {
          const err = new Error('ffmpeg did not produce output file');
          err.code = 'FFMPEG_EMPTY';
          fail(err);
          return;
        }
        const stat = fs.statSync(tmpPath);
        if (!stat.isFile() || stat.size < minBytes) {
          const err = new Error(`ffmpeg produced undersized output (${stat.size} bytes)`);
          err.code = 'FFMPEG_EMPTY';
          fail(err);
          return;
        }
        try {
          fs.renameSync(tmpPath, outputPath);
        } catch {
          fs.copyFileSync(tmpPath, outputPath);
          cleanupTmp();
        }
        const finalStat = fs.statSync(outputPath);
        settled = true;
        resolve({ outputPath, sizeBytes: finalStat.size });
      } catch (err) {
        fail(err);
      }
    });
  });
}

/**
 * Non-destructively transcodes a heavy video (or animated GIF/WebP) wallpaper into an Eco H.264 MP4 proxy.
 */
export async function transcodeEcoVideo(options = {}) {
  const { inputPath, outputPath, profile, hardware, maxWidth, maxHeight, fps, crf, preset, timeoutMs = 180000 } = options;
  if (!inputPath || !fs.existsSync(inputPath)) {
    const err = new Error('Source video file not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const srcStat = fs.statSync(inputPath);
  if (!srcStat.isFile() || srcStat.size === 0) {
    const err = new Error('Source video file is empty');
    err.code = 'INVALID_SOURCE';
    throw err;
  }

  const ffmpeg = findFfmpegPath({ ffmpegPath: options.ffmpegPath });
  if (!ffmpeg) {
    const err = new Error('ffmpeg not found on PATH; install ffmpeg to enable Eco video optimization.');
    err.code = 'MISSING_FFMPEG';
    throw err;
  }

  const resolvedOut = path.resolve(outputPath);
  const tmpOut = `${resolvedOut}.tmp-${process.pid}-${Date.now()}.mp4`;
  const args = buildEcoVideoArgs(inputPath, tmpOut, { profile, hardware, maxWidth, maxHeight, fps, crf, preset });

  const result = await runFfmpegAtomic({
    ffmpegPath: ffmpeg,
    args,
    tmpPath: tmpOut,
    outputPath: resolvedOut,
    minBytes: 1024,
    timeoutMs,
  });

  const originalSizeBytes = srcStat.size;
  const ecoSizeBytes = result.sizeBytes;
  const savedBytes = Math.max(0, originalSizeBytes - ecoSizeBytes);

  return {
    outputPath: result.outputPath,
    originalSizeBytes,
    ecoSizeBytes,
    savedBytes,
  };
}

/**
 * Converts a Wallpaper Engine `scene-spritesheet` PNG atlas directly into a hardware-decoded
 * looping Eco H.264 MP4, eliminating multi-dozen-MB uncompressed RGBA atlas VRAM and 2D canvas repaints.
 */
export async function convertSpritesheetToVideo(options = {}) {
  const {
    inputPath,
    spritesheet,
    outputPath,
    profile,
    hardware,
    maxWidth,
    maxHeight,
    fps,
    crf,
    preset,
    timeoutMs = 120000,
  } = options;

  if (!inputPath || !fs.existsSync(inputPath)) {
    const err = new Error('Spritesheet atlas file not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const frames = Array.isArray(spritesheet?.frames) ? spritesheet.frames : [];
  if (frames.length === 0) {
    const err = new Error('Spritesheet metadata contains no frames');
    err.code = 'INVALID_SOURCE';
    throw err;
  }

  const ffmpeg = findFfmpegPath({ ffmpegPath: options.ffmpegPath });
  if (!ffmpeg) {
    const err = new Error('ffmpeg not found on PATH; install ffmpeg to convert spritesheets to video.');
    err.code = 'MISSING_FFMPEG';
    throw err;
  }

  const srcStat = fs.statSync(inputPath);
  const atlasBuf = fs.readFileSync(inputPath);
  const decoded = decodePngToRgba(atlasBuf);
  if (!decoded || !decoded.rgba || decoded.width <= 0 || decoded.height <= 0) {
    const err = new Error('Spritesheet atlas is not a valid PNG image');
    err.code = 'INVALID_SOURCE';
    throw err;
  }

  const frameW = Math.max(2, Math.min(decoded.width, Math.round(Number(frames[0].width) || decoded.width)));
  const frameH = Math.max(2, Math.min(decoded.height, Math.round(Number(frames[0].height) || decoded.height)));

  let totalDurSec = 0;
  for (const f of frames) {
    const d = Number(f?.duration);
    totalDurSec += Number.isFinite(d) && d > 0 ? d : 0.1;
  }
  const avgDurSec = totalDurSec / frames.length;
  const inputFps = Math.max(1, Math.min(60, Math.round(1 / Math.max(0.016, avgDurSec))));
  // Repeat short cycles to >= 2.0s so hardware <video loop> plays seamlessly without micro-stutter
  const repeatCycles = Math.max(1, Math.min(8, Math.ceil(2.0 / Math.max(0.1, totalDurSec))));

  const croppedFrames = frames.map((f) => {
    const sx = Math.max(0, Math.min(decoded.width - 1, Math.round(Number(f.x) || 0)));
    const sy = Math.max(0, Math.min(decoded.height - 1, Math.round(Number(f.y) || 0)));
    const cw = Math.min(frameW, decoded.width - sx);
    const ch = Math.min(frameH, decoded.height - sy);
    const out = Buffer.alloc(frameW * frameH * 4);
    const rowBytes = cw * 4;
    for (let y = 0; y < ch; y++) {
      const srcStart = ((sy + y) * decoded.width + sx) * 4;
      decoded.rgba.copy(out, y * frameW * 4, srcStart, srcStart + rowBytes);
    }
    return out;
  });

  const resolvedOut = path.resolve(outputPath);
  const tmpOut = `${resolvedOut}.tmp-${process.pid}-${Date.now()}.mp4`;
  const args = buildSpritesheetVideoArgs({
    frameWidth: frameW,
    frameHeight: frameH,
    inputFps,
    outputPath: tmpOut,
    profile,
    hardware,
    maxWidth,
    maxHeight,
    fps,
    crf,
    preset,
  });

  const result = await runFfmpegAtomic({
    ffmpegPath: ffmpeg,
    args,
    tmpPath: tmpOut,
    outputPath: resolvedOut,
    minBytes: 1024,
    timeoutMs,
    onStdin: async (stdin) => {
      for (let cycle = 0; cycle < repeatCycles; cycle++) {
        for (const frameBuf of croppedFrames) {
          if (!stdin.write(frameBuf)) {
            await new Promise((res) => stdin.once('drain', res));
          }
        }
      }
    },
  });

  return {
    outputPath: result.outputPath,
    originalSizeBytes: srcStat.size,
    ecoSizeBytes: result.sizeBytes,
    savedBytes: Math.max(0, srcStat.size - result.sizeBytes),
    frameCount: frames.length,
    inputFps,
  };
}

/**
 * Generates a cached JPEG thumbnail atomically via ffmpeg.
 * When `seekSec > 0` and `fallbackToFirstFrame` is enabled, automatically falls back to frame 0
 * if the clip is shorter than `seekSec` or fast-seek yields an empty frame.
 */
export async function generateThumbnailFile(options = {}) {
  const {
    inputPath,
    outputPath,
    maxWidth = 480,
    quality = 4,
    seekSec = 0,
    fallbackToFirstFrame = false,
    timeoutMs = 15000,
  } = options;
  if (!inputPath || !fs.existsSync(inputPath)) {
    const err = new Error('Thumbnail source file not found');
    err.code = 'NOT_FOUND';
    throw err;
  }

  const ffmpeg = findFfmpegPath({ ffmpegPath: options.ffmpegPath });
  if (!ffmpeg) {
    const err = new Error('ffmpeg not found on PATH');
    err.code = 'MISSING_FFMPEG';
    throw err;
  }

  const resolvedOut = path.resolve(outputPath);
  const runOnce = (targetSeek) => {
    const tmpOut = `${resolvedOut}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}.jpg`;
    const args = buildThumbnailArgs(inputPath, tmpOut, { maxWidth, quality, seekSec: targetSeek });
    return runFfmpegAtomic({
      ffmpegPath: ffmpeg,
      args,
      tmpPath: tmpOut,
      outputPath: resolvedOut,
      minBytes: 128,
      timeoutMs,
    });
  };

  const primarySeek = Number.isFinite(Number(seekSec)) && Number(seekSec) > 0 ? Number(seekSec) : 0;
  try {
    return await runOnce(primarySeek);
  } catch (err) {
    if (primarySeek > 0 && fallbackToFirstFrame) {
      return await runOnce(0);
    }
    throw err;
  }
}
