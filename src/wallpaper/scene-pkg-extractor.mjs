import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  analyzeWallpaperAudioAndMotion,
  discoverSteamRoots,
  particleJsonHasAudioProcessing,
  weColorToHex,
} from './discovery.mjs';

export const SCENE_BUNDLE_VERSION = 8;
const MAX_PKG_BYTES = 256 * 1024 * 1024; // 256 MiB cap (supports large multi-layer scenes)
const MAX_PKG_ENTRIES = 5000;
const MAX_LZ4_OUT_BYTES = 288 * 1024 * 1024; // 288 MiB cap (supports 8192x8192 RGBA8888 gifscene atlases)
const MAX_DECODE_PIXELS = 68 * 1024 * 1024; // 68M pixel decode cap (supports 8192x8192 atlases)
const MAX_STATIC_WIDTH = 2560;
const MAX_STATIC_HEIGHT = 1440;
const MAX_LAYER_WIDTH = 1920;
const MAX_LAYER_HEIGHT = 1080;
const MAX_MASK_WIDTH = 960;
const MAX_MASK_HEIGHT = 540;
const MAX_PARTICLE_TEX_DIM = 512;
const MAX_ATLAS_DIM = 4096;
const MIN_FAST_MIP_WIDTH = 1600;
const MIN_FAST_MIP_HEIGHT = 900;
const MAX_BUNDLE_LAYERS = 10;
const MAX_BUNDLE_PARTICLES = 12;
const MAX_BASE_EFFECTS = 6;

const UTILITY_TEX_RE =
  /(?:mask|depth|normal|bump|lightshaft|particle|smoke|cloud|fog|noise|lut|glow|flare|lens|bloom|water|ripple|rain|snow|spark|dust|shadow|alpha|vignette|cursor|font)/i;

const UI_WIDGET_LAYER_RE =
  /(?:^|[\s._/-])(?:(?:main|small)?clock(?:\s*layer|\s*12|\s*24|\d*)?|(?:main|small)?date|number\.am(?:\.pm)?|am\.pm|audio[\s_-]*bar|visualizer|spotify|song[\s_-]*(?:title|pos|duration)|artist[\s_-]*title|album[\s_-]*(?:art|cover|border|shadow)|albuim[\s_-]*art|vinyl[\s_-]*(?:disc|disccus|cover|shadow|dot)|duration[\s_-]*bar|playbutton|toggle|bar\s*\d+|d\s+a\s+y)(?:$|[\s._/-])/i;

const UTIL_NON_ARTWORK_MODEL_RE =
  /(?:^|\/)models\/util\/(?:composelayer|fullscreenlayer|projectlayer|solidlayer)\.json$/i;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

// Wallpaper Engine TexFormat enum values (verified against Steam Workshop .tex binaries):
// 0 = RGBA8888, 4 = DXT5 (BC3), 6 = DXT3 (BC2), 7 = DXT1 (BC1), 8 = RG88, 9 = R8
export const TEX_FMT_RGBA8888 = 0;
export const TEX_FMT_DXT5 = 4;
export const TEX_FMT_DXT3 = 6;
export const TEX_FMT_DXT1 = 7;
export const TEX_FMT_RG88 = 8;
export const TEX_FMT_R8 = 9;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes standard 8-bit non-interlaced PNG buffers (Gray/RGB/GrayA/RGBA) into RGBA8888.
 * Returns null for unsupported PNG variants (e.g. interlaced or paletted).
 */
export function decodePngToRgba(pngBuf) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 33) return null;
  if (!pngBuf.subarray(0, 8).equals(PNG_SIG)) return null;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  let off = 8;
  while (off + 12 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.subarray(off + 4, off + 8).toString('ascii');
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuf.length) break;

    if (type === 'IHDR' && len >= 13) {
      width = pngBuf.readUInt32BE(dataStart);
      height = pngBuf.readUInt32BE(dataStart + 4);
      bitDepth = pngBuf[dataStart + 8];
      colorType = pngBuf[dataStart + 9];
      const compression = pngBuf[dataStart + 10];
      const filter = pngBuf[dataStart + 11];
      interlace = pngBuf[dataStart + 12];
      if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0) return null;
    } else if (type === 'IDAT') {
      idatChunks.push(pngBuf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    off = dataEnd + 4;
  }

  const bppMap = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const bpp = bppMap[colorType];
  if (!bpp || width <= 0 || height <= 0 || width * height > MAX_DECODE_PIXELS || idatChunks.length === 0) {
    return null;
  }

  const rowBytes = width * bpp;
  const expectedRawLen = height * (rowBytes + 1);
  let inflated;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedRawLen + 65536 });
  } catch {
    return null;
  }
  if (inflated.length < expectedRawLen) return null;

  const recon = Buffer.allocUnsafe(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const srcOff = y * (rowBytes + 1);
    const filterType = inflated[srcOff];
    const rowStart = y * rowBytes;
    const prevRowStart = (y - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const raw = inflated[srcOff + 1 + x];
      const a = x >= bpp ? recon[rowStart + x - bpp] : 0;
      const b = y > 0 ? recon[prevRowStart + x] : 0;
      const c = y > 0 && x >= bpp ? recon[prevRowStart + x - bpp] : 0;
      let val;
      if (filterType === 0) val = raw;
      else if (filterType === 1) val = (raw + a) & 0xff;
      else if (filterType === 2) val = (raw + b) & 0xff;
      else if (filterType === 3) val = (raw + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;
      else return null;
      recon[rowStart + x] = val;
    }
  }

  if (colorType === 6) {
    return { rgba: recon, width, height };
  }

  const rgba = Buffer.allocUnsafe(width * height * 4);
  const pixelCount = width * height;
  if (colorType === 2) {
    for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 3, d += 4) {
      rgba[d] = recon[s];
      rgba[d + 1] = recon[s + 1];
      rgba[d + 2] = recon[s + 2];
      rgba[d + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0, d = 0; i < pixelCount; i++, d += 4) {
      const v = recon[i];
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 2, d += 4) {
      const v = recon[s];
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = recon[s + 1];
    }
  }
  return { rgba, width, height };
}

/**
 * Parses Wallpaper Engine scene.pkg / gifscene.pkg header and entry table with strict bounds checks.
 */
export function parsePkgEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    throw new Error('Invalid scene.pkg buffer');
  }
  const magicLen = buf.readInt32LE(0);
  if (magicLen < 4 || magicLen > 16 || 4 + magicLen + 4 > buf.length) {
    throw new Error('Invalid scene.pkg magic length');
  }
  const magic = buf.subarray(4, 4 + magicLen).toString('utf8');
  if (!magic.startsWith('PKGV')) {
    throw new Error(`Unsupported scene.pkg magic: ${magic}`);
  }

  let off = 4 + magicLen;
  const count = buf.readInt32LE(off);
  off += 4;
  if (count < 0 || count > MAX_PKG_ENTRIES) {
    throw new Error(`Invalid scene.pkg entry count: ${count}`);
  }

  const rawEntries = [];
  for (let i = 0; i < count; i++) {
    if (off + 4 > buf.length) throw new Error('Truncated scene.pkg entry name length');
    const nLen = buf.readInt32LE(off);
    off += 4;
    if (nLen <= 0 || nLen > 1024 || off + nLen + 8 > buf.length) {
      throw new Error('Invalid scene.pkg entry bounds');
    }
    const name = buf.subarray(off, off + nLen).toString('utf8');
    off += nLen;
    const eOff = buf.readInt32LE(off);
    off += 4;
    const eLen = buf.readInt32LE(off);
    off += 4;
    rawEntries.push({ name, eOff, eLen });
  }

  const dataStart = off;
  const entries = rawEntries.filter(
    (e) => e.eOff >= 0 && e.eLen > 0 && dataStart + e.eOff + e.eLen <= buf.length
  );
  return { magic, dataStart, entries };
}

/**
 * Standard LZ4 block decompressor (pure JS, zero dependencies).
 */
export function decompressLz4Block(src, uncompressedSize) {
  if (!Buffer.isBuffer(src)) throw new Error('LZ4 input must be a Buffer');
  if (!Number.isInteger(uncompressedSize) || uncompressedSize <= 0 || uncompressedSize > MAX_LZ4_OUT_BYTES) {
    throw new Error(`Invalid LZ4 uncompressedSize: ${uncompressedSize}`);
  }

  const out = Buffer.allocUnsafe(uncompressedSize);
  let ip = 0;
  let op = 0;

  while (ip < src.length) {
    const token = src[ip++];
    let litLen = token >> 4;
    if (litLen === 15) {
      while (ip < src.length) {
        const b = src[ip++];
        litLen += b;
        if (b !== 255) break;
      }
    }

    if (litLen > 0) {
      if (ip + litLen > src.length || op + litLen > uncompressedSize) {
        throw new Error('LZ4 literal out of bounds');
      }
      src.copy(out, op, ip, ip + litLen);
      ip += litLen;
      op += litLen;
    }

    if (ip >= src.length) break;

    if (ip + 2 > src.length) throw new Error('LZ4 truncated match offset');
    const offset = src[ip] | (src[ip + 1] << 8);
    ip += 2;
    if (offset <= 0 || offset > op) {
      throw new Error(`LZ4 invalid match offset: ${offset}`);
    }

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      while (ip < src.length) {
        const b = src[ip++];
        matchLen += b;
        if (b !== 255) break;
      }
    }

    if (op + matchLen > uncompressedSize) {
      throw new Error('LZ4 match out of bounds');
    }

    for (let m = 0; m < matchLen; m++) {
      out[op] = out[op - offset];
      op++;
    }
  }

  return out.subarray(0, op);
}

function unpackRgb565(c, out, idx) {
  const r5 = (c >>> 11) & 31;
  const g6 = (c >>> 5) & 63;
  const b5 = c & 31;
  out[idx] = (r5 << 3) | (r5 >>> 2);
  out[idx + 1] = (g6 << 2) | (g6 >>> 4);
  out[idx + 2] = (b5 << 3) | (b5 >>> 2);
}

/**
 * Decodes Wallpaper Engine R8 (format === 9, 1 byte/pixel) to RGBA8888 (R=G=B=v, A=255).
 */
export function decodeR8(src, width, height) {
  if (!Buffer.isBuffer(src) || width <= 0 || height <= 0 || width * height > MAX_DECODE_PIXELS) {
    throw new Error('Invalid R8 input or dimensions');
  }
  const pixelCount = width * height;
  if (src.length < pixelCount) {
    throw new Error('R8 buffer smaller than expected pixel count');
  }
  const out = Buffer.allocUnsafe(pixelCount * 4);
  for (let i = 0, d = 0; i < pixelCount; i++, d += 4) {
    const v = src[i];
    out[d] = v;
    out[d + 1] = v;
    out[d + 2] = v;
    out[d + 3] = 255;
  }
  return out;
}

/**
 * Decodes Wallpaper Engine RG88 (format === 8, 2 bytes/pixel) to RGBA8888 (R=u, G=v, B=0, A=255).
 */
export function decodeRg88(src, width, height) {
  if (!Buffer.isBuffer(src) || width <= 0 || height <= 0 || width * height > MAX_DECODE_PIXELS) {
    throw new Error('Invalid RG88 input or dimensions');
  }
  const pixelCount = width * height;
  if (src.length < pixelCount * 2) {
    throw new Error('RG88 buffer smaller than expected pixel count');
  }
  const out = Buffer.allocUnsafe(pixelCount * 4);
  for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 2, d += 4) {
    out[d] = src[s];
    out[d + 1] = src[s + 1];
    out[d + 2] = 0;
    out[d + 3] = 255;
  }
  return out;
}

/**
 * Pure-JS DXT1 (BC1) block decoder (8 bytes per 4x4 block) to RGBA8888.
 */
export function decodeDxt1(src, width, height) {
  if (!Buffer.isBuffer(src) || width <= 0 || height <= 0 || width * height > MAX_DECODE_PIXELS) {
    throw new Error('Invalid DXT1 input or dimensions');
  }
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const needed = blocksX * blocksY * 8;
  if (src.length < needed) {
    throw new Error('DXT1 buffer smaller than expected block count');
  }

  const out = Buffer.allocUnsafe(width * height * 4);
  const pal = new Uint8Array(16);
  let off = 0;

  for (let by = 0; by < blocksY; by++) {
    const baseY = by * 4;
    for (let bx = 0; bx < blocksX; bx++) {
      const baseX = bx * 4;
      const c0 = src.readUInt16LE(off);
      const c1 = src.readUInt16LE(off + 2);
      const bits = src.readUInt32LE(off + 4);
      off += 8;

      unpackRgb565(c0, pal, 0);
      pal[3] = 255;
      unpackRgb565(c1, pal, 4);
      pal[7] = 255;

      if (c0 > c1) {
        pal[8] = ((2 * pal[0] + pal[4] + 1) / 3) | 0;
        pal[9] = ((2 * pal[1] + pal[5] + 1) / 3) | 0;
        pal[10] = ((2 * pal[2] + pal[6] + 1) / 3) | 0;
        pal[11] = 255;
        pal[12] = ((pal[0] + 2 * pal[4] + 1) / 3) | 0;
        pal[13] = ((pal[1] + 2 * pal[5] + 1) / 3) | 0;
        pal[14] = ((pal[2] + 2 * pal[6] + 1) / 3) | 0;
        pal[15] = 255;
      } else {
        pal[8] = (pal[0] + pal[4]) >> 1;
        pal[9] = (pal[1] + pal[5]) >> 1;
        pal[10] = (pal[2] + pal[6]) >> 1;
        pal[11] = 255;
        pal[12] = 0;
        pal[13] = 0;
        pal[14] = 0;
        pal[15] = 0;
      }

      for (let py = 0; py < 4; py++) {
        const y = baseY + py;
        if (y >= height) break;
        const rowOff = y * width * 4;
        for (let px = 0; px < 4; px++) {
          const x = baseX + px;
          if (x >= width) break;
          const ci = ((bits >>> (2 * (py * 4 + px))) & 3) * 4;
          const dst = rowOff + x * 4;
          out[dst] = pal[ci];
          out[dst + 1] = pal[ci + 1];
          out[dst + 2] = pal[ci + 2];
          out[dst + 3] = pal[ci + 3];
        }
      }
    }
  }

  return out;
}

/**
 * Pure-JS DXT3 (BC2) block decoder (16 bytes per 4x4 block: explicit 4-bit alpha + color) to RGBA8888.
 */
export function decodeDxt3(src, width, height) {
  if (!Buffer.isBuffer(src) || width <= 0 || height <= 0 || width * height > MAX_DECODE_PIXELS) {
    throw new Error('Invalid DXT3 input or dimensions');
  }
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const needed = blocksX * blocksY * 16;
  if (src.length < needed) {
    throw new Error('DXT3 buffer smaller than expected block count');
  }

  const out = Buffer.allocUnsafe(width * height * 4);
  const pal = new Uint8Array(12);
  let off = 0;

  for (let by = 0; by < blocksY; by++) {
    const baseY = by * 4;
    for (let bx = 0; bx < blocksX; bx++) {
      const baseX = bx * 4;
      const alphaOff = off;
      const c0 = src.readUInt16LE(off + 8);
      const c1 = src.readUInt16LE(off + 10);
      const bits = src.readUInt32LE(off + 12);
      off += 16;

      unpackRgb565(c0, pal, 0);
      unpackRgb565(c1, pal, 3);
      pal[6] = ((2 * pal[0] + pal[3] + 1) / 3) | 0;
      pal[7] = ((2 * pal[1] + pal[4] + 1) / 3) | 0;
      pal[8] = ((2 * pal[2] + pal[5] + 1) / 3) | 0;
      pal[9] = ((pal[0] + 2 * pal[3] + 1) / 3) | 0;
      pal[10] = ((pal[1] + 2 * pal[4] + 1) / 3) | 0;
      pal[11] = ((pal[2] + 2 * pal[5] + 1) / 3) | 0;

      for (let py = 0; py < 4; py++) {
        const y = baseY + py;
        if (y >= height) break;
        const rowOff = y * width * 4;
        for (let px = 0; px < 4; px++) {
          const x = baseX + px;
          if (x >= width) break;
          const pixIdx = py * 4 + px;
          const aByte = src[alphaOff + (pixIdx >>> 1)];
          const a4 = (pixIdx & 1) === 0 ? aByte & 0x0f : aByte >>> 4;
          const ci = ((bits >>> (2 * pixIdx)) & 3) * 3;
          const dst = rowOff + x * 4;
          out[dst] = pal[ci];
          out[dst + 1] = pal[ci + 1];
          out[dst + 2] = pal[ci + 2];
          out[dst + 3] = a4 | (a4 << 4);
        }
      }
    }
  }

  return out;
}

/**
 * Pure-JS DXT5 (BC3) block decoder (16 bytes per 4x4 block: interpolated alpha + color) to RGBA8888.
 */
export function decodeDxt5(src, width, height) {
  if (!Buffer.isBuffer(src) || width <= 0 || height <= 0 || width * height > MAX_DECODE_PIXELS) {
    throw new Error('Invalid DXT5 input or dimensions');
  }
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const needed = blocksX * blocksY * 16;
  if (src.length < needed) {
    throw new Error('DXT5 buffer smaller than expected block count');
  }

  const out = Buffer.allocUnsafe(width * height * 4);
  const pal = new Uint8Array(12);
  const aPal = new Uint8Array(8);
  let off = 0;

  for (let by = 0; by < blocksY; by++) {
    const baseY = by * 4;
    for (let bx = 0; bx < blocksX; bx++) {
      const baseX = bx * 4;
      const a0 = src[off];
      const a1 = src[off + 1];
      const aLo = src[off + 2] | (src[off + 3] << 8) | (src[off + 4] << 16);
      const aHi = src[off + 5] | (src[off + 6] << 8) | (src[off + 7] << 16);
      const c0 = src.readUInt16LE(off + 8);
      const c1 = src.readUInt16LE(off + 10);
      const bits = src.readUInt32LE(off + 12);
      off += 16;

      aPal[0] = a0;
      aPal[1] = a1;
      if (a0 > a1) {
        aPal[2] = ((6 * a0 + 1 * a1 + 3) / 7) | 0;
        aPal[3] = ((5 * a0 + 2 * a1 + 3) / 7) | 0;
        aPal[4] = ((4 * a0 + 3 * a1 + 3) / 7) | 0;
        aPal[5] = ((3 * a0 + 4 * a1 + 3) / 7) | 0;
        aPal[6] = ((2 * a0 + 5 * a1 + 3) / 7) | 0;
        aPal[7] = ((1 * a0 + 6 * a1 + 3) / 7) | 0;
      } else {
        aPal[2] = ((4 * a0 + 1 * a1 + 2) / 5) | 0;
        aPal[3] = ((3 * a0 + 2 * a1 + 2) / 5) | 0;
        aPal[4] = ((2 * a0 + 3 * a1 + 2) / 5) | 0;
        aPal[5] = ((1 * a0 + 4 * a1 + 2) / 5) | 0;
        aPal[6] = 0;
        aPal[7] = 255;
      }

      unpackRgb565(c0, pal, 0);
      unpackRgb565(c1, pal, 3);
      pal[6] = ((2 * pal[0] + pal[3] + 1) / 3) | 0;
      pal[7] = ((2 * pal[1] + pal[4] + 1) / 3) | 0;
      pal[8] = ((2 * pal[2] + pal[5] + 1) / 3) | 0;
      pal[9] = ((pal[0] + 2 * pal[3] + 1) / 3) | 0;
      pal[10] = ((pal[1] + 2 * pal[4] + 1) / 3) | 0;
      pal[11] = ((pal[2] + 2 * pal[5] + 1) / 3) | 0;

      for (let py = 0; py < 4; py++) {
        const y = baseY + py;
        if (y >= height) break;
        const rowOff = y * width * 4;
        for (let px = 0; px < 4; px++) {
          const x = baseX + px;
          if (x >= width) break;
          const pixIdx = py * 4 + px;
          const aCode = pixIdx < 8 ? (aLo >>> (pixIdx * 3)) & 7 : (aHi >>> ((pixIdx - 8) * 3)) & 7;
          const ci = ((bits >>> (2 * pixIdx)) & 3) * 3;
          const dst = rowOff + x * 4;
          out[dst] = pal[ci];
          out[dst + 1] = pal[ci + 1];
          out[dst + 2] = pal[ci + 2];
          out[dst + 3] = aPal[aCode];
        }
      }
    }
  }

  return out;
}

/**
 * Computes aspect-ratio-preserving dimensions fitted within (maxW x maxH).
 */
export function computeFittedSize(width, height, maxW = MAX_STATIC_WIDTH, maxH = MAX_STATIC_HEIGHT) {
  if (width <= 0 || height <= 0) return { width: 0, height: 0, scaled: false };
  if (width <= maxW && height <= maxH) {
    return { width, height, scaled: false };
  }
  const scale = Math.min(maxW / width, maxH / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scaled: true,
  };
}

/**
 * Bilinearly downscales a (srcW x srcH) region from a srcStrideW-wide RGBA8888 buffer into (dstW x dstH).
 */
export function downscaleRgbaBilinear(rgbaBuf, srcStrideW, srcW, srcH, dstW, dstH) {
  if (!Buffer.isBuffer(rgbaBuf) || srcStrideW <= 0 || srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0 || srcW > srcStrideW) {
    throw new Error('Invalid dimensions for RGBA bilinear downscale');
  }
  const srcStrideBytes = srcStrideW * 4;
  if (rgbaBuf.length < srcStrideBytes * srcH) {
    throw new Error('RGBA buffer smaller than source height');
  }

  const out = Buffer.allocUnsafe(dstW * dstH * 4);
  const x0Table = new Int32Array(dstW);
  const x1Table = new Int32Array(dstW);
  const wxTable = new Float32Array(dstW);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const maxSrcX = srcW - 1;
  const maxSrcY = srcH - 1;

  for (let dx = 0; dx < dstW; dx++) {
    let sx = (dx + 0.5) * scaleX - 0.5;
    if (sx < 0) sx = 0;
    else if (sx > maxSrcX) sx = maxSrcX;
    const x0 = Math.floor(sx);
    const x1 = x0 < maxSrcX ? x0 + 1 : maxSrcX;
    x0Table[dx] = x0 * 4;
    x1Table[dx] = x1 * 4;
    wxTable[dx] = sx - x0;
  }

  let dstOff = 0;
  for (let dy = 0; dy < dstH; dy++) {
    let sy = (dy + 0.5) * scaleY - 0.5;
    if (sy < 0) sy = 0;
    else if (sy > maxSrcY) sy = maxSrcY;
    const y0 = Math.floor(sy);
    const y1 = y0 < maxSrcY ? y0 + 1 : maxSrcY;
    const wy = sy - y0;
    const wyInv = 1 - wy;
    const row0 = y0 * srcStrideBytes;
    const row1 = y1 * srcStrideBytes;

    for (let dx = 0; dx < dstW; dx++) {
      const wx = wxTable[dx];
      const wxInv = 1 - wx;
      const w00 = wxInv * wyInv;
      const w10 = wx * wyInv;
      const w01 = wxInv * wy;
      const w11 = wx * wy;

      const p00 = row0 + x0Table[dx];
      const p10 = row0 + x1Table[dx];
      const p01 = row1 + x0Table[dx];
      const p11 = row1 + x1Table[dx];

      out[dstOff] = Math.round(rgbaBuf[p00] * w00 + rgbaBuf[p10] * w10 + rgbaBuf[p01] * w01 + rgbaBuf[p11] * w11);
      out[dstOff + 1] = Math.round(
        rgbaBuf[p00 + 1] * w00 + rgbaBuf[p10 + 1] * w10 + rgbaBuf[p01 + 1] * w01 + rgbaBuf[p11 + 1] * w11
      );
      out[dstOff + 2] = Math.round(
        rgbaBuf[p00 + 2] * w00 + rgbaBuf[p10 + 2] * w10 + rgbaBuf[p01 + 2] * w01 + rgbaBuf[p11 + 2] * w11
      );
      out[dstOff + 3] = Math.round(
        rgbaBuf[p00 + 3] * w00 + rgbaBuf[p10 + 3] * w10 + rgbaBuf[p01 + 3] * w01 + rgbaBuf[p11 + 3] * w11
      );
      dstOff += 4;
    }
  }

  return out;
}

/**
 * Crops texW-strided RGBA8888 pixels to (imgW x imgH) and encodes an 8-bit RGBA PNG.
 */
export function encodeRgbaToPng(rgbaBuf, texW, imgW, imgH) {
  if (!Buffer.isBuffer(rgbaBuf) || texW <= 0 || imgW <= 0 || imgH <= 0 || imgW > texW) {
    throw new Error('Invalid dimensions for RGBA PNG encoding');
  }
  const texStride = texW * 4;
  if (rgbaBuf.length < texStride * imgH) {
    throw new Error('RGBA buffer smaller than expected image height');
  }

  const rowBytes = imgW * 4;
  const raw = Buffer.allocUnsafe(imgH * (rowBytes + 1));
  for (let y = 0; y < imgH; y++) {
    const destRow = y * (rowBytes + 1);
    raw[destRow] = 0; // Filter type 0 (None)
    rgbaBuf.copy(raw, destRow + 1, y * texStride, y * texStride + rowBytes);
  }

  const idat = zlib.deflateSync(raw, { level: 3 });
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(imgW, 0);
  ihdr.writeUInt32BE(imgH, 4);
  ihdr[8] = 8; // Bit depth
  ihdr[9] = 6; // Color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function normalizeFrameDuration(rawDuration) {
  if (!Number.isFinite(rawDuration) || rawDuration <= 0) return 0.1;
  let dur = rawDuration;
  if (dur > 10) dur = dur / 1000;
  dur = Math.min(5, Math.max(0.016, dur));
  return Math.round(dur * 10000) / 10000;
}

/**
 * Parses Wallpaper Engine TEXS0001 / TEXS0002 / TEXS0003 spritesheet frame metadata block.
 */
export function parseTexsBlock(texBuf, searchStart = 0) {
  if (!Buffer.isBuffer(texBuf) || searchStart < 0 || searchStart >= texBuf.length) return null;
  const texsIdx = texBuf.indexOf('TEXS', searchStart);
  if (texsIdx < 0 || texsIdx + 13 > texBuf.length) return null;

  const texsVer = texBuf.subarray(texsIdx, texsIdx + 8).toString('latin1');
  if (texsVer !== 'TEXS0001' && texsVer !== 'TEXS0002' && texsVer !== 'TEXS0003') return null;
  if (texBuf[texsIdx + 8] !== 0) return null;

  let p = texsIdx + 9;
  const frameCount = texBuf.readInt32LE(p);
  p += 4;
  if (frameCount < 1 || frameCount > 4096) return null;

  let gifWidth = 0;
  let gifHeight = 0;
  if (texsVer === 'TEXS0003') {
    if (p + 8 > texBuf.length) return null;
    gifWidth = texBuf.readInt32LE(p);
    gifHeight = texBuf.readInt32LE(p + 4);
    p += 8;
  }

  if (p + frameCount * 32 > texBuf.length) return null;

  const isIntCoords = texsVer === 'TEXS0001';
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const imageId = texBuf.readInt32LE(p);
    const frametime = texBuf.readFloatLE(p + 4);
    const x = isIntCoords ? texBuf.readInt32LE(p + 8) : texBuf.readFloatLE(p + 8);
    const y = isIntCoords ? texBuf.readInt32LE(p + 12) : texBuf.readFloatLE(p + 12);
    const xAxisX = isIntCoords ? texBuf.readInt32LE(p + 16) : texBuf.readFloatLE(p + 16);
    const xAxisY = isIntCoords ? texBuf.readInt32LE(p + 20) : texBuf.readFloatLE(p + 20);
    const yAxisX = isIntCoords ? texBuf.readInt32LE(p + 24) : texBuf.readFloatLE(p + 24);
    const yAxisY = isIntCoords ? texBuf.readInt32LE(p + 28) : texBuf.readFloatLE(p + 28);
    p += 32;

    if (![x, y, xAxisX, xAxisY, yAxisX, yAxisY].every(Number.isFinite)) continue;

    const minX = Math.min(x, x + xAxisX, x + yAxisX, x + xAxisX + yAxisX);
    const maxX = Math.max(x, x + xAxisX, x + yAxisX, x + xAxisX + yAxisX);
    const minY = Math.min(y, y + xAxisY, y + yAxisY, y + xAxisY + yAxisY);
    const maxY = Math.max(y, y + xAxisY, y + yAxisY, y + xAxisY + yAxisY);

    const rx = Math.round(minX);
    const ry = Math.round(minY);
    const rw = Math.round(maxX - minX);
    const rh = Math.round(maxY - minY);
    if (rw <= 0 || rh <= 0) continue;

    frames.push({
      imageId,
      x: rx,
      y: ry,
      width: rw,
      height: rh,
      duration: normalizeFrameDuration(frametime),
    });
  }

  if (frames.length === 0) return null;
  return {
    version: texsVer,
    gifWidth: gifWidth > 0 ? gifWidth : frames[0].width,
    gifHeight: gifHeight > 0 ? gifHeight : frames[0].height,
    frames,
  };
}

