import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  VIDEO_PROFILES,
  analyzeVaultWallpapers,
  analyzeWallpaperRisk,
  classifyGpuAdapter,
  classifyHardwareTier,
  clearHardwareProfileCache,
  detectHardwareProfile,
  findFfprobePath,
  parseImageHeader,
  parseImageHeaderBuffer,
  parseWindowsGpuProbePayload,
  probeMediaMetadata,
  resolveVideoProfile,
} from '../src/wallpaper/resource-advisor.mjs';

// ---------------------------------------------------------------------------
// Synthetic Binary Fixture Builders (Zero External Dependencies)
// ---------------------------------------------------------------------------

function makePngBuffer(width, height, { apngFrames = 0 } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    // CRC placeholder (header parser only checks chunk layout)
    out.writeUInt32BE(0, 8 + data.length);
    return out;
  };
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA

  const chunks = [sig, makeChunk('IHDR', ihdrData)];
  if (apngFrames > 0) {
    const actlData = Buffer.alloc(8);
    actlData.writeUInt32BE(apngFrames, 0);
    actlData.writeUInt32BE(0, 4);
    chunks.push(makeChunk('acTL', actlData));
  }
  chunks.push(makeChunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])));
  chunks.push(makeChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function makeJpegBuffer(width, height, { app1PaddingBytes = 64 } = {}) {
  const soi = Buffer.from([0xff, 0xd8]);
  // APP1 EXIF dummy segment to verify marker skipping
  const app1Len = 2 + app1PaddingBytes;
  const app1 = Buffer.alloc(2 + app1Len);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(app1Len, 2);

  // SOF0 baseline marker (0xFFC0)
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2); // length
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // components

  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app1, sof0, eoi]);
}

function makeGifBuffer(width, height, { frames = 1, delayCs = 5 } = {}) {
  const parts = [];
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0, 6, 'ascii');
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = 0x80; // Global Color Table flag = 1, size = 2 entries (6 bytes)
  header[11] = 0;
  header[12] = 0;
  parts.push(header);
  parts.push(Buffer.alloc(6)); // 2 RGB entries

  for (let i = 0; i < frames; i++) {
    // Graphic Control Extension (0x21 0xF9)
    const gce = Buffer.from([0x21, 0xf9, 0x04, 0x00, delayCs & 0xff, (delayCs >> 8) & 0xff, 0x00, 0x00]);
    parts.push(gce);

    // Image Descriptor (0x2C)
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    desc[9] = 0x00; // no LCT
    parts.push(desc);

    // LZW min code size + 1 sub-block of 2 bytes + terminator 0x00
    parts.push(Buffer.from([0x02, 0x02, 0x4c, 0x01, 0x00]));
  }

  parts.push(Buffer.from([0x3b])); // Trailer
  return Buffer.concat(parts);
}

function makeWebpChunk(fourCC, payload) {
  const pad = payload.length & 1;
  const out = Buffer.alloc(8 + payload.length + pad);
  out.write(fourCC, 0, 4, 'ascii');
  out.writeUInt32LE(payload.length, 4);
  payload.copy(out, 8);
  return out;
}

function makeWebpBuffer({ mode = 'vp8', width = 1920, height = 1080, animFrames = 0 } = {}) {
  const chunks = [];
  if (mode === 'vp8') {
    const payload = Buffer.alloc(10);
    payload[0] = 0x00; // keyframe
    payload[3] = 0x9d;
    payload[4] = 0x01;
    payload[5] = 0x2a;
    payload.writeUInt16LE(width & 0x3fff, 6);
    payload.writeUInt16LE(height & 0x3fff, 8);
    chunks.push(makeWebpChunk('VP8 ', payload));
  } else if (mode === 'vp8l') {
    const payload = Buffer.alloc(5);
    payload[0] = 0x2f;
    const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
    payload.writeUInt32LE(packed >>> 0, 1);
    chunks.push(makeWebpChunk('VP8L', payload));
  } else if (mode === 'vp8x') {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = animFrames > 0 ? 0x02 : 0x00; // bit 1 = Animation
    const wMinus1 = width - 1;
    const hMinus1 = height - 1;
    vp8x[4] = wMinus1 & 0xff;
    vp8x[5] = (wMinus1 >> 8) & 0xff;
    vp8x[6] = (wMinus1 >> 16) & 0xff;
    vp8x[7] = hMinus1 & 0xff;
    vp8x[8] = (hMinus1 >> 8) & 0xff;
    vp8x[9] = (hMinus1 >> 16) & 0xff;
    chunks.push(makeWebpChunk('VP8X', vp8x));
    if (animFrames > 0) {
      chunks.push(makeWebpChunk('ANIM', Buffer.alloc(6)));
      for (let i = 0; i < animFrames; i++) {
        const anmf = Buffer.alloc(16);
        // 50ms frame duration at bytes 12..14
        anmf[12] = 50;
        anmf[13] = 0;
        anmf[14] = 0;
        chunks.push(makeWebpChunk('ANMF', anmf));
      }
    }
  }

  const body = Buffer.concat(chunks);
  const riff = Buffer.alloc(12 + body.length);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 4, 'ascii');
  body.copy(riff, 12);
  return riff;
}

