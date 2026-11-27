import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { discoverSteamRoots } from './discovery.mjs';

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

const UTILITY_TEX_RE =
  /(?:mask|depth|normal|bump|lightshaft|particle|smoke|cloud|fog|noise|lut|glow|flare|lens|bloom|water|ripple|rain|snow|spark|dust|shadow|alpha|vignette|cursor|font)/i;

const UI_WIDGET_LAYER_RE =
  /(?:^|[\s._/-])(?:clock(?:\s*layer|\s*12|\s*24|\d*)?|date|number\.am(?:\.pm)?|am\.pm|audio[\s_-]*bar|visualizer|spotify|song[\s_-]*title|artist[\s_-]*title|album[\s_-]*(?:art|border|shadow)|albuim[\s_-]*art|vinyl[\s_-]*(?:disc|cover|shadow)|playbutton|toggle|bar\s*\d+|d\s+a\s+y)(?:$|[\s._/-])/i;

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

function decodeMipToRgba(format, texBuf, mip, particleGrayAlpha = false) {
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

  if (mip.width * mip.height > MAX_DECODE_PIXELS) return null;

  if (format === TEX_FMT_RGBA8888) {
    if (raw.length < mip.width * mip.height * 4) return null;
    return raw;
  }
  if (format === TEX_FMT_DXT5) {
    const minBytes = Math.ceil(mip.width / 4) * Math.ceil(mip.height / 4) * 16;
    if (raw.length < minBytes) return null;
    return decodeDxt5(raw, mip.width, mip.height);
  }
  if (format === TEX_FMT_DXT3) {
    const minBytes = Math.ceil(mip.width / 4) * Math.ceil(mip.height / 4) * 16;
    if (raw.length < minBytes) return null;
    return decodeDxt3(raw, mip.width, mip.height);
  }
  if (format === TEX_FMT_DXT1) {
    const minBytes = Math.ceil(mip.width / 4) * Math.ceil(mip.height / 4) * 8;
    if (raw.length < minBytes) return null;
    return decodeDxt1(raw, mip.width, mip.height);
  }
  if (format === TEX_FMT_RG88) {
    const px = mip.width * mip.height;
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
    return decodeRg88(raw, mip.width, mip.height);
  }
  if (format === TEX_FMT_R8) {
    const px = mip.width * mip.height;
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
    return decodeR8(raw, mip.width, mip.height);
  }

  return null;
}