function detectEmbeddedRasterInSlice(slice, fallbackW, fallbackH) {
  if (!slice || slice.length < 32) return null;

  if (slice.subarray(0, 8).equals(PNG_SIG)) {
    const ihdrW = slice.readUInt32BE(16);
    const ihdrH = slice.readUInt32BE(20);
    if (ihdrW > 0 && ihdrH > 0) {
      return { ext: '.png', data: slice, width: ihdrW, height: ihdrH };
    }
  }

  if (slice[0] === 0xff && slice[1] === 0xd8 && slice[2] === 0xff) {
    return { ext: '.jpg', data: slice, width: fallbackW, height: fallbackH };
  }

  if (
    slice.length >= 12 &&
    slice.subarray(0, 4).toString('ascii') === 'RIFF' &&
    slice.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', data: slice, width: fallbackW, height: fallbackH };
  }

  return null;
}

function isEmbeddedMp4Slice(slice) {
  return Boolean(slice && slice.length >= 12 && slice.subarray(4, 8).toString('ascii') === 'ftyp');
}

function parseTexbStructure(texBuf, texbIdx, texbVer) {
  const base = texbIdx + 9;
  const headerLayouts =
    texbVer === 'TEXB0001'
      ? [{ extraInts: 0, compressedFields: false }]
      : texbVer === 'TEXB0002'
        ? [{ extraInts: 0, compressedFields: true }]
        : texbVer === 'TEXB0003'
          ? [
              { extraInts: 1, compressedFields: true },
              { extraInts: 0, compressedFields: true },
            ]
          : [
              { extraInts: 2, compressedFields: true },
              { extraInts: 1, compressedFields: true },
              { extraInts: 0, compressedFields: true },
            ];

  for (const layout of headerLayouts) {
    let p = base;
    if (p + 4 + layout.extraInts * 4 > texBuf.length) continue;

    const imageCount = texBuf.readInt32LE(p);
    p += 4;
    if (imageCount < 1 || imageCount > 64) continue;

    const freeImageFmt = layout.extraInts >= 1 ? texBuf.readInt32LE(p) : -1;
    const isVideoMp4 = layout.extraInts >= 2 ? texBuf.readInt32LE(p + 4) : 0;
    p += layout.extraInts * 4;

    const images = [];
    let valid = true;

    for (let img = 0; img < imageCount; img++) {
      if (p + 4 > texBuf.length) {
        valid = false;
        break;
      }
      const mipCount = texBuf.readInt32LE(p);
      p += 4;
      if (mipCount < 1 || mipCount > 32) {
        valid = false;
        break;
      }

      const mips = [];
      for (let m = 0; m < mipCount; m++) {
        const hdrSize = layout.compressedFields ? 20 : 12;
        if (p + hdrSize > texBuf.length) {
          valid = false;
          break;
        }
        const mw = texBuf.readInt32LE(p);
        const mh = texBuf.readInt32LE(p + 4);
        p += 8;

        let isLz4 = 0;
        let uncompressedSize = 0;
        if (layout.compressedFields) {
          isLz4 = texBuf.readInt32LE(p);
          uncompressedSize = texBuf.readInt32LE(p + 4);
          p += 8;
          if ((isLz4 !== 0 && isLz4 !== 1) || uncompressedSize < 0 || uncompressedSize > MAX_LZ4_OUT_BYTES) {
            valid = false;
            break;
          }
        }
        const dataSize = texBuf.readInt32LE(p);
        p += 4;

        if (mw <= 0 || mh <= 0 || mw > 16384 || mh > 16384 || dataSize <= 0 || p + dataSize > texBuf.length) {
          valid = false;
          break;
        }
        mips.push({ width: mw, height: mh, isLz4, uncompressedSize, offset: p, length: dataSize });
        p += dataSize;
      }

      if (!valid) break;
      images.push(mips);
    }

    if (!valid || images.length === 0) continue;

    const remaining = texBuf.length - p;
    const hasTexsTail = remaining >= 13 && texBuf.subarray(p, p + 4).toString('latin1') === 'TEXS';
    if (remaining === 0 || hasTexsTail || remaining <= 16) {
      return { freeImageFmt, isVideoMp4, images, endOffset: p };
    }
  }

  return null;
}

function tryExtractEmbeddedRasterFallback(texBuf, texbIdx, fallbackW, fallbackH) {
  const searchEnd = Math.min(texBuf.length, texbIdx + 256);
  const windowSlice = texBuf.subarray(texbIdx, searchEnd);

  const relPng = windowSlice.indexOf(PNG_SIG);
  if (relPng >= 0) {
    const pngStart = texbIdx + relPng;
    const iendPos = texBuf.indexOf(PNG_IEND, pngStart + 8);
    let pngEnd = iendPos >= 0 ? iendPos + PNG_IEND.length : -1;
    if (pngEnd < 0 && pngStart >= 4) {
      const declaredLen = texBuf.readInt32LE(pngStart - 4);
      if (declaredLen > 64 && pngStart + declaredLen <= texBuf.length) {
        pngEnd = pngStart + declaredLen;
      }
    }
    if (pngEnd > pngStart + 32) {
      const ihdrW = texBuf.readUInt32BE(pngStart + 16);
      const ihdrH = texBuf.readUInt32BE(pngStart + 20);
      if (ihdrW > 0 && ihdrH > 0) {
        return {
          ext: '.png',
          data: Buffer.from(texBuf.subarray(pngStart, pngEnd)),
          width: ihdrW,
          height: ihdrH,
        };
      }
    }
  }

  const relJpg = windowSlice.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
  if (relJpg >= 0) {
    const jpgStart = texbIdx + relJpg;
    const eoi = texBuf.indexOf(Buffer.from([0xff, 0xd9]), jpgStart + 3);
    if (eoi > jpgStart + 64) {
      return {
        ext: '.jpg',
        data: Buffer.from(texBuf.subarray(jpgStart, eoi + 2)),
        width: fallbackW,
        height: fallbackH,
      };
    }
  }

  const relRiff = windowSlice.indexOf(Buffer.from('RIFF', 'ascii'));
  if (relRiff >= 0) {
    const webpStart = texbIdx + relRiff;
    if (webpStart + 12 <= texBuf.length && texBuf.subarray(webpStart + 8, webpStart + 12).toString('ascii') === 'WEBP') {
      const riffSize = texBuf.readUInt32LE(webpStart + 4) + 8;
      if (riffSize > 32 && webpStart + riffSize <= texBuf.length) {
        return {
          ext: '.webp',
          data: Buffer.from(texBuf.subarray(webpStart, webpStart + riffSize)),
          width: fallbackW,
          height: fallbackH,
        };
      }
    }
  }

  return null;
}

function decodeMipToRgba(format, texBuf, mip, particleGrayAlpha = false, maxDecodeH = 0) {
  const payload = texBuf.subarray(mip.offset, mip.offset + mip.length);
  if (isEmbeddedMp4Slice(payload)) return null;

  let raw;
  if (mip.isLz4 === 1) {
    const uncomp = mip.uncompressedSize;
    if (uncomp <= 0 || uncomp > MAX_LZ4_OUT_BYTES) return null;
    try {
      raw = decompressLz4Block(payload, uncomp);
    } catch {
      return null;
    }
  } else {
    raw = payload;
  }

  const decH = maxDecodeH > 0 && maxDecodeH < mip.height ? maxDecodeH : mip.height;
  if (mip.width * decH > MAX_DECODE_PIXELS) return null;

  if (format === TEX_FMT_RGBA8888) {
    const needed = mip.width * decH * 4;
    if (raw.length < needed) return null;
    return decH < mip.height ? raw.subarray(0, needed) : raw;
  }
  if (format === TEX_FMT_DXT5) {
    const dxtH = Math.min(mip.height, Math.ceil(decH / 4) * 4);
    const minBytes = Math.ceil(mip.width / 4) * Math.ceil(dxtH / 4) * 16;
    if (raw.length < minBytes) return null;
    return decodeDxt5(raw, mip.width, dxtH);
  }
  if (format === TEX_FMT_DXT3) {
    const dxtH = Math.min(mip.height, Math.ceil(decH / 4) * 4);
    const minBytes = Math.ceil(mip.width / 4) * Math.ceil(dxtH / 4) * 16;
    if (raw.length < minBytes) return null;
    return decodeDxt3(raw, mip.width, dxtH);
  }
  if (format === TEX_FMT_DXT1) {
    const dxtH = Math.min(mip.height, Math.ceil(decH / 4) * 4);
    const minBytes = Math.ceil(mip.width / 4) * Math.ceil(dxtH / 4) * 8;
    if (raw.length < minBytes) return null;
    return decodeDxt1(raw, mip.width, dxtH);
  }
  if (format === TEX_FMT_RG88) {
    const px = mip.width * decH;
    if (raw.length < px * 2) return null;
    if (particleGrayAlpha) {
      // Wallpaper Engine RG88 particle sprite: byte0 = luminance, byte1 = alpha
      const out = Buffer.allocUnsafe(px * 4);
      for (let i = 0, s = 0, d = 0; i < px; i++, s += 2, d += 4) {
        const lum = raw[s];
        out[d] = lum;
        out[d + 1] = lum;
        out[d + 2] = lum;
        out[d + 3] = raw[s + 1];
      }
      return out;
    }
    return decodeRg88(raw, mip.width, decH);
  }
  if (format === TEX_FMT_R8) {
    const px = mip.width * decH;
    if (raw.length < px) return null;
    if (particleGrayAlpha) {
      // Wallpaper Engine R8 particle sprite: single byte = grayscale + alpha mask
      const out = Buffer.allocUnsafe(px * 4);
      for (let i = 0, d = 0; i < px; i++, d += 4) {
        const v = raw[i];
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = v;
      }
      return out;
    }
    return decodeR8(raw, mip.width, decH);
  }

  return null;
}

function finalizeSpritesheetFrames(rawFrames, atlasW, atlasH) {
  const valid = [];
  for (const f of rawFrames) {
    // Discard out-of-bounds TEXS frames (e.g. rosepetals.tex has a 5th dummy frame at y=128 on a 128px atlas)
    if (f.x >= atlasW || f.y >= atlasH || f.x + f.width <= 0 || f.y + f.height <= 0) {
      continue;
    }
    const x = Math.max(0, f.x);
    const y = Math.max(0, f.y);
    const width = Math.min(atlasW - x, f.x + f.width - x);
    const height = Math.min(atlasH - y, f.y + f.height - y);
    // Reject degenerate clipped sliver frames (<25% of declared size)
    if (width >= Math.max(1, f.width * 0.25) && height >= Math.max(1, f.height * 0.25)) {
      valid.push({ x, y, width, height, duration: f.duration });
    }
  }
  return valid;
}

function downscaleSingleEmbeddedPngIfNeeded(raster, maxW = MAX_STATIC_WIDTH, maxH = MAX_STATIC_HEIGHT) {
  if (!raster || raster.ext !== '.png') return raster;
  if (raster.width <= maxW && raster.height <= maxH) return raster;

  const decoded = decodePngToRgba(raster.data);
  if (!decoded) return raster;
  const fitted = computeFittedSize(decoded.width, decoded.height, maxW, maxH);
  if (!fitted.scaled) return raster;

  const resized = downscaleRgbaBilinear(decoded.rgba, decoded.width, decoded.width, decoded.height, fitted.width, fitted.height);
  const pngData = encodeRgbaToPng(resized, fitted.width, fitted.width, fitted.height);
  return {
    ext: '.png',
    data: pngData,
    width: fitted.width,
    height: fitted.height,
  };
}

function buildSpritesheetResultFromRgba(rgba, strideW, atlasW, atlasH, texsFrames, maxAtlasDim = MAX_ATLAS_DIM) {
  const frames = finalizeSpritesheetFrames(texsFrames, atlasW, atlasH);
  if (frames.length < 2) return null;

  let usedMaxX = 0;
  let usedMaxY = 0;
  for (const f of frames) {
    if (f.x + f.width > usedMaxX) usedMaxX = f.x + f.width;
    if (f.y + f.height > usedMaxY) usedMaxY = f.y + f.height;
  }
  const cropW = Math.min(atlasW, Math.max(1, usedMaxX));
  const cropH = Math.min(atlasH, Math.max(1, usedMaxY));

  const fitted = computeFittedSize(cropW, cropH, maxAtlasDim, maxAtlasDim);
  let finalRgba = rgba;
  let finalStrideW = strideW;
  let finalAtlasW = cropW;
  let finalAtlasH = cropH;
  let finalFrames = frames;

  if (fitted.scaled) {
    finalRgba = downscaleRgbaBilinear(rgba, strideW, cropW, cropH, fitted.width, fitted.height);
    finalStrideW = fitted.width;
    finalAtlasW = fitted.width;
    finalAtlasH = fitted.height;
    const sx = finalAtlasW / cropW;
    const sy = finalAtlasH / cropH;
    finalFrames = finalizeSpritesheetFrames(
      frames.map((f) => ({
        x: Math.round(f.x * sx),
        y: Math.round(f.y * sy),
        width: Math.max(1, Math.round(f.width * sx)),
        height: Math.max(1, Math.round(f.height * sy)),
        duration: f.duration,
      })),
      finalAtlasW,
      finalAtlasH
    );
  }

  const pngData = encodeRgbaToPng(finalRgba, finalStrideW, finalAtlasW, finalAtlasH);
  const frameW = finalFrames[0].width;
  const frameH = finalFrames[0].height;
  return {
    ext: '.png',
    data: pngData,
    width: frameW,
    height: frameH,
    spritesheet: {
      atlasWidth: finalAtlasW,
      atlasHeight: finalAtlasH,
      frames: finalFrames,
    },
  };
}

/**
 * Extracts a full-resolution (capped <= maxWidth x maxHeight for static textures) PNG/JPG/WebP image,
 * animated TEXS spritesheet, R8/RG88 mask (when allowMasks=true), or embedded MP4 (when allowVideoMp4=true)
 * from a Wallpaper Engine `.tex` buffer.
 */
export function parseTexAndExtractImage(texBuf, options = {}) {
  if (!Buffer.isBuffer(texBuf) || texBuf.length < 64) return null;
  if (texBuf.subarray(0, 4).toString('latin1') !== 'TEXV') return null;

  const maxW = options.maxWidth || MAX_STATIC_WIDTH;
  const maxH = options.maxHeight || MAX_STATIC_HEIGHT;
  const maxAtlasDim = options.maxAtlasDim || MAX_ATLAS_DIM;
  const allowMasks = Boolean(options.allowMasks);
  const particleGrayAlpha = Boolean(options.particleGrayAlpha);
  const allowVideoMp4 = Boolean(options.allowVideoMp4);

  const texiOff = texBuf.indexOf('TEXI');
  if (texiOff < 8 || texiOff + 33 > texBuf.length) return null;

  const format = texBuf.readInt32LE(texiOff + 9);
  const flags = texBuf.readInt32LE(texiOff + 13);
  const texW = texBuf.readInt32LE(texiOff + 17);
  const texH = texBuf.readInt32LE(texiOff + 21);
  const imgW = texBuf.readInt32LE(texiOff + 25);
  const imgH = texBuf.readInt32LE(texiOff + 29);

  const isVideoFlag = (flags & 32) !== 0;
  if (isVideoFlag && !allowVideoMp4) return null;

  const texbIdx = texBuf.indexOf('TEXB', texiOff + 33);
  if (texbIdx < 0 || texbIdx + 16 > texBuf.length) return null;
  const texbVer = texBuf.subarray(texbIdx, texbIdx + 8).toString('latin1');

  const parsed = parseTexbStructure(texBuf, texbIdx, texbVer);
  if (!parsed) {
    if (isVideoFlag) return null;
    const fallback = tryExtractEmbeddedRasterFallback(texBuf, texbIdx, imgW || texW, imgH || texH);
    return fallback ? downscaleSingleEmbeddedPngIfNeeded(fallback, maxW, maxH) : null;
  }

  const img0Mips = parsed.images[0];
  if (!Array.isArray(img0Mips) || img0Mips.length === 0) return null;

  const mip0Slice = texBuf.subarray(img0Mips[0].offset, img0Mips[0].offset + img0Mips[0].length);
  if (parsed.isVideoMp4 === 1 || isVideoFlag || isEmbeddedMp4Slice(mip0Slice)) {
    if (allowVideoMp4 && isEmbeddedMp4Slice(mip0Slice)) {
      return {
        ext: '.mp4',
        data: Buffer.from(mip0Slice),
        width: imgW || img0Mips[0].width || texW,
        height: imgH || img0Mips[0].height || texH,
        isVideo: true,
        texFormat: format,
      };
    }
    return null;
  }

  const texs = parseTexsBlock(texBuf, parsed.endOffset);
  const img0Frames = texs ? texs.frames.filter((f) => f.imageId === 0) : [];
  const isSpritesheet = img0Frames.length >= 2;

  const minFastW = Math.min(MIN_FAST_MIP_WIDTH, Math.round(maxW * 0.65));
  const minFastH = Math.min(MIN_FAST_MIP_HEIGHT, Math.round(maxH * 0.65));

  // 1. Check if mip[0] is an embedded PNG / JPG / WebP raster
  const mip0Raster = detectEmbeddedRasterInSlice(mip0Slice, img0Mips[0].width, img0Mips[0].height);
  if (mip0Raster) {
    if (isSpritesheet) {
      if (mip0Raster.ext === '.png' && (mip0Raster.width > maxAtlasDim || mip0Raster.height > maxAtlasDim)) {
        const decoded = decodePngToRgba(mip0Raster.data);
        if (decoded) {
          const built = buildSpritesheetResultFromRgba(decoded.rgba, decoded.width, decoded.width, decoded.height, img0Frames, maxAtlasDim);
          if (built) return { ...built, texFormat: format };
        }
      }
      const frames = finalizeSpritesheetFrames(img0Frames, mip0Raster.width, mip0Raster.height);
      if (frames.length >= 2) {
        return {
          ext: mip0Raster.ext,
          data: Buffer.from(mip0Raster.data),
          width: frames[0].width,
          height: frames[0].height,
          texFormat: format,
          spritesheet: {
            atlasWidth: mip0Raster.width,
            atlasHeight: mip0Raster.height,
            frames,
          },
        };
      }
    }

    if (mip0Raster.width <= maxW && mip0Raster.height <= maxH) {
      return {
        ext: mip0Raster.ext,
        data: Buffer.from(mip0Raster.data),
        width: mip0Raster.width,
        height: mip0Raster.height,
        texFormat: format,
      };
    }

    let bestFittingMip = null;
    for (let m = 1; m < img0Mips.length; m++) {
      const mSlice = texBuf.subarray(img0Mips[m].offset, img0Mips[m].offset + img0Mips[m].length);
      const r = detectEmbeddedRasterInSlice(mSlice, img0Mips[m].width, img0Mips[m].height);
      if (!r) continue;
      if (r.width <= maxW && r.height <= maxH) {
        bestFittingMip = r;
        break;
      }
    }

    if (bestFittingMip && (bestFittingMip.width >= minFastW || bestFittingMip.height >= minFastH || mip0Raster.ext !== '.png')) {
      return {
        ext: bestFittingMip.ext,
        data: Buffer.from(bestFittingMip.data),
        width: bestFittingMip.width,
        height: bestFittingMip.height,
        texFormat: format,
      };
    }

    const downscaled = downscaleSingleEmbeddedPngIfNeeded(mip0Raster, maxW, maxH);
    if (downscaled !== mip0Raster) return { ...downscaled, texFormat: format };
    if (bestFittingMip) {
      return {
        ext: bestFittingMip.ext,
        data: Buffer.from(bestFittingMip.data),
        width: bestFittingMip.width,
        height: bestFittingMip.height,
        texFormat: format,
      };
    }
    return {
      ext: mip0Raster.ext,
      data: Buffer.from(mip0Raster.data),
      width: mip0Raster.width,
      height: mip0Raster.height,
      texFormat: format,
    };
  }

  // 2. Raw RGBA8888 (0), DXT5 (4), DXT3 (6), DXT1 (7), and optionally RG88 (8) / R8 (9)
  const isColorFmt =
    format === TEX_FMT_RGBA8888 ||
    format === TEX_FMT_DXT5 ||
    format === TEX_FMT_DXT3 ||
    format === TEX_FMT_DXT1;
  const isMaskFmt = (allowMasks || particleGrayAlpha) && (format === TEX_FMT_RG88 || format === TEX_FMT_R8);
  if (!isColorFmt && !isMaskFmt) return null;

  if (isSpritesheet) {
    const mip0 = img0Mips[0];
    const rgba = decodeMipToRgba(format, texBuf, mip0, particleGrayAlpha);
    if (!rgba) return null;
    const atlasW = imgW > 0 && imgW <= mip0.width ? imgW : mip0.width;
    const atlasH = imgH > 0 && imgH <= mip0.height ? imgH : mip0.height;
    const built = buildSpritesheetResultFromRgba(rgba, mip0.width, atlasW, atlasH, img0Frames, maxAtlasDim);
    return built ? { ...built, texFormat: format } : null;
  }

  const baseTexW = texW > 0 ? texW : img0Mips[0].width;
  const baseTexH = texH > 0 ? texH : img0Mips[0].height;
  const baseImgW = imgW > 0 && imgW <= baseTexW ? imgW : baseTexW;
  const baseImgH = imgH > 0 && imgH <= baseTexH ? imgH : baseTexH;

  let chosenMip = img0Mips[0];
  let cropW = Math.min(chosenMip.width, baseImgW);
  let cropH = Math.min(chosenMip.height, baseImgH);

  if (cropW > maxW || cropH > maxH) {
    for (let m = 1; m < img0Mips.length; m++) {
      const cand = img0Mips[m];
      const cw = Math.min(cand.width, Math.max(1, Math.round(baseImgW * (cand.width / baseTexW))));
      const ch = Math.min(cand.height, Math.max(1, Math.round(baseImgH * (cand.height / baseTexH))));
      if (cw <= maxW && ch <= maxH && (cw >= minFastW || ch >= minFastH)) {
        chosenMip = cand;
        cropW = cw;
        cropH = ch;
        break;
      }
    }
  }

  const rgba = decodeMipToRgba(format, texBuf, chosenMip, particleGrayAlpha);
  if (!rgba) return null;

  const fitted = computeFittedSize(cropW, cropH, maxW, maxH);
  let finalRgba = rgba;
  let finalStrideW = chosenMip.width;
  let outW = cropW;
  let outH = cropH;

  if (fitted.scaled) {
    finalRgba = downscaleRgbaBilinear(rgba, chosenMip.width, cropW, cropH, fitted.width, fitted.height);
    finalStrideW = fitted.width;
    outW = fitted.width;
    outH = fitted.height;
  }

  const pngData = encodeRgbaToPng(finalRgba, finalStrideW, outW, outH);
  return {
    ext: '.png',
    data: pngData,
    width: outW,
    height: outH,
    texFormat: format,
  };
}