// ---------------------------------------------------------------------------
// 1. VIDEO_PROFILES & Profile Resolution
// ---------------------------------------------------------------------------

test('VIDEO_PROFILES exposes exact Eco/Balanced/High profile definitions and resolveVideoProfile works', () => {
  assert.deepEqual(Object.keys(VIDEO_PROFILES), ['eco-720p24', 'balanced-1080p30', 'high-1440p30']);

  assert.equal(VIDEO_PROFILES['eco-720p24'].maxWidth, 1280);
  assert.equal(VIDEO_PROFILES['eco-720p24'].maxHeight, 720);
  assert.equal(VIDEO_PROFILES['eco-720p24'].fps, 24);
  assert.equal(VIDEO_PROFILES['eco-720p24'].crf, 25);

  assert.equal(VIDEO_PROFILES['balanced-1080p30'].maxWidth, 1920);
  assert.equal(VIDEO_PROFILES['balanced-1080p30'].maxHeight, 1080);
  assert.equal(VIDEO_PROFILES['balanced-1080p30'].fps, 30);
  assert.equal(VIDEO_PROFILES['balanced-1080p30'].crf, 23);

  assert.equal(VIDEO_PROFILES['high-1440p30'].maxWidth, 2560);
  assert.equal(VIDEO_PROFILES['high-1440p30'].maxHeight, 1440);
  assert.equal(VIDEO_PROFILES['high-1440p30'].fps, 30);
  assert.equal(VIDEO_PROFILES['high-1440p30'].crf, 22);

  for (const profile of Object.values(VIDEO_PROFILES)) {
    assert.ok(profile.labelEn.length > 0);
    assert.ok(profile.labelVi.length > 0);
  }

  assert.equal(resolveVideoProfile('auto', { recommendedVideoProfile: 'eco-720p24' }).id, 'eco-720p24');
  assert.equal(resolveVideoProfile('high-1440p30', { recommendedVideoProfile: 'eco-720p24' }).id, 'high-1440p30');
  assert.equal(resolveVideoProfile('unknown-id', null).id, 'balanced-1080p30');
});

// ---------------------------------------------------------------------------
// 2. Hardware Tiers, GPU Classification & Registry 64-bit VRAM Merge
// ---------------------------------------------------------------------------

test('classifyGpuAdapter and classifyHardwareTier cover all 4 tiers accurately', () => {
  // GPU adapter taxonomy
  assert.deepEqual(classifyGpuAdapter('NVIDIA GeForce RTX 4060 Laptop GPU'), { isBasicDisplay: false, isIntegrated: false });
  assert.deepEqual(classifyGpuAdapter('AMD Radeon RX 7800 XT'), { isBasicDisplay: false, isIntegrated: false });
  assert.deepEqual(classifyGpuAdapter('Intel(R) Arc(TM) A770 Graphics'), { isBasicDisplay: false, isIntegrated: false });
  assert.deepEqual(classifyGpuAdapter('Intel(R) UHD Graphics'), { isBasicDisplay: false, isIntegrated: true });
  assert.deepEqual(classifyGpuAdapter('Intel(R) Iris(R) Xe Graphics'), { isBasicDisplay: false, isIntegrated: true });
  assert.deepEqual(classifyGpuAdapter('AMD Radeon(TM) Graphics'), { isBasicDisplay: false, isIntegrated: true });
  assert.deepEqual(classifyGpuAdapter('Microsoft Basic Display Adapter'), { isBasicDisplay: true, isIntegrated: true });

  // Tier 1: low (<= 8GB RAM or <= 2GB VRAM or basic display)
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 8, vramMb: 4096, isIntegrated: false, displayWidth: 1920, displayHeight: 1080 }),
    { tier: 'low', recommendedVideoProfile: 'eco-720p24' }
  );
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 16, vramMb: 2048, isIntegrated: true, displayWidth: 1920, displayHeight: 1080 }),
    { tier: 'low', recommendedVideoProfile: 'eco-720p24' }
  );
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 32, vramMb: 8192, isBasicDisplay: true, isIntegrated: true, displayWidth: 1920, displayHeight: 1080 }),
    { tier: 'low', recommendedVideoProfile: 'eco-720p24' }
  );

  // Tier 2: mid (<= 16GB RAM or iGPU or 4GB VRAM)
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 16, vramMb: 8192, isIntegrated: false, displayWidth: 2560, displayHeight: 1440 }),
    { tier: 'mid', recommendedVideoProfile: 'balanced-1080p30' }
  );
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 32, vramMb: 4096, isIntegrated: false, displayWidth: 2560, displayHeight: 1440 }),
    { tier: 'mid', recommendedVideoProfile: 'balanced-1080p30' }
  );
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 32, vramMb: 4096, isIntegrated: true, displayWidth: 1920, displayHeight: 1080 }),
    { tier: 'mid', recommendedVideoProfile: 'balanced-1080p30' }
  );

  // Tier 3: high (> 16GB RAM & >= 6GB discrete VRAM)
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 24, vramMb: 6144, isIntegrated: false, displayWidth: 1920, displayHeight: 1080 }),
    { tier: 'high', recommendedVideoProfile: 'balanced-1080p30' }
  );
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 31.7, vramMb: 8188, isIntegrated: false, displayWidth: 2560, displayHeight: 1440 }),
    { tier: 'high', recommendedVideoProfile: 'high-1440p30' }
  );

  // Tier 4: workstation (>= 32GB RAM & >= 10GB discrete VRAM)
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 31.8, vramMb: 12288, isIntegrated: false, displayWidth: 3840, displayHeight: 2160 }),
    { tier: 'workstation', recommendedVideoProfile: 'high-1440p30' }
  );
  assert.deepEqual(
    classifyHardwareTier({ ramGb: 64, vramMb: 24576, isIntegrated: false, displayWidth: 1920, displayHeight: 1080 }),
    { tier: 'workstation', recommendedVideoProfile: 'balanced-1080p30' }
  );
});

