import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const ICON_SIZES = Object.freeze([16, 32, 48, 256]);
export const ICON_DESIGN_VERSION = 'v1-prismatic-a';

// Standard IEEE 802.3 CRC-32 lookup table for PNG chunks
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
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encodes an RGBA pixel buffer (width * height * 4 bytes) into a valid PNG buffer.
 */
export function encodePngRgba(width, height, rgba) {
  const w = Math.trunc(Number(width));
  const h = Math.trunc(Number(height));
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new Error('Invalid PNG dimensions');
  }
  const expected = w * h * 4;
  if (!Buffer.isBuffer(rgba) && !(rgba instanceof Uint8Array)) {
    throw new Error('RGBA buffer must be a Buffer or Uint8Array');
  }
  if (rgba.length !== expected) {
    throw new Error(`Expected ${expected} RGBA bytes, got ${rgba.length}`);
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // no interlace

  const rowStride = w * 4;
  const raw = Buffer.alloc((rowStride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowOut = y * (rowStride + 1);
    raw[rowOut] = 0; // filter type None
    const rowIn = y * rowStride;
    for (let i = 0; i < rowStride; i++) {
      raw[rowOut + 1 + i] = rgba[rowIn + i];
    }
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Packages PNG frames [{ size, png }] into a multi-size PNG-in-ICO Windows icon file.
 */
export function encodeIcoFromPngs(frames) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error('At least one PNG frame is required to build an ICO file');
  }
  const count = frames.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  const payloads = [];
  let offset = headerSize + dirEntrySize * count;

  for (const frame of frames) {
    const size = Math.trunc(Number(frame.size));
    const png = Buffer.isBuffer(frame.png) ? frame.png : Buffer.from(frame.png);
    if (!Number.isInteger(size) || size <= 0 || size > 256) {
      throw new Error(`Invalid ICO frame size: ${frame.size}`);
    }
    const entry = Buffer.alloc(dirEntrySize);
    entry[0] = size >= 256 ? 0 : size; // width (0 means 256)
    entry[1] = size >= 256 ? 0 : size; // height (0 means 256)
    entry[2] = 0; // color palette count
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8); // image bytes
    entry.writeUInt32LE(offset, 12); // image offset
    dirEntries.push(entry);
    payloads.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...payloads]);
}

// Official Antigravity Enhanced "A" silhouette cubic Bezier segments in 0..180 viewBox space,
// centered vertically inside the dark squircle card for maximum legibility at 16..256px.
const A_PATH_SEGMENTS = (() => {
  const raw = [
    // [x0, y0, cx1, cy1, cx2, cy2, x1, y1]
    [144.248, 149.062, 151.748, 154.688, 162.998, 150.938, 152.685, 140.625],
    [152.685, 140.625, 121.748, 110.625, 128.31, 28.125, 89.8727, 28.125],
    [89.8727, 28.125, 51.4352, 28.125, 57.9977, 110.625, 27.0602, 140.625],
    [27.0602, 140.625, 15.8102, 151.875, 27.9977, 154.688, 35.4977, 149.062],
    [35.4977, 149.062, 64.5602, 129.375, 62.6852, 94.6875, 89.8727, 94.6875],
    [89.8727, 94.6875, 117.06, 94.6875, 115.185, 129.375, 144.248, 149.062],
  ];
  // Scale slightly up and center inside the 180x180 squircle (bounds: x ~22..158, y ~28..152)
  const scale = 0.84;
  const cx = 90;
  const cy = 90;
  const srcCx = 89.8727;
  const srcCy = 90.2;
  const tx = (x) => (x - srcCx) * scale + cx;
  const ty = (y) => (y - srcCy) * scale + cy;

  const pts = [];
  const stepsPerSeg = 32;
  for (const seg of raw) {
    const x0 = tx(seg[0]);
    const y0 = ty(seg[1]);
    const x1 = tx(seg[2]);
    const y1 = ty(seg[3]);
    const x2 = tx(seg[4]);
    const y2 = ty(seg[5]);
    const x3 = tx(seg[6]);
    const y3 = ty(seg[7]);
    for (let s = 0; s < stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const mt = 1 - t;
      const mt2 = mt * mt;
      const t2 = t * t;
      const x = mt2 * mt * x0 + 3 * mt2 * t * x1 + 3 * mt * t2 * x2 + t2 * t * x3;
      const y = mt2 * mt * y0 + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3;
      pts.push([x, y]);
    }
  }
  return pts;
})();