function findScenePkgPath(folderDir) {
  if (!folderDir) return null;
  for (const name of ['scene.pkg', 'gifscene.pkg']) {
    const candidate = path.join(folderDir, name);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { pkgPath: candidate, isGifScene: name === 'gifscene.pkg' };
      }
    } catch {
      // Ignore
    }
  }
  // Check project.json declared .pkg if named differently
  try {
    const projPath = path.join(folderDir, 'project.json');
    if (fs.existsSync(projPath)) {
      const proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
      if (typeof proj?.file === 'string' && /\.pkg$/i.test(proj.file)) {
        const candidate = path.resolve(folderDir, proj.file.replace(/^[/\\]+/, ''));
        if (candidate.startsWith(path.resolve(folderDir)) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { pkgPath: candidate, isGifScene: /gif/i.test(path.basename(candidate)) };
        }
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

/**
 * Fast read-only probe checking whether a scene.pkg / gifscene.pkg's primary `.tex` entry contains a TEXS spritesheet block.
 */
export function scenePkgHasSpritesheet(folderDir) {
  const found = findScenePkgPath(folderDir);
  if (!found) return false;
  const stat = fs.statSync(found.pkgPath);
  if (!stat.isFile() || stat.size < 32 || stat.size > MAX_PKG_BYTES) return false;

  const pkgBuf = fs.readFileSync(found.pkgPath);
  const { dataStart, entries } = parsePkgEntries(pkgBuf);
  const allTex = entries.filter((e) => /\.tex$/i.test(e.name));
  if (allTex.length === 0) return false;

  const primaryTex = allTex.filter((e) => !UTILITY_TEX_RE.test(e.name));
  const pool = (primaryTex.length > 0 ? primaryTex : allTex)
    .slice()
    .sort((a, b) => b.eLen - a.eLen)
    .slice(0, 5);

  for (const entry of pool) {
    const texBuf = pkgBuf.subarray(dataStart + entry.eOff, dataStart + entry.eOff + entry.eLen);
    const texs = parseTexsBlock(texBuf, Math.max(0, texBuf.length - 65536));
    if (texs && texs.frames.filter((f) => f.imageId === 0).length >= 2) {
      return true;
    }
  }
  return false;
}

function cropRgbaRect(rgba, strideW, rx, ry, rw, rh) {
  const safeX = Math.max(0, Math.min(strideW - 1, Math.round(rx)));
  const maxH = Math.floor(rgba.length / (strideW * 4));
  const safeY = Math.max(0, Math.min(Math.max(0, maxH - 1), Math.round(ry)));
  const safeW = Math.max(1, Math.min(strideW - safeX, Math.round(rw)));
  const safeH = Math.max(1, Math.min(Math.max(1, maxH - safeY), Math.round(rh)));
  if (safeX === 0 && safeY === 0 && safeW === strideW && safeH === maxH) {
    return { rgba: Buffer.from(rgba.subarray(0, safeW * safeH * 4)), width: safeW, height: safeH };
  }
  const out = Buffer.allocUnsafe(safeW * safeH * 4);
  const srcStrideBytes = strideW * 4;
  const rowBytes = safeW * 4;
  for (let y = 0; y < safeH; y++) {
    const sOff = (safeY + y) * srcStrideBytes + safeX * 4;
    rgba.copy(out, y * rowBytes, sOff, sOff + rowBytes);
  }
  return { rgba: out, width: safeW, height: safeH };
}

/**
 * Decodes a Wallpaper Engine `.tex` buffer directly to a tightly-packed RGBA8888 buffer for
 * pure-JS scene compositing. For `TEXS` spritesheets, extracts frame 0 (never the tiled atlas)
 * when `firstFrameOnly !== false`.
 */
export function decodeTexToRgba(texBuf, options = {}) {
  if (!Buffer.isBuffer(texBuf) || texBuf.length < 64) return null;
  if (texBuf.subarray(0, 4).toString('latin1') !== 'TEXV') return null;

  const maxW = options.maxWidth || MAX_STATIC_WIDTH;
  const maxH = options.maxHeight || MAX_STATIC_HEIGHT;
  const allowMasks = Boolean(options.allowMasks);
  const firstFrameOnly = options.firstFrameOnly !== false;

  const texiOff = texBuf.indexOf('TEXI');
  if (texiOff < 8 || texiOff + 33 > texBuf.length) return null;

  const format = texBuf.readInt32LE(texiOff + 9);
  const flags = texBuf.readInt32LE(texiOff + 13);
  const texW = texBuf.readInt32LE(texiOff + 17);
  const texH = texBuf.readInt32LE(texiOff + 21);
  const imgW = texBuf.readInt32LE(texiOff + 25);
  const imgH = texBuf.readInt32LE(texiOff + 29);

  if ((flags & 32) !== 0) return null;

  const texbIdx = texBuf.indexOf('TEXB', texiOff + 33);
  if (texbIdx < 0 || texbIdx + 16 > texBuf.length) return null;
  const texbVer = texBuf.subarray(texbIdx, texbIdx + 8).toString('latin1');

  const parsed = parseTexbStructure(texBuf, texbIdx, texbVer);
  if (!parsed) {
    const fallback = tryExtractEmbeddedRasterFallback(texBuf, texbIdx, imgW || texW, imgH || texH);
    if (!fallback || fallback.ext !== '.png') return null;
    const dec = decodePngToRgba(fallback.data);
    if (!dec) return null;
    const fitted = computeFittedSize(dec.width, dec.height, maxW, maxH);
    if (fitted.scaled) {
      return {
        rgba: downscaleRgbaBilinear(dec.rgba, dec.width, dec.width, dec.height, fitted.width, fitted.height),
        width: fitted.width,
        height: fitted.height,
        texFormat: format,
        isSpritesheet: false,
      };
    }
    return { rgba: dec.rgba, width: dec.width, height: dec.height, texFormat: format, isSpritesheet: false };
  }

  const img0Mips = parsed.images[0];
  if (!Array.isArray(img0Mips) || img0Mips.length === 0) return null;

  const mip0Slice = texBuf.subarray(img0Mips[0].offset, img0Mips[0].offset + img0Mips[0].length);
  if (parsed.isVideoMp4 === 1 || isEmbeddedMp4Slice(mip0Slice)) return null;

  const texs = parseTexsBlock(texBuf, parsed.endOffset);
  const img0Frames = texs ? texs.frames.filter((f) => f.imageId === 0) : [];
  const isSpritesheet = img0Frames.length >= 2;

  const mip0Raster = detectEmbeddedRasterInSlice(mip0Slice, img0Mips[0].width, img0Mips[0].height);
  if (mip0Raster) {
    if (mip0Raster.ext !== '.png') {
      return { unsupportedRaster: true, ext: mip0Raster.ext, width: mip0Raster.width, height: mip0Raster.height, texFormat: format };
    }
    let chosenRaster = mip0Raster;
    if (!isSpritesheet && (mip0Raster.width > maxW || mip0Raster.height > maxH)) {
      const minAcceptableW = Math.round(maxW * 0.9);
      const minAcceptableH = Math.round(maxH * 0.9);
      for (let m = 1; m < img0Mips.length; m++) {
        const mSlice = texBuf.subarray(img0Mips[m].offset, img0Mips[m].offset + img0Mips[m].length);
        const r = detectEmbeddedRasterInSlice(mSlice, img0Mips[m].width, img0Mips[m].height);
        if (r && r.ext === '.png' && r.width <= maxW && r.height <= maxH && (r.width >= minAcceptableW || r.height >= minAcceptableH)) {
          chosenRaster = r;
          break;
        }
      }
    }
    const dec = decodePngToRgba(chosenRaster.data);
    if (!dec) return null;
    let rgba = dec.rgba;
    let w = dec.width;
    let h = dec.height;
    if (isSpritesheet && firstFrameOnly) {
      const f0 = img0Frames[0];
      const cropped = cropRgbaRect(rgba, w, f0.x, f0.y, f0.width, f0.height);
      rgba = cropped.rgba;
      w = cropped.width;
      h = cropped.height;
    }
    const fitted = computeFittedSize(w, h, maxW, maxH);
    if (fitted.scaled) {
      rgba = downscaleRgbaBilinear(rgba, w, w, h, fitted.width, fitted.height);
      w = fitted.width;
      h = fitted.height;
    }
    return { rgba, width: w, height: h, texFormat: format, isSpritesheet };
  }

  const isColorFmt =
    format === TEX_FMT_RGBA8888 ||
    format === TEX_FMT_DXT5 ||
    format === TEX_FMT_DXT3 ||
    format === TEX_FMT_DXT1;
  const isMaskFmt = allowMasks && (format === TEX_FMT_RG88 || format === TEX_FMT_R8);
  if (!isColorFmt && !isMaskFmt) return null;

  if (isSpritesheet && firstFrameOnly) {
    const mip0 = img0Mips[0];
    const f0 = img0Frames[0];
    const maxDecodeH = Math.min(mip0.height, Math.max(1, f0.y + f0.height));
    const decoded = decodeMipToRgba(format, texBuf, mip0, false, maxDecodeH);
    if (!decoded) return null;
    const cropped = cropRgbaRect(decoded, mip0.width, f0.x, f0.y, f0.width, f0.height);
    let rgba = cropped.rgba;
    let w = cropped.width;
    let h = cropped.height;
    const fitted = computeFittedSize(w, h, maxW, maxH);
    if (fitted.scaled) {
      rgba = downscaleRgbaBilinear(rgba, w, w, h, fitted.width, fitted.height);
      w = fitted.width;
      h = fitted.height;
    }
    return { rgba, width: w, height: h, texFormat: format, isSpritesheet: true };
  }

  const baseTexW = texW > 0 ? texW : img0Mips[0].width;
  const baseTexH = texH > 0 ? texH : img0Mips[0].height;
  const baseImgW = imgW > 0 && imgW <= baseTexW ? imgW : baseTexW;
  const baseImgH = imgH > 0 && imgH <= baseTexH ? imgH : baseTexH;

  let chosenMip = img0Mips[0];
  let cropW = Math.min(chosenMip.width, baseImgW);
  let cropH = Math.min(chosenMip.height, baseImgH);

  if (cropW > maxW || cropH > maxH) {
    const minAcceptableW = Math.round(maxW * 0.9);
    const minAcceptableH = Math.round(maxH * 0.9);
    for (let m = 1; m < img0Mips.length; m++) {
      const cand = img0Mips[m];
      const cw = Math.min(cand.width, Math.max(1, Math.round(baseImgW * (cand.width / baseTexW))));
      const ch = Math.min(cand.height, Math.max(1, Math.round(baseImgH * (cand.height / baseTexH))));
      if (cw <= maxW && ch <= maxH && (cw >= minAcceptableW || ch >= minAcceptableH)) {
        chosenMip = cand;
        cropW = cw;
        cropH = ch;
        break;
      }
    }
  }

  const decoded = decodeMipToRgba(format, texBuf, chosenMip, false, cropH);
  if (!decoded) return null;

  const fitted = computeFittedSize(cropW, cropH, maxW, maxH);
  if (fitted.scaled) {
    return {
      rgba: downscaleRgbaBilinear(decoded, chosenMip.width, cropW, cropH, fitted.width, fitted.height),
      width: fitted.width,
      height: fitted.height,
      texFormat: format,
      isSpritesheet: false,
    };
  }
  const cropped = cropRgbaRect(decoded, chosenMip.width, 0, 0, cropW, cropH);
  return { rgba: cropped.rgba, width: cropped.width, height: cropped.height, texFormat: format, isSpritesheet: false };
}

// ---------------------------------------------------------------------------
// Pure-JS Multi-Layer Scene Compositor (v5) + MDL Puppet Skinning Engine
// ---------------------------------------------------------------------------

function evalAtomicPropCondition(atom, propDefaults) {
  const trimmed = atom.trim();
  if (!trimmed) return true;
  const eqMatch = /^([a-zA-Z0-9_]+)\.value\s*(==|!=)\s*['"]?([^'"\s&|]+)['"]?$/.exec(trimmed);
  if (eqMatch) {
    const [, propName, op, rhs] = eqMatch;
    const def = propDefaults.get(propName);
    if (!def) return true;
    const lhs = String(def.value);
    return op === '==' ? lhs === rhs : lhs !== rhs;
  }
  const boolMatch = /^(!?)([a-zA-Z0-9_]+)\.value$/.exec(trimmed);
  if (boolMatch) {
    const [, neg, propName] = boolMatch;
    const def = propDefaults.get(propName);
    if (!def) return true;
    const val = Boolean(def.value && def.value !== 'false' && def.value !== '0');
    return neg ? !val : val;
  }
  return true;
}

function evalSimplePropCondition(condExpr, propDefaults) {
  if (!condExpr || typeof condExpr !== 'string') return true;
  const trimmed = condExpr.trim();
  if (!trimmed) return true;
  const orBranches = trimmed.split('||');
  for (const branch of orBranches) {
    const andAtoms = branch.split('&&');
    let branchOk = true;
    for (const atom of andAtoms) {
      if (!evalAtomicPropCondition(atom, propDefaults)) {
        branchOk = false;
        break;
      }
    }
    if (branchOk) return true;
  }
  return false;
}

function evalVisible(rawVis, propDefaults) {
  if (rawVis === undefined || rawVis === null || rawVis === true) return true;
  if (rawVis === false) return false;
  if (typeof rawVis === 'object') {
    if (typeof rawVis.user === 'string') {
      const def = propDefaults.get(rawVis.user);
      if (def) {
        if (!evalSimplePropCondition(def.condition, propDefaults)) return false;
        if (typeof def.value === 'boolean') return def.value;
        return Boolean(def.value && def.value !== '0' && def.value !== 'false');
      }
      return rawVis.value !== false;
    }
    if (rawVis.user && typeof rawVis.user === 'object' && typeof rawVis.user.name === 'string') {
      const def = propDefaults.get(rawVis.user.name);
      if (def) {
        if (!evalSimplePropCondition(def.condition, propDefaults)) return false;
        if (rawVis.user.condition !== undefined && rawVis.user.condition !== '') {
          return String(def.value) === String(rawVis.user.condition);
        }
        return Boolean(def.value && def.value !== '0' && def.value !== 'false');
      }
      return rawVis.value !== false;
    }
    if ('value' in rawVis) return rawVis.value !== false;
  }
  return true;
}

function resolvePropScalar(raw, propDefaults, fallback) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const userKey =
      typeof raw.user === 'string'
        ? raw.user
        : raw.user && typeof raw.user === 'object' && typeof raw.user.name === 'string'
          ? raw.user.name
          : '';
    if (userKey && propDefaults.has(userKey)) {
      const v = propDefaults.get(userKey).value;
      if (v !== undefined && v !== null) return v;
    }
    if ('value' in raw) return raw.value;
  }
  return raw;
}

function resolveLayerBlendMode(obj, matPass) {
  const cbm = Number(obj?.colorBlendMode);
  if (Number.isInteger(cbm) && cbm > 0 && cbm <= 32) return cbm;
  const b = String(matPass?.blending || '').toLowerCase();
  if (b === 'additive' || b === 'add') return 31;
  if (b === 'screen') return 7;
  if (b === 'multiply') return 2;
  if (b === 'darken') return 1;
  if (b === 'lighten') return 6;
  if (b === 'overlay') return 11;
  if (b === 'softlight') return 12;
  if (b === 'hardlight') return 13;
  return 0;
}

function blendWeChannel(mode, a, b) {
  switch (mode) {
    case 1: // Darken
    case 5: // Darker Color
      return a < b ? a : b;
    case 2: // Multiply
      return a * b;
    case 3: // Color Burn
      return b <= 1e-6 ? 0 : Math.max(1 - (1 - a) / b, 0);
    case 4: // Linear Burn
    case 20: // Subtract
      return Math.max(a + b - 1, 0);
    case 6: // Lighten
    case 10: // Lighter Color
      return a > b ? a : b;
    case 7: // Screen
      return 1 - (1 - a) * (1 - b);
    case 8: // Color Dodge
      return b >= 1 - 1e-6 ? 1 : Math.min(a / (1 - b), 1);
    case 9: // Linear Dodge / Add
      return Math.min(a + b, 1);
    case 11: // Overlay
      return a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case 12: // Soft Light
      return b < 0.5
        ? 2 * a * b + a * a * (1 - 2 * b)
        : Math.sqrt(Math.max(0, a)) * (2 * b - 1) + 2 * a * (1 - b);
    case 13: // Hard Light
      return b < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case 18: // Difference
      return Math.abs(a - b);
    case 19: // Exclusion
      return a + b - 2 * a * b;
    case 24: // Average
      return (a + b) * 0.5;
    case 25: // Negation
      return 1 - Math.abs(1 - a - b);
    default:
      return b;
  }
}

function blendPixelOntoOpaque(canvas, dOff, sr, sg, sb, sa, blendMode) {
  if (sa <= 0.001) return;
  const dr = canvas[dOff] / 255;
  const dg = canvas[dOff + 1] / 255;
  const db = canvas[dOff + 2] / 255;

  let nr, ng, nb;
  if (blendMode === 0) {
    const cr = sr > 1 ? 1 : sr < 0 ? 0 : sr;
    const cg = sg > 1 ? 1 : sg < 0 ? 0 : sg;
    const cb = sb > 1 ? 1 : sb < 0 ? 0 : sb;
    if (sa >= 0.998) {
      canvas[dOff] = (cr * 255 + 0.5) | 0;
      canvas[dOff + 1] = (cg * 255 + 0.5) | 0;
      canvas[dOff + 2] = (cb * 255 + 0.5) | 0;
      canvas[dOff + 3] = 255;
      return;
    }
    nr = dr + (cr - dr) * sa;
    ng = dg + (cg - dg) * sa;
    nb = db + (cb - db) * sa;
  } else if (blendMode === 31) {
    // Additive (WE BLENDMODE 31 / blending="additive")
    nr = dr + sr * sa;
    ng = dg + sg * sa;
    nb = db + sb * sa;
  } else if (blendMode === 30) {
    // BlendTint: max(dr, dg, db) * s
    const mx = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
    nr = dr + (mx * sr - dr) * sa;
    ng = dg + (mx * sg - dg) * sa;
    nb = db + (mx * sb - db) * sa;
  } else if (blendMode === 32) {
    nr = dr + Math.min(1, dr * sr) * sa;
    ng = dg + Math.min(1, dg * sg) * sa;
    nb = db + Math.min(1, db * sb) * sa;
  } else {
    const cr = sr > 1 ? 1 : sr < 0 ? 0 : sr;
    const cg = sg > 1 ? 1 : sg < 0 ? 0 : sg;
    const cb = sb > 1 ? 1 : sb < 0 ? 0 : sb;
    nr = dr + (blendWeChannel(blendMode, dr, cr) - dr) * sa;
    ng = dg + (blendWeChannel(blendMode, dg, cg) - dg) * sa;
    nb = db + (blendWeChannel(blendMode, db, cb) - db) * sa;
  }

  canvas[dOff] = nr >= 1 ? 255 : nr <= 0 ? 0 : (nr * 255 + 0.5) | 0;
  canvas[dOff + 1] = ng >= 1 ? 255 : ng <= 0 ? 0 : (ng * 255 + 0.5) | 0;
  canvas[dOff + 2] = nb >= 1 ? 255 : nb <= 0 ? 0 : (nb * 255 + 0.5) | 0;
  canvas[dOff + 3] = 255;
}

/**
 * Premultiplied-alpha bilinear sampler (prevents dark halos around cutout alpha edges).
 * Writes normalized [r, g, b, a] in [0..1] into `out4` and returns true if alpha > 0.
 */
function sampleRgbaBilinearPremul(rgba, w, h, u, v, repeat, out4) {
  let uu = u;
  let vv = v;
  if (repeat) {
    uu = uu - Math.floor(uu);
    vv = vv - Math.floor(vv);
  } else {
    if (uu < 0) uu = 0;
    else if (uu > 1) uu = 1;
    if (vv < 0) vv = 0;
    else if (vv > 1) vv = 1;
  }

  let fx = uu * w - 0.5;
  let fy = vv * h - 0.5;
  const maxX = w - 1;
  const maxY = h - 1;
  let x0, x1, y0, y1, wx, wy;
  if (repeat) {
    x0 = Math.floor(fx);
    wx = fx - x0;
    x0 = ((x0 % w) + w) % w;
    x1 = (x0 + 1) % w;
    y0 = Math.floor(fy);
    wy = fy - y0;
    y0 = ((y0 % h) + h) % h;
    y1 = (y0 + 1) % h;
  } else {
    if (fx < 0) fx = 0;
    else if (fx > maxX) fx = maxX;
    if (fy < 0) fy = 0;
    else if (fy > maxY) fy = maxY;
    x0 = fx | 0;
    x1 = x0 < maxX ? x0 + 1 : maxX;
    wx = fx - x0;
    y0 = fy | 0;
    y1 = y0 < maxY ? y0 + 1 : maxY;
    wy = fy - y0;
  }

  const wxInv = 1 - wx;
  const wyInv = 1 - wy;
  const w00 = wxInv * wyInv;
  const w10 = wx * wyInv;
  const w01 = wxInv * wy;
  const w11 = wx * wy;

  const row0 = y0 * w * 4;
  const row1 = y1 * w * 4;
  const p00 = row0 + x0 * 4;
  const p10 = row0 + x1 * 4;
  const p01 = row1 + x0 * 4;
  const p11 = row1 + x1 * 4;

  const wa00 = w00 * rgba[p00 + 3];
  const wa10 = w10 * rgba[p10 + 3];
  const wa01 = w01 * rgba[p01 + 3];
  const wa11 = w11 * rgba[p11 + 3];
  const aSum = wa00 + wa10 + wa01 + wa11;
  if (aSum <= 0.25) {
    out4[3] = 0;
    return false;
  }

  const invScale = 1 / (aSum * 255);
  out4[0] = (rgba[p00] * wa00 + rgba[p10] * wa10 + rgba[p01] * wa01 + rgba[p11] * wa11) * invScale;
  out4[1] = (rgba[p00 + 1] * wa00 + rgba[p10 + 1] * wa10 + rgba[p01 + 1] * wa01 + rgba[p11 + 1] * wa11) * invScale;
  out4[2] = (rgba[p00 + 2] * wa00 + rgba[p10 + 2] * wa10 + rgba[p01 + 2] * wa01 + rgba[p11 + 2] * wa11) * invScale;
  out4[3] = aSum / 255;
  return true;
}

function sampleMaskRedBilinear(maskRgba, mw, mh, u, v) {
  let fx = u * mw - 0.5;
  let fy = v * mh - 0.5;
  const maxX = mw - 1;
  const maxY = mh - 1;
  if (fx < 0) fx = 0;
  else if (fx > maxX) fx = maxX;
  if (fy < 0) fy = 0;
  else if (fy > maxY) fy = maxY;
  const x0 = fx | 0;
  const x1 = x0 < maxX ? x0 + 1 : maxX;
  const wx = fx - x0;
  const y0 = fy | 0;
  const y1 = y0 < maxY ? y0 + 1 : maxY;
  const wy = fy - y0;
  const wxInv = 1 - wx;
  const wyInv = 1 - wy;
  const row0 = y0 * mw * 4;
  const row1 = y1 * mw * 4;
  const r =
    maskRgba[row0 + x0 * 4] * (wxInv * wyInv) +
    maskRgba[row0 + x1 * 4] * (wx * wyInv) +
    maskRgba[row1 + x0 * 4] * (wxInv * wy) +
    maskRgba[row1 + x1 * 4] * (wx * wy);
  return r / 255;
}

function applyOpacityMaskInPlace(layerRgba, w, h, maskRgba, mw, mh, effectAlpha = 1.0) {
  const ea = clamp(effectAlpha, 0, 1);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const aOff = rowOff + x * 4 + 3;
      const curA = layerRgba[aOff];
      if (curA === 0) continue;
      const maskVal = maskRgba ? sampleMaskRedBilinear(maskRgba, mw, mh, (x + 0.5) / w, v) : 1.0;
      const factor = maskVal * ea;
      layerRgba[aOff] = factor <= 0 ? 0 : factor >= 1 ? curA : Math.round(curA * factor);
    }
  }
}

function applyTintEffectInPlace(layerRgba, w, h, tintRgb, effectAlpha, blendMode, maskDec) {
  const ea = clamp(effectAlpha, 0, 1);
  if (ea <= 0.001) return;
  const tr = clamp(tintRgb[0], 0, 2);
  const tg = clamp(tintRgb[1], 0, 2);
  const tb = clamp(tintRgb[2], 0, 2);
  const mode = Number.isInteger(blendMode) ? blendMode : 30;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const off = rowOff + x * 4;
      if (layerRgba[off + 3] === 0) continue;
      const m = maskDec ? sampleMaskRedBilinear(maskDec.rgba, maskDec.width, maskDec.height, (x + 0.5) / w, v) * ea : ea;
      if (m <= 0.001) continue;
      const dr = layerRgba[off] / 255;
      const dg = layerRgba[off + 1] / 255;
      const db = layerRgba[off + 2] / 255;
      let nr, ng, nb;
      if (mode === 30) {
        const mx = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
        nr = dr + (mx * tr - dr) * m;
        ng = dg + (mx * tg - dg) * m;
        nb = db + (mx * tb - db) * m;
      } else if (mode === 31) {
        nr = dr + tr * m;
        ng = dg + tg * m;
        nb = db + tb * m;
      } else {
        nr = dr + (blendWeChannel(mode, dr, clamp(tr, 0, 1)) - dr) * m;
        ng = dg + (blendWeChannel(mode, dg, clamp(tg, 0, 1)) - dg) * m;
        nb = db + (blendWeChannel(mode, db, clamp(tb, 0, 1)) - db) * m;
      }
      layerRgba[off] = nr >= 1 ? 255 : nr <= 0 ? 0 : (nr * 255 + 0.5) | 0;
      layerRgba[off + 1] = ng >= 1 ? 255 : ng <= 0 ? 0 : (ng * 255 + 0.5) | 0;
      layerRgba[off + 2] = nb >= 1 ? 255 : nb <= 0 ? 0 : (nb * 255 + 0.5) | 0;
    }
  }
}

// 4x4 column-major matrix math for MDL puppet bone skinning
function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4Invert(m) {
  const M = [
    [m[0], m[4], m[8], m[12], 1, 0, 0, 0],
    [m[1], m[5], m[9], m[13], 0, 1, 0, 0],
    [m[2], m[6], m[10], m[14], 0, 0, 1, 0],
    [m[3], m[7], m[11], m[15], 0, 0, 0, 1],
  ];
  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let r = col + 1; r < 4; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    if (Math.abs(div) < 1e-12) {
      return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    }
    for (let j = col; j < 8; j++) M[col][j] /= div;
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = col; j < 8; j++) M[r][j] -= f * M[col][j];
    }
  }
  const out = new Float32Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[c * 4 + r] = M[r][c + 4];
    }
  }
  return out;
}

function mat4FromTRS(pos, rot, scale) {
  const cx = Math.cos(rot[0]);
  const sx = Math.sin(rot[0]);
  const cy = Math.cos(rot[1]);
  const sy = Math.sin(rot[1]);
  const cz = Math.cos(rot[2]);
  const sz = Math.sin(rot[2]);
  const scx = scale[0];
  const scy = scale[1];
  const scz = scale[2];
  const out = new Float32Array(16);
  out[0] = cz * cy * scx;
  out[1] = sz * cy * scx;
  out[2] = -sy * scx;
  out[3] = 0;
  out[4] = (cz * sy * sx - sz * cx) * scy;
  out[5] = (sz * sy * sx + cz * cx) * scy;
  out[6] = cy * sx * scy;
  out[7] = 0;
  out[8] = (cz * sy * cx + sz * sx) * scz;
  out[9] = (sz * sy * cx - cz * sx) * scz;
  out[10] = cy * cx * scz;
  out[11] = 0;
  out[12] = pos[0];
  out[13] = pos[1];
  out[14] = pos[2];
  out[15] = 1;
  return out;
}

/**
 * Parses Wallpaper Engine puppet warp `.mdl` binary (`MDLV` mesh + `MDLS` skeleton + `MDLA` frame-0 poses).
 */