test('parseWindowsGpuProbePayload reads 64-bit qwMemorySize (>4GB) and picks hybrid discrete GPU + highest display', () => {
  const payload = {
    reg: [
      { Desc: 'Intel(R) UHD Graphics', QwMem: null, MemSize: [0, 240, 255, 127] }, // 2048 MB REG_BINARY
      { Desc: 'NVIDIA GeForce RTX 4090', QwMem: 25769803776, MemSize: 4293918720 }, // 24576 MB (24 GB)
    ],
    vc: [
      {
        Name: 'Intel(R) UHD Graphics',
        AdapterRAM: 2147479552,
        CurrentHorizontalResolution: 2560,
        CurrentVerticalResolution: 1440,
        CurrentRefreshRate: 240,
      },
      {
        Name: 'NVIDIA GeForce RTX 4090',
        AdapterRAM: 4293918720, // WMI 32-bit cap (~4 GB)
        CurrentHorizontalResolution: 1920,
        CurrentVerticalResolution: 1080,
        CurrentRefreshRate: 60,
      },
    ],
  };

  const parsed = parseWindowsGpuProbePayload(payload);
  assert.equal(parsed.gpuName, 'NVIDIA GeForce RTX 4090');
  assert.equal(parsed.isIntegrated, false);
  assert.equal(parsed.vramMb, 24576);
  assert.equal(parsed.displayWidth, 2560);
  assert.equal(parsed.displayHeight, 1440);
  assert.equal(parsed.refreshHz, 240);
  assert.equal(parsed.gpus.length, 2);
});

test('detectHardwareProfile handles fallback cleanly and probes real host hardware with caching', () => {
  // Error fallback path
  const fallback = detectHardwareProfile({
    probeWindowsGpu: () => {
      throw new Error('simulated powershell timeout');
    },
  });
  assert.equal(fallback.probeSource, 'fallback');
  assert.ok(fallback.ramGb > 0);
  assert.ok(fallback.cpuCores >= 1);
  assert.equal(fallback.displayWidth, 1920);
  assert.equal(fallback.displayHeight, 1080);

  // Real host detection + cache verification
  clearHardwareProfileCache();
  const real1 = detectHardwareProfile({ forceRefresh: true });
  assert.ok(real1.cpuModel.length > 0);
  assert.ok(real1.cpuCores >= 1);
  assert.ok(real1.ramGb > 0);
  assert.ok(['low', 'mid', 'high', 'workstation'].includes(real1.tier));
  assert.ok(VIDEO_PROFILES[real1.recommendedVideoProfile]);
  assert.ok(real1.displayWidth >= 640);
  assert.ok(real1.displayHeight >= 360);
  assert.ok(real1.refreshHz >= 24);
  if (process.platform === 'win32') {
    assert.equal(real1.probeSource, 'windows-cim-registry');
    assert.ok(real1.gpuName.length > 0 && real1.gpuName !== 'Unknown GPU');
    assert.ok(real1.vramMb > 0);
  }

  const t0 = Date.now();
  const real2 = detectHardwareProfile();
  const elapsedMs = Date.now() - t0;
  assert.equal(real2.detectedAt, real1.detectedAt);
  assert.ok(elapsedMs < 50, `Expected cached hardware profile to return instantly, took ${elapsedMs}ms`);
});