const A_POLY_BOUNDS = (() => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of A_PATH_SEGMENTS) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
})();

function pointInAPolygon(px, py) {
  if (
    px < A_POLY_BOUNDS.minX ||
    px > A_POLY_BOUNDS.maxX ||
    py < A_POLY_BOUNDS.minY ||
    py > A_POLY_BOUNDS.maxY
  ) {
    return false;
  }
  let inside = false;
  const pts = A_PATH_SEGMENTS;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// 4-color Antigravity Enhanced prismatic stops: #4285F4 -> #EA4335 -> #FBBC05 -> #34A853
const PRISM_STOPS = [
  [0.0, 0x42, 0x85, 0xf4],
  [0.34, 0xea, 0x43, 0x35],
  [0.68, 0xfb, 0xbc, 0x05],
  [1.0, 0x34, 0xa8, 0x53],
];

function samplePrismColor(t) {
  const u = Math.max(0, Math.min(1, t));
  for (let i = 0; i < PRISM_STOPS.length - 1; i++) {
    const a = PRISM_STOPS[i];
    const b = PRISM_STOPS[i + 1];
    if (u >= a[0] && u <= b[0]) {
      const f = (u - a[0]) / (b[0] - a[0]);
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      ];
    }
  }
  const last = PRISM_STOPS[PRISM_STOPS.length - 1];
  return [last[1], last[2], last[3]];
}

// Signed distance function for a rounded rectangle centered at (90, 90)
function sdfRoundedRect(x, y, halfW, halfH, radius) {
  const qx = Math.abs(x - 90) - halfW + radius;
  const qy = Math.abs(y - 90) - halfH + radius;
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - radius;
}

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Renders the Antigravity Enhanced 4-color prismatic A logo on a dark rounded squircle
 * into a raw RGBA buffer (size x size x 4).
 */
export function renderLogoRgba(size) {
  const s = Math.trunc(Number(size));
  if (!Number.isInteger(s) || s <= 0 || s > 512) {
    throw new Error(`Invalid icon size: ${size}`);
  }

  const out = Buffer.alloc(s * s * 4);
  const sub = s <= 48 ? 4 : 2;
  const invSub = 1 / sub;
  const invSub2 = invSub * invSub;
  const scaleTo180 = 180 / s;

  // Squircle parameters in 180x180 viewBox (generous fill for taskbar clarity)
  const halfExtent = 83;
  const cornerRadius = 38;
  const borderWidth = s <= 24 ? 7.5 : 4.6;

  for (let py = 0; py < s; py++) {
    for (let px = 0; px < s; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < sub; sy++) {
        const y = (py + (sy + 0.5) * invSub) * scaleTo180;
        for (let sx = 0; sx < sub; sx++) {
          const x = (px + (sx + 0.5) * invSub) * scaleTo180;
          const dist = sdfRoundedRect(x, y, halfExtent, halfExtent, cornerRadius);
          if (dist > 0.75) {
            continue;
          }

          // Outer edge coverage
          const cardAlpha = dist <= -0.75 ? 1 : Math.max(0, Math.min(1, (0.75 - dist) / 1.5));

          // Base dark obsidian squircle with soft blue/violet top-center ambient glow
          const gx = (x - 90) / 86;
          const gy = (y - 72) / 86;
          const glow = Math.max(0, 1 - (gx * gx + gy * gy));
          const glow2 = glow * glow;
          let r = 11 + glow2 * 22;
          let g = 14 + glow2 * 30;
          let b = 22 + glow2 * 52;

          // Prismatic diagonal gradient coordinate (top-left -> bottom-right)
          const diagT = ((x - 16) * 0.56 + (y - 22) * 0.44) / 146;
          const [pr, pg, pb] = samplePrismColor(diagT);

          // Subtle prismatic outer border ring
          if (dist > -borderWidth) {
            const borderMix = 0.62;
            r = r * (1 - borderMix) + pr * borderMix;
            g = g * (1 - borderMix) + pg * borderMix;
            b = b * (1 - borderMix) + pb * borderMix;
          } else if (dist > -(borderWidth + 2.2)) {
            // Subtle inner glass hairline highlight
            r += 10;
            g += 12;
            b += 16;
          }

          // Foreground 4-color prismatic "A" logo
          if (pointInAPolygon(x, y)) {
            const aGradT = ((x - 28) * 0.62 + (y - 32) * 0.38) / 120;
            const [ar, ag, ab] = samplePrismColor(aGradT);
            // Slight luminous specular boost near apex for crispness at 16px
            const apexLift = Math.max(0, 1 - Math.hypot(x - 90, y - 54) / 68) * 18;
            r = Math.min(255, ar + apexLift);
            g = Math.min(255, ag + apexLift);
            b = Math.min(255, ab + apexLift);
          }

          accR += r * cardAlpha;
          accG += g * cardAlpha;
          accB += b * cardAlpha;
          accA += cardAlpha;
        }
      }

      const idx = (py * s + px) * 4;
      const alpha = accA * invSub2;
      if (alpha > 0.001) {
        out[idx] = clampByte(accR / accA);
        out[idx + 1] = clampByte(accG / accA);
        out[idx + 2] = clampByte(accB / accA);
        out[idx + 3] = clampByte(alpha * 255);
      } else {
        out[idx] = 0;
        out[idx + 1] = 0;
        out[idx + 2] = 0;
        out[idx + 3] = 0;
      }
    }
  }

  return out;
}