export function parseMdlPuppet(mdlBuf) {
  if (!Buffer.isBuffer(mdlBuf) || mdlBuf.length < 40) return null;
  if (mdlBuf.subarray(0, 4).toString('ascii') !== 'MDLV') return null;

  let p = 21; // MDLV00XX\0 + 3 int32s
  if (p >= mdlBuf.length) return null;
  const matEnd = mdlBuf.indexOf(0, p);
  if (matEnd < 0 || matEnd + 1 >= mdlBuf.length) return null;
  p = matEnd + 1;

  // Locate vertex format header (0x0180000f = 80B stride w/ normals, 0x01800009 = 52B stride)
  let vFmtOff = -1;
  for (let off = p; off <= Math.min(mdlBuf.length - 8, p + 64); off++) {
    const val = mdlBuf.readUInt32LE(off);
    if (val === 0x0180000f || val === 0x01800009) {
      vFmtOff = off;
      break;
    }
  }
  if (vFmtOff < 0) return null;

  const vFmt = mdlBuf.readUInt32LE(vFmtOff);
  const vBytes = mdlBuf.readUInt32LE(vFmtOff + 4);
  const vStart = vFmtOff + 8;
  const stride = vFmt === 0x0180000f ? 80 : 52;
  if (vBytes === 0 || vBytes % stride !== 0 || vStart + vBytes + 4 > mdlBuf.length) return null;

  const vCount = vBytes / stride;
  if (vCount <= 0 || vCount > 65535) return null;

  const hasNormals = vFmt === 0x0180000f;
  const biOff = hasNormals ? 40 : 12;
  const bwOff = hasNormals ? 56 : 28;
  const uvOff = stride - 8;

  const verts = new Float32Array(vCount * 5); // x, y, z, u, v
  const boneIndices = new Int32Array(vCount * 4);
  const boneWeights = new Float32Array(vCount * 4);

  for (let i = 0; i < vCount; i++) {
    const o = vStart + i * stride;
    verts[i * 5] = mdlBuf.readFloatLE(o);
    verts[i * 5 + 1] = mdlBuf.readFloatLE(o + 4);
    verts[i * 5 + 2] = mdlBuf.readFloatLE(o + 8);
    verts[i * 5 + 3] = mdlBuf.readFloatLE(o + uvOff);
    verts[i * 5 + 4] = mdlBuf.readFloatLE(o + uvOff + 4);
    for (let k = 0; k < 4; k++) {
      boneIndices[i * 4 + k] = mdlBuf.readInt32LE(o + biOff + k * 4);
      boneWeights[i * 4 + k] = mdlBuf.readFloatLE(o + bwOff + k * 4);
    }
  }

  const idxStart = vStart + vBytes;
  const idxBytes = mdlBuf.readUInt32LE(idxStart);
  if (idxBytes === 0 || idxBytes % 6 !== 0 || idxStart + 4 + idxBytes > mdlBuf.length) return null;
  const idxCount = idxBytes / 2;
  if (idxCount > 300000) return null;

  const indices = new Uint16Array(idxCount);
  for (let i = 0; i < idxCount; i++) {
    indices[i] = mdlBuf.readUInt16LE(idxStart + 4 + i * 2);
  }

  // Parse optional MDLS skeleton
  const afterIdx = idxStart + 4 + idxBytes;
  const bones = [];
  const mdlsOff = mdlBuf.indexOf('MDLS', afterIdx);
  if (mdlsOff >= 0 && mdlsOff + 17 <= mdlBuf.length) {
    let sp = mdlsOff + 9;
    sp += 4; // mdlsEnd
    const boneCount = mdlBuf.readUInt32LE(sp);
    sp += 4;
    if (boneCount > 0 && boneCount <= 512) {
      for (let bi = 0; bi < boneCount && sp < mdlBuf.length; bi++) {
        const nameEnd = mdlBuf.indexOf(0, sp);
        if (nameEnd < 0 || nameEnd + 13 > mdlBuf.length) break;
        sp = nameEnd + 1;
        sp += 4; // unk
        const parent = mdlBuf.readInt32LE(sp);
        sp += 4;
        const matBytes = mdlBuf.readUInt32LE(sp);
        sp += 4;
        if (matBytes !== 64 || sp + 64 > mdlBuf.length) break;
        const mat = new Float32Array(16);
        for (let k = 0; k < 16; k++) mat[k] = mdlBuf.readFloatLE(sp + k * 4);
        sp += 64;
        const jsonEnd = mdlBuf.indexOf(0, sp);
        if (jsonEnd < 0) break;
        sp = jsonEnd + 1;
        bones.push({ parent, localBind: mat });
      }
    }
  }

  // Parse optional MDLA frame-0 animation poses
  const anims = new Map();
  const mdlaOff = mdlBuf.indexOf('MDLA', afterIdx);
  if (mdlaOff >= 0 && mdlaOff + 17 <= mdlBuf.length) {
    const mdlaVer = parseInt(mdlBuf.subarray(mdlaOff + 4, mdlaOff + 8).toString('ascii'), 10);
    let ap = mdlaOff + 9;
    const endOff = Math.min(mdlBuf.length, mdlBuf.readUInt32LE(ap));
    ap += 4;
    const animCount = mdlBuf.readUInt32LE(ap);
    ap += 4;
    const tailBytes = mdlaVer === 3 ? 8 : mdlaVer === 4 ? 10 : mdlaVer === 5 ? 34 : 35;

    if (animCount > 0 && animCount <= 128) {
      for (let ai = 0; ai < animCount && ap + 16 < endOff; ai++) {
        const animId = mdlBuf.readInt32LE(ap);
        ap += 4;
        if (animId <= 0) break;
        ap += 4; // unk0
        const nameEnd = mdlBuf.indexOf(0, ap);
        if (nameEnd < 0 || nameEnd + 2 >= endOff) break;
        ap = nameEnd + 1;
        const modeEnd = mdlBuf.indexOf(0, ap);
        if (modeEnd < 0 || modeEnd + 17 > endOff) break;
        ap = modeEnd + 1;
        ap += 12; // fps, frameCount, unk1
        const bCount = mdlBuf.readUInt32LE(ap);
        ap += 4;
        if (bCount === 0 || bCount > 512) break;

        const f0 = [];
        let ok = true;
        for (let bi = 0; bi < bCount; bi++) {
          if (ap + 8 > endOff) {
            ok = false;
            break;
          }
          ap += 4; // unkB
          const dataBytes = mdlBuf.readUInt32LE(ap);
          ap += 4;
          if (dataBytes < 36 || ap + dataBytes > mdlBuf.length) {
            ok = false;
            break;
          }
          f0.push({
            pos: [mdlBuf.readFloatLE(ap), mdlBuf.readFloatLE(ap + 4), mdlBuf.readFloatLE(ap + 8)],
            rot: [mdlBuf.readFloatLE(ap + 12), mdlBuf.readFloatLE(ap + 16), mdlBuf.readFloatLE(ap + 20)],
            scale: [mdlBuf.readFloatLE(ap + 24), mdlBuf.readFloatLE(ap + 28), mdlBuf.readFloatLE(ap + 32)],
          });
          ap += dataBytes;
        }
        if (!ok) break;
        anims.set(animId, f0);
        ap += tailBytes;
      }
    }
  }

  return { vCount, verts, boneIndices, boneWeights, indices, bones, anims };
}

function mat2x3Mul(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function mat2x3Invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-10) return null;
  const inv = 1 / det;
  return [
    m[3] * inv,
    -m[1] * inv,
    -m[2] * inv,
    m[0] * inv,
    (m[2] * m[5] - m[3] * m[4]) * inv,
    (m[1] * m[4] - m[0] * m[5]) * inv,
  ];
}

function computeAlignmentLocalBounds(sizeW, sizeH, alignmentRaw) {
  const align = String(alignmentRaw || 'center').toLowerCase();
  const x0 = align.includes('left') ? 0 : align.includes('right') ? -sizeW : -sizeW * 0.5;
  const x1 = x0 + sizeW;
  let y0, y1;
  if (align.includes('top')) {
    y1 = 0;
    y0 = -sizeH;
  } else if (align.includes('bottom')) {
    y0 = 0;
    y1 = sizeH;
  } else {
    y0 = -sizeH * 0.5;
    y1 = sizeH * 0.5;
  }
  return { x0, x1, y0, y1 };
}

function blitQuadLayerToCanvas({
  canvas,
  outW,
  outH,
  orthoW,
  orthoH,
  worldMat,
  sizeW,
  sizeH,
  alignment,
  texRgba,
  texW,
  texH,
  alpha,
  color,
  brightness,
  blendMode,
  uvTransform,
}) {
  const bounds = computeAlignmentLocalBounds(sizeW, sizeH, alignment);
  const scaleX = outW / orthoW;
  const scaleY = outH / orthoH;

  // Map 4 local quad corners -> canvas Y-down pixel coordinates for tight bounding box
  const corners = [
    [bounds.x0, bounds.y0],
    [bounds.x1, bounds.y0],
    [bounds.x1, bounds.y1],
    [bounds.x0, bounds.y1],
  ];
  let minCx = Infinity;
  let maxCx = -Infinity;
  let minCy = Infinity;
  let maxCy = -Infinity;
  for (const [lx, ly] of corners) {
    const ox = worldMat[0] * lx + worldMat[2] * ly + worldMat[4];
    const oy = worldMat[1] * lx + worldMat[3] * ly + worldMat[5];
    const cx = ox * scaleX;
    const cy = (orthoH - oy) * scaleY;
    if (cx < minCx) minCx = cx;
    if (cx > maxCx) maxCx = cx;
    if (cy < minCy) minCy = cy;
    if (cy > maxCy) maxCy = cy;
  }

  const startX = Math.max(0, Math.floor(minCx));
  const endX = Math.min(outW - 1, Math.ceil(maxCx));
  const startY = Math.max(0, Math.floor(minCy));
  const endY = Math.min(outH - 1, Math.ceil(maxCy));
  if (startX > endX || startY > endY) return;

  const invWorld = mat2x3Invert(worldMat);
  if (!invWorld) return;

  const invScaleX = orthoW / outW;
  const invScaleY = orthoH / outH;
  const invW = 1 / sizeW;
  const invH = 1 / sizeH;
  const crMul = color[0] * brightness;
  const cgMul = color[1] * brightness;
  const cbMul = color[2] * brightness;

  const hasUvTx = Boolean(uvTransform);
  const uvScaleX = uvTransform ? uvTransform.scale[0] : 1;
  const uvScaleY = uvTransform ? uvTransform.scale[1] : 1;
  const uvOffX = uvTransform ? uvTransform.offset[0] : 0;
  const uvOffY = uvTransform ? uvTransform.offset[1] : 0;
  const uvRepeat = Boolean(uvTransform && uvTransform.repeat);
  const uvCos = uvTransform && uvTransform.angle ? Math.cos(uvTransform.angle) : 1;
  const uvSin = uvTransform && uvTransform.angle ? Math.sin(uvTransform.angle) : 0;

  const sample4 = new Float32Array(4);
  const ia = invWorld[0];
  const ib = invWorld[1];
  const ic = invWorld[2];
  const id = invWorld[3];
  const itx = invWorld[4];
  const ity = invWorld[5];

  for (let cy = startY; cy <= endY; cy++) {
    const oy = orthoH - (cy + 0.5) * invScaleY;
    const rowBase = cy * outW * 4;
    const cOyTx = ic * oy + itx;
    const dOyTy = id * oy + ity;

    for (let cx = startX; cx <= endX; cx++) {
      const ox = (cx + 0.5) * invScaleX;
      const lx = ia * ox + cOyTx;
      const ly = ib * ox + dOyTy;

      let u = (lx - bounds.x0) * invW;
      let v = (bounds.y1 - ly) * invH;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;

      if (hasUvTx) {
        const du = u - 0.5;
        const dv = v - 0.5;
        const ru = du * uvCos - dv * uvSin;
        const rv = du * uvSin + dv * uvCos;
        u = ru * uvScaleX + 0.5 + uvOffX;
        v = rv * uvScaleY + 0.5 - uvOffY;
        if (!uvRepeat && (u < 0 || u > 1 || v < 0 || v > 1)) continue;
      }

      if (!sampleRgbaBilinearPremul(texRgba, texW, texH, u, v, uvRepeat, sample4)) continue;
      const sa = sample4[3] * alpha;
      if (sa <= 0.001) continue;

      blendPixelOntoOpaque(
        canvas,
        rowBase + cx * 4,
        sample4[0] * crMul,
        sample4[1] * cgMul,
        sample4[2] * cbMul,
        sa,
        blendMode
      );
    }
  }
}

function skinAndCompositePuppetLayer({
  canvas,
  outW,
  outH,
  orthoW,
  orthoH,
  worldMat,
  mdl,
  animationLayers,
  propDefaults,
  texRgba,
  texW,
  texH,
  alpha,
  color,
  brightness,
  blendMode,
}) {
  const bones = mdl.bones;
  const skinMats = new Array(bones.length);
  if (bones.length > 0) {
    const worldBind = new Array(bones.length);
    const invBind = new Array(bones.length);
    for (let i = 0; i < bones.length; i++) {
      const p = bones[i].parent;
      worldBind[i] = p >= 0 && p < i ? mat4Mul(worldBind[p], bones[i].localBind) : bones[i].localBind;
      invBind[i] = mat4Invert(worldBind[i]);
    }

    const localPose = bones.map((b) => new Float32Array(b.localBind));
    const visAnims = Array.isArray(animationLayers)
      ? animationLayers.filter(
          (al) => al && evalVisible(al.visible, propDefaults) && parseNum(al.blend, 1) > 0 && mdl.anims.has(al.animation)
        )
      : [];

    if (visAnims.length > 0) {
      const baseAnimLayer = visAnims.find((al) => !al.additive) || visAnims[0];
      const f0 = mdl.anims.get(baseAnimLayer.animation);
      for (let i = 0; i < Math.min(bones.length, f0.length); i++) {
        localPose[i] = mat4FromTRS(f0[i].pos, f0[i].rot, f0[i].scale);
      }
    }

    const worldPose = new Array(bones.length);
    for (let i = 0; i < bones.length; i++) {
      const p = bones[i].parent;
      worldPose[i] = p >= 0 && p < i ? mat4Mul(worldPose[p], localPose[i]) : localPose[i];
      skinMats[i] = mat4Mul(worldPose[i], invBind[i]);
    }
  }

  const scaleX = outW / orthoW;
  const scaleY = outH / orthoH;
  const px = new Float32Array(mdl.vCount);
  const py = new Float32Array(mdl.vCount);

  let minBx = Infinity;
  let maxBx = -Infinity;
  let minBy = Infinity;
  let maxBy = -Infinity;

  for (let i = 0; i < mdl.vCount; i++) {
    const vx = mdl.verts[i * 5];
    const vy = mdl.verts[i * 5 + 1];
    const vz = mdl.verts[i * 5 + 2];
    let rx = 0;
    let ry = 0;
    let wSum = 0;
    if (skinMats.length > 0) {
      for (let k = 0; k < 4; k++) {
        const w = mdl.boneWeights[i * 4 + k];
        const bi = mdl.boneIndices[i * 4 + k];
        if (w > 0 && bi >= 0 && bi < skinMats.length) {
          const m = skinMats[bi];
          rx += (m[0] * vx + m[4] * vy + m[8] * vz + m[12]) * w;
          ry += (m[1] * vx + m[5] * vy + m[9] * vz + m[13]) * w;
          wSum += w;
        }
      }
    }
    if (wSum < 1e-4) {
      rx = vx;
      ry = vy;
    } else if (Math.abs(wSum - 1) > 1e-4) {
      rx /= wSum;
      ry /= wSum;
    }

    const ox = worldMat[0] * rx + worldMat[2] * ry + worldMat[4];
    const oy = worldMat[1] * rx + worldMat[3] * ry + worldMat[5];
    const sx = ox * scaleX;
    const sy = (orthoH - oy) * scaleY;
    px[i] = sx;
    py[i] = sy;
    if (sx < minBx) minBx = sx;
    if (sx > maxBx) maxBx = sx;
    if (sy < minBy) minBy = sy;
    if (sy > maxBy) maxBy = sy;
  }

  const boxX0 = Math.max(0, Math.floor(minBx));
  const boxX1 = Math.min(outW - 1, Math.ceil(maxBx));
  const boxY0 = Math.max(0, Math.floor(minBy));
  const boxY1 = Math.min(outH - 1, Math.ceil(maxBy));
  if (boxX0 > boxX1 || boxY0 > boxY1) return;

  const boxW = boxX1 - boxX0 + 1;
  const boxH = boxY1 - boxY0 + 1;
  // Rasterize puppet into tight offscreen RGBA buffer so overlapping body parts never double-blend with scene
  const layerBuf = Buffer.alloc(boxW * boxH * 4, 0);
  const sample4 = new Float32Array(4);
  const tris = mdl.indices.length / 3;

  for (let t = 0; t < tris; t++) {
    const i0 = mdl.indices[t * 3];
    const i1 = mdl.indices[t * 3 + 1];
    const i2 = mdl.indices[t * 3 + 2];
    if (i0 >= mdl.vCount || i1 >= mdl.vCount || i2 >= mdl.vCount) continue;

    const x0 = px[i0];
    const y0 = py[i0];
    const u0 = mdl.verts[i0 * 5 + 3];
    const v0 = mdl.verts[i0 * 5 + 4];
    const x1 = px[i1];
    const y1 = py[i1];
    const u1 = mdl.verts[i1 * 5 + 3];
    const v1 = mdl.verts[i1 * 5 + 4];
    const x2 = px[i2];
    const y2 = py[i2];
    const u2 = mdl.verts[i2 * 5 + 3];
    const v2 = mdl.verts[i2 * 5 + 4];

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-5) continue;
    const invArea = 1 / area;

    const tMinX = Math.max(boxX0, Math.floor(Math.min(x0, x1, x2)));
    const tMaxX = Math.min(boxX1, Math.ceil(Math.max(x0, x1, x2)));
    const tMinY = Math.max(boxY0, Math.floor(Math.min(y0, y1, y2)));
    const tMaxY = Math.min(boxY1, Math.ceil(Math.max(y0, y1, y2)));
    if (tMinX > tMaxX || tMinY > tMaxY) continue;

    for (let y = tMinY; y <= tMaxY; y++) {
      const cy = y + 0.5;
      const rowOff = (y - boxY0) * boxW * 4;
      for (let x = tMinX; x <= tMaxX; x++) {
        const cx = x + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invArea;
        if (w0 < -1e-4) continue;
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invArea;
        if (w1 < -1e-4) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -1e-4) continue;

        const u = w0 * u0 + w1 * u1 + w2 * u2;
        const v = w0 * v0 + w1 * v1 + w2 * v2;
        if (!sampleRgbaBilinearPremul(texRgba, texW, texH, u, v, false, sample4)) continue;

        const sa = sample4[3];
        const dOff = rowOff + (x - boxX0) * 4;
        if (sa >= 0.998) {
          layerBuf[dOff] = (sample4[0] * 255 + 0.5) | 0;
          layerBuf[dOff + 1] = (sample4[1] * 255 + 0.5) | 0;
          layerBuf[dOff + 2] = (sample4[2] * 255 + 0.5) | 0;
          layerBuf[dOff + 3] = 255;
        } else {
          const da = layerBuf[dOff + 3] / 255;
          const invSa = 1 - sa;
          const outA = sa + da * invSa;
          if (outA > 1e-4) {
            const invOutA = 1 / outA;
            const dr = layerBuf[dOff] / 255;
            const dg = layerBuf[dOff + 1] / 255;
            const db = layerBuf[dOff + 2] / 255;
            layerBuf[dOff] = Math.min(255, Math.round((sample4[0] * sa + dr * da * invSa) * invOutA * 255));
            layerBuf[dOff + 1] = Math.min(255, Math.round((sample4[1] * sa + dg * da * invSa) * invOutA * 255));
            layerBuf[dOff + 2] = Math.min(255, Math.round((sample4[2] * sa + db * da * invSa) * invOutA * 255));
            layerBuf[dOff + 3] = Math.min(255, Math.round(outA * 255));
          }
        }
      }
    }
  }

  // Composite tight offscreen puppet buffer onto main canvas
  const crMul = color[0] * brightness;
  const cgMul = color[1] * brightness;
  const cbMul = color[2] * brightness;
  for (let by = 0; by < boxH; by++) {
    const srcRow = by * boxW * 4;
    const dstRow = (boxY0 + by) * outW * 4 + boxX0 * 4;
    for (let bx = 0; bx < boxW; bx++) {
      const sOff = srcRow + bx * 4;
      const la = layerBuf[sOff + 3];
      if (la === 0) continue;
      const sa = (la / 255) * alpha;
      blendPixelOntoOpaque(
        canvas,
        dstRow + bx * 4,
        (layerBuf[sOff] / 255) * crMul,
        (layerBuf[sOff + 1] / 255) * cgMul,
        (layerBuf[sOff + 2] / 255) * cbMul,
        sa,
        blendMode
      );
    }
  }
}