// ---------------------------------------------------------------------------
// 3. Pure-JS Image Header Parser (PNG, APNG, JPEG, GIF, WebP)
// ---------------------------------------------------------------------------

test('parseImageHeaderBuffer parses PNG, APNG, JPEG, static/animated GIF, and VP8/VP8L/VP8X+ANIM WebP with zero subprocesses', () => {
  // Static PNG
  const png = parseImageHeaderBuffer(makePngBuffer(2560, 1440));
  assert.deepEqual(png, {
    format: 'png',
    width: 2560,
    height: 1440,
    isAnimatedImage: false,
    frameCount: 1,
    fps: 0,
    durationSec: 0,
  });

  // Animated APNG
  const apng = parseImageHeaderBuffer(makePngBuffer(800, 450, { apngFrames: 12 }));
  assert.equal(apng.format, 'png');
  assert.equal(apng.isAnimatedImage, true);
  assert.equal(apng.frameCount, 12);

  // JPEG with APP1 EXIF segment
  const jpg = parseImageHeaderBuffer(makeJpegBuffer(3840, 2160, { app1PaddingBytes: 512 }));
  assert.equal(jpg.format, 'jpeg');
  assert.equal(jpg.width, 3840);
  assert.equal(jpg.height, 2160);
  assert.equal(jpg.isAnimatedImage, false);

  // Static GIF (1 frame)
  const staticGif = parseImageHeaderBuffer(makeGifBuffer(800, 600, { frames: 1 }));
  assert.equal(staticGif.format, 'gif');
  assert.equal(staticGif.width, 800);
  assert.equal(staticGif.height, 600);
  assert.equal(staticGif.isAnimatedImage, false);
  assert.equal(staticGif.frameCount, 1);

  // Animated GIF (4 frames @ 5cs = 20 fps, 0.2s)
  const animGif = parseImageHeaderBuffer(makeGifBuffer(1280, 720, { frames: 4, delayCs: 5 }));
  assert.equal(animGif.format, 'gif');
  assert.equal(animGif.width, 1280);
  assert.equal(animGif.height, 720);
  assert.equal(animGif.isAnimatedImage, true);
  assert.equal(animGif.frameCount, 4);
  assert.equal(animGif.fps, 20);
  assert.equal(animGif.durationSec, 0.2);

  // WebP VP8 (lossy)
  const vp8 = parseImageHeaderBuffer(makeWebpBuffer({ mode: 'vp8', width: 1920, height: 1080 }));
  assert.equal(vp8.format, 'webp');
  assert.equal(vp8.width, 1920);
  assert.equal(vp8.height, 1080);
  assert.equal(vp8.isAnimatedImage, false);

  // WebP VP8L (lossless)
  const vp8l = parseImageHeaderBuffer(makeWebpBuffer({ mode: 'vp8l', width: 1440, height: 900 }));
  assert.equal(vp8l.format, 'webp');
  assert.equal(vp8l.width, 1440);
  assert.equal(vp8l.height, 900);
  assert.equal(vp8l.isAnimatedImage, false);

  // Animated WebP (VP8X + ANIM + 3 ANMF frames @ 50ms = 20 fps)
  const animWebp = parseImageHeaderBuffer(makeWebpBuffer({ mode: 'vp8x', width: 1024, height: 576, animFrames: 3 }));
  assert.equal(animWebp.format, 'webp');
  assert.equal(animWebp.width, 1024);
  assert.equal(animWebp.height, 576);
  assert.equal(animWebp.isAnimatedImage, true);
  assert.equal(animWebp.frameCount, 3);
  assert.equal(animWebp.fps, 20);

  // BMP header (positive & negative top-down height)
  const bmpBuf = Buffer.alloc(54);
  bmpBuf[0] = 0x42;
  bmpBuf[1] = 0x4d;
  bmpBuf.writeUInt32LE(40, 14);
  bmpBuf.writeInt32LE(1600, 18);
  bmpBuf.writeInt32LE(-900, 22);
  const bmp = parseImageHeaderBuffer(bmpBuf);
  assert.equal(bmp.format, 'bmp');
  assert.equal(bmp.width, 1600);
  assert.equal(bmp.height, 900);
  assert.equal(bmp.isAnimatedImage, false);

  // AVIF static & animated (avis) ISO BMFF header with ispe box
  const avifFtyp = Buffer.alloc(24);
  avifFtyp.writeUInt32BE(24, 0);
  avifFtyp.write('ftyp', 4, 4, 'ascii');
  avifFtyp.write('avif', 8, 4, 'ascii');
  avifFtyp.write('mif1', 16, 4, 'ascii');
  avifFtyp.write('avif', 20, 4, 'ascii');
  const avifIspe = Buffer.alloc(20);
  avifIspe.writeUInt32BE(20, 0);
  avifIspe.write('ispe', 4, 4, 'ascii');
  avifIspe.writeUInt32BE(2560, 12);
  avifIspe.writeUInt32BE(1440, 16);
  const avif = parseImageHeaderBuffer(Buffer.concat([avifFtyp, avifIspe]));
  assert.equal(avif.format, 'avif');
  assert.equal(avif.width, 2560);
  assert.equal(avif.height, 1440);
  assert.equal(avif.isAnimatedImage, false);

  // Invalid buffers
  assert.equal(parseImageHeaderBuffer(Buffer.from('not an image')), null);
  assert.equal(parseImageHeaderBuffer(Buffer.alloc(0)), null);
});