/**
 * Generates a complete multi-size Windows .ico Buffer (16, 32, 48, 256px PNG-in-ICO).
 */
export function generateStudioIconBuffer(sizes = ICON_SIZES) {
  const frames = sizes.map((size) => {
    const rgba = renderLogoRgba(size);
    const png = encodePngRgba(size, size, rgba);
    return { size, png };
  });
  return encodeIcoFromPngs(frames);
}

/**
 * Parses basic header metadata from an ICO buffer (useful for validation & tests).
 */
export function inspectIcoBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 6) {
    return { valid: false, reason: 'Buffer too small' };
  }
  const reserved = buf.readUInt16LE(0);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  if (reserved !== 0 || type !== 1 || count <= 0) {
    return { valid: false, reason: 'Invalid ICO header' };
  }
  if (buf.length < 6 + count * 16) {
    return { valid: false, reason: 'Truncated ICO directory' };
  }
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    const width = buf[base] === 0 ? 256 : buf[base];
    const height = buf[base + 1] === 0 ? 256 : buf[base + 1];
    const bitCount = buf.readUInt16LE(base + 6);
    const bytesInRes = buf.readUInt32LE(base + 8);
    const imageOffset = buf.readUInt32LE(base + 12);
    if (imageOffset + bytesInRes > buf.length) {
      return { valid: false, reason: `Entry ${i} out of bounds` };
    }
    const slice = buf.subarray(imageOffset, imageOffset + bytesInRes);
    const isPng = slice.length >= 24 && slice.subarray(0, 8).equals(pngSig);
    const pngWidth = isPng ? slice.readUInt32BE(16) : null;
    const pngHeight = isPng ? slice.readUInt32BE(20) : null;
    entries.push({ width, height, bitCount, bytesInRes, imageOffset, isPng, pngWidth, pngHeight });
  }
  return { valid: true, count, entries };
}

/**
 * Ensures the multi-size .ico file exists on disk and is cached by design version.
 */
export function ensureStudioIcon(iconPath, options = {}) {
  const targetPath = path.resolve(iconPath);
  const metaPath = `${targetPath}.ver`;
  const sizes = Array.isArray(options.sizes) && options.sizes.length > 0 ? options.sizes : ICON_SIZES;
  const versionKey = `${ICON_DESIGN_VERSION}:${sizes.join(',')}`;

  if (!options.force && fs.existsSync(targetPath) && fs.existsSync(metaPath)) {
    try {
      const existingVer = fs.readFileSync(metaPath, 'utf8').trim();
      const stat = fs.statSync(targetPath);
      if (existingVer === versionKey && stat.size > 512) {
        const buf = fs.readFileSync(targetPath);
        const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
        return { iconPath: targetPath, created: false, sizeBytes: stat.size, sizes, hash };
      }
    } catch {
      // Fall through to regenerate
    }
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const icoBuf = generateStudioIconBuffer(sizes);
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, icoBuf);
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    fs.copyFileSync(tmpPath, targetPath);
    fs.rmSync(tmpPath, { force: true });
  }
  fs.writeFileSync(metaPath, `${versionKey}\n`, 'utf8');
  const hash = crypto.createHash('sha256').update(icoBuf).digest('hex').slice(0, 16);
  return { iconPath: targetPath, created: true, sizeBytes: icoBuf.length, sizes, hash };
}