function finalizeSpritesheetFrames(rawFrames, atlasW, atlasH) {
  const valid = [];
  for (const f of rawFrames) {
    const x = Math.max(0, Math.min(atlasW - 1, f.x));
    const y = Math.max(0, Math.min(atlasH - 1, f.y));
    const width = Math.max(1, Math.min(atlasW - x, f.width));
    const height = Math.max(1, Math.min(atlasH - y, f.height));
    if (width > 0 && height > 0) {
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

/**
 * Extracts the primary background artwork (static image, animated spritesheet, or full-screen embedded MP4 video)
 * from a Wallpaper Engine scene folder's `scene.pkg` or `gifscene.pkg`.
 */
export function extractSceneBackground(folderDir) {
  const found = findScenePkgPath(folderDir);
  if (!found) return null;
  const stat = fs.statSync(found.pkgPath);
  if (!stat.isFile() || stat.size < 32 || stat.size > MAX_PKG_BYTES) return null;

  const pkgBuf = fs.readFileSync(found.pkgPath);
  const { dataStart, entries } = parsePkgEntries(pkgBuf);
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
    const parts = val.trim().split(/\s+/).map(Number);
    return fallback.map((fb, i) => (Number.isFinite(parts[i]) ? parts[i] : fb));
  }
  return [...fallback];
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function evalSimplePropCondition(condExpr, propDefaults) {
  if (!condExpr || typeof condExpr !== 'string') return true;
  const trimmed = condExpr.trim();
  if (!trimmed) return true;
  // Support common expressions like "language.value == 1" or "foo.value != 0" or "foo.value"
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
    if (typeof raw.user === 'string' && propDefaults.has(raw.user)) {
      const v = propDefaults.get(raw.user).value;
      if (v !== undefined && v !== null) return v;
    }
    if ('value' in raw) return raw.value;
  }
  return raw;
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
  if (k === 'waterwaves') return 'waterwaves';
  if (k === 'waterflow') return 'waterflow';
  if (k === 'shake' || k === 'swing') return 'shake';
  if (k === 'foliagesway') return 'foliagesway';
  if (k === 'scroll') return 'scroll';
  if (k === 'pulse' || k === 'pulse_' || k === 'glitter' || k === 'shimmer' || k === 'fire') return 'pulse';
  if (k === 'godrays' || k === 'lightshafts' || k === 'shine') return 'godrays';
  if (k === 'spin' || k === 'twirl') return 'spin';
  if (k === 'depthparallax') return 'depthparallax';
  if (k === 'filmgrain' || k === 'vhs') return 'filmgrain';
  return null;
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

function findMaskTextureRef(passes) {
  const candidates = [];
  for (const pass of passes) {
    if (!Array.isArray(pass?.textures)) continue;
    for (let i = 1; i < pass.textures.length; i++) {
      const tx = pass.textures[i];
      if (!tx || typeof tx !== 'string') continue;
      const lower = tx.toLowerCase();
      if (lower.includes('util/noise') || lower.includes('waterripplenormal') || lower.includes('waterflowphase')) continue;
      candidates.push(tx);
    }
  }
  if (candidates.length === 0) return null;
  const preferred = candidates.find((c) => /mask|depth/i.test(c));
  return preferred || candidates[0];
}

function buildNormalizedEffect(type, rawKey, passes, maskAsset, maskTexFormat, propDefaults) {
  const merged = {};
  for (const pass of passes) {
    const vals = pass?.constantshadervalues;
    if (!vals || typeof vals !== 'object') continue;
    for (const [k, rawV] of Object.entries(vals)) {
      const v = resolvePropScalar(rawV, propDefaults, rawV);
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
        merged[k.toLowerCase()] = v;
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
    strength = clamp(pick(['ui_editor_properties_pulse_amount', 'amount', 'strength'], 0.6), 0.05, 3.0);
    scale = clamp(pick(['ui_editor_properties_noise_amount', 'scale'], 1.0), 0.1, 8.0);
    if (merged.tinthigh || merged.ui_editor_properties_tint_high) {
      params.tintHigh = parseVec(merged.tinthigh ?? merged.ui_editor_properties_tint_high, 3, [1, 1, 1]);
    }
    if (merged.tintlow || merged.ui_editor_properties_tint_low) {
      params.tintLow = parseVec(merged.tintlow ?? merged.ui_editor_properties_tint_low, 3, [0.7, 0.7, 0.7]);
    }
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

  let mask = maskAsset || null;
  let flowMask = null;
  if (maskAsset) {
    if (type === 'waterflow') {
      flowMask = maskAsset;
      mask = null;
    } else if (type === 'shake' && maskTexFormat === TEX_FMT_RG88) {
      flowMask = maskAsset;
      mask = null;
    }
  }

  return {
    type,
    speed: Math.round(speed * 10000) / 10000,
    strength: Math.round(strength * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    direction: Math.round(direction * 10000) / 10000,
    mask,
    flowMask,
    params,
  };
}

function parseParticleConfig(pObj, pJson, pMat, world, assetName, spritesheet, texRef, idx) {
  const override = pObj?.instanceoverride && typeof pObj.instanceoverride === 'object' ? pObj.instanceoverride : {};
  const ovAlpha = parseNum(override.alpha, 1.0);
  const ovSize = parseNum(override.size, 1.0);
  const ovRate = parseNum(override.rate, 1.0);
  const ovCount = parseNum(override.count, 1.0);
  const ovSpeed = parseNum(override.speed, 1.0);
  const ovLife = parseNum(override.lifetime, 1.0);
  const hasColorn = override.colorn !== undefined && override.colorn !== null;
  const ovColor = hasColorn ? parseVec(override.colorn, 3, [1, 1, 1]) : null;

  const em = Array.isArray(pJson?.emitter) && pJson.emitter[0] ? pJson.emitter[0] : {};
  const emType = String(em.name || 'sphererandom').toLowerCase() === 'boxrandom' ? 'boxrandom' : 'sphererandom';
  const emOrigin = parseVec(em.origin, 3, [0, 0, 0]);
  const emDirs = parseVec(em.directions, 3, [1, 1, 0]);

  let minBox = [-200, -200];
  let maxBox = [200, 200];
  let radiusMin = 0;
  let radiusMax = 300;
  if (emType === 'boxrandom') {
    const dMax = parseVec(em.distancemax, 3, [400, 300, 0]);
    const ox = emOrigin[0];
    const oy = -emOrigin[1]; // Y-UP -> Y-DOWN
    minBox = [ox - Math.abs(dMax[0]), oy - Math.abs(dMax[1])];
    maxBox = [ox + Math.abs(dMax[0]), oy + Math.abs(dMax[1])];
  } else {
    const dMin = parseVec(em.distancemin, 3, [0, 0, 0]);
    const dMax = parseVec(em.distancemax, 3, [300, 300, 0]);
    radiusMin = Math.max(0, dMin[0]);
    radiusMax = Math.max(radiusMin + 1, Math.max(Math.abs(dMax[0]), Math.abs(dMax[1])));
  }

  const rawMaxCount = Math.max(1, parseNum(pJson?.maxcount, 40));
  const maxCount = clamp(Math.round(rawMaxCount * ovCount), 4, 220);
  const rawRate = parseNum(em.rate, Math.max(1, maxCount / 6));
  const rate = Math.max(0, Math.round(rawRate * ovRate * 100) / 100);
  const instantaneous = clamp(Math.round(parseNum(em.instantaneous, 0) * ovCount), 0, maxCount);

  let lifetime = [3.0, 6.0];
  let size = [12, 28];
  let alpha = [0.5, 0.9];
  let colorMin = [1, 1, 1];
  let colorMax = [1, 1, 1];
  let velMinUp = [-15, -15];
  let velMaxUp = [15, 15];
  let hasExplicitVel = false;
  let rotation = [0, 6.2832];
  let angularVelocity = [0, 0];

  for (const ini of Array.isArray(pJson?.initializer) ? pJson.initializer : []) {
    const name = String(ini?.name || '').toLowerCase();
    if (name === 'lifetimerandom') {
      const lo = Math.max(0.2, parseNum(ini.min, 3.0) * ovLife);
      const hi = Math.max(lo, parseNum(ini.max, lo + 2.0) * ovLife);
      lifetime = [lo, hi];
    } else if (name === 'sizerandom') {
      const lo = Math.max(2, parseNum(ini.min, 12) * ovSize);
      const hi = Math.max(lo, parseNum(ini.max, lo) * ovSize);
      size = [lo, hi];
    } else if (name === 'alpharandom') {
      const lo = clamp(parseNum(ini.min, 0.5) * ovAlpha, 0.02, 1.0);
      const hi = clamp(parseNum(ini.max, Math.max(lo, 0.9)) * ovAlpha, lo, 1.0);
      alpha = [lo, hi];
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
    } else if (name === 'turbulentvelocityrandom' && !hasExplicitVel) {
      const sMin = parseNum(ini.speedmin, 20) * ovSpeed;
      const sMax = parseNum(ini.speedmax, 60) * ovSpeed;
      const avg = (sMin + sMax) * 0.5;
      velMinUp = [-avg, -avg];
      velMaxUp = [avg, avg];
    } else if (name === 'rotationrandom') {
      const lo = parseVec(ini.min, 3, [0, 0, 0])[2];
      const hi = parseVec(ini.max, 3, [0, 0, 6.2832])[2];
      rotation = [lo, hi];
    } else if (name === 'angularvelocityrandom') {
      const lo = parseVec(ini.min, 3, [0, 0, -0.5])[2];
      const hi = parseVec(ini.max, 3, [0, 0, 0.5])[2];
      angularVelocity = [lo, hi];
    }
  }

  if (ovAlpha !== 1.0 && !Array.isArray(pJson?.initializer)?.some?.((i) => String(i?.name).toLowerCase() === 'alpharandom')) {
    alpha = [clamp(alpha[0] * ovAlpha, 0.02, 1.0), clamp(alpha[1] * ovAlpha, 0.02, 1.0)];
  }
  if (ovColor) {
    colorMin = colorMin.map((c, i) => clamp(c * ovColor[i], 0, 1));
    colorMax = colorMax.map((c, i) => clamp(c * ovColor[i], 0, 1));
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

  for (const op of Array.isArray(pJson?.operator) ? pJson.operator : []) {
    const name = String(op?.name || '').toLowerCase();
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

  return {
    id: `p-${idx}`,
    name: pObj.name || path.basename(String(pObj.particle || `particle-${idx}`), '.json'),
    asset: assetName || null,
    procedural: inferProceduralParticle(texRef, pObj.name, pObj.particle),
    blending: blending === 'additive' ? 'additive' : 'normal',
    origin: [Math.round(world.originDown[0] * 100) / 100, Math.round(world.originDown[1] * 100) / 100],
    scale: [Math.round(world.scale[0] * 1000) / 1000, Math.round(world.scale[1] * 1000) / 1000],
    maxCount,
    rate,
    instantaneous,
    emitter: {
      type: emType,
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
    alpha,
    colorMin,
    colorMax,
    velocityMin: [vx0, vy0],
    velocityMax: [vx1, vy1],
    gravity,
    drag,
    turbulence,
    oscillateAlpha,
    oscillatePos,
    alphaFade,
    sizeChange,
    rotation,
    angularVelocity,
    spritesheet: spritesheet || null,
  };
}

/**
 * Extracts exact native Wallpaper Engine media (`video` for embedded MP4 `.tex`, `scene-spritesheet`
 * for `TEXS` / `gifscene.pkg`, or crisp `<= 2560x1440` `scene-image`).
 * Pass `{ allowExperimentalBundle: true }` only to opt into legacy synthetic `scene-bundle.json` output.
 */
export function extractSceneBundle(pkgDir, destDir, options = {}) {
  if (!pkgDir || !destDir) return null;
  if (!options.allowExperimentalBundle) {
    const bg = extractSceneBackground(pkgDir);
    if (!bg || !bg.data) return null;
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = bg.isVideo ? 'media.mp4' : `scene-bg${bg.ext}`;
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    return {
      kind: bg.isVideo ? 'video' : bg.spritesheet ? 'scene-spritesheet' : 'scene-image',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      ...(bg.spritesheet ? { spritesheet: bg.spritesheet } : {}),
    };
  }
  const found = findScenePkgPath(pkgDir);
  const looseScenePath = path.join(pkgDir, 'scene.json');

  // 1. gifscene.pkg -> always extract directly as scene-spritesheet
  if (found && found.isGifScene) {
    const bg = extractSceneBackground(pkgDir);
    if (!bg || !bg.data) return null;
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = `scene-bg${bg.ext}`;
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    return {
      kind: bg.spritesheet ? 'scene-spritesheet' : 'scene-image',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      ...(bg.spritesheet ? { spritesheet: bg.spritesheet } : {}),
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

  // 2. Check if this scene is primarily a full-screen embedded MP4 video .tex (flags & 32)
  if (parsedPkg && pkgBuf) {
    const allTex = parsedPkg.entries.filter((e) => /\.tex$/i.test(e.name) && !UTILITY_TEX_RE.test(e.name));
    const largestTex = allTex.slice().sort((a, b) => b.eLen - a.eLen).slice(0, 2);
    for (const entry of largestTex) {
      const tBuf = pkgBuf.subarray(parsedPkg.dataStart + entry.eOff, parsedPkg.dataStart + entry.eOff + entry.eLen);
      const vid = parseTexAndExtractImage(tBuf, { allowVideoMp4: true });
      if (vid && vid.isVideo && vid.data.length >= 512 * 1024 && vid.width >= 640 && vid.height >= 360) {
        fs.mkdirSync(destDir, { recursive: true });
        const mediaRel = 'media.mp4';
        const filePath = path.join(destDir, mediaRel);
        fs.writeFileSync(filePath, vid.data);
        return {
          kind: 'video',
          ext: '.mp4',
          mediaRel,
          filePath,
          sizeBytes: vid.data.length,
          width: vid.width,
          height: vid.height,
        };
      }
    }
  }

  // 3. Parse scene.json & project.json defaults
  const sceneJson = readEntryJson('scene.json', false);
  const propDefaults = new Map();
  try {
    const projPath = path.join(pkgDir, 'project.json');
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

  const objects = Array.isArray(sceneJson?.objects) ? sceneJson.objects : [];
  if (!sceneJson || objects.length === 0) {
    // Fallback to single-texture extraction (scene-spritesheet or scene-image)
    const bg = extractSceneBackground(pkgDir);
    if (!bg || !bg.data) return null;
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = `scene-bg${bg.ext}`;
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    return {
      kind: bg.spritesheet ? 'scene-spritesheet' : 'scene-image',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      ...(bg.spritesheet ? { spritesheet: bg.spritesheet } : {}),
    };
  }

  const general = sceneJson.general || {};
  const orthoW = Math.max(64, Math.round(parseNum(general?.orthogonalprojection?.width, 1920)));
  const orthoH = Math.max(64, Math.round(parseNum(general?.orthogonalprojection?.height, 1080)));
  const clearRgb = parseVec(general.clearcolor, 3, [0, 0, 0]);
  const camera = {
    parallax: Boolean(resolvePropScalar(general.cameraparallax, propDefaults, false)),
    parallaxAmount: clamp(parseNum(general.cameraparallaxamount, 0.5), 0, 2.0),
    shake: Boolean(resolvePropScalar(general.camerashake, propDefaults, false)),
    shakeAmplitude: clamp(parseNum(general.camerashakeamplitude, 0.5), 0, 2.0),
    shakeSpeed: clamp(parseNum(general.camerashakespeed, 1.0), 0.05, 5.0),
  };

  // Resolve parent transform chains & inherited visibility
  const objectsById = new Map();
  for (const obj of objects) {
    if (obj && typeof obj === 'object' && obj.id !== undefined) {
      objectsById.set(obj.id, obj);
    }
  }

  const resolvedCache = new Map();
  const resolveObjectWorld = (obj, idx) => {
    const cacheKey = obj.id !== undefined ? obj.id : `__idx_${idx}`;
    if (resolvedCache.has(cacheKey)) return resolvedCache.get(cacheKey);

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
    let wx = 0;
    let wy = 0;
    let sx = 1;
    let sy = 1;
    let rotZ = 0;

    for (const node of chain) {
      if (!evalVisible(node.visible, propDefaults)) {
        visible = false;
        break;
      }
      const locOrigin = parseVec(node.origin, 3, [0, 0, 0]);
      const locScale = parseVec(node.scale, 3, [1, 1, 1]);
      const locAngles = parseVec(node.angles, 3, [0, 0, 0]);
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
      originDown: [wx, orthoH - wy],
      scale: [sx, sy],
      rotationDown: -rotZ,
    };
    resolvedCache.set(cacheKey, res);
    return res;
  };

  // 4. Collect candidate visible image layers, standalone lightshaft/godray effects, and particle objects
  const candidateLayers = [];
  const standaloneEffects = [];
  const candidateParticles = [];

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object') continue;
    const world = resolveObjectWorld(obj, i);
    if (!world.visible) continue;

    if (obj.text || obj.sound) continue;

    const objName = String(obj.name || '');
    const visScript = typeof obj.visible === 'object' && typeof obj.visible?.script === 'string' ? obj.visible.script : '';
    const isClockScript = /new\s+Date\s*\(/i.test(visScript);

    // Check effects on this object
    const objEffectsRaw = Array.isArray(obj.effects) ? obj.effects.filter((ef) => ef && evalVisible(ef.visible, propDefaults)) : [];
    const hasAudioBars = objEffectsRaw.some((ef) => normEffectKey(ef.file || ef.name).includes('audio_bar'));
    if (hasAudioBars || isClockScript) continue;

    if (obj.particle) {
      if (/mouse\s*trail/i.test(objName)) continue;
      candidateParticles.push({ obj, world, orderIdx: i });
      continue;
    }

    if (obj.image) {
      const imagePath = String(obj.image);
      if (/composelayer\.json/i.test(imagePath)) continue;
      if (UI_WIDGET_LAYER_RE.test(objName) || UI_WIDGET_LAYER_RE.test(imagePath)) continue;

      const modelJson = readEntryJson(imagePath, true);
      if (!modelJson || !modelJson.material) continue;
      const matJson = readEntryJson(modelJson.material, true);
      const matPass = matJson?.passes?.[0];
      const texRef = Array.isArray(matPass?.textures) ? matPass.textures.find((t) => typeof t === 'string' && t) : null;
      if (!texRef) continue;

      const texPath = cleanMaterialTexPath(texRef);
      const texBuf = readEntryBuf(texPath, false);
      if (!texBuf) continue;

      // Peek TEXI header quickly
      const texiOff = texBuf.indexOf('TEXI');
      if (texiOff < 8 || texiOff + 33 > texBuf.length) continue;
      const flags = texBuf.readInt32LE(texiOff + 13);
      if ((flags & 32) !== 0) continue; // Skip secondary video overlay textures
      const rawImgW = texBuf.readInt32LE(texiOff + 25) || texBuf.readInt32LE(texiOff + 17) || orthoW;
      const rawImgH = texBuf.readInt32LE(texiOff + 29) || texBuf.readInt32LE(texiOff + 21) || orthoH;

      const parsedEffects = [];
      for (const ef of objEffectsRaw) {
        const rawKey = normEffectKey(ef.file || ef.name);
        const type = mapCanonicalEffectType(rawKey);
        if (!type) continue;
        parsedEffects.push({ type, rawKey, passes: Array.isArray(ef.passes) ? ef.passes : [] });
      }

      const sizeVec = obj.size ? parseVec(obj.size, 2, [rawImgW, rawImgH]) : [rawImgW, rawImgH];
      const effW = Math.abs(sizeVec[0] * world.scale[0]);
      const effH = Math.abs(sizeVec[1] * world.scale[1]);
      const area = effW * effH;
      const alpha = clamp(parseNum(resolvePropScalar(obj.alpha, propDefaults, 1.0), 1.0), 0, 1);
      if (alpha <= 0.01) continue;
      const color = parseVec(resolvePropScalar(obj.color, propDefaults, [1, 1, 1]), 3, [1, 1, 1]).map((c) => clamp(c, 0, 2));
      const blending = mapBlending(matPass?.blending);
      const hasTexs = Boolean(parseTexsBlock(texBuf, Math.max(0, texBuf.length - 65536)));

      candidateLayers.push({
        orderIdx: i,
        name: objName || path.basename(texPath, '.tex'),
        texPath,
        texBuf,
        world,
        size: sizeVec,
        area,
        alpha,
        color,
        blending,
        hasTexs,
        parsedEffects,
      });
    } else if (objEffectsRaw.length > 0) {
      // Standalone effect object (e.g., Lonely Cat "Light shafts - linear")
      for (const ef of objEffectsRaw) {
        const rawKey = normEffectKey(ef.file || ef.name);
        const type = mapCanonicalEffectType(rawKey);
        if (type === 'godrays' || type === 'filmgrain') {
          standaloneEffects.push({ type, rawKey, passes: Array.isArray(ef.passes) ? ef.passes : [] });
        }
      }
    }
  }

  // If 0 layers resolved from scene.json, fall back cleanly to extractSceneBackground
  if (candidateLayers.length === 0) {
    const bg = extractSceneBackground(pkgDir);
    if (!bg || !bg.data) return null;
    fs.mkdirSync(destDir, { recursive: true });
    const mediaRel = `scene-bg${bg.ext}`;
    const filePath = path.join(destDir, mediaRel);
    fs.writeFileSync(filePath, bg.data);
    return {
      kind: bg.spritesheet ? 'scene-spritesheet' : 'scene-image',
      ext: bg.ext,
      mediaRel,
      filePath,
      sizeBytes: bg.data.length,
      width: bg.width,
      height: bg.height,
      ...(bg.spritesheet ? { spritesheet: bg.spritesheet } : {}),
    };
  }

  // Identify primary backdrop layer (largest area, preferring non-additive normal background)
  const orthoArea = Math.max(1, orthoW * orthoH);
  let primaryCandidate = candidateLayers[0];
  let bestBackdropScore = -1;
  for (const c of candidateLayers) {
    const score = c.area * (c.blending === 'normal' ? 1.5 : 0.7) * (c.alpha >= 0.8 ? 1.2 : 0.6);
    if (score > bestBackdropScore) {
      bestBackdropScore = score;
      primaryCandidate = c;
    }
  }

  // Attach any standalone godrays/filmgrain effects onto the primary backdrop layer
  if (standaloneEffects.length > 0) {
    primaryCandidate.parsedEffects.push(...standaloneEffects);
  }

  // Check if this is purely a single-layer TEXS spritesheet with NO shader effects, NO particles, NO camera motion (e.g. Dark Souls Bonfire!)
  const totalCandidateEffects = candidateLayers.reduce((acc, c) => acc + c.parsedEffects.length, 0);
  if (
    candidateLayers.length === 1 &&
    primaryCandidate.hasTexs &&
    totalCandidateEffects === 0 &&
    candidateParticles.length === 0 &&
    !camera.parallax &&
    !camera.shake
  ) {
    const extracted = parseTexAndExtractImage(primaryCandidate.texBuf);
    if (extracted && extracted.data && extracted.spritesheet) {
      fs.mkdirSync(destDir, { recursive: true });
      const mediaRel = `scene-bg${extracted.ext}`;
      const filePath = path.join(destDir, mediaRel);
      fs.writeFileSync(filePath, extracted.data);
      return {
        kind: 'scene-spritesheet',
        ext: extracted.ext,
        mediaRel,
        filePath,
        sizeBytes: extracted.data.length,
        width: extracted.width,
        height: extracted.height,
        spritesheet: extracted.spritesheet,
      };
    }
  }

  // Select up to MAX_BUNDLE_LAYERS layers (always keeping earliest full-screen backdrop + primary layer, preserving paint order)
  const earliestBackdrop =
    candidateLayers.find((c) => c.area >= orthoArea * 0.7 && c.blending === 'normal' && c.alpha >= 0.8) ||
    primaryCandidate;
  let selectedLayers = candidateLayers;
  if (candidateLayers.length > MAX_BUNDLE_LAYERS) {
    const mustKeep = new Set([earliestBackdrop, primaryCandidate]);
    const remainingSlots = MAX_BUNDLE_LAYERS - mustKeep.size;
    const ranked = candidateLayers
      .filter((c) => !mustKeep.has(c))
      .slice()
      .sort((a, b) => {
        const sa = (a.parsedEffects.length > 0 ? 3 : 0) + (a.hasTexs ? 2 : 0) + Math.min(4, a.area / orthoArea);
        const sb = (b.parsedEffects.length > 0 ? 3 : 0) + (b.hasTexs ? 2 : 0) + Math.min(4, b.area / orthoArea);
        return sb - sa;
      })
      .slice(0, remainingSlots);
    selectedLayers = [...mustKeep, ...ranked].sort((a, b) => a.orderIdx - b.orderIdx);
  }

  // Diversify & cap particle objects to MAX_BUNDLE_PARTICLES using round-robin across distinct particle templates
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

  // Prepare assetDir & dedup caches
  fs.mkdirSync(destDir, { recursive: true });
  const assetDir = path.join(destDir, 'assets');
  fs.rmSync(assetDir, { recursive: true, force: true });
  fs.mkdirSync(assetDir, { recursive: true });

  const layerAssetCache = new Map(); // texPathLower -> { asset, width, height, spritesheet, ext, data }
  const maskAssetCache = new Map();  // texPathLower -> { asset, texFormat }
  const particleAssetCache = new Map(); // texPathLower -> { asset, spritesheet }
  let layerFileSeq = 0;
  let maskFileSeq = 0;
  let particleFileSeq = 0;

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
    const entry = { asset: assetName, texFormat: extRes.texFormat ?? TEX_FMT_RGBA8888 };
    maskAssetCache.set(key, entry);
    return entry;
  };

  // Extract selected layers & their effect masks
  const bundleLayers = [];
  let primaryBgExtracted = null;
  let totalEffects = 0;
  const effectTypeSet = new Set();

  for (let li = 0; li < selectedLayers.length; li++) {
    const c = selectedLayers[li];
    const isPrimary = c === primaryCandidate;
    const key = c.texPath.toLowerCase();
    let texEntry = layerAssetCache.get(key);

    if (!texEntry) {
      const extRes = parseTexAndExtractImage(c.texBuf, {
        maxWidth: isPrimary ? MAX_STATIC_WIDTH : MAX_LAYER_WIDTH,
        maxHeight: isPrimary ? MAX_STATIC_HEIGHT : MAX_LAYER_HEIGHT,
      });
      if (!extRes || !extRes.data) continue;
      const assetName = `layer-${layerFileSeq++}${extRes.ext}`;
      fs.writeFileSync(path.join(assetDir, assetName), extRes.data);
      texEntry = {
        asset: assetName,
        width: extRes.width,
        height: extRes.height,
        ext: extRes.ext,
        data: extRes.data,
        spritesheet: extRes.spritesheet || null,
      };
      layerAssetCache.set(key, texEntry);
    }

    if (isPrimary) {
      primaryBgExtracted = texEntry;
    }

    const layerEffects = [];
    for (const ef of c.parsedEffects) {
      const maskRef = findMaskTextureRef(ef.passes);
      const maskInfo = maskRef ? extractMaskAsset(maskRef) : null;
      const normalized = buildNormalizedEffect(
        ef.type,
        ef.rawKey,
        ef.passes,
        maskInfo?.asset || null,
        maskInfo?.texFormat ?? null,
        propDefaults
      );
      layerEffects.push(normalized);
      totalEffects++;
      effectTypeSet.add(normalized.type);
    }

    bundleLayers.push({
      id: `layer-${bundleLayers.length}`,
      name: c.name,
      asset: texEntry.asset,
      width: texEntry.width,
      height: texEntry.height,
      origin: [Math.round(c.world.originDown[0] * 100) / 100, Math.round(c.world.originDown[1] * 100) / 100],
      size: [Math.round(c.size[0] * 100) / 100, Math.round(c.size[1] * 100) / 100],
      scale: [Math.round(c.world.scale[0] * 10000) / 10000, Math.round(c.world.scale[1] * 10000) / 10000],
      rotation: Math.round(c.world.rotationDown * 10000) / 10000,
      alpha: Math.round(c.alpha * 1000) / 1000,
      color: c.color.map((v) => Math.round(v * 1000) / 1000),
      blending: c.blending,
      spritesheet: texEntry.spritesheet || null,
      effects: layerEffects,
    });
  }

  // Extract selected particle systems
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
      parseParticleConfig(cp.obj, pJson, pMat, cp.world, pAsset, pSpritesheet, texRef, bundleParticles.length)
    );
  }

  const fallbackBg = primaryBgExtracted || (bundleLayers[0] ? layerAssetCache.get(selectedLayers[0]?.texPath?.toLowerCase()) : null);
  if (!fallbackBg || !fallbackBg.data) {
    fs.rmSync(assetDir, { recursive: true, force: true });
    return null;
  }

  const mediaRel = `scene-bg${fallbackBg.ext}`;
  const filePath = path.join(destDir, mediaRel);
  fs.writeFileSync(filePath, fallbackBg.data);

  const hasOverlaySpritesheet = bundleLayers.some((l) => Boolean(l.spritesheet));
  const hasAnimation =
    totalEffects > 0 ||
    bundleParticles.length > 0 ||
    hasOverlaySpritesheet ||
    camera.parallax ||
    camera.shake;

  if (!hasAnimation) {
    // Pure static scene with 0 effects/particles/camera motion -> keep as lightweight scene-image
    fs.rmSync(assetDir, { recursive: true, force: true });
    return {
      kind: 'scene-image',
      ext: fallbackBg.ext,
      mediaRel,
      filePath,
      sizeBytes: fallbackBg.data.length,
      width: fallbackBg.width,
      height: fallbackBg.height,
    };
  }

  const bundle = {
    version: 1,
    ortho: { width: orthoW, height: orthoH },
    clearColor: [clearRgb[0], clearRgb[1], clearRgb[2], 1],
    camera,
    layers: bundleLayers,
    particles: bundleParticles,
  };

  const bundlePath = path.join(destDir, 'scene-bundle.json');
  fs.writeFileSync(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');

  const sceneStats = {
    layerCount: bundleLayers.length,
    effectCount: totalEffects,
    particleCount: bundleParticles.length,
    effectTypes: [...effectTypeSet].sort(),
  };

  return {
    kind: 'scene-bundle',
    ext: fallbackBg.ext,
    mediaRel,
    filePath,
    bundlePath,
    assetDir,
    sizeBytes: fallbackBg.data.length,
    width: fallbackBg.width,
    height: fallbackBg.height,
    sceneStats,
    bundle,
  };
}