// ---------------------------------------------------------------------------
// 4. Spritesheet RGBA VRAM & Media Metadata Probing + Disk Cache
// ---------------------------------------------------------------------------

test('probeMediaMetadata computes exact RGBA VRAM for spritesheets (both vault frames[] and cols/rows grid)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-advisor-ss-'));
  try {
    // Vault-style spritesheet with actual PNG atlas on disk (3850x1480)
    const atlasPath = path.join(tmpDir, 'atlas.png');
    fs.writeFileSync(atlasPath, makePngBuffer(3850, 1480));
    const vaultItem = {
      id: 'ss-bonfire',
      kind: 'scene-spritesheet',
      width: 770,
      height: 370,
      spritesheet: {
        atlasWidth: 3850,
        atlasHeight: 1480,
        frames: Array.from({ length: 16 }, () => ({ x: 0, y: 0, width: 770, height: 370, duration: 0.07 })),
      },
    };
    const meta1 = probeMediaMetadata(atlasPath, vaultItem);
    assert.equal(meta1.width, 770);
    assert.equal(meta1.height, 370);
    assert.equal(meta1.atlasWidth, 3850);
    assert.equal(meta1.atlasHeight, 1480);
    assert.equal(meta1.frameCount, 16);
    assert.equal(meta1.decodedRgbaVramMb, Math.round(((3850 * 1480 * 4) / 1048576) * 100) / 100);
    assert.ok(meta1.fps >= 14 && meta1.fps <= 14.5);

    // Grid-style heavy 4x4 1080p spritesheet (7680x4320 = 126.56 MB RGBA VRAM)
    const heavyItem = {
      id: 'ss-heavy',
      kind: 'scene-spritesheet',
      spritesheet: {
        frameWidth: 1920,
        frameHeight: 1080,
        cols: 4,
        rows: 4,
        frames: 16,
        fps: 24,
      },
    };
    const meta2 = probeMediaMetadata('', heavyItem);
    assert.equal(meta2.atlasWidth, 7680);
    assert.equal(meta2.atlasHeight, 4320);
    assert.equal(meta2.decodedRgbaVramMb, 126.56);
    assert.equal(meta2.fps, 24);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('probeMediaMetadata probes images from disk and caches ffprobe video metadata by path|size|mtimeMs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-advisor-probe-'));
  try {
    const gifPath = path.join(tmpDir, 'loop.gif');
    fs.writeFileSync(gifPath, makeGifBuffer(1000, 500, { frames: 3, delayCs: 4 }));
    const parsedHeader = parseImageHeader(gifPath);
    assert.equal(parsedHeader.isAnimatedImage, true);
    assert.equal(parsedHeader.width, 1000);

    const imgMeta = probeMediaMetadata(gifPath, { id: 'gif-1', kind: 'image' });
    assert.equal(imgMeta.probeSource, 'image-header');
    assert.equal(imgMeta.isAnimatedImage, true);
    assert.equal(imgMeta.width, 1000);
    assert.equal(imgMeta.height, 500);

    // Video fallback when ffprobe unavailable
    const vidFallback = probeMediaMetadata(gifPath, { id: 'v-fb', kind: 'video', width: 1920, height: 1080 }, { ffprobePath: '', cachePath: null });
    assert.equal(vidFallback.probeSource, 'fallback');
    assert.equal(vidFallback.width, 1920);

    // Real ffprobe + cache test when ffprobe & ffmpeg exist on host
    const ffprobe = findFfprobePath();
    const ffmpeg = ffprobe ? path.join(path.dirname(ffprobe), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg') : '';
    if (ffprobe && fs.existsSync(ffmpeg)) {
      const mp4Path = path.join(tmpDir, 'tiny.mp4');
      const cachePath = path.join(tmpDir, 'media-probe-cache.json');
      execFileSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=blue:s=320x180:r=24:d=0.5',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-y',
          mp4Path,
        ],
        { stdio: 'ignore', timeout: 10000, windowsHide: true }
      );

      const first = probeMediaMetadata(mp4Path, { id: 'v-real', kind: 'video' }, { ffprobePath: ffprobe, cachePath });
      assert.equal(first.probeSource, 'ffprobe');
      assert.equal(first.cached, false);
      assert.equal(first.width, 320);
      assert.equal(first.height, 180);
      assert.equal(first.fps, 24);
      assert.equal(first.codec, 'h264');
      assert.equal(first.hasAudio, false);
      assert.ok(fs.existsSync(cachePath));

      const second = probeMediaMetadata(mp4Path, { id: 'v-real', kind: 'video' }, { ffprobePath: ffprobe, cachePath });
      assert.equal(second.cached, true);
      assert.equal(second.width, 320);
      assert.equal(second.codec, 'h264');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 5. All 10 Risk Codes & All 6 Conversion Strategies in analyzeWallpaperRisk
// ---------------------------------------------------------------------------

test('analyzeWallpaperRisk detects all 10 risk codes and produces valid bilingual warnings & scores', () => {
  const lowHw = {
    ramGb: 8,
    vramMb: 1024,
    isIntegrated: true,
    displayWidth: 1920,
    displayHeight: 1080,
    refreshHz: 60,
    tier: 'low',
    recommendedVideoProfile: 'eco-720p24',
  };

  // A. Heavy 4K 60fps AV1 video with audio, high blur, ecoMode OFF -> hits 7 risk codes!
  const heavyVideoRisk = analyzeWallpaperRisk(
    { id: 'heavy-vid', kind: 'video', sizeBytes: 120 * 1024 * 1024 },
    {
      width: 3840,
      height: 2160,
      fps: 60,
      codec: 'av1',
      bitrateMbps: 95,
      hasAudio: true,
      durationSec: 10,
      isAnimatedImage: false,
      sizeBytes: 120 * 1024 * 1024,
    },
    lowHw,
    { glassBlurPx: 22, ecoMode: false }
  );
  const vidCodes = new Set(heavyVideoRisk.risks.map((r) => r.code));
  assert.equal(heavyVideoRisk.severity, 'critical');
  assert.ok(heavyVideoRisk.score >= 70 && heavyVideoRisk.score <= 100);
  for (const expected of [
    'oversized-resolution',
    'high-vram-footprint',
    'heavy-file-bitrate',
    'high-fps-decode',
    'non-hw-codec-or-audio',
    'glass-blur-compound',
    'eco-mode-disabled',
  ]) {
    assert.ok(vidCodes.has(expected), `Expected risk code "${expected}", got: ${[...vidCodes].join(', ')}`);
  }
  assert.equal(heavyVideoRisk.conversion.canConvertToVideo, true);
  assert.equal(heavyVideoRisk.conversion.strategy, 'video-eco-transcode');
  assert.equal(heavyVideoRisk.conversion.recommendedProfile, 'eco-720p24');
  assert.ok(heavyVideoRisk.conversion.estimatedSavingsPct >= 70);

  // B. Live Web wallpaper -> hits 'web-continuous-engine' + 'web-capture-video'
  const webRisk = analyzeWallpaperRisk(
    { id: 'web-1', kind: 'web', sizeBytes: 18 * 1024 * 1024 },
    { width: 1920, height: 1080, fps: 60, codec: 'web', sizeBytes: 18 * 1024 * 1024 },
    lowHw,
    { glassBlurPx: 22, ecoMode: true }
  );
  assert.ok(webRisk.risks.some((r) => r.code === 'web-continuous-engine'));
  assert.equal(webRisk.conversion.canConvertToVideo, true);
  assert.equal(webRisk.conversion.strategy, 'web-capture-video');
  assert.ok(webRisk.conversion.estimatedSavingsPct >= 35);

  // C. Heavy Spritesheet -> hits 'spritesheet-rgba-vram' + 'spritesheet-to-video'
  const ssRisk = analyzeWallpaperRisk(
    { id: 'ss-1', kind: 'scene-spritesheet', sizeBytes: 12 * 1024 * 1024 },
    {
      width: 1920,
      height: 1080,
      atlasWidth: 7680,
      atlasHeight: 4320,
      decodedRgbaVramMb: 126.56,
      fps: 24,
      sizeBytes: 12 * 1024 * 1024,
    },
    lowHw,
    { glassBlurPx: 22, ecoMode: true }
  );
  assert.ok(ssRisk.risks.some((r) => r.code === 'spritesheet-rgba-vram'));
  assert.equal(ssRisk.severity, 'critical');
  assert.equal(ssRisk.conversion.canConvertToVideo, true);
  assert.equal(ssRisk.conversion.strategy, 'spritesheet-to-video');
  assert.ok(ssRisk.conversion.estimatedSavingsPct >= 60);

  // D. Animated GIF/WebP -> hits 'animated-image-cpu' + 'animated-image-to-video'
  const animImgRisk = analyzeWallpaperRisk(
    { id: 'gif-heavy', kind: 'image', sizeBytes: 24 * 1024 * 1024 },
    {
      width: 1920,
      height: 1080,
      fps: 20,
      codec: 'gif',
      durationSec: 5,
      isAnimatedImage: true,
      frameCount: 100,
      sizeBytes: 24 * 1024 * 1024,
    },
    lowHw,
    { glassBlurPx: 18, ecoMode: true }
  );
  assert.ok(animImgRisk.risks.some((r) => r.code === 'animated-image-cpu'));
  assert.equal(animImgRisk.conversion.canConvertToVideo, true);
  assert.equal(animImgRisk.conversion.strategy, 'animated-image-to-video');
  assert.ok(animImgRisk.conversion.estimatedSavingsPct >= 30);

  // Verify bilingual strings and sorting across every risk generated above
  for (const res of [heavyVideoRisk, webRisk, ssRisk, animImgRisk]) {
    for (const r of res.risks) {
      assert.ok(r.titleEn && r.titleVi && r.detailEn && r.detailVi, `Missing bilingual copy for ${r.code}`);
    }
    assert.ok(res.conversion.actionLabelEn && res.conversion.actionLabelVi);
  }
});

test('analyzeWallpaperRisk returns safe/none for lightweight static images and eco-optimized videos, and we-scene-capture-video for scenes', () => {
  const highHw = {
    ramGb: 32,
    vramMb: 8192,
    isIntegrated: false,
    displayWidth: 2560,
    displayHeight: 1440,
    refreshHz: 144,
    tier: 'high',
    recommendedVideoProfile: 'high-1440p30',
  };

  // Static 1080p PNG upload
  const staticImg = analyzeWallpaperRisk(
    { id: 'static-1', kind: 'image', sizeBytes: 1.8 * 1024 * 1024 },
    { width: 1920, height: 1080, codec: 'png', isAnimatedImage: false, sizeBytes: 1.8 * 1024 * 1024 },
    highHw,
    { glassBlurPx: 22, ecoMode: true }
  );
  assert.equal(staticImg.severity, 'safe');
  assert.equal(staticImg.score, 0);
  assert.equal(staticImg.risks.length, 0);
  assert.equal(staticImg.conversion.canConvertToVideo, false);
  assert.equal(staticImg.conversion.strategy, 'none');
  assert.equal(staticImg.conversion.estimatedSavingsPct, 0);

  // Already-optimized Eco H.264 1080p30 silent video
  const ecoVid = analyzeWallpaperRisk(
    { id: 'eco-vid', kind: 'video', ecoOptimized: true, sizeBytes: 4 * 1024 * 1024 },
    {
      width: 1920,
      height: 1080,
      fps: 30,
      codec: 'h264',
      bitrateMbps: 3.2,
      hasAudio: false,
      durationSec: 10,
      isAnimatedImage: false,
      sizeBytes: 4 * 1024 * 1024,
    },
    highHw,
    { glassBlurPx: 0, ecoMode: true }
  );
  assert.equal(ecoVid.severity, 'safe');
  assert.equal(ecoVid.conversion.canConvertToVideo, false);
  assert.equal(ecoVid.conversion.strategy, 'none');

  // Wallpaper Engine scene-image -> offers we-scene-capture-video with honest 0% savings vs static
  const sceneImg = analyzeWallpaperRisk(
    { id: 'scene-1', kind: 'scene-image', originalType: 'scene', sourceDir: 'fake-scene-dir', sizeBytes: 2 * 1024 * 1024 },
    { width: 1920, height: 1080, codec: 'png', isAnimatedImage: false, sizeBytes: 2 * 1024 * 1024 },
    highHw
  );
  assert.equal(sceneImg.severity, 'safe');
  assert.equal(sceneImg.conversion.canConvertToVideo, true);
  assert.equal(sceneImg.conversion.strategy, 'we-scene-capture-video');
  assert.equal(sceneImg.conversion.estimatedSavingsPct, 0);

  // When WE capture is unavailable, scene-image marks canConvertToVideo = false
  const sceneNoWe = analyzeWallpaperRisk(
    { id: 'scene-2', kind: 'scene-image', originalType: 'scene', sourceDir: 'fake-scene-dir', sizeBytes: 2 * 1024 * 1024 },
    { width: 1920, height: 1080, codec: 'png', isAnimatedImage: false, sizeBytes: 2 * 1024 * 1024 },
    highHw,
    { canCaptureWe: false }
  );
  assert.equal(sceneNoWe.conversion.canConvertToVideo, false);

  // MKV and MOV local videos flag container compatibility and recommend Eco MP4 conversion
  for (const ext of ['mkv', 'mov']) {
    const containerRisk = analyzeWallpaperRisk(
      { id: `vid-${ext}`, kind: 'video', mediaRel: `media.${ext}`, sizeBytes: 4 * 1024 * 1024 },
      { width: 1920, height: 1080, fps: 30, codec: 'h264', container: ext, hasAudio: false, sizeBytes: 4 * 1024 * 1024 },
      highHw,
      { glassBlurPx: 0, ecoMode: true }
    );
    assert.ok(containerRisk.risks.some((r) => r.code === 'non-hw-codec-or-audio'));
    assert.equal(containerRisk.conversion.canConvertToVideo, true);
    assert.equal(containerRisk.conversion.strategy, 'video-eco-transcode');
  }
});

// ---------------------------------------------------------------------------
// 6. analyzeVaultWallpapers Full Aggregation
// ---------------------------------------------------------------------------

test('analyzeVaultWallpapers aggregates hardware, itemsById, summary counts, and respects config toggles', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-advisor-vault-'));
  try {
    const wpDir = path.join(tmpDir, 'wallpapers');
    const mkItemFile = (id, rel, buf) => {
      const dir = path.join(wpDir, id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, rel), buf);
    };

    mkItemFile('img-safe', 'media.png', makePngBuffer(1920, 1080));
    mkItemFile('gif-anim', 'media.gif', makeGifBuffer(1920, 1080, { frames: 6, delayCs: 4 }));
    mkItemFile('ss-big', 'scene-bg.png', makePngBuffer(7680, 4320));

    const vaultItems = [
      { id: 'img-safe', kind: 'image', mediaRel: 'media.png', sizeBytes: 1024 },
      { id: 'gif-anim', kind: 'image', mediaRel: 'media.gif', sizeBytes: 12 * 1024 * 1024 },
      {
        id: 'ss-big',
        kind: 'scene-spritesheet',
        mediaRel: 'scene-bg.png',
        width: 1920,
        height: 1080,
        spritesheet: { atlasWidth: 7680, atlasHeight: 4320, frameWidth: 1920, frameHeight: 1080, frames: 16, fps: 24 },
      },
      { id: 'web-live', kind: 'web', mediaRel: 'web/index.html', sizeBytes: 5 * 1024 * 1024 },
    ];

    const midHw = {
      cpuModel: 'Test CPU',
      cpuCores: 8,
      ramGb: 16,
      gpuName: 'Test Mid GPU',
      isIntegrated: false,
      vramMb: 4096,
      displayWidth: 1920,
      displayHeight: 1080,
      refreshHz: 60,
      tier: 'mid',
      recommendedVideoProfile: 'balanced-1080p30',
    };

    const report = analyzeVaultWallpapers(
      vaultItems,
      midHw,
      { theme: { glassEnabled: false, glassBlur: 24 }, wallpaper: { ecoMode: false } },
      { wallpapersDir: wpDir, ffprobePath: '', cachePath: null }
    );

    assert.equal(report.hardware, midHw);
    assert.equal(report.summary.total, 4);
    assert.equal(report.summary.safeCount, 1);
    assert.equal(
      report.summary.safeCount + report.summary.cautionCount + report.summary.highCount + report.summary.criticalCount,
      4
    );
    assert.equal(report.summary.convertibleCount, 3);
    assert.ok(report.summary.totalVaultBytes > 0);

    // glassEnabled: false -> no glass-blur-compound; ecoMode: false -> eco-mode-disabled on animated items
    assert.equal(report.itemsById['img-safe'].severity, 'safe');
    assert.ok(report.itemsById['gif-anim'].risks.some((r) => r.code === 'animated-image-cpu'));
    assert.ok(report.itemsById['gif-anim'].risks.some((r) => r.code === 'eco-mode-disabled'));
    assert.ok(!report.itemsById['gif-anim'].risks.some((r) => r.code === 'glass-blur-compound'));
    assert.equal(report.itemsById['ss-big'].conversion.strategy, 'spritesheet-to-video');
    assert.equal(report.itemsById['web-live'].conversion.strategy, 'web-capture-video');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