function loadProjectPropDefaults(folderDir) {
  const propDefaults = new Map();
  try {
    const projPath = path.join(folderDir, 'project.json');
    if (fs.existsSync(projPath)) {
      const proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
      const props = proj?.general?.properties;
      if (props && typeof props === 'object') {
        for (const [k, def] of Object.entries(props)) {
          if (def && typeof def === 'object') {
            propDefaults.set(k, { value: def.value, type: def.type, condition: def.condition || '' });
          }
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return propDefaults;
}

function objectIsMediaOrAudioWidget(obj, objEffectsRaw) {
  const objName = String(obj?.name || '');
  const imagePath = String(obj?.image || '');
  if (UI_WIDGET_LAYER_RE.test(objName) || UI_WIDGET_LAYER_RE.test(imagePath)) return true;
  for (const ef of objEffectsRaw) {
    const key = normEffectKey(ef.file || ef.name);
    if (key.includes('audio_bar') || key === 'audio_ring' || key === 'audioline' || key === 'audio_wave') return true;
    for (const pass of Array.isArray(ef.passes) ? ef.passes : []) {
      if (Array.isArray(pass?.usertextures)) {
        for (const ut of pass.usertextures) {
          const uname = String(ut?.name || '');
          if (uname === '$mediaThumbnail' || uname === '$mediaPreviousThumbnail') return true;
        }
      }
    }
  }
  return false;
}

function compositeSceneFromPkg(folderDir, pkgBuf, parsedPkg) {
  const entryMap = new Map();
  if (parsedPkg && Array.isArray(parsedPkg.entries)) {
    for (const e of parsedPkg.entries) {
      entryMap.set(e.name.replace(/\\/g, '/').toLowerCase(), e);
    }
  }

  const readEntryBuf = (relPath) => {
    if (!relPath || typeof relPath !== 'string') return null;
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const e = entryMap.get(norm.toLowerCase());
    if (e && pkgBuf && parsedPkg) {
      return pkgBuf.subarray(parsedPkg.dataStart + e.eOff, parsedPkg.dataStart + e.eOff + e.eLen);
    }
    const localPath = path.resolve(folderDir, norm);
    if (localPath.startsWith(path.resolve(folderDir)) && fs.existsSync(localPath)) {
      try {
        if (fs.statSync(localPath).isFile()) return fs.readFileSync(localPath);
      } catch {
        // Ignore
      }
    }
    return null;
  };

  const readEntryJson = (relPath) => {
    const b = readEntryBuf(relPath);
    if (!b) return null;
    try {
      return JSON.parse(b.toString('utf8'));
    } catch {
      return null;
    }
  };

  const sceneJson = readEntryJson('scene.json');
  const objects = Array.isArray(sceneJson?.objects) ? sceneJson.objects : [];
  if (!sceneJson || objects.length === 0) return null;

  const propDefaults = loadProjectPropDefaults(folderDir);
  const general = sceneJson.general || {};
  const orthoW = Math.max(64, Math.round(parseNum(general?.orthogonalprojection?.width, 1920)));
  const orthoH = Math.max(64, Math.round(parseNum(general?.orthogonalprojection?.height, 1080)));
  const clearRgb = parseVec(general.clearcolor, 3, [0, 0, 0]).map((c) => clamp(c, 0, 1));

  // Build object lookup for parent-child hierarchy resolution
  const objectsById = new Map();
  for (const obj of objects) {
    if (obj && typeof obj === 'object' && obj.id !== undefined) {
      objectsById.set(obj.id, obj);
    }
  }

  const resolvedWorldCache = new Map();
  const resolveNodeWorld = (obj, idx) => {
    const cacheKey = obj.id !== undefined ? obj.id : `__idx_${idx}`;
    if (resolvedWorldCache.has(cacheKey)) return resolvedWorldCache.get(cacheKey);

    const chain = [];
    const seen = new Set();
    let cur = obj;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      if (cur.parent !== undefined && cur.parent !== null && objectsById.has(cur.parent)) {
        cur = objectsById.get(cur.parent);
      } else {
        break;
      }
    }
    chain.reverse();

    let visible = true;
    let worldAlpha = 1.0;
    let worldMat = [1, 0, 0, 1, 0, 0];

    for (let ci = 0; ci < chain.length; ci++) {
      const node = chain[ci];
      if (!evalVisible(node.visible, propDefaults)) {
        visible = false;
        break;
      }
      // If an ancestor is a UI widget group (e.g. "Clock Layer 1", "Vinyl Shadow"), hide descendants too
      if (ci < chain.length - 1) {
        const ancFx = Array.isArray(node.effects) ? node.effects.filter((ef) => ef && evalVisible(ef.visible, propDefaults)) : [];
        if (objectIsMediaOrAudioWidget(node, ancFx)) {
          visible = false;
          break;
        }
      }
      const nodeAlpha = clamp(parseNum(resolvePropScalar(node.alpha, propDefaults, 1.0), 1.0), 0, 1);
      worldAlpha *= nodeAlpha;
      const locOrigin = parseVec(resolvePropScalar(node.origin, propDefaults, [0, 0, 0]), 3, [0, 0, 0]);
      const locScale = parseVec(resolvePropScalar(node.scale, propDefaults, [1, 1, 1]), 3, [1, 1, 1]);
      const locAngles = parseVec(resolvePropScalar(node.angles, propDefaults, [0, 0, 0]), 3, [0, 0, 0]);
      const cos = Math.cos(locAngles[2]);
      const sin = Math.sin(locAngles[2]);
      const localMat = [
        cos * locScale[0],
        sin * locScale[0],
        -sin * locScale[1],
        cos * locScale[1],
        locOrigin[0],
        locOrigin[1],
      ];
      worldMat = mat2x3Mul(worldMat, localMat);
    }

    const res = { visible, worldAlpha, worldMat };
    resolvedWorldCache.set(cacheKey, res);
    return res;
  };

  // Collect all visible artwork image layers in exact scene.json paint order (back-to-front)
  const layers = [];
  let primaryVideoCandidate = null;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object') continue;
    if (obj.text || obj.sound || obj.particle || !obj.image) continue;

    const imagePath = String(obj.image);
    if (UTIL_NON_ARTWORK_MODEL_RE.test(imagePath.replace(/\\/g, '/'))) continue;

    const world = resolveNodeWorld(obj, i);
    if (!world.visible || world.worldAlpha <= 0.01) continue;

    const objEffectsRaw = Array.isArray(obj.effects)
      ? obj.effects.filter((ef) => ef && evalVisible(ef.visible, propDefaults))
      : [];
    if (objectIsMediaOrAudioWidget(obj, objEffectsRaw)) continue;

    const modelJson = readEntryJson(imagePath);
    if (!modelJson || !modelJson.material) continue;
    const matJson = readEntryJson(modelJson.material);
    const matPass = matJson?.passes?.[0];
    const texRef = Array.isArray(matPass?.textures) ? matPass.textures.find((t) => typeof t === 'string' && t) : null;
    if (!texRef) continue;
    if (/^util\/(?:white|black|noise)/i.test(texRef.replace(/\\/g, '/').replace(/^\/+/, ''))) continue;

    const texPath = cleanMaterialTexPath(texRef);
    const texBuf = readEntryBuf(texPath);
    if (!texBuf) continue;

    const texiOff = texBuf.indexOf('TEXI');
    if (texiOff < 8 || texiOff + 33 > texBuf.length) continue;
    const flags = texBuf.readInt32LE(texiOff + 13);
    const rawImgW = texBuf.readInt32LE(texiOff + 25) || texBuf.readInt32LE(texiOff + 17) || orthoW;
    const rawImgH = texBuf.readInt32LE(texiOff + 29) || texBuf.readInt32LE(texiOff + 21) || orthoH;
    const sizeVec = obj.size ? parseVec(obj.size, 2, [rawImgW, rawImgH]) : [rawImgW, rawImgH];

    if ((flags & 32) !== 0) {
      // Embedded MP4 video layer: record as primary video candidate only if full-screen opaque non-colorkey layer
      const effW = Math.hypot(world.worldMat[0], world.worldMat[1]) * sizeVec[0];
      const effH = Math.hypot(world.worldMat[2], world.worldMat[3]) * sizeVec[1];
      const hasCutoutFx = objEffectsRaw.some((ef) => {
        const k = normEffectKey(ef.file || ef.name);
        return k === 'colorkey' || k === 'opacity';
      });
      const vBlend = resolveLayerBlendMode(obj, matPass);
      if (
        !hasCutoutFx &&
        vBlend === 0 &&
        world.worldAlpha >= 0.9 &&
        effW >= orthoW * 0.85 &&
        effH >= orthoH * 0.85
      ) {
        primaryVideoCandidate = { texBuf, texPath };
      }
      continue;
    }

    const opacityEffects = [];
    const tintEffects = [];
    let uvTransform = null;
    for (const ef of objEffectsRaw) {
      const key = normEffectKey(ef.file || ef.name);
      const passes = Array.isArray(ef.passes) ? ef.passes : [];
      if (key === 'opacity') {
        for (const p of passes) {
          const maskRef = Array.isArray(p?.textures) ? p.textures[1] : null;
          const efAlpha = parseNum(resolvePropScalar(p?.constantshadervalues?.alpha, propDefaults, 1.0), 1.0);
          opacityEffects.push({ maskRef: typeof maskRef === 'string' ? maskRef : null, alpha: efAlpha });
        }
      } else if (key === 'tint') {
        for (const p of passes) {
          const csv = p?.constantshadervalues || {};
          const efAlpha = parseNum(resolvePropScalar(csv.alpha, propDefaults, 1.0), 1.0);
          const efColor = parseVec(resolvePropScalar(csv.color, propDefaults, [1, 0, 0]), 3, [1, 0, 0]);
          const maskRef = Array.isArray(p?.textures) ? p.textures[1] : null;
          const bMode = Number.isInteger(p?.combos?.BLENDMODE) ? p.combos.BLENDMODE : 30;
          tintEffects.push({
            alpha: efAlpha,
            color: efColor,
            blendMode: bMode,
            maskRef: typeof maskRef === 'string' ? maskRef : null,
          });
        }
      } else if (key === 'transform') {
        for (const p of passes) {
          const csv = p?.constantshadervalues || {};
          const sc = parseVec(resolvePropScalar(csv.scale, propDefaults, [1, 1]), 2, [1, 1]);
          const off = parseVec(resolvePropScalar(csv.offset, propDefaults, [0, 0]), 2, [0, 0]);
          const ang = parseNum(resolvePropScalar(csv.angle, propDefaults, 0), 0);
          if (Math.abs(sc[0] - 1) > 1e-4 || Math.abs(sc[1] - 1) > 1e-4 || Math.abs(off[0]) > 1e-4 || Math.abs(off[1]) > 1e-4 || Math.abs(ang) > 1e-4) {
            const repeatCombo = p?.combos?.REPEAT;
            uvTransform = { scale: sc, offset: off, angle: ang, repeat: repeatCombo !== 0 };
          }
        }
      }
    }

    const color = parseVec(resolvePropScalar(obj.color, propDefaults, [1, 1, 1]), 3, [1, 1, 1]).map((c) => clamp(c, 0, 2));
    const brightness = clamp(parseNum(resolvePropScalar(obj.brightness, propDefaults, 1.0), 1.0), 0, 4);
    const blendMode = resolveLayerBlendMode(obj, matPass);
    const hasTexs = Boolean(parseTexsBlock(texBuf, Math.max(0, texBuf.length - 65536)));
    const puppetPath = typeof modelJson.puppet === 'string' && modelJson.puppet ? modelJson.puppet : '';

    layers.push({
      obj,
      name: String(obj.name || path.basename(texPath, '.tex')),
      texPath,
      texBuf,
      puppetPath,
      worldMat: world.worldMat,
      alpha: world.worldAlpha,
      size: sizeVec,
      alignment: obj.alignment || 'center',
      color,
      brightness,
      blendMode,
      hasTexs,
      opacityEffects,
      tintEffects,
      uvTransform,
    });
  }

  // Fast path 1: full-screen opaque embedded MP4 video scene (e.g. grass 3232161614)
  if (primaryVideoCandidate) {
    const vid = parseTexAndExtractImage(primaryVideoCandidate.texBuf, { allowVideoMp4: true });
    if (vid && vid.isVideo && vid.data.length >= 512 * 1024 && vid.width >= 640 && vid.height >= 360) {
      return { ...vid, sourceEntry: primaryVideoCandidate.texPath };
    }
  }

  if (layers.length === 0) return null;

  // Fast path 2: single-layer full-scene TEXS spritesheet (e.g. Dark Souls Bonfire 2325500626)
  if (layers.length === 1 && layers[0].hasTexs && !layers[0].puppetPath) {
    const extracted = parseTexAndExtractImage(layers[0].texBuf);
    if (extracted && extracted.data && extracted.spritesheet) {
      return { ...extracted, sourceEntry: layers[0].texPath };
    }
  }

  // Fast path 3: clean single-layer static scene (preserves embedded JPG & avoids needless re-encoding)
  if (layers.length === 1) {
    const l = layers[0];
    const noEffects = l.opacityEffects.length === 0 && l.tintEffects.length === 0 && !l.uvTransform;
    const isAxisAligned = Math.abs(l.worldMat[1]) < 1e-4 && Math.abs(l.worldMat[2]) < 1e-4 && l.worldMat[0] > 0 && l.worldMat[3] > 0;
    const isNeutral =
      l.alpha >= 0.99 &&
      l.blendMode === 0 &&
      Math.abs(l.brightness - 1) < 0.01 &&
      Math.abs(l.color[0] - 1) < 0.01 &&
      Math.abs(l.color[1] - 1) < 0.01 &&
      Math.abs(l.color[2] - 1) < 0.01;
    const coversOrtho = l.size[0] * l.worldMat[0] >= orthoW * 0.95 && l.size[1] * l.worldMat[3] >= orthoH * 0.95;
    if (!l.puppetPath && !l.hasTexs && noEffects && isAxisAligned && isNeutral && coversOrtho) {
      const extracted = parseTexAndExtractImage(l.texBuf);
      if (extracted && extracted.data) {
        return { ...extracted, sourceEntry: l.texPath };
      }
    }
  }

  // Multi-layer / Puppet / Masked Pure-JS Compositor
  const fittedOut = computeFittedSize(orthoW, orthoH, MAX_STATIC_WIDTH, MAX_STATIC_HEIGHT);
  const outW = fittedOut.width;
  const outH = fittedOut.height;
  if (outW <= 0 || outH <= 0) return null;

  const canvas = Buffer.allocUnsafe(outW * outH * 4);
  const bgR = Math.round(clearRgb[0] * 255);
  const bgG = Math.round(clearRgb[1] * 255);
  const bgB = Math.round(clearRgb[2] * 255);
  for (let i = 0; i < canvas.length; i += 4) {
    canvas[i] = bgR;
    canvas[i + 1] = bgG;
    canvas[i + 2] = bgB;
    canvas[i + 3] = 255;
  }

  const texCache = new Map();
  const maskCache = new Map();
  const mdlCache = new Map();

  const getDecodedMask = (maskRef) => {
    if (!maskRef) return null;
    const mp = cleanMaterialTexPath(maskRef);
    const key = mp.toLowerCase();
    if (maskCache.has(key)) return maskCache.get(key);
    const mb = readEntryBuf(mp);
    const dec = mb ? decodeTexToRgba(mb, { allowMasks: true, maxWidth: MAX_STATIC_WIDTH, maxHeight: MAX_STATIC_HEIGHT }) : null;
    maskCache.set(key, dec && dec.rgba ? dec : null);
    return maskCache.get(key);
  };

  let renderedCount = 0;

  for (const layer of layers) {
    const texKey = layer.texPath.toLowerCase();
    let baseTex = texCache.get(texKey);
    if (baseTex === undefined) {
      const dec = decodeTexToRgba(layer.texBuf, {
        maxWidth: MAX_STATIC_WIDTH,
        maxHeight: MAX_STATIC_HEIGHT,
        firstFrameOnly: true,
      });
      baseTex = dec && dec.rgba ? dec : null;
      texCache.set(texKey, baseTex);
    }
    if (!baseTex) continue;

    // Clone base RGBA only when per-object opacity masks or tint effects modify pixels
    let texRgba = baseTex.rgba;
    const needsPixelCopy = layer.opacityEffects.length > 0 || layer.tintEffects.length > 0;
    if (needsPixelCopy) {
      texRgba = Buffer.from(baseTex.rgba);
      for (const opFx of layer.opacityEffects) {
        const mDec = opFx.maskRef ? getDecodedMask(opFx.maskRef) : null;
        if (mDec || opFx.alpha < 0.999) {
          applyOpacityMaskInPlace(texRgba, baseTex.width, baseTex.height, mDec?.rgba || null, mDec?.width || 0, mDec?.height || 0, opFx.alpha);
        }
      }
      for (const tFx of layer.tintEffects) {
        const mDec = tFx.maskRef ? getDecodedMask(tFx.maskRef) : null;
        applyTintEffectInPlace(texRgba, baseTex.width, baseTex.height, tFx.color, tFx.alpha, tFx.blendMode, mDec);
      }
    }

    let mdl = null;
    if (layer.puppetPath) {
      const mKey = layer.puppetPath.replace(/\\/g, '/').toLowerCase();
      mdl = mdlCache.get(mKey);
      if (mdl === undefined) {
        const mBuf = readEntryBuf(layer.puppetPath);
        mdl = mBuf ? parseMdlPuppet(mBuf) : null;
        mdlCache.set(mKey, mdl);
      }
    }

    if (mdl) {
      skinAndCompositePuppetLayer({
        canvas,
        outW,
        outH,
        orthoW,
        orthoH,
        worldMat: layer.worldMat,
        mdl,
        animationLayers: layer.obj.animationlayers,
        propDefaults,
        texRgba,
        texW: baseTex.width,
        texH: baseTex.height,
        alpha: layer.alpha,
        color: layer.color,
        brightness: layer.brightness,
        blendMode: layer.blendMode,
      });
    } else {
      blitQuadLayerToCanvas({
        canvas,
        outW,
        outH,
        orthoW,
        orthoH,
        worldMat: layer.worldMat,
        sizeW: layer.size[0],
        sizeH: layer.size[1],
        alignment: layer.alignment,
        texRgba,
        texW: baseTex.width,
        texH: baseTex.height,
        alpha: layer.alpha,
        color: layer.color,
        brightness: layer.brightness,
        blendMode: layer.blendMode,
        uvTransform: layer.uvTransform,
      });
    }
    renderedCount++;
  }

  if (renderedCount === 0) return null;

  const pngData = encodeRgbaToPng(canvas, outW, outW, outH);
  return {
    ext: '.png',
    data: pngData,
    width: outW,
    height: outH,
    compositedLayers: renderedCount,
    sourceEntry: 'scene.json',
  };
}

/**
 * Extracts the primary background artwork (multi-layer composited PNG, single-layer static image,
 * animated full-scene spritesheet, or full-screen embedded MP4 video) from a Wallpaper Engine scene folder.
 */
export function extractSceneBackground(folderDir) {
  const found = findScenePkgPath(folderDir);
  const looseScenePath = folderDir ? path.join(folderDir, 'scene.json') : '';
  if (!found && (!looseScenePath || !fs.existsSync(looseScenePath))) return null;

  let pkgBuf = null;
  let parsedPkg = null;

  if (found) {
    const stat = fs.statSync(found.pkgPath);
    if (!stat.isFile() || stat.size < 32 || stat.size > MAX_PKG_BYTES) return null;
    pkgBuf = fs.readFileSync(found.pkgPath);
    parsedPkg = parsePkgEntries(pkgBuf);
  }

  // Multi-layer / scene.json-aware extraction (skips gifscene.pkg which is always a full-scene spritesheet)
  if (!found || !found.isGifScene) {
    const composited = compositeSceneFromPkg(folderDir, pkgBuf, parsedPkg);
    if (composited && composited.data) {
      return composited;
    }
  }

  if (!parsedPkg || !pkgBuf) return null;
  const { dataStart, entries } = parsedPkg;
  const allTex = entries.filter((e) => /\.tex$/i.test(e.name));
  if (allTex.length === 0) return null;

  const primaryTex = allTex.filter((e) => !UTILITY_TEX_RE.test(e.name));
  const pool = (primaryTex.length > 0 ? primaryTex : allTex)
    .slice()
    .sort((a, b) => b.eLen - a.eLen)
    .slice(0, 6);

  // Check if the largest primary texture is a full-screen embedded MP4 video (flags & 32)
  for (const entry of pool.slice(0, 2)) {
    const texBuf = pkgBuf.subarray(dataStart + entry.eOff, dataStart + entry.eOff + entry.eLen);
    const vid = parseTexAndExtractImage(texBuf, { allowVideoMp4: true });
    if (vid && vid.isVideo && vid.data.length >= 512 * 1024 && vid.width >= 640 && vid.height >= 360) {
      return { ...vid, sourceEntry: entry.name };
    }
  }

  let best = null;
  for (const entry of pool) {
    const texBuf = pkgBuf.subarray(dataStart + entry.eOff, dataStart + entry.eOff + entry.eLen);
    const extracted = parseTexAndExtractImage(texBuf);
    if (!extracted || !extracted.data || extracted.data.length === 0) continue;

    const area = (extracted.width || 0) * (extracted.height || 0);
    const bestArea = best ? (best.width || 0) * (best.height || 0) : -1;
    if (!best || area > bestArea) {
      best = { ...extracted, sourceEntry: entry.name };
    }
    if (extracted.width >= 800 && extracted.height >= 450) {
      return best;
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// Scene Bundle Extractor (scene.json + project.json + masks + layers + particles)
// ---------------------------------------------------------------------------

let cachedWeAssetsDirs = null;

function getWeAssetsDirs(explicitDirs = null) {
  if (Array.isArray(explicitDirs)) return explicitDirs.filter((d) => typeof d === 'string' && fs.existsSync(d));
  if (cachedWeAssetsDirs) return cachedWeAssetsDirs;
  const dirs = [];
  try {
    const { steamRoots } = discoverSteamRoots({ autoDiscover: true });
    for (const root of steamRoots) {
      const assetsDir = path.join(root, 'steamapps', 'common', 'wallpaper_engine', 'assets');
      if (fs.existsSync(assetsDir)) dirs.push(assetsDir);
    }
  } catch {
    // Non-fatal
  }
  cachedWeAssetsDirs = dirs;
  return dirs;
}

function parseNum(val, fallback = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const n = Number(val.trim().split(/\s+/)[0]);
    if (Number.isFinite(n)) return n;
  }
  if (val && typeof val === 'object' && 'value' in val) {
    return parseNum(val.value, fallback);
  }
  return fallback;
}

function parseVec(val, count, fallback) {
  if (val && typeof val === 'object' && !Array.isArray(val) && 'value' in val) {
    return parseVec(val.value, count, fallback);
  }
  if (Array.isArray(val)) {
    return fallback.map((fb, i) => (Number.isFinite(Number(val[i])) ? Number(val[i]) : fb));
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return fallback.map(() => val);
  }
  if (typeof val === 'string') {
    const parts = val.trim().split(/[\s,]+/).map(Number);
    return fallback.map((fb, i) => (Number.isFinite(parts[i]) ? parts[i] : fb));
  }
  return [...fallback];
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function normEffectKey(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  const m = filePath.match(/effects\/(?:workshop\/\d+\/)*([^/]+)\/effect\.json/i) || filePath.match(/([^/]+)\/effect\.json/i);
  if (m) return m[1].toLowerCase();
  return path.basename(filePath, '.json').toLowerCase();
}

function mapCanonicalEffectType(rawKey) {
  const k = String(rawKey || '').toLowerCase();
  if (!k) return null;
  if (k === 'waterripple' || k === 'reflection' || k === 'cursorripple') return 'waterripple';
  if (k === 'waterwaves' || k === 'wavegfx' || k === 'wavegfxv3' || k === 'watercaustics' || k === 'water_caustics') {
    return 'waterwaves';
  }
  if (k === 'waterflow' || k === 'cloudmotion' || k === 'clouds') return 'waterflow';
  if (k === 'shake' || k === 'swing' || k === 'iris' || k === 'iris_movement__' || k === 'iris_follow_cursor') {
    return 'shake';
  }
  if (k === 'foliagesway') return 'foliagesway';
  if (k === 'scroll') return 'scroll';
  if (k === 'pulse' || k === 'pulse_' || k === 'glitter' || k === 'shimmer' || k === 'fire' || k === 'bloom') {
    return 'pulse';
  }
  if (k === 'godrays' || k === 'lightshafts' || k === 'shine') return 'godrays';
  if (k === 'spin' || k === 'twirl' || k === 'rotate2d' || k === 'rotate3d') return 'spin';
  if (k === 'depthparallax') return 'depthparallax';
  if (k === 'chromaticaberration' || k === 'chromatic_aberration') return 'chromatic';
  if (
    k === 'filmgrain' ||
    k === 'vhs' ||
    k === 'vhstest' ||
    k === 'crt_screen' ||
    k === 'distortion_glitch'
  ) {
    return 'filmgrain';
  }
  return null;
}

const AUDIO_SCRIPT_CALL_RE = /\b(?:registerAudioBuffers|registerAudioListener)\b/;
const SHADER_AUDIO_BARS_FILE_RE = /(?:simple_audio_bars|audio_?bars?)\/effect\.json$/i;
const SHADER_AUDIO_RING_FILE_RE = /(?:audio_?ring)\/effect\.json$/i;
const SHADER_AUDIO_LINE_FILE_RE = /(?:audioline|audio_?wave)\/effect\.json$/i;
const SHADER_HUAN_FILE_RE = /(?:^|\/)huan\/effect\.json$/i;
const SHADER_GENERIC_AUDIO_VIS_FILE_RE = /(?:audio[\s_-]*visualiz|audio[\s_-]*spectrum|sound[\s_-]*bar)\/effect\.json$/i;

// Verified directly against Simple_Audio_Bars.frag (Workshop 2084198056 / 3021673417 / 3200298808 / 3471116885):
// SHAPE: 0=Bottom, 1=Top, 2=Left, 3=Right, 4=Circle - Inner (outward), 5=Circle - Outer (inward),
//        6=Center - L/R, 7=Center - U/D, 8=Stereo - L/R, 9=Stereo - U/D
const SAB_SHAPE_MAP = Object.freeze({
  0: 'bars',
  1: 'bars',
  2: 'bars',
  3: 'bars',
  4: 'ring',
  5: 'radial-bars',
  6: 'mirrored-bars',
  7: 'mirrored-bars',
  8: 'mirrored-bars',
  9: 'mirrored-bars',
});

// TRANSPARENCY: 0=Preserve original, 1=Replace original, 2=Add, 3=Subtract, 4=Intersect, 5=Fully opaque
const SAB_TRANSPARENCY_MAP = Object.freeze({
  0: 'preserve',
  1: 'replace',
  2: 'add',
  3: 'subtract',
  4: 'intersect',
  5: 'opaque',
});

function effectPassesHaveExplicitAudio(passes, propDefaults) {
  if (!Array.isArray(passes)) return false;
  for (const pass of passes) {
    if (!pass || typeof pass !== 'object') continue;
    if (pass.combos && Number(pass.combos.AUDIOPROCESSING) > 0) return true;
    const vals = pass.constantshadervalues;
    if (!vals || typeof vals !== 'object') continue;
    for (const [k, rawV] of Object.entries(vals)) {
      if (k.toLowerCase() === 'audioamount') {
        const amt = parseNum(resolvePropScalar(rawV, propDefaults, rawV), 0);
        if (amt > 0) return true;
      }
      if (rawV && typeof rawV === 'object' && typeof rawV.script === 'string' && AUDIO_SCRIPT_CALL_RE.test(rawV.script)) {
        return true;
      }
    }
  }
  return false;
}

function mapWeBlendCodeToString(code, fallback = 'normal') {
  const n = Number(code);
  if (n === 31 || n === 9) return 'additive';
  if (n === 7) return 'screen';
  if (n === 2) return 'multiply';
  if (n === 0) return fallback;
  return fallback;
}

function normalizeUnitRgb(rawVal, fallback = [1, 1, 1]) {
  const vec = parseVec(rawVal, 3, fallback);
  const scale255 = vec.some((v) => v > 1.01);
  return vec.map((v) => Math.round(clamp(scale255 ? v / 255 : v, 0, 1) * 10000) / 10000);
}

function extractShaderAudioWidget(obj, ef, world, propDefaults, widgetIdx, matBlending = 'normal') {
  if (!ef || typeof ef !== 'object') return null;
  const efFile = String(ef.file || '').replace(/\\/g, '/').toLowerCase();
  if (!efFile) return null;

  const passes = Array.isArray(ef.passes) ? ef.passes : [];
  const firstPass = passes[0] || {};
  const combos = firstPass?.combos && typeof firstPass.combos === 'object' ? firstPass.combos : {};

  let shaderKind = null;
  if (SHADER_AUDIO_BARS_FILE_RE.test(efFile) || SHADER_GENERIC_AUDIO_VIS_FILE_RE.test(efFile)) {
    shaderKind = 'simple-audio-bars';
  } else if (SHADER_AUDIO_RING_FILE_RE.test(efFile)) {
    shaderKind = 'audio-ring';
  } else if (SHADER_AUDIO_LINE_FILE_RE.test(efFile)) {
    shaderKind = 'audioline';
  } else if (SHADER_HUAN_FILE_RE.test(efFile)) {
    if (!effectPassesHaveExplicitAudio(passes, propDefaults)) return null;
    shaderKind = 'audio-ring';
  } else {
    return null;
  }

  const merged = {};
  for (const pass of passes) {
    const csv = pass?.constantshadervalues;
    if (!csv || typeof csv !== 'object') continue;
    for (const [ck, cv] of Object.entries(csv)) {
      const resolved = resolvePropScalar(cv, propDefaults, cv);
      merged[ck.toLowerCase()] = resolved;
    }
  }

  const pickVal = (keys, fb) => {
    for (const k of keys) {
      if (k in merged && merged[k] !== undefined && merged[k] !== null) return merged[k];
    }
    return fb;
  };
  const pickNum = (keys, fb) => parseNum(pickVal(keys, fb), fb);

  const sizeVec = parseVec(resolvePropScalar(obj.size, propDefaults, [1920, 1080]), 2, [1920, 1080]);
  const alignment = String(obj.alignment || 'center').toLowerCase();
  const parallaxDepth = parseVec(obj.parallaxDepth, 2, [1, 1]).map((v) => Math.round(clamp(v, 0, 3) * 1000) / 1000);
  const cbm = Number(obj.colorBlendMode) || 0;
  const layerFallbackBlend = cbm > 0 ? mapWeBlendCodeToString(cbm, matBlending) : matBlending;

  const rawBlendMode = Number.isInteger(Number(combos.BLENDMODE))
    ? Number(combos.BLENDMODE)
    : shaderKind === 'audio-ring'
      ? 31
      : cbm;
  const blending = mapWeBlendCodeToString(rawBlendMode, layerFallbackBlend);

  let shape = 'bars';
  let rawShapeCode = 0;
  let smoothCurve = false;
  let barCount = 32;
  let barSpacing = 0.1;
  let bounds = [0, 1];
  let circleAngles = [0, 360];
  let resolution = 32;
  let color = [1, 1, 1];
  let secondaryColor = null;
  let rainbow = false;
  let opacity = world.worldAlpha;
  let rawTransparencyCode = 1;
  let transparencyMode = 'replace';
  let clipLow = false;
  let clipHigh = false;
  let antiAlias = false;
  let aaSmoothness = [0.02, 0.02];
  let lineThickness = 0.004;
  let amplitude = 0.4;

  if (shaderKind === 'simple-audio-bars') {
    rawShapeCode = Number.isInteger(Number(combos.SHAPE)) ? clamp(Math.round(Number(combos.SHAPE)), 0, 9) : 0;
    smoothCurve = Number(combos.A_SMOOTH_CURVE ?? combos.SMOOTH_CURVE ?? 0) === 1;
    shape = smoothCurve ? 'wave' : SAB_SHAPE_MAP[rawShapeCode] || 'bars';

    const rawRes = Number(combos.RESOLUTION);
    resolution = rawRes === 16 || rawRes === 32 || rawRes === 64 ? rawRes : 32;
    rawTransparencyCode = Number.isInteger(Number(combos.TRANSPARENCY))
      ? clamp(Math.round(Number(combos.TRANSPARENCY)), 0, 5)
      : 1;
    transparencyMode = SAB_TRANSPARENCY_MAP[rawTransparencyCode] || 'replace';
    clipLow = Number(combos.CLIP_LOW) === 1;
    clipHigh = Number(combos.CLIP_HIGH) === 1;
    antiAlias = Number(combos.ANTIALIAS) === 1;

    barCount = Math.round(clamp(pickNum(['bar count', 'barcount', 'u_barcount'], 32), 1, 200) * 100) / 100;
    barSpacing = Math.round(clamp(pickNum(['bar spacing', 'barspacing', 'u_barspacing'], 0.1), 0, 0.98) * 1000) / 1000;
    bounds = parseVec(pickVal(['lower/upper bar bounds', 'barbounds', 'u_barbounds'], [0, 1]), 2, [0, 1]).map(
      (v) => Math.round(clamp(v, 0, 1) * 10000) / 10000
    );
    circleAngles = parseVec(pickVal(['circle start/end angles', 'u_circleangles'], [0, 360]), 2, [0, 360]).map(
      (v) => Math.round(v * 100) / 100
    );
    aaSmoothness = parseVec(pickVal(['anti-alias blurring', 'u_aasmoothness'], [0.02, 0.02]), 2, [0.02, 0.02]).map(
      (v) => Math.round(clamp(v, 0.005, 0.5) * 10000) / 10000
    );
    color = normalizeUnitRgb(pickVal(['bar color', 'barcolor', 'u_barcolor', '频谱颜色'], [1, 1, 1]), [1, 1, 1]);
    const barOpacity = clamp(pickNum(['ui_editor_properties_opacity', 'opacity', 'u_baropacity'], 1.0), 0, 1);
    opacity = Math.round(clamp(barOpacity * world.worldAlpha, 0, 1) * 1000) / 1000;
  } else if (shaderKind === 'audio-ring') {
    shape = 'ring';
    rawShapeCode = 4;
    resolution = 32;
    barCount = 64;
    barSpacing = 0.25;
    bounds = [0.35, 0.9];
    rainbow = SHADER_AUDIO_RING_FILE_RE.test(efFile) && Number(combos.SOLIDCOLOR ?? 1) === 0;
    color = normalizeUnitRgb(pickVal(['color 1', 'u_color1', '圆环颜色', 'u_color'], [1, 1, 1]), [1, 1, 1]);
    const secRaw = pickVal(['圆环颜色2', 'u_color2'], null);
    if (secRaw !== null) secondaryColor = normalizeUnitRgb(secRaw, color);
    const ringOp = clamp(pickNum(['opacity', 'u_topoopacity', '圆环透明度', 'u_opacity'], 1.0), 0, 1);
    opacity = Math.round(clamp(ringOp * world.worldAlpha, 0, 1) * 1000) / 1000;
    lineThickness = Math.round(clamp(pickNum(['圆环宽度', 'u_ringwidth'], 0.03), 0.004, 0.25) * 10000) / 10000;
    antiAlias = true;
  } else if (shaderKind === 'audioline') {
    shape = 'wave';
    rawShapeCode = 7;
    smoothCurve = true;
    resolution = 64;
    barCount = Math.round(clamp(pickNum(['频率范围 (0-63)', 'u_maxfreqband'], 48), 8, 64));
    barSpacing = 0;
    bounds = [0, 1];
    color = normalizeUnitRgb(pickVal(['曲线颜色', 'u_curvecolor', '频谱颜色'], [1, 1, 1]), [1, 1, 1]);
    const lineOp = clamp(pickNum(['曲线透明度', 'u_curveopacity', 'opacity'], 1.0), 0, 1);
    opacity = Math.round(clamp(lineOp * world.worldAlpha, 0, 1) * 1000) / 1000;
    lineThickness = Math.round(clamp(pickNum(['曲线粗细', 'u_curvethickness'], 0.004), 0.001, 0.08) * 10000) / 10000;
    amplitude = Math.round(clamp(pickNum(['整体振幅', 'u_amplitude'], 0.4), 0.05, 2.0) * 1000) / 1000;
    antiAlias = true;
  }

  if (opacity <= 0.002) return null;

  const colorHex = weColorToHex(color) || '#FFFFFF';
  return {
    id: `audio-widget-${widgetIdx}`,
    name: String(obj.name || ef.name || shaderKind),
    kind: 'shader-bars',
    shaderKind,
    shape,
    rawShapeCode,
    smoothCurve,
    origin: [Math.round(world.originDown[0] * 100) / 100, Math.round(world.originDown[1] * 100) / 100],
    size: [Math.round(sizeVec[0] * 100) / 100, Math.round(sizeVec[1] * 100) / 100],
    scale: [Math.round(world.scale[0] * 10000) / 10000, Math.round(world.scale[1] * 10000) / 10000],
    rotation: Math.round(world.rotationDown * 10000) / 10000,
    alignment,
    parallaxDepth,
    barCount,
    barSpacing,
    bounds,
    circleAngles,
    resolution,
    color,
    colorHex,
    secondaryColor,
    rainbow,
    opacity,
    blending,
    rawBlendMode,
    transparencyMode,
    rawTransparencyCode,
    clipLow,
    clipHigh,
    antiAlias,
    aaSmoothness,
    lineThickness,
    amplitude,
  };
}

function parseScriptedAudioBar(obj, world, propDefaults) {
  if (!obj || typeof obj !== 'object' || !obj.image || obj.particle || obj.sound || obj.text) return null;
  const scaleObj = obj.scale;
  if (!scaleObj || typeof scaleObj !== 'object' || typeof scaleObj.script !== 'string') return null;
  const script = scaleObj.script;
  if (!AUDIO_SCRIPT_CALL_RE.test(script)) return null;

  const sp = scaleObj.scriptproperties && typeof scaleObj.scriptproperties === 'object' ? scaleObj.scriptproperties : {};

  let freqResolution = 32;
  const resVarMatch = /\bfrequencyResolution\s*=\s*(\d+)/.exec(script);
  const resConstMatch = /AUDIO_RESOLUTION_(\d+)/.exec(script);
  const resCallMatch = /registerAudioBuffers\s*\(\s*(\d+)\s*\)/.exec(script);
  const rawRes = Number(resVarMatch?.[1] || resConstMatch?.[1] || resCallMatch?.[1] || 32);
  if (rawRes === 16 || rawRes === 32 || rawRes === 64) freqResolution = rawRes;

  let freqIndex = 0;
  if (Number.isFinite(Number(sp.frequency))) {
    freqIndex = Math.round(Number(sp.frequency));
  } else {
    const srcMatch = /\bsourceFrequency\s*=\s*(\d+)/.exec(script) || /\.average\s*\[\s*(\d+)\s*\]/.exec(script);
    if (srcMatch) freqIndex = Math.round(Number(srcMatch[1]));
  }
  freqIndex = clamp(freqIndex, 0, freqResolution - 1);

  let smoothing = 8;
  if (Number.isFinite(Number(sp.smoothing))) {
    smoothing = Number(sp.smoothing);
  } else {
    const smMatch = /\bsmoothingRate\s*=\s*([\d.]+)/.exec(script);
    if (smMatch) smoothing = Number(smMatch[1]);
  }
  smoothing = Math.round(clamp(smoothing, 0.2, 60) * 100) / 100;

  let minScale = 0.0;
  if (Number.isFinite(Number(sp.minvalue))) {
    minScale = Number(sp.minvalue);
  } else {
    const minMatch = /\bminimumValue\s*=\s*([-\d.]+)/.exec(script);
    if (minMatch) minScale = Number(minMatch[1]);
  }
  minScale = Math.round(clamp(minScale, 0, 4) * 1000) / 1000;

  let maxScale = 1.0;
  if (Number.isFinite(Number(sp.maxvalue))) {
    maxScale = Number(sp.maxvalue);
  } else {
    const maxMatch = /\bmaximumValue\s*=\s*([-\d.]+)/.exec(script);
    if (maxMatch) maxScale = Number(maxMatch[1]);
  }
  maxScale = Math.round(clamp(maxScale, minScale + 0.05, 8) * 1000) / 1000;

  const writesX = /\bvalue\.x\s*=/.test(script);
  const writesY = /\bvalue\.y\s*=/.test(script);
  const axis = writesX && !writesY ? 'x' : 'y';

  const sizeVec = parseVec(resolvePropScalar(obj.size, propDefaults, [15, 200]), 2, [15, 200]);
  const color = normalizeUnitRgb(resolvePropScalar(obj.color, propDefaults, [1, 1, 1]), [1, 1, 1]);
  const alignment = String(obj.alignment || 'center').toLowerCase();
  const parallaxDepth = parseVec(obj.parallaxDepth, 2, [1, 1]).map((v) => Math.round(clamp(v, 0, 3) * 1000) / 1000);
  const blending = mapWeBlendCodeToString(Number(obj.colorBlendMode) || 0, 'normal');

  return {
    id: obj.id !== undefined ? obj.id : 0,
    origin: [Math.round(world.originDown[0] * 100) / 100, Math.round(world.originDown[1] * 100) / 100],
    size: [Math.round(sizeVec[0] * 100) / 100, Math.round(sizeVec[1] * 100) / 100],
    scale: [Math.round(world.scale[0] * 10000) / 10000, Math.round(world.scale[1] * 10000) / 10000],
    rotation: Math.round(world.rotationDown * 10000) / 10000,
    alignment,
    parallaxDepth,
    color,
    alpha: Math.round(clamp(world.worldAlpha, 0, 1) * 1000) / 1000,
    blending,
    axis,
    freqResolution,
    freqIndex,
    smoothing,
    minScale,
    maxScale,
  };
}

function isComplexStaticEffectKey(rawKey) {
  const k = String(rawKey || '').toLowerCase();
  return (
    k === 'opacity' ||
    k === 'tint' ||
    k === 'colorkey' ||
    k === 'perspective' ||
    k === 'transform' ||
    k === 'blend' ||
    k === 'blendgradient' ||
    k === 'rounded_mask' ||
    k === 'rounded_mask_effect_edit' ||
    k === 'clipping_mask' ||
    k === 'blur' ||
    k === 'blurprecise' ||
    k === 'bokeh_blur' ||
    k === 'motionblur' ||
    k === 'color_grading' ||
    k === 'tone_mapping'
  );
}

function mapBlending(rawBlend) {
  const b = String(rawBlend || '').toLowerCase();
  if (b === 'additive' || b === 'add') return 'additive';
  if (b === 'screen') return 'screen';
  if (b === 'multiply') return 'multiply';
  return 'normal';
}

function inferProceduralParticle(texName, objName, emitterFile) {
  const hay = `${texName || ''} ${objName || ''} ${emitterFile || ''}`.toLowerCase();
  if (/(?:petal|sakura|leaf|leaves|flower|blossom|樱|花瓣|벚꽃)/.test(hay)) return 'petal';
  if (/(?:fog|smoke|cloud|mist|vapor|steam|雾)/.test(hay)) return 'smoke';
  if (/(?:spark|ember|ash|debris|star|snow|rain|drop|shoot|confetti|flare)/.test(hay)) return 'spark';
  return 'glow';
}

function cleanMaterialTexPath(texRef) {
  if (!texRef || typeof texRef !== 'string') return '';
  let clean = texRef.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean.toLowerCase().startsWith('materials/')) {
    clean = `materials/${clean}`;
  }
  if (!clean.toLowerCase().endsWith('.tex')) {
    clean = `${clean}.tex`;
  }
  return clean;
}

function collectEffectMaskCandidates(passes) {
  const candidates = [];
  const seen = new Set();
  for (const pass of passes) {
    if (!Array.isArray(pass?.textures)) continue;
    for (let i = 1; i < pass.textures.length; i++) {
      const tx = pass.textures[i];
      if (!tx || typeof tx !== 'string') continue;
      const lower = tx.toLowerCase();
      if (
        lower.startsWith('_rt_') ||
        lower.includes('util/noise') ||
        lower.includes('util/clouds') ||
        lower.includes('util/perlin') ||
        lower.includes('waterripplenormal') ||
        lower.includes('waterflowphase')
      ) {
        continue;
      }
      if (seen.has(lower)) continue;
      seen.add(lower);
      candidates.push(tx);
    }
  }
  return candidates;
}

function resolveEffectMasks(type, passes, extractMaskAsset) {
  const candidates = collectEffectMaskCandidates(passes);
  if (candidates.length === 0) return { maskInfo: null, flowInfo: null };

  let maskInfo = null;
  let flowInfo = null;
  for (const ref of candidates) {
    const info = extractMaskAsset(ref);
    if (!info) continue;
    if (type === 'waterflow') {
      if (!flowInfo && (info.texFormat === TEX_FMT_RG88 || !/mask/i.test(ref) || candidates.length === 1)) {
        flowInfo = info;
      } else if (!maskInfo) {
        maskInfo = info;
      }
    } else if (type === 'shake' || type === 'foliagesway') {
      if (info.texFormat === TEX_FMT_RG88 && !flowInfo) {
        flowInfo = info;
      } else if (!maskInfo) {
        maskInfo = info;
      } else if (!flowInfo) {
        flowInfo = info;
      }
    } else {
      if (info.texFormat === TEX_FMT_RG88 && !flowInfo && maskInfo) {
        flowInfo = info;
      } else if (!maskInfo) {
        maskInfo = info;
      } else if (!flowInfo && info.texFormat === TEX_FMT_RG88) {
        flowInfo = info;
      }
    }
    if (maskInfo && flowInfo) break;
  }

  return { maskInfo, flowInfo };
}

function buildNormalizedEffect(
  type,
  rawKey,
  efName,
  passes,
  maskInfo,
  flowInfo,
  propDefaults
) {
  const merged = {};
  let hasExplicitAudio = false;
  let firstBlendMode = null;
  for (const pass of passes) {
    if (pass?.combos && typeof pass.combos === 'object') {
      if (Number(pass.combos.AUDIOPROCESSING) > 0) {
        hasExplicitAudio = true;
      }
      if (firstBlendMode === null && Number.isInteger(Number(pass.combos.BLENDMODE))) {
        firstBlendMode = Number(pass.combos.BLENDMODE);
      }
    }
    const vals = pass?.constantshadervalues;
    if (!vals || typeof vals !== 'object') continue;
    for (const [k, rawV] of Object.entries(vals)) {
      const kLower = k.toLowerCase();
      if (kLower === 'audioamount') {
        const amt = parseNum(resolvePropScalar(rawV, propDefaults, rawV), 0);
        if (amt > 0) hasExplicitAudio = true;
      }
      if (rawV && typeof rawV === 'object' && typeof rawV.script === 'string') {
        if (AUDIO_SCRIPT_CALL_RE.test(rawV.script)) {
          hasExplicitAudio = true;
        }
      }
      const v = resolvePropScalar(rawV, propDefaults, rawV);
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
        merged[kLower] = v;
      }
    }
  }

  const pick = (keys, fb) => {
    for (const k of keys) {
      if (k in merged) return parseNum(merged[k], fb);
    }
    return fb;
  };

  let speed = 1.0;
  let strength = 0.5;
  let scale = 1.0;
  let direction = 0.0;
  const params = {};

  if (type === 'waterripple') {
    speed = clamp(pick(['animationspeed', 'ripplespeed', 'speed'], rawKey === 'reflection' ? 0.12 : 0.12), 0.02, 4.0);
    strength = clamp(pick(['ripplestrength', 'strength', 'alpha'], rawKey === 'reflection' ? 0.12 : 0.15), 0.02, 1.5);
    scale = clamp(pick(['scale', 'ripplescale'], 1.0), 0.05, 10.0);
    direction = pick(['scrolldirection', 'direction'], 0.0);
    params.scrollSpeed = pick(['scrollspeed'], 0.0);
    params.ratio = pick(['ratio'], 1.0);
    if (rawKey === 'cursorripple') params.cursorReactive = true;
    if (rawKey === 'reflection') params.isReflection = true;
  } else if (type === 'waterwaves') {
    speed = clamp(pick(['speed'], 1.2), 0.05, 8.0);
    strength = clamp(pick(['strength'], 0.05), 0.005, 1.0);
    scale = clamp(pick(['scale'], 5.0), 0.2, 40.0);
    direction = pick(['direction'], 0.0);
    params.exponent = pick(['exponent'], 1.0);
  } else if (type === 'waterflow') {
    speed = clamp(pick(['speed'], 0.12), 0.01, 4.0);
    strength = clamp(pick(['strength'], 0.5), 0.02, 2.0);
    scale = clamp(pick(['phasescale', 'scale'], 0.02), 0.002, 5.0);
  } else if (type === 'shake') {
    speed = clamp(pick(['speed'], 1.2), 0.05, 8.0);
    strength = clamp(pick(['strength'], 0.08), 0.005, 1.0);
    scale = clamp(pick(['scale'], 1.0), 0.1, 10.0);
    direction = pick(['direction'], 0.0);
    const bounds = parseVec(merged.bounds, 2, [0, 1]);
    params.bounds = bounds;
  } else if (type === 'foliagesway') {
    speed = clamp(pick(['speeduv', 'speed'], 2.5), 0.1, 10.0);
    strength = clamp(pick(['strength'], 0.2), 0.01, 1.5);
    scale = clamp(pick(['scale'], 0.1), 0.01, 10.0);
    direction = pick(['scrolldirection', 'direction'], 0.0);
    params.phase = pick(['phase'], 0.0);
    params.ratio = pick(['ratio'], 0.3);
  } else if (type === 'scroll') {
    const sx = pick(['speedx', 'ui_editor_properties_scroll_speed_x'], 0.03);
    const sy = pick(['speedy', 'ui_editor_properties_scroll_speed_y'], 0.0);
    speed = Math.hypot(sx, sy) || 0.03;
    direction = Math.atan2(sy, sx);
    params.speedX = sx;
    params.speedY = -sy; // Convert Y-UP scroll speed to Y-DOWN
    params.repeat = parseVec(merged.repeat, 2, [1, 1]);
  } else if (type === 'pulse') {
    speed = clamp(pick(['ui_editor_properties_noise_speed', 'speed', 'noisespeed'], 0.6), 0.02, 6.0);
    strength = clamp(pick(['ui_editor_properties_pulse_amount', 'amount', 'strength', 'audioamount'], 0.6), 0.05, 3.0);
    scale = clamp(pick(['ui_editor_properties_noise_amount', 'scale'], 1.0), 0.1, 8.0);
    if (merged.tinthigh !== undefined || merged.ui_editor_properties_tint_high !== undefined) {
      params.tintHigh = normalizeUnitRgb(merged.tinthigh ?? merged.ui_editor_properties_tint_high, [1, 1, 1]);
    }
    if (merged.tintlow !== undefined || merged.ui_editor_properties_tint_low !== undefined) {
      params.tintLow = normalizeUnitRgb(merged.tintlow ?? merged.ui_editor_properties_tint_low, [0.7, 0.7, 0.7]);
    }
    params.power = Math.round(clamp(pick(['power'], 1.0), 0.1, 4.0) * 1000) / 1000;
    params.bounds = parseVec(merged.bounds, 2, [0, 1]).map((v) => Math.round(clamp(v, 0, 1) * 1000) / 1000);
    params.blendMode = firstBlendMode !== null ? firstBlendMode : 9;
  } else if (type === 'chromatic') {
    const rOffset = pick(['red channel offset', 'u_roffset', 'roffset'], 0.01);
    const gOffset = pick(['green channel offset', 'u_goffset', 'goffset'], -0.01);
    const bOffset = pick(['blue channel offset', 'u_boffset', 'boffset'], -0.02);
    const opacity = clamp(pick(['alpha', 'ui_editor_properties_opacity', 'u_caopacity', 'opacity'], 1.0), 0, 1);
    const shiftSpeed = pick(['speed', 'u_shiftspeed'], 0.005);
    const pointerSpeed = pick(['pointerspeed', 'u_pointerspeed'], 0.0);
    const maxAbs = Math.max(Math.abs(rOffset), Math.abs(gOffset), Math.abs(bOffset));
    strength = clamp(pick(['ui_editor_properties_strength', 'strength', 'audioamount'], maxAbs * 10 || 0.35), 0.05, 2.0);
    speed = clamp(Math.abs(shiftSpeed) * 100 || 0.5, 0.05, 6.0);
    params.rOffset = Math.round(rOffset * 100000) / 100000;
    params.gOffset = Math.round(gOffset * 100000) / 100000;
    params.bOffset = Math.round(bOffset * 100000) / 100000;
    params.opacity = Math.round(opacity * 1000) / 1000;
    params.shiftSpeed = Math.round(shiftSpeed * 100000) / 100000;
    params.pointerSpeed = Math.round(pointerSpeed * 100000) / 100000;
    if (firstBlendMode !== null) params.blendMode = firstBlendMode;
  } else if (type === 'godrays') {
    speed = clamp(pick(['rayspeed', 'noisespeed', 'speed'], 0.35), 0.02, 4.0);
    strength = clamp(pick(['rayintensity', 'colorwintensity', 'intensity', 'strength'], 0.35), 0.05, 2.0);
    scale = clamp(pick(['noisescale', 'raylength', 'scale'], 0.5), 0.05, 8.0);
    direction = pick(['direction'], 0.0);
    const center = parseVec(merged.center, 2, [0.5, 0.25]);
    params.center = [center[0], 1.0 - center[1]]; // Y-UP UV -> Y-DOWN UV
    params.color = parseVec(merged.color ?? merged.colorastart, 3, [1, 0.96, 0.85]);
    params.rayLength = clamp(pick(['raylength'], 0.5), 0.05, 1.5);
  } else if (type === 'spin') {
    speed = clamp(pick(['speed'], 0.3), -6.0, 6.0);
    strength = clamp(pick(['angle', 'strength'], 0.5), 0.05, 6.28);
    scale = clamp(pick(['size', 'scale'], 0.3), 0.01, 2.0);
    const center = parseVec(merged.center, 2, [0.5, 0.5]);
    params.center = [center[0], 1.0 - center[1]];
  } else if (type === 'depthparallax') {
    const sc = parseVec(merged.scale, 2, [0.3, 0.3]);
    strength = clamp((Math.abs(sc[0]) + Math.abs(sc[1])) * 0.5, 0.05, 1.5);
    scale = clamp(pick(['sens'], 0.25), 0.05, 2.0);
    params.scaleXY = sc;
  } else if (type === 'filmgrain') {
    speed = clamp(pick(['speed'], 1.0), 0.1, 4.0);
    strength = clamp(pick(['strength', 'alpha'], 0.12), 0.02, 0.5);
  }

  let mask = maskInfo?.asset || null;
  let flowMask = flowInfo?.asset || null;
  if (!flowMask && maskInfo && type === 'waterflow') {
    flowMask = maskInfo.asset;
    mask = null;
  } else if (!flowMask && maskInfo && type === 'shake' && maskInfo.texFormat === TEX_FMT_RG88) {
    flowMask = maskInfo.asset;
    mask = null;
  }

  let audioBand = 'bass';
  if (hasExplicitAudio) {
    const fMax = pick(['frequencymax', 'frequencymin'], 2);
    if (fMax > 18) audioBand = 'treble';
    else if (fMax > 5) audioBand = 'mid';
    else audioBand = 'bass';
  } else if (type === 'godrays') {
    audioBand = 'mid';
  }

  const audioReactive = hasExplicitAudio;
  const audioWeight = hasExplicitAudio ? clamp(pick(['audioamount'], 0.85), 0.1, 2.0) : 0;
  const audioBounds = parseVec(merged.audiobounds, 2, [0.5, 1.0]).map((v) => Math.round(clamp(v, 0, 1) * 1000) / 1000);
  const audioExponent = Math.round(clamp(pick(['audioexponent'], 1.0), 0.05, 4.0) * 1000) / 1000;

  return {
    type,
    speed: Math.round(speed * 10000) / 10000,
    strength: Math.round(strength * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    direction: Math.round(direction * 10000) / 10000,
    mask,
    maskSrc: mask ? `assets/${mask}` : null,
    flowMask,
    flowSrc: flowMask ? `assets/${flowMask}` : null,
    audio: {
      reactive: Boolean(audioReactive),
      weight: Math.round(audioWeight * 1000) / 1000,
      band: audioBand,
      ...(audioReactive ? { bounds: audioBounds, exponent: audioExponent } : {}),
    },
    params,
  };
}

function parseParticleConfig(
  pObj,
  pJson,
  pMat,
  world,
  assetName,
  spritesheet,
  texRef,
  idx,
  sceneSupportsAudioSync = false
) {
  const override = pObj?.instanceoverride && typeof pObj.instanceoverride === 'object' ? pObj.instanceoverride : {};
  const ovAlpha = parseNum(override.alpha, 1.0);
  const ovSize = parseNum(override.size, 1.0);
  const ovRate = parseNum(override.rate, 1.0);
  const ovCount = parseNum(override.count, 1.0);
  const ovSpeed = parseNum(override.speed, 1.0);
  const ovLife = parseNum(override.lifetime, 1.0);
  const ovBrightness = clamp(parseNum(override.brightness, 1.0), 0.1, 3.0);
  const hasColorn = override.colorn !== undefined && override.colorn !== null;
  const hasColorOv = !hasColorn && override.color !== undefined && override.color !== null;
  const ovColor = hasColorn
    ? parseVec(override.colorn, 3, [1, 1, 1]).map((c) => Math.pow(clamp(c > 1.01 ? c / 255 : c, 0, 1), 1 / 2.2))
    : hasColorOv
      ? parseVec(override.color, 3, [1, 1, 1]).map((c) => clamp(c > 1.01 ? c / 255 : c, 0, 1))
      : null;

  const em = Array.isArray(pJson?.emitter) && pJson.emitter[0] ? pJson.emitter[0] : {};
  const emType = String(em.name || 'sphererandom').toLowerCase() === 'boxrandom' ? 'boxrandom' : 'sphererandom';
  const emOrigin = parseVec(em.origin, 3, [0, 0, 0]);
  const emDirs = parseVec(em.directions, 3, [1, 1, 0]);
  const emOriginDown = [emOrigin[0], -emOrigin[1]]; // Y-UP -> Y-DOWN

  let minBox = [-200, -200];
  let maxBox = [200, 200];
  let radiusMin = 0;
  let radiusMax = 300;
  let sphereOrigin = [0, 0];
  if (emType === 'boxrandom') {
    const dMax = parseVec(em.distancemax, 3, [400, 300, 0]);
    const ox = emOriginDown[0];
    const oy = emOriginDown[1];
    minBox = [ox - Math.abs(dMax[0]), oy - Math.abs(dMax[1])];
    maxBox = [ox + Math.abs(dMax[0]), oy + Math.abs(dMax[1])];
  } else {
    const dMin = parseVec(em.distancemin, 3, [0, 0, 0]);
    const dMax = parseVec(em.distancemax, 3, [300, 300, 0]);
    radiusMin = Math.max(0, dMin[0]);
    radiusMax = Math.max(radiusMin + 1, Math.max(Math.abs(dMax[0]), Math.abs(dMax[1])));
    sphereOrigin = emOriginDown;
  }

  const rawMaxCount = Math.max(1, parseNum(pJson?.maxcount, 40));
  const maxCount = clamp(Math.round(rawMaxCount * ovCount), 4, 220);
  const rawRate = parseNum(em.rate, Math.max(1, maxCount / 6));
  const rate = Math.max(0, Math.round(rawRate * ovRate * 100) / 100);
  const instantaneous = clamp(Math.round(parseNum(em.instantaneous, 0) * ovCount), 0, maxCount);

  let lifetime = [3.0, 6.0];
  let size = [12, 28];
  let sizeExponent = 1.0;
  let alpha = [1.0, 1.0];
  let hasAlphaRandom = false;
  let colorMin = [1, 1, 1];
  let colorMax = [1, 1, 1];
  let velMinUp = [-15, -15];
  let velMaxUp = [15, 15];
  let hasExplicitVel = false;
  let turbulentVel = null;
  let rotationMin = [0, 0, 0];
  let rotationMax = [0, 0, 6.2832];
  let angularVelocityMin = [0, 0, 0];
  let angularVelocityMax = [0, 0, 0];

  const initializers = Array.isArray(pJson?.initializer) ? pJson.initializer : [];
  for (const ini of initializers) {
    const name = String(ini?.name || '').toLowerCase();
    if (name === 'lifetimerandom') {
      const lo = Math.max(0.2, parseNum(ini.min, 3.0) * ovLife);
      const hi = Math.max(lo, parseNum(ini.max, lo + 2.0) * ovLife);
      lifetime = [lo, hi];
    } else if (name === 'sizerandom') {
      const lo = Math.max(2, parseNum(ini.min, 12) * ovSize);
      const hi = Math.max(lo, parseNum(ini.max, lo) * ovSize);
      size = [lo, hi];
      sizeExponent = clamp(parseNum(ini.exponent, 1.0), 0.15, 8.0);
    } else if (name === 'alpharandom') {
      const lo = clamp(parseNum(ini.min, 0.5) * ovAlpha, 0.02, 1.0);
      const hi = clamp(parseNum(ini.max, Math.max(lo, 0.9)) * ovAlpha, lo, 1.0);
      alpha = [lo, hi];
      hasAlphaRandom = true;
    } else if (name === 'colorrandom') {
      const cMin = parseVec(ini.min, 3, [255, 255, 255]);
      const cMax = parseVec(ini.max ?? ini.min, 3, cMin);
      const norm = (c) => c.map((v) => clamp(v > 1.01 ? v / 255 : v, 0, 1));
      colorMin = norm(cMin);
      colorMax = norm(cMax);
    } else if (name === 'velocityrandom') {
      const lo = parseVec(ini.min, 3, [0, 0, 0]);
      const hi = parseVec(ini.max ?? ini.min, 3, lo);
      velMinUp = [lo[0] * ovSpeed, lo[1] * ovSpeed];
      velMaxUp = [hi[0] * ovSpeed, hi[1] * ovSpeed];
      hasExplicitVel = true;
    } else if (name === 'turbulentvelocityrandom') {
      const sMin = Math.max(0, parseNum(ini.speedmin, 20) * ovSpeed);
      const sMax = Math.max(sMin, parseNum(ini.speedmax, 60) * ovSpeed);
      turbulentVel = {
        speedMin: Math.round(sMin * 100) / 100,
        speedMax: Math.round(sMax * 100) / 100,
        scale: clamp(parseNum(ini.scale, 1.0), 0.05, 8.0),
      };
      if (!hasExplicitVel) {
        const avg = (sMin + sMax) * 0.5;
        velMinUp = [-avg, -avg];
        velMaxUp = [avg, avg];
      }
    } else if (name === 'rotationrandom') {
      const lo = parseVec(ini.min, 3, [0, 0, 0]);
      const hi = parseVec(ini.max, 3, [0, 0, 6.2832]);
      rotationMin = [lo[0], lo[1], lo[2]];
      rotationMax = [hi[0], hi[1], hi[2]];
    } else if (name === 'angularvelocityrandom') {
      const lo = parseVec(ini.min, 3, [0, 0, -0.5]);
      const hi = parseVec(ini.max, 3, [0, 0, 0.5]);
      angularVelocityMin = [lo[0], lo[1], lo[2]];
      angularVelocityMax = [hi[0], hi[1], hi[2]];
    }
  }

  if (!hasAlphaRandom && ovAlpha !== 1.0) {
    const a = clamp(ovAlpha, 0.02, 1.0);
    alpha = [a, a];
  }
  if (ovColor) {
    colorMin = colorMin.map((c, i) => clamp(c * ovColor[i] * ovBrightness, 0, 1.5));
    colorMax = colorMax.map((c, i) => clamp(c * ovColor[i] * ovBrightness, 0, 1.5));
  } else if (ovBrightness !== 1.0) {
    colorMin = colorMin.map((c) => clamp(c * ovBrightness, 0, 1.5));
    colorMax = colorMax.map((c) => clamp(c * ovBrightness, 0, 1.5));
  }

  // Convert Y-UP velocity -> Y-DOWN velocity (negate Y and maintain min <= max)
  const vx0 = Math.min(velMinUp[0], velMaxUp[0]);
  const vx1 = Math.max(velMinUp[0], velMaxUp[0]);
  const vy0 = Math.min(-velMinUp[1], -velMaxUp[1]);
  const vy1 = Math.max(-velMinUp[1], -velMaxUp[1]);

  let gravity = [0, 0];
  let drag = 0.0;
  let turbulence = null;
  let oscillateAlpha = null;
  let oscillatePos = null;
  let alphaFade = { fadeIn: 0.15, fadeOut: 0.85 };
  let sizeChange = null;
  let hasAudioOp = false;

  for (const op of Array.isArray(pJson?.operator) ? pJson.operator : []) {
    const name = String(op?.name || '').toLowerCase();
    if (name.includes('audio')) hasAudioOp = true;
    if (name === 'movement') {
      const g = parseVec(op.gravity, 3, [0, 0, 0]);
      gravity = [g[0], -g[1]]; // Y-UP -> Y-DOWN
      drag = clamp(parseNum(op.drag, 0), 0, 10);
    } else if (name === 'turbulence') {
      const sMin = parseNum(op.speedmin, 20);
      const sMax = parseNum(op.speedmax, Math.max(sMin, 40));
      turbulence = {
        speed: clamp(parseNum(op.timescale, 1.0), 0.1, 6.0),
        strength: clamp((sMin + sMax) * 0.5, 2, 200),
        scale: clamp(parseNum(op.scale, 0.01), 0.001, 0.2),
      };
    } else if (name === 'oscillatealpha') {
      const fMin = parseNum(op.frequencymin, 0.5);
      const fMax = parseNum(op.frequencymax, Math.max(fMin, 2.0));
      oscillateAlpha = {
        freq: clamp((fMin + fMax) * 0.5, 0.1, 15.0),
        scaleMin: clamp(parseNum(op.scalemin, 0.2), 0, 1),
        scaleMax: clamp(parseNum(op.scalemax, 1.0), 0, 1),
      };
    } else if (name === 'oscillateposition') {
      const fMin = parseNum(op.frequencymin, 0.4);
      const fMax = parseNum(op.frequencymax, Math.max(fMin, 1.2));
      const sMin = parseNum(op.scalemin, 5);
      const sMax = parseNum(op.scalemax, Math.max(sMin, 15));
      oscillatePos = {
        freq: clamp((fMin + fMax) * 0.5, 0.1, 8.0),
        scale: clamp((sMin + sMax) * 0.5, 1, 100),
      };
    } else if (name === 'alphafade') {
      alphaFade = {
        fadeIn: clamp(parseNum(op.fadeintime, 0.15), 0, 0.9),
        fadeOut: clamp(parseNum(op.fadeouttime, 0.85), 0.1, 1.0),
      };
    } else if (name === 'sizechange') {
      sizeChange = {
        start: clamp(parseNum(op.startvalue, 1.0), 0.05, 4.0),
        end: clamp(parseNum(op.endvalue, 1.0), 0.05, 4.0),
      };
    }
  }

  const blending = mapBlending(pMat?.passes?.[0]?.blending);
  const parallaxDepth = parseVec(pObj?.parallaxDepth, 2, [1, 1]).map((v) => Math.round(clamp(v, 0, 3) * 1000) / 1000);
  const hasOverrideAudioScript = Object.values(override).some(
    (v) => v && typeof v === 'object' && typeof v.script === 'string' && AUDIO_SCRIPT_CALL_RE.test(v.script)
  );
  const hasObjAudioScript = ['origin', 'scale', 'alpha', 'angles'].some(
    (f) => pObj?.[f] && typeof pObj[f] === 'object' && typeof pObj[f].script === 'string' && AUDIO_SCRIPT_CALL_RE.test(pObj[f].script)
  );
  const hasParticleAudio = Boolean(
    hasAudioOp || particleJsonHasAudioProcessing(pJson) || hasOverrideAudioScript || hasObjAudioScript
  );
  const animationMode = String(pJson?.animationmode || 'sequence').trim().toLowerCase() || 'sequence';
  const sequenceMultiplier = clamp(parseNum(pJson?.sequencemultiplier, 1.0), 0.1, 16.0);
  const startTime = clamp(parseNum(pJson?.starttime, 0), 0, 15);

  return {
    id: `p-${idx}`,
    name: pObj.name || path.basename(String(pObj.particle || `particle-${idx}`), '.json'),
    asset: assetName || null,
    src: assetName ? `assets/${assetName}` : null,
    procedural: inferProceduralParticle(texRef, pObj.name, pObj.particle),
    blending: blending === 'additive' ? 'additive' : 'normal',
    origin: [Math.round(world.originDown[0] * 100) / 100, Math.round(world.originDown[1] * 100) / 100],
    scale: [Math.round(world.scale[0] * 1000) / 1000, Math.round(world.scale[1] * 1000) / 1000],
    parallaxDepth,
    maxCount,
    rate,
    instantaneous,
    emitter: {
      type: emType,
      origin: sphereOrigin.map((v) => Math.round(v * 100) / 100),
      min: minBox.map((v) => Math.round(v * 100) / 100),
      max: maxBox.map((v) => Math.round(v * 100) / 100),
      radiusMin: Math.round(radiusMin * 100) / 100,
      radiusMax: Math.round(radiusMax * 100) / 100,
      speedMin: parseNum(em.speedmin, 0),
      speedMax: parseNum(em.speedmax, 0),
      directions: [Math.abs(emDirs[0]) || 1, Math.abs(emDirs[1]) || 1],
    },
    lifetime,
    size,
    sizeExponent: Math.round(sizeExponent * 1000) / 1000,
    alpha,
    colorMin,
    colorMax,
    velocityMin: [vx0, vy0],
    velocityMax: [vx1, vy1],
    turbulentVel: hasExplicitVel ? turbulentVel : null,
    gravity,
    drag,
    turbulence,
    oscillateAlpha,
    oscillatePos,
    alphaFade,
    sizeChange,
    rotation: [rotationMin[2], rotationMax[2]],
    rotationMin,
    rotationMax,
    angularVelocity: [angularVelocityMin[2], angularVelocityMax[2]],
    angularVelocityMin,
    angularVelocityMax,
    animationMode,
    sequenceMultiplier: Math.round(sequenceMultiplier * 1000) / 1000,
    startTime: Math.round(startTime * 100) / 100,
    audio: {
      reactive: hasParticleAudio,
      weight: hasParticleAudio ? 0.65 : 0,
      band: 'beat',
    },
    spritesheet: spritesheet || null,
  };
}

function isFullFrameForBaseEffects(cand, orthoW, orthoH) {
  const effW = Math.abs(cand.size[0] * cand.world.scale[0]);
  const effH = Math.abs(cand.size[1] * cand.world.scale[1]);
  if (effW < orthoW * 0.68 || effH < orthoH * 0.68) return false;
  const cx = cand.world.originDown[0];
  const cy = cand.world.originDown[1];
  const dx = Math.abs(cx - orthoW * 0.5) / Math.max(1, orthoW);
  const dy = Math.abs(cy - orthoH * 0.5) / Math.max(1, orthoH);
  return dx <= 0.25 && dy <= 0.25 && Math.abs(cand.world.rotationDown) < 0.05;
}

function readProjectJsonSafe(folderDir) {
  if (!folderDir) return null;
  try {
    const projPath = path.join(folderDir, 'project.json');
    if (fs.existsSync(projPath)) {
      return JSON.parse(fs.readFileSync(projPath, 'utf8'));
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function extractFallbackBackgroundFromParsedPkg(pkgBuf, parsedPkg) {
  if (!parsedPkg || !pkgBuf) return null;
  const { dataStart, entries } = parsedPkg;
  const allTex = entries.filter((e) => /\.tex$/i.test(e.name));
  if (allTex.length === 0) return null;

  const primaryTex = allTex.filter((e) => !UTILITY_TEX_RE.test(e.name));
  const pool = (primaryTex.length > 0 ? primaryTex : allTex)
    .slice()
    .sort((a, b) => b.eLen - a.eLen)
    .slice(0, 6);

  for (const entry of pool.slice(0, 2)) {
    const texBuf = pkgBuf.subarray(dataStart + entry.eOff, dataStart + entry.eOff + entry.eLen);
    const vid = parseTexAndExtractImage(texBuf, { allowVideoMp4: true });
    if (vid && vid.isVideo && vid.data.length >= 512 * 1024 && vid.width >= 640 && vid.height >= 360) {
      return { ...vid, sourceEntry: entry.name };
    }
  }

  let best = null;
  for (const entry of pool) {
    const texBuf = pkgBuf.subarray(dataStart + entry.eOff, dataStart + entry.eOff + entry.eLen);
    const extracted = parseTexAndExtractImage(texBuf);
    if (!extracted || !extracted.data || extracted.data.length === 0) continue;

    const area = (extracted.width || 0) * (extracted.height || 0);
    const bestArea = best ? (best.width || 0) * (best.height || 0) : -1;
    if (!best || area > bestArea) {
      best = { ...extracted, sourceEntry: entry.name };
    }
    if (extracted.width >= 800 && extracted.height >= 450) {
      return best;
    }
  }
  return best;
}

/**
 * Extracts v6 Wallpaper Engine scene media:
 * - `'video'` for primary full-screen embedded MP4 `.tex` (`flags & 32`)
 * - `'scene-spritesheet'` for `gifscene.pkg` or pure single-layer `TEXS` spritesheets without extra FX/audio
 * - `'scene-live'` with v5 exact composited `baseImage` + v6 `scene-bundle.json` + extracted masks/flowmaps/particles/overlays
 *   whenever real animation signals (shader FX, particles, TEXS overlays, camera parallax/shake, or audio sync) are present
 * - `'scene-image'` for truly static 0-motion scenes
 */
export function extractSceneBundle(pkgDir, destDir, options = {}) {
  if (!pkgDir || !destDir) return null;

  const found = findScenePkgPath(pkgDir);
  const looseScenePath = path.join(pkgDir, 'scene.json');
  const projectJson = readProjectJsonSafe(pkgDir);

  // 1. gifscene.pkg -> always extract directly as scene-spritesheet (untouched)
  if (found && found.isGifScene) {
    const bg = extractSceneBackground(pkgDir);
    if (!bg || !bg.data) return null;
    const audioMotion = analyzeWallpaperAudioAndMotion({
      project: projectJson,
      folderDir: pkgDir,
      type: 'scene',
      peekScene: false,
    });
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = `scene-bg${bg.ext}`;
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    const isSprite = Boolean(bg.spritesheet && Array.isArray(bg.spritesheet.frames) && bg.spritesheet.frames.length > 0);
    return {
      kind: isSprite ? 'scene-spritesheet' : 'scene-image',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      hasMotion: isSprite,
      supportsAudioSync: audioMotion.supportsAudioSync,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      audioMeta: audioMotion.audioMeta,
      ...(isSprite ? { spritesheet: bg.spritesheet } : {}),
    };
  }

  let pkgBuf = null;
  let parsedPkg = null;
  const entryMap = new Map();

  if (found) {
    const stat = fs.statSync(found.pkgPath);
    if (!stat.isFile() || stat.size < 32 || stat.size > MAX_PKG_BYTES) return null;
    pkgBuf = fs.readFileSync(found.pkgPath);
    parsedPkg = parsePkgEntries(pkgBuf);
    for (const e of parsedPkg.entries) {
      entryMap.set(e.name.replace(/\\/g, '/').toLowerCase(), e);
    }
  } else if (!fs.existsSync(looseScenePath)) {
    return null;
  }

  const weAssetsDirs = getWeAssetsDirs(options.weAssetsDirs);

  const readEntryBuf = (relPath, allowWeAssets = false) => {
    if (!relPath || typeof relPath !== 'string') return null;
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const key = norm.toLowerCase();
    const e = entryMap.get(key);
    if (e && pkgBuf && parsedPkg) {
      return pkgBuf.subarray(parsedPkg.dataStart + e.eOff, parsedPkg.dataStart + e.eOff + e.eLen);
    }
    const localPath = path.resolve(pkgDir, norm);
    if (localPath.startsWith(path.resolve(pkgDir)) && fs.existsSync(localPath)) {
      try {
        if (fs.statSync(localPath).isFile()) return fs.readFileSync(localPath);
      } catch {
        // Ignore
      }
    }
    if (allowWeAssets) {
      for (const aDir of weAssetsDirs) {
        const candidate = path.resolve(aDir, norm);
        if (candidate.startsWith(path.resolve(aDir)) && fs.existsSync(candidate)) {
          try {
            if (fs.statSync(candidate).isFile()) return fs.readFileSync(candidate);
          } catch {
            // Ignore
          }
        }
      }
    }
    return null;
  };

  const readEntryJson = (relPath, allowWeAssets = false) => {
    const b = readEntryBuf(relPath, allowWeAssets);
    if (!b) return null;
    try {
      return JSON.parse(b.toString('utf8'));
    } catch {
      return null;
    }
  };

  // 2. Read scene.json & compute v5 exact composited base image (also handles full-screen MP4 flags&32)
  const rawSceneBuf = readEntryBuf('scene.json', false);
  const rawSceneText = rawSceneBuf ? rawSceneBuf.toString('utf8') : '';
  let sceneJson = null;
  if (rawSceneText) {
    try {
      sceneJson = JSON.parse(rawSceneText);
    } catch {
      sceneJson = null;
    }
  }

  // Inspect referenced particle JSONs for genuine audio processing (e.g. audioprocessingmode > 0)
  const audioParticles = new Set();
  if (sceneJson && Array.isArray(sceneJson.objects)) {
    const checkedParticles = new Set();
    for (const obj of sceneJson.objects) {
      if (!obj?.particle || typeof obj.particle !== 'string') continue;
      const pKey = obj.particle.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
      if (checkedParticles.has(pKey)) continue;
      checkedParticles.add(pKey);
      const pJson = readEntryJson(obj.particle, true);
      if (pJson && particleJsonHasAudioProcessing(pJson)) {
        audioParticles.add(pKey);
      }
    }
  }

  const audioMotion = analyzeWallpaperAudioAndMotion({
    project: projectJson,
    folderDir: pkgDir,
    type: 'scene',
    sceneJson,
    rawSceneText,
    audioParticles,
    peekScene: false,
  });

  const bg =
    compositeSceneFromPkg(pkgDir, pkgBuf, parsedPkg) || extractFallbackBackgroundFromParsedPkg(pkgBuf, parsedPkg);
  if (!bg || !bg.data) return null;

  // Fast path A: primary full-screen embedded MP4 video .tex (flags & 32)
  if (bg.isVideo) {
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = 'media.mp4';
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    return {
      kind: 'video',
      ext: '.mp4',
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      hasMotion: true,
      supportsAudioSync: audioMotion.supportsAudioSync,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      audioMeta: audioMotion.audioMeta,
    };
  }

  const objects = Array.isArray(sceneJson?.objects) ? sceneJson.objects : [];
  if (!sceneJson || objects.length === 0) {
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = `scene-bg${bg.ext}`;
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    const isSprite = Boolean(bg.spritesheet && Array.isArray(bg.spritesheet.frames) && bg.spritesheet.frames.length > 0);
    if (isSprite) {
      return {
        kind: 'scene-spritesheet',
        ext: bg.ext,
        mediaRel,
        filePath,
        sizeBytes: bg.data.length,
        width: bg.width,
        height: bg.height,
        hasMotion: true,
        supportsAudioSync: audioMotion.supportsAudioSync,
        supportsMediaIntegration: audioMotion.supportsMediaIntegration,
        audioMeta: audioMotion.audioMeta,
        spritesheet: bg.spritesheet,
      };
    }
    if (!audioMotion.supportsAudioSync) {
      return {
        kind: 'scene-image',
        ext: bg.ext,
        mediaRel,
        filePath,
        sizeBytes: bg.data.length,
        width: bg.width,
        height: bg.height,
        hasMotion: false,
        supportsAudioSync: false,
        supportsMediaIntegration: audioMotion.supportsMediaIntegration,
        audioMeta: audioMotion.audioMeta,
      };
    }
    // Audio-reactive scene without explicit scene.json objects -> emit minimal v8 scene-live
    const orthoW = Math.max(64, bg.width || 1920);
    const orthoH = Math.max(64, bg.height || 1080);
    const minimalBundle = {
      version: SCENE_BUNDLE_VERSION,
      compositeMode: 'base-plus-fx',
      baseImage: mediaRel,
      assetBase: 'assets/',
      ortho: { width: orthoW, height: orthoH },
      clearColor: [0, 0, 0, 1],
      camera: { parallax: false, parallaxAmount: 0.5, shake: false, shakeAmplitude: 0.5, shakeSpeed: 1.0 },
      audioReactive: {
        supported: true,
        style: audioMotion.audioMeta.style || 'effects-only',
        visualizerType: audioMotion.audioMeta.visualizerType,
        hasAuthoredWidgets: false,
        hasAudioEffects: false,
        widgetCount: 0,
        colors: audioMotion.audioMeta.colors,
        barColors: audioMotion.audioMeta.colors,
        barCount: audioMotion.audioMeta.barCount,
        position: audioMotion.audioMeta.position,
        intensity: 1.0,
        supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      },
      audioWidgets: [],
      baseEffects: [],
      layers: [
        {
          id: 'layer-base',
          name: 'Base',
          role: 'base',
          isBase: true,
          overlay: false,
          asset: mediaRel,
          src: mediaRel,
          width: bg.width,
          height: bg.height,
          origin: [orthoW * 0.5, orthoH * 0.5],
          size: [orthoW, orthoH],
          scale: [1, 1],
          rotation: 0,
          alignment: 'center',
          alpha: 1,
          color: [1, 1, 1],
          blending: 'normal',
          blend: 'normal',
          parallaxDepth: [1, 1],
          spritesheet: null,
          audio: { reactive: false, weight: 0, band: 'bass' },
          effects: [],
        },
      ],
      particles: [],
      stats: {
        layerCount: 1,
        effectCount: 0,
        particleCount: 0,
        audioWidgetCount: 0,
        effectTypes: [],
        hasPuppets: false,
        hasTexsOverlay: false,
      },
    };
    const bundlePath = path.join(destDir, 'scene-bundle.json');
    fs.writeFileSync(bundlePath, `${JSON.stringify(minimalBundle, null, 2)}\n`, 'utf8');
    return {
      kind: 'scene-live',
      ext: bg.ext,
      mediaRel,
      manifestRel: 'scene-bundle.json',
      filePath,
      bundlePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      hasMotion: true,
      supportsAudioSync: true,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      audioMeta: audioMotion.audioMeta,
      sceneStats: { ...minimalBundle.stats, compositeMode: 'base-plus-fx' },
      bundle: minimalBundle,
    };
  }

  // 3. Parse project.json property defaults & scene.json camera/hierarchy
  const propDefaults = new Map();
  const props = projectJson?.general?.properties;
  if (props && typeof props === 'object') {
    for (const [k, def] of Object.entries(props)) {
      if (def && typeof def === 'object') {
        propDefaults.set(k, { value: def.value, type: def.type, condition: def.condition || '' });
      }
    }
  }

  const general = sceneJson.general || {};
  const orthoW = Math.max(64, Math.round(parseNum(general?.orthogonalprojection?.width, bg.width || 1920)));
  const orthoH = Math.max(64, Math.round(parseNum(general?.orthogonalprojection?.height, bg.height || 1080)));
  const clearRgb = parseVec(general.clearcolor, 3, [0, 0, 0]).map((c) => clamp(c, 0, 1));
  const camera = {
    parallax: Boolean(resolvePropScalar(general.cameraparallax, propDefaults, false)),
    parallaxAmount: clamp(parseNum(resolvePropScalar(general.cameraparallaxamount, propDefaults, 0.5), 0.5), 0, 2.0),
    shake: Boolean(resolvePropScalar(general.camerashake, propDefaults, false)),
    shakeAmplitude: clamp(parseNum(resolvePropScalar(general.camerashakeamplitude, propDefaults, 0.5), 0.5), 0, 2.0),
    shakeSpeed: clamp(parseNum(resolvePropScalar(general.camerashakespeed, propDefaults, 1.0), 1.0), 0.05, 5.0),
  };

  // Resolve parent transform chains & inherited visibility:
  // - resolveObjectWorld (with ancestor UI widget exclusion) for artwork layers & particles
  // - resolveAudioWidgetWorld (pure visibility chain WITHOUT ancestor UI widget exclusion, so widgets
  //   parented under e.g. Lonely Cat's "Clock Layer 1" resolve their exact world transform & visibility!)
  const objectsById = new Map();
  for (const obj of objects) {
    if (obj && typeof obj === 'object' && obj.id !== undefined) {
      objectsById.set(obj.id, obj);
    }
  }

  const resolvedCache = new Map();
  const resolvedWidgetCache = new Map();
  const resolveWorldTransform = (obj, idx, excludeUiAncestors) => {
    const cache = excludeUiAncestors ? resolvedCache : resolvedWidgetCache;
    const cacheKey = obj.id !== undefined ? obj.id : `__idx_${idx}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const chain = [];
    const seen = new Set();
    let cur = obj;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      if (cur.parent !== undefined && cur.parent !== null && objectsById.has(cur.parent)) {
        cur = objectsById.get(cur.parent);
      } else {
        break;
      }
    }
    chain.reverse();

    let visible = true;
    let worldAlpha = 1.0;
    let wx = 0;
    let wy = 0;
    let sx = 1;
    let sy = 1;
    let rotZ = 0;

    for (let ci = 0; ci < chain.length; ci++) {
      const node = chain[ci];
      if (!evalVisible(node.visible, propDefaults)) {
        visible = false;
        break;
      }
      if (excludeUiAncestors && ci < chain.length - 1) {
        const ancFx = Array.isArray(node.effects) ? node.effects.filter((ef) => ef && evalVisible(ef.visible, propDefaults)) : [];
        if (objectIsMediaOrAudioWidget(node, ancFx)) {
          visible = false;
          break;
        }
      }
      const nodeAlpha = clamp(parseNum(resolvePropScalar(node.alpha, propDefaults, 1.0), 1.0), 0, 1);
      // Wallpaper Engine does not inherit parent alpha onto child audio widgets (e.g. alpha: 0 transform containers)
      if (excludeUiAncestors || ci === chain.length - 1) {
        worldAlpha *= nodeAlpha;
      }
      const locOrigin = parseVec(resolvePropScalar(node.origin, propDefaults, [0, 0, 0]), 3, [0, 0, 0]);
      const locScale = parseVec(resolvePropScalar(node.scale, propDefaults, [1, 1, 1]), 3, [1, 1, 1]);
      const locAngles = parseVec(resolvePropScalar(node.angles, propDefaults, [0, 0, 0]), 3, [0, 0, 0]);
      const cos = Math.cos(rotZ);
      const sin = Math.sin(rotZ);
      const lx = locOrigin[0] * sx;
      const ly = locOrigin[1] * sy;
      wx += lx * cos - ly * sin;
      wy += lx * sin + ly * cos;
      sx *= locScale[0];
      sy *= locScale[1];
      rotZ += locAngles[2];
    }

    const res = {
      visible,
      worldAlpha,
      originDown: [wx, orthoH - wy],
      scale: [sx, sy],
      rotationDown: -rotZ,
    };
    cache.set(cacheKey, res);
    return res;
  };

  const resolveObjectWorld = (obj, idx) => resolveWorldTransform(obj, idx, true);
  const resolveAudioWidgetWorld = (obj, idx) => resolveWorldTransform(obj, idx, false);

  // 4. Collect authored audio visualizers (shader-bars & scripted-bars), visible artwork layers, standalone effects, and particles
  const audioWidgets = [];
  const scriptedAudioBars = [];
  const candidateLayers = [];
  const standaloneEffects = [];
  const candidateParticles = [];
  let hasPuppets = false;
  let hasComplexStaticFx = false;
  let hasNonCenterAlignment = false;
  let hasUnsupportedBlend = false;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object') continue;
    if (obj.text || obj.sound) continue;

    // 4a. Extract visible authored audio visualizer widgets (evaluated with pure parent visibility chain)
    const widgetWorld = resolveAudioWidgetWorld(obj, i);
    if (widgetWorld.visible && widgetWorld.worldAlpha > 0.01 && !obj.particle) {
      const visibleEffectsForWidget = Array.isArray(obj.effects)
        ? obj.effects.filter((ef) => ef && evalVisible(ef.visible, propDefaults))
        : [];
      let matBlendForWidget = 'normal';
      if (obj.image && typeof obj.image === 'string' && !UTIL_NON_ARTWORK_MODEL_RE.test(obj.image.replace(/\\/g, '/'))) {
        const wm = readEntryJson(obj.image, true);
        const wMat = wm?.material ? readEntryJson(wm.material, true) : null;
        matBlendForWidget = mapBlending(wMat?.passes?.[0]?.blending);
      }
      let matchedShaderViz = false;
      for (const ef of visibleEffectsForWidget) {
        const widget = extractShaderAudioWidget(obj, ef, widgetWorld, propDefaults, audioWidgets.length, matBlendForWidget);
        if (widget) {
          audioWidgets.push(widget);
          matchedShaderViz = true;
        }
      }
      if (!matchedShaderViz) {
        const scriptedBar = parseScriptedAudioBar(obj, widgetWorld, propDefaults);
        if (scriptedBar) {
          scriptedAudioBars.push(scriptedBar);
        }
      }
    }

    // 4b. Collect visible artwork layers, standalone effects, and particle systems
    const world = resolveObjectWorld(obj, i);
    if (!world.visible || world.worldAlpha <= 0.01) continue;

    const objName = String(obj.name || '');
    const visScript = typeof obj.visible === 'object' && typeof obj.visible?.script === 'string' ? obj.visible.script : '';
    const isClockScript = /new\s+Date\s*\(/i.test(visScript);

    const objEffectsRaw = Array.isArray(obj.effects)
      ? obj.effects.filter((ef) => ef && evalVisible(ef.visible, propDefaults))
      : [];
    if ((isClockScript && !obj.particle) || objectIsMediaOrAudioWidget(obj, objEffectsRaw)) continue;

    if (obj.particle) {
      if (/mouse\s*trail|cursor\s*trail/i.test(objName)) continue;
      candidateParticles.push({ obj, world, orderIdx: i });
      continue;
    }

    if (obj.image) {
      const imagePath = String(obj.image);
      if (UTIL_NON_ARTWORK_MODEL_RE.test(imagePath.replace(/\\/g, '/'))) {
        // Still harvest fullscreen standalone effects (e.g. lightshafts/godrays/filmgrain/chromatic) on util layers
        for (const ef of objEffectsRaw) {
          const rawKey = normEffectKey(ef.file || ef.name);
          const type = mapCanonicalEffectType(rawKey);
          if (type === 'godrays' || type === 'filmgrain' || type === 'chromatic') {
            const passes = Array.isArray(ef.passes) ? ef.passes : [];
            standaloneEffects.push({
              type,
              rawKey,
              efName: ef.name || '',
              passes,
              isAudio: effectPassesHaveExplicitAudio(passes, propDefaults),
            });
          }
        }
        continue;
      }

      const modelJson = readEntryJson(imagePath, true);
      if (!modelJson || !modelJson.material) continue;
      const matJson = readEntryJson(modelJson.material, true);
      const matPass = matJson?.passes?.[0];
      const texRef = Array.isArray(matPass?.textures) ? matPass.textures.find((t) => typeof t === 'string' && t) : null;
      if (!texRef) continue;
      if (/^util\/(?:white|black|noise)/i.test(texRef.replace(/\\/g, '/').replace(/^\/+/, ''))) continue;

      const texPath = cleanMaterialTexPath(texRef);
      const texBuf = readEntryBuf(texPath, false);
      if (!texBuf) continue;

      const texiOff = texBuf.indexOf('TEXI');
      if (texiOff < 8 || texiOff + 33 > texBuf.length) continue;
      const flags = texBuf.readInt32LE(texiOff + 13);
      if ((flags & 32) !== 0) continue; // Secondary embedded video texture (handled cleanly by baseImage/skip)
      const rawImgW = texBuf.readInt32LE(texiOff + 25) || texBuf.readInt32LE(texiOff + 17) || orthoW;
      const rawImgH = texBuf.readInt32LE(texiOff + 29) || texBuf.readInt32LE(texiOff + 21) || orthoH;

      const parsedEffects = [];
      for (const ef of objEffectsRaw) {
        const rawKey = normEffectKey(ef.file || ef.name);
        if (isComplexStaticEffectKey(rawKey)) {
          hasComplexStaticFx = true;
        }
        const type = mapCanonicalEffectType(rawKey);
        if (!type) continue;
        const passes = Array.isArray(ef.passes) ? ef.passes : [];
        parsedEffects.push({
          type,
          rawKey,
          efName: String(ef.name || ''),
          passes,
          isAudio: effectPassesHaveExplicitAudio(passes, propDefaults),
        });
      }

      const puppetPath = typeof modelJson.puppet === 'string' && modelJson.puppet ? modelJson.puppet : '';
      if (puppetPath) hasPuppets = true;

      const alignment = String(obj.alignment || 'center').toLowerCase();
      if (alignment !== 'center') hasNonCenterAlignment = true;

      const cbm = Number(obj.colorBlendMode) || 0;
      if (cbm > 0 && cbm !== 2 && cbm !== 7 && cbm !== 9 && cbm !== 31) {
        hasUnsupportedBlend = true;
      }
      const blending =
        cbm === 31 || cbm === 9
          ? 'additive'
          : cbm === 7
            ? 'screen'
            : cbm === 2
              ? 'multiply'
              : mapBlending(matPass?.blending);

      const sizeVec = obj.size ? parseVec(obj.size, 2, [rawImgW, rawImgH]) : [rawImgW, rawImgH];
      const effW = Math.abs(sizeVec[0] * world.scale[0]);
      const effH = Math.abs(sizeVec[1] * world.scale[1]);
      const area = effW * effH;
      const color = parseVec(resolvePropScalar(obj.color, propDefaults, [1, 1, 1]), 3, [1, 1, 1]).map((c) => clamp(c, 0, 2));
      const parallaxDepth = parseVec(obj.parallaxDepth, 2, [1, 1]).map((v) => Math.round(clamp(v, 0, 3) * 1000) / 1000);
      const hasTexs = Boolean(parseTexsBlock(texBuf, Math.max(0, texBuf.length - 65536)));

      candidateLayers.push({
        orderIdx: i,
        name: objName || path.basename(texPath, '.tex'),
        texPath,
        texBuf,
        puppetPath,
        world,
        size: sizeVec,
        alignment,
        area,
        alpha: world.worldAlpha,
        color,
        blending,
        parallaxDepth,
        hasTexs,
        parsedEffects,
      });
    } else if (objEffectsRaw.length > 0) {
      for (const ef of objEffectsRaw) {
        const rawKey = normEffectKey(ef.file || ef.name);
        const type = mapCanonicalEffectType(rawKey);
        if (type === 'godrays' || type === 'filmgrain' || type === 'chromatic') {
          const passes = Array.isArray(ef.passes) ? ef.passes : [];
          standaloneEffects.push({
            type,
            rawKey,
            efName: String(ef.name || ''),
            passes,
            isAudio: effectPassesHaveExplicitAudio(passes, propDefaults),
          });
        }
      }
    }
  }

  // Group extracted scripted audio bars (e.g. Cyberpunk Edgerunners solidlayer bars) into a single clean widget
  if (scriptedAudioBars.length > 0) {
    scriptedAudioBars.sort((a, b) => a.origin[0] - b.origin[0] || a.origin[1] - b.origin[1]);
    const primaryBar = scriptedAudioBars[0];
    audioWidgets.push({
      id: `audio-widget-${audioWidgets.length}`,
      name: 'Scripted Audio Bars',
      kind: 'scripted-bars',
      shape: 'bars',
      blending: primaryBar.blending || 'normal',
      parallaxDepth: primaryBar.parallaxDepth || [1, 1],
      color: primaryBar.color,
      colorHex: weColorToHex(primaryBar.color) || '#FFFFFF',
      bars: scriptedAudioBars,
    });
  }

  // Write the v5 exact composited base image (used for Frame-0, thumbnails, static fallback, and base-plus-fx!)
  fs.mkdirSync(destDir, { recursive: true });
  const mediaRel = `scene-bg${bg.ext}`;
  const filePath = path.join(destDir, mediaRel);
  fs.writeFileSync(filePath, bg.data);

  // Pure single-layer TEXS spritesheet with NO shader effects, NO particles, NO camera motion, NO audio sync (e.g. Bonfire!)
  const totalCandidateEffects =
    candidateLayers.reduce((acc, c) => acc + c.parsedEffects.length, 0) + standaloneEffects.length;
  if (
    candidateLayers.length === 1 &&
    candidateLayers[0].hasTexs &&
    !candidateLayers[0].puppetPath &&
    totalCandidateEffects === 0 &&
    candidateParticles.length === 0 &&
    audioWidgets.length === 0 &&
    !camera.parallax &&
    !camera.shake &&
    !audioMotion.supportsAudioSync &&
    bg.spritesheet &&
    Array.isArray(bg.spritesheet.frames) &&
    bg.spritesheet.frames.length > 0
  ) {
    return {
      kind: 'scene-spritesheet',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      hasMotion: true,
      supportsAudioSync: false,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      audioMeta: audioMotion.audioMeta,
      spritesheet: bg.spritesheet,
    };
  }

  // Primary backdrop candidate (for naming & effect anchoring)
  let primaryCandidate = candidateLayers[0] || null;
  let bestBackdropScore = -1;
  for (const c of candidateLayers) {
    const score = c.area * (c.blending === 'normal' ? 1.5 : 0.7) * (c.alpha >= 0.8 ? 1.2 : 0.6);
    if (score > bestBackdropScore) {
      bestBackdropScore = score;
      primaryCandidate = c;
    }
  }

  // Choose compositeMode:
  // - 'full-layers' ONLY for clean scenes with zero puppets, zero opacity/tint/perspective/complex blend FX, and <= 4 centered layers
  // - 'base-plus-fx' for all complex/puppet/masked/multi-layer scenes -> guarantees ZERO visual regressions vs v5!
  const canUseFullLayers =
    candidateLayers.length >= 1 &&
    candidateLayers.length <= 4 &&
    !hasPuppets &&
    !hasComplexStaticFx &&
    !hasNonCenterAlignment &&
    !hasUnsupportedBlend;
  const compositeMode = canUseFullLayers ? 'full-layers' : 'base-plus-fx';

  // Diversify & cap particle objects to MAX_BUNDLE_PARTICLES using round-robin across distinct templates
  let selectedParticles = candidateParticles;
  if (candidateParticles.length > MAX_BUNDLE_PARTICLES) {
    const groups = new Map();
    for (const cp of candidateParticles) {
      const k = String(cp.obj.particle || '').toLowerCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(cp);
    }
    const picked = [];
    let round = 0;
    while (picked.length < MAX_BUNDLE_PARTICLES) {
      let added = false;
      for (const list of groups.values()) {
        if (round < list.length && picked.length < MAX_BUNDLE_PARTICLES) {
          picked.push(list[round]);
          added = true;
        }
      }
      if (!added) break;
      round++;
    }
    selectedParticles = picked.sort((a, b) => a.orderIdx - b.orderIdx);
  }

  const assetDir = path.join(destDir, 'assets');
  fs.rmSync(assetDir, { recursive: true, force: true });
  fs.mkdirSync(assetDir, { recursive: true });

  const layerAssetCache = new Map();
  const maskAssetCache = new Map();
  const particleAssetCache = new Map();
  let layerFileSeq = 0;
  let maskFileSeq = 0;
  let particleFileSeq = 0;
  let writtenAssetFiles = 0;

  const extractMaskAsset = (texRef) => {
    if (!texRef) return null;
    const texPath = cleanMaterialTexPath(texRef);
    const key = texPath.toLowerCase();
    if (maskAssetCache.has(key)) return maskAssetCache.get(key);

    const buf = readEntryBuf(texPath, true);
    if (!buf) {
      maskAssetCache.set(key, null);
      return null;
    }
    const extRes = parseTexAndExtractImage(buf, {
      maxWidth: MAX_MASK_WIDTH,
      maxHeight: MAX_MASK_HEIGHT,
      allowMasks: true,
    });
    if (!extRes || !extRes.data) {
      maskAssetCache.set(key, null);
      return null;
    }
    const assetName = `mask-${maskFileSeq++}${extRes.ext}`;
    fs.writeFileSync(path.join(assetDir, assetName), extRes.data);
    writtenAssetFiles++;
    const entry = { asset: assetName, texFormat: extRes.texFormat ?? TEX_FMT_RGBA8888 };
    maskAssetCache.set(key, entry);
    return entry;
  };

  const extractEffectObject = (ef) => {
    const { maskInfo, flowInfo } = resolveEffectMasks(ef.type, ef.passes, extractMaskAsset);
    return buildNormalizedEffect(
      ef.type,
      ef.rawKey,
      ef.efName,
      ef.passes,
      maskInfo,
      flowInfo,
      propDefaults
    );
  };

  const bundleLayers = [];
  const baseEffects = [];
  const effectTypeSet = new Set();
  let totalEffects = 0;

  if (compositeMode === 'full-layers') {
    const isSingleReuseBase =
      candidateLayers.length === 1 &&
      !candidateLayers[0].hasTexs &&
      candidateLayers[0].blending === 'normal';

    if (standaloneEffects.length > 0 && primaryCandidate) {
      primaryCandidate.parsedEffects.push(...standaloneEffects);
    }

    for (let li = 0; li < candidateLayers.length; li++) {
      const c = candidateLayers[li];
      const isBase = c === primaryCandidate || li === 0;
      let assetName = mediaRel;
      let assetSrc = mediaRel;
      let w = bg.width;
      let h = bg.height;
      let layerSpritesheet = null;

      if (!isSingleReuseBase) {
        const key = c.texPath.toLowerCase();
        let texEntry = layerAssetCache.get(key);
        if (!texEntry) {
          const extRes = parseTexAndExtractImage(c.texBuf, {
            maxWidth: isBase ? MAX_STATIC_WIDTH : MAX_LAYER_WIDTH,
            maxHeight: isBase ? MAX_STATIC_HEIGHT : MAX_LAYER_HEIGHT,
          });
          if (!extRes || !extRes.data) continue;
          const fileName = `layer-${layerFileSeq++}${extRes.ext}`;
          fs.writeFileSync(path.join(assetDir, fileName), extRes.data);
          writtenAssetFiles++;
          texEntry = {
            asset: fileName,
            src: `assets/${fileName}`,
            width: extRes.width,
            height: extRes.height,
            spritesheet: extRes.spritesheet || null,
          };
          layerAssetCache.set(key, texEntry);
        }
        assetName = texEntry.asset;
        assetSrc = texEntry.src;
        w = texEntry.width;
        h = texEntry.height;
        layerSpritesheet = texEntry.spritesheet;
      }

      // Prioritize explicit audio-reactive effects so they are never dropped by MAX_BASE_EFFECTS
      const orderedLayerFx = [...c.parsedEffects].sort((a, b) => (b.isAudio ? 1 : 0) - (a.isAudio ? 1 : 0));
      const layerEffects = [];
      const seenFxSig = new Set();
      for (const ef of orderedLayerFx) {
        if (layerEffects.length >= MAX_BASE_EFFECTS) break;
        const normalized = extractEffectObject(ef);
        const sig = `${normalized.type}|${normalized.mask || ''}|${normalized.flowMask || ''}|${normalized.audio.reactive ? 'a' : 'n'}`;
        if (seenFxSig.has(sig)) continue;
        seenFxSig.add(sig);
        layerEffects.push(normalized);
        totalEffects++;
        effectTypeSet.add(normalized.type);
      }

      if (isBase && baseEffects.length === 0) {
        baseEffects.push(...layerEffects);
      }

      const hasAudioFx = layerEffects.some((e) => e.audio?.reactive);
      bundleLayers.push({
        id: `layer-${bundleLayers.length}`,
        name: c.name,
        role: isBase ? 'base' : c.hasTexs ? 'spritesheet-overlay' : 'layer',
        isBase,
        overlay: !isBase,
        asset: assetName,
        src: assetSrc,
        width: w,
        height: h,
        origin: isSingleReuseBase
          ? [Math.round(orthoW * 0.5 * 100) / 100, Math.round(orthoH * 0.5 * 100) / 100]
          : [Math.round(c.world.originDown[0] * 100) / 100, Math.round(c.world.originDown[1] * 100) / 100],
        size: isSingleReuseBase
          ? [orthoW, orthoH]
          : [Math.round(c.size[0] * 100) / 100, Math.round(c.size[1] * 100) / 100],
        scale: isSingleReuseBase
          ? [1, 1]
          : [Math.round(c.world.scale[0] * 10000) / 10000, Math.round(c.world.scale[1] * 10000) / 10000],
        rotation: isSingleReuseBase ? 0 : Math.round(c.world.rotationDown * 10000) / 10000,
        alignment: c.alignment,
        alpha: isSingleReuseBase ? 1 : Math.round(c.alpha * 1000) / 1000,
        color: isSingleReuseBase ? [1, 1, 1] : c.color.map((v) => Math.round(v * 1000) / 1000),
        blending: c.blending,
        blend: c.blending,
        parallaxDepth: c.parallaxDepth,
        spritesheet: layerSpritesheet,
        audio: {
          reactive: hasAudioFx,
          weight: hasAudioFx ? 0.5 : 0,
          band: 'bass',
        },
        effects: layerEffects,
      });
    }
  } else {
    // 'base-plus-fx' mode:
    // 1. Collect full-frame shader effects + standalone fullscreen effects onto v5 exact baseImage
    const seenBaseFxSig = new Set();
    const multiLayerScene = candidateLayers.length > 1;
    const rawBaseCandidates = [];

    for (const c of candidateLayers) {
      if (c.parsedEffects.length === 0) continue;
      if (c === primaryCandidate || (c.blending === 'normal' && isFullFrameForBaseEffects(c, orthoW, orthoH))) {
        for (const ef of c.parsedEffects) {
          rawBaseCandidates.push({ ef, fromPrimary: c === primaryCandidate });
        }
      }
    }
    for (const stEf of standaloneEffects) {
      rawBaseCandidates.push({ ef: stEf, fromPrimary: true });
    }

    // Prioritize explicit audio-reactive effects (e.g. Frieren-Pagoda pulse_, Hero X chromatic, Navia audio pulse)
    rawBaseCandidates.sort((a, b) => (b.ef.isAudio ? 1 : 0) - (a.ef.isAudio ? 1 : 0));

    for (const item of rawBaseCandidates) {
      if (baseEffects.length >= MAX_BASE_EFFECTS) break;
      const normalized = extractEffectObject(item.ef);
      // Never apply an unmasked full-screen scroll or spin from a multi-layer scene onto the composited base
      if (multiLayerScene && (normalized.type === 'scroll' || normalized.type === 'spin') && !normalized.mask) {
        continue;
      }
      const sig = `${normalized.type}|${normalized.mask || ''}|${normalized.flowMask || ''}|${normalized.audio.reactive ? 'a' : 'n'}`;
      if (seenBaseFxSig.has(sig)) continue;
      seenBaseFxSig.add(sig);
      baseEffects.push(normalized);
      totalEffects++;
      effectTypeSet.add(normalized.type);
    }

    const baseHasAudioFx = baseEffects.some((e) => e.audio?.reactive);
    bundleLayers.push({
      id: 'layer-base',
      name: primaryCandidate?.name || 'Base',
      role: 'base',
      isBase: true,
      overlay: false,
      asset: mediaRel,
      src: mediaRel,
      width: bg.width,
      height: bg.height,
      origin: [Math.round(orthoW * 0.5 * 100) / 100, Math.round(orthoH * 0.5 * 100) / 100],
      size: [orthoW, orthoH],
      scale: [1, 1],
      rotation: 0,
      alignment: 'center',
      alpha: 1,
      color: [1, 1, 1],
      blending: 'normal',
      blend: 'normal',
      parallaxDepth: [1, 1],
      spritesheet: null,
      audio: {
        reactive: baseHasAudioFx,
        weight: baseHasAudioFx ? 0.5 : 0,
        band: 'bass',
      },
      effects: baseEffects,
    });

    // 2. Add genuine animated overlay layers (TEXS spritesheets & animated additive/screen FX layers)
    const overlayCandidates = candidateLayers.filter((c) => {
      if (c.puppetPath) return false;
      if (c.hasTexs) return true;
      if ((c.blending === 'additive' || c.blending === 'screen') && c.parsedEffects.length > 0) return true;
      return false;
    });

    for (const c of overlayCandidates.slice(0, MAX_BUNDLE_LAYERS - 1)) {
      const key = c.texPath.toLowerCase();
      let texEntry = layerAssetCache.get(key);
      if (!texEntry) {
        const extRes = parseTexAndExtractImage(c.texBuf, {
          maxWidth: MAX_LAYER_WIDTH,
          maxHeight: MAX_LAYER_HEIGHT,
        });
        if (!extRes || !extRes.data) continue;
        const fileName = `layer-${layerFileSeq++}${extRes.ext}`;
        fs.writeFileSync(path.join(assetDir, fileName), extRes.data);
        writtenAssetFiles++;
        texEntry = {
          asset: fileName,
          src: `assets/${fileName}`,
          width: extRes.width,
          height: extRes.height,
          spritesheet: extRes.spritesheet || null,
        };
        layerAssetCache.set(key, texEntry);
      }

      // Skip TEXS candidate if parseTexAndExtractImage did not yield multi-frame spritesheet and it has no FX
      if (c.hasTexs && !texEntry.spritesheet && c.parsedEffects.length === 0) continue;

      const orderedOvFx = [...c.parsedEffects].sort((a, b) => (b.isAudio ? 1 : 0) - (a.isAudio ? 1 : 0));
      const ovEffects = [];
      const seenOvSig = new Set();
      for (const ef of orderedOvFx) {
        if (ovEffects.length >= 3) break;
        const normalized = extractEffectObject(ef);
        const sig = `${normalized.type}|${normalized.mask || ''}|${normalized.flowMask || ''}|${normalized.audio.reactive ? 'a' : 'n'}`;
        if (seenOvSig.has(sig)) continue;
        seenOvSig.add(sig);
        ovEffects.push(normalized);
        totalEffects++;
        effectTypeSet.add(normalized.type);
      }

      const isSpriteOverlay = Boolean(texEntry.spritesheet);
      const ovAlpha = isSpriteOverlay ? c.alpha : Math.min(c.alpha, 0.55);
      const hasAudioFx = ovEffects.some((e) => e.audio?.reactive);

      bundleLayers.push({
        id: `layer-${bundleLayers.length}`,
        name: c.name,
        role: isSpriteOverlay ? 'spritesheet-overlay' : 'fx-overlay',
        isBase: false,
        overlay: true,
        asset: texEntry.asset,
        src: texEntry.src,
        width: texEntry.width,
        height: texEntry.height,
        origin: [Math.round(c.world.originDown[0] * 100) / 100, Math.round(c.world.originDown[1] * 100) / 100],
        size: [Math.round(c.size[0] * 100) / 100, Math.round(c.size[1] * 100) / 100],
        scale: [Math.round(c.world.scale[0] * 10000) / 10000, Math.round(c.world.scale[1] * 10000) / 10000],
        rotation: Math.round(c.world.rotationDown * 10000) / 10000,
        alignment: c.alignment,
        alpha: Math.round(ovAlpha * 1000) / 1000,
        color: c.color.map((v) => Math.round(v * 1000) / 1000),
        blending: c.blending,
        blend: c.blending,
        parallaxDepth: c.parallaxDepth,
        spritesheet: texEntry.spritesheet || null,
        audio: {
          reactive: hasAudioFx,
          weight: hasAudioFx ? 0.6 : 0,
          band: 'bass',
        },
        effects: ovEffects,
      });
    }
  }

  // 5. Extract selected particle systems & deduplicated particle textures
  const bundleParticles = [];
  for (const cp of selectedParticles) {
    const pJson = readEntryJson(cp.obj.particle, true);
    if (!pJson) continue;
    const pMat = pJson.material ? readEntryJson(pJson.material, true) : null;
    const texRef = Array.isArray(pMat?.passes?.[0]?.textures)
      ? pMat.passes[0].textures.find((t) => typeof t === 'string' && t)
      : null;

    let pAsset = null;
    let pSpritesheet = null;
    if (texRef) {
      const texPath = cleanMaterialTexPath(texRef);
      const key = texPath.toLowerCase();
      if (particleAssetCache.has(key)) {
        const cached = particleAssetCache.get(key);
        pAsset = cached?.asset || null;
        pSpritesheet = cached?.spritesheet || null;
      } else {
        const tBuf = readEntryBuf(texPath, true);
        if (tBuf) {
          const extRes = parseTexAndExtractImage(tBuf, {
            maxWidth: MAX_PARTICLE_TEX_DIM,
            maxHeight: MAX_PARTICLE_TEX_DIM,
            maxAtlasDim: 2048,
            particleGrayAlpha: true,
          });
          if (extRes && extRes.data) {
            const assetName = `particle-${particleFileSeq++}${extRes.ext}`;
            fs.writeFileSync(path.join(assetDir, assetName), extRes.data);
            writtenAssetFiles++;
            const entry = { asset: assetName, spritesheet: extRes.spritesheet || null };
            particleAssetCache.set(key, entry);
            pAsset = entry.asset;
            pSpritesheet = entry.spritesheet;
          } else {
            particleAssetCache.set(key, null);
          }
        } else {
          particleAssetCache.set(key, null);
        }
      }
    }

    bundleParticles.push(
      parseParticleConfig(
        cp.obj,
        pJson,
        pMat,
        cp.world,
        pAsset,
        pSpritesheet,
        texRef,
        bundleParticles.length,
        false
      )
    );
  }

  // Reconcile final audio metadata against actual extracted audioWidgets, audio-reactive effects, and audio particles
  const hasAuthoredWidgets = audioWidgets.length > 0;
  const hasAudioEffects =
    baseEffects.some((e) => e.audio?.reactive) ||
    bundleLayers.some((l) => Array.isArray(l.effects) && l.effects.some((e) => e.audio?.reactive)) ||
    bundleParticles.some((p) => p.audio?.reactive);
  const finalSupportsAudioSync = Boolean(hasAuthoredWidgets || hasAudioEffects || audioMotion.supportsAudioSync);

  let finalStyle = 'none';
  let finalVisualizerType = 'none';
  let finalBarCount = 0;
  let finalPosition = audioMotion.audioMeta.position || 'bottom';
  const finalColors = [];

  if (finalSupportsAudioSync) {
    if (hasAuthoredWidgets) {
      const hasLinearBars = audioWidgets.some(
        (w) => w.kind === 'shader-bars' && (w.shape === 'bars' || w.shape === 'mirrored-bars' || w.shape === 'dots')
      );
      const hasWave = audioWidgets.some((w) => w.kind === 'shader-bars' && w.shape === 'wave');
      const hasRing = audioWidgets.some(
        (w) => w.kind === 'shader-bars' && (w.shape === 'ring' || w.shape === 'radial-bars' || w.shape === 'ring-mirror')
      );
      const scriptedWidget = audioWidgets.find((w) => w.kind === 'scripted-bars');

      if (hasLinearBars) {
        finalStyle = 'bars';
        finalVisualizerType = 'bars';
      } else if (hasWave) {
        finalStyle = 'wave';
        finalVisualizerType = 'bars';
      } else if (hasRing) {
        finalStyle = 'ring';
        finalVisualizerType = 'ring';
        finalPosition = 'center';
      } else if (scriptedWidget) {
        finalStyle = 'scripted-bars';
        finalVisualizerType = 'bars';
      }

      for (const w of audioWidgets) {
        if (w.colorHex && /^#[0-9A-F]{6}$/i.test(w.colorHex)) {
          const r = parseInt(w.colorHex.slice(1, 3), 16);
          const g = parseInt(w.colorHex.slice(3, 5), 16);
          const b = parseInt(w.colorHex.slice(5, 7), 16);
          if (r + g + b >= 28 && !finalColors.includes(w.colorHex)) {
            finalColors.push(w.colorHex);
          }
        }
        if (w.kind === 'scripted-bars' && Array.isArray(w.bars)) {
          finalBarCount = Math.max(finalBarCount, w.bars.length);
        } else if (Number.isFinite(Number(w.barCount)) && Number(w.barCount) > 0) {
          finalBarCount = Math.max(finalBarCount, Math.round(Number(w.barCount)));
        }
      }
    } else {
      finalStyle = 'effects-only';
      finalVisualizerType = 'pulse';
      finalBarCount = 0;
      finalPosition = 'edges';
    }

    for (const c of audioMotion.audioMeta.colors || []) {
      if (c && !finalColors.includes(c)) finalColors.push(c);
    }
  }

  const finalAudioMeta = {
    supported: finalSupportsAudioSync,
    style: finalStyle,
    visualizerType: finalVisualizerType,
    widgetCount: audioWidgets.length,
    colors: finalColors,
    barCount: finalBarCount,
    position: finalPosition,
  };

  const hasOverlaySpritesheet = bundleLayers.some((l) => Boolean(l.spritesheet));
  const hasOverlayFx = bundleLayers.some((l) => l.role === 'fx-overlay');
  const hasAnimation =
    totalEffects > 0 ||
    bundleParticles.length > 0 ||
    audioWidgets.length > 0 ||
    hasOverlaySpritesheet ||
    hasOverlayFx ||
    camera.parallax ||
    camera.shake ||
    finalSupportsAudioSync;

  if (!hasAnimation) {
    fs.rmSync(assetDir, { recursive: true, force: true });
    return {
      kind: 'scene-image',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      hasMotion: false,
      supportsAudioSync: false,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
      audioMeta: finalAudioMeta,
    };
  }

  if (writtenAssetFiles === 0) {
    fs.rmSync(assetDir, { recursive: true, force: true });
  }

  const stats = {
    layerCount: bundleLayers.length,
    effectCount: totalEffects,
    particleCount: bundleParticles.length,
    audioWidgetCount: audioWidgets.length,
    effectTypes: [...effectTypeSet].sort(),
    hasPuppets,
    hasTexsOverlay: hasOverlaySpritesheet,
  };

  const bundle = {
    version: SCENE_BUNDLE_VERSION,
    compositeMode,
    baseImage: mediaRel,
    assetBase: 'assets/',
    ortho: { width: orthoW, height: orthoH },
    clearColor: [clearRgb[0], clearRgb[1], clearRgb[2], 1],
    camera,
    audioReactive: {
      supported: finalSupportsAudioSync,
      style: finalStyle,
      visualizerType: finalVisualizerType,
      hasAuthoredWidgets,
      hasAudioEffects,
      widgetCount: audioWidgets.length,
      colors: finalColors,
      barColors: finalColors,
      barCount: finalBarCount,
      position: finalPosition,
      intensity: finalSupportsAudioSync ? 1.0 : 0.0,
      supportsMediaIntegration: audioMotion.supportsMediaIntegration,
    },
    audioWidgets,
    baseEffects,
    layers: bundleLayers,
    particles: bundleParticles,
    stats,
  };

  const bundlePath = path.join(destDir, 'scene-bundle.json');
  fs.writeFileSync(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');

  const sceneStats = {
    ...stats,
    compositeMode,
  };

  return {
    kind: 'scene-live',
    ext: bg.ext,
    mediaRel,
    manifestRel: 'scene-bundle.json',
    filePath,
    bundlePath,
    ...(writtenAssetFiles > 0 ? { assetDir } : {}),
    sizeBytes: bg.data.length,
    width: bg.width,
    height: bg.height,
    hasMotion: true,
    supportsAudioSync: finalSupportsAudioSync,
    supportsMediaIntegration: audioMotion.supportsMediaIntegration,
    audioMeta: finalAudioMeta,
    sceneStats,
    bundle,
  };
}
