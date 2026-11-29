import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  analyzeWallpaperAudioAndMotion,
  buildMultiDriveCandidates,
  clearDiscoveryCache,
  discoverSteamRoots,
  getMountedWindowsDrives,
  inferSteamRootFromPath,
  isWallpaperEngineInstallDir,
  normalizeDiscoveryPath,
  normalizePathKey,
  parseWallpaperEngineConfig,
  parseWindowsProbeOutput,
  probeWindowsWallpaperEngineHost,
  scanWallpaperEngineLibrary,
  weColorToHex,
} from '../src/wallpaper/discovery.mjs';
import {
  SCENE_BUNDLE_VERSION,
  decodeDxt1,
  decodeDxt3,
  decodeDxt5,
  decodePngToRgba,
  decodeR8,
  decodeRg88,
  decodeTexToRgba,
  decompressLz4Block,
  downscaleRgbaBilinear,
  encodeRgbaToPng,
  extractSceneBackground,
  extractSceneBundle,
  parseMdlPuppet,
  parsePkgEntries,
  parseTexAndExtractImage,
  parseTexsBlock,
} from '../src/wallpaper/scene-pkg-extractor.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer } from '../src/server/http-server.mjs';
import { SCENE_EXTRACTOR_VERSION, WallpaperVault } from '../src/wallpaper/vault.mjs';
import {
  ECO_RECOMMENDED_BYTES,
  buildEcoVideoArgs,
  buildSpritesheetVideoArgs,
  buildThumbnailArgs,
  convertSpritesheetToVideo,
  isFfmpegAvailable,
} from '../src/wallpaper/video-optimizer.mjs';
import {
  buildWallpaperEngineWindowArgs,
  checkInteractiveDesktop,
  detectCaptureTools,
  encodeBgraProcessToMp4,
  ensureCaptureHelper,
  resolveSceneEntryFile,
} from '../src/wallpaper/we-capture.mjs';
import { extractSteamLibraryPaths, parseVdf } from '../src/wallpaper/vdf-parser.mjs';
import { fetchWorkshopMetadata, parseWorkshopInput } from '../src/wallpaper/workshop-lookup.mjs';

test('parseVdf and extractSteamLibraryPaths support multi-drive Windows libraryfolders.vdf', () => {
  const sampleVdf = `
  // Steam library folders
  "libraryfolders"
  {
    "0"
    {
      "path"    "C:\\\\Program Files (x86)\\\\Steam"
      "label"   ""
    }
    "1"
    {
      "path"    "D:\\\\SteamLibrary"
    }
  }`;
  const parsed = parseVdf(sampleVdf);
  assert.equal(parsed.libraryfolders['1'].path, 'D:\\SteamLibrary');

  const paths = extractSteamLibraryPaths(sampleVdf);
  assert.deepEqual(paths, ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
});

test('scanWallpaperEngineLibrary discovers video, web, scene, blocks path traversal, and vault installs cleanly', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-we-'));
  try {
    const steamPrimary = path.join(tempDir, 'SteamPrimary');
    const steamSecondary = path.join(tempDir, 'SteamSecondary');
    const vaultDir = path.join(tempDir, 'vault');

    // Write libraryfolders.vdf pointing to secondary root
    fs.mkdirSync(path.join(steamPrimary, 'steamapps'), { recursive: true });
    fs.writeFileSync(
      path.join(steamPrimary, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders" { "0" { "path" "${steamPrimary.replace(/\\/g, '\\\\')}" } "1" { "path" "${steamSecondary.replace(/\\/g, '\\\\')}" } }`,
      'utf8'
    );

    // 1. Video workshop item (active on desktop via WE config.json)
    const wsVideoDir = path.join(steamSecondary, 'steamapps', 'workshop', 'content', '431960', '111222333');
    fs.mkdirSync(wsVideoDir, { recursive: true });
    fs.writeFileSync(path.join(wsVideoDir, 'project.json'), JSON.stringify({
      title: 'Neon City Rain',
      type: 'video',
      file: 'loop.mp4',
      preview: 'preview.jpg',
      tags: ['Cyberpunk', 'Rain'],
    }));
    fs.writeFileSync(path.join(wsVideoDir, 'loop.mp4'), Buffer.from('FAKE_MP4_DATA_STREAM'));
    fs.writeFileSync(path.join(wsVideoDir, 'preview.jpg'), Buffer.from('JPG'));

    // Wallpaper Engine config.json marking 111222333 as active
    const weDir = path.join(steamPrimary, 'steamapps', 'common', 'wallpaper_engine');
    fs.mkdirSync(weDir, { recursive: true });
    fs.writeFileSync(path.join(weDir, 'config.json'), JSON.stringify({
      general: {
        user: {
          selectedwallpapers: {
            Monitor0: { file: `${wsVideoDir}/project.json` },
          },
        },
      },
    }));

    // 2. Web default project
    const webDir = path.join(weDir, 'projects', 'defaultprojects', 'clock_web');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, 'project.json'), JSON.stringify({
      title: 'Clock Shader',
      type: 'web',
      file: 'index.html',
      preview: 'preview.png',
    }));
    fs.writeFileSync(path.join(webDir, 'index.html'), '<html><body>Clock</body></html>');
    fs.writeFileSync(path.join(webDir, 'preview.png'), Buffer.from('PNG'));

    // 3. Scene project with malicious path traversal in file field (must be blocked!)
    const sceneDir = path.join(steamSecondary, 'steamapps', 'workshop', 'content', '431960', '999888777');
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.writeFileSync(path.join(sceneDir, 'project.json'), JSON.stringify({
      title: 'Mountain Fog Scene',
      type: 'scene',
      file: '../../secret.txt',
      preview: 'preview.gif',
    }));
    fs.writeFileSync(path.join(sceneDir, 'preview.gif'), Buffer.from('GIF89a'));

    const scan = scanWallpaperEngineLibrary({
      autoDiscover: true,
      defaultRoots: [steamPrimary],
    });

    assert.equal(scan.items.length, 3);
    const videoItem = scan.items.find((i) => i.workshopId === '111222333');
    const webItem = scan.items.find((i) => i.type === 'web');
    const sceneItem = scan.items.find((i) => i.workshopId === '999888777');

    assert.equal(videoItem.activeOnDesktop, true);
    assert.equal(webItem.title, 'Clock Shader');
    assert.equal(sceneItem.filePath, ''); // Blocked traversal

    // Vault install/attach/remove flow
    const vault = new WallpaperVault(vaultDir);
    vault.load();

    const installedVideo = vault.installFromWallpaperEngine(videoItem);
    assert.equal(installedVideo.kind, 'video');

    const installedWeb = vault.installFromWallpaperEngine(webItem);
    assert.equal(installedWeb.kind, 'web');

    const installedScene = vault.installFromWallpaperEngine(sceneItem);
    assert.equal(installedScene.kind, 'scene-preview');

    const upgradedScene = vault.attachCustomVideo(installedScene.id, {
      filename: 'ambient.webm',
      buffer: Buffer.from('WEBM_DATA'),
    });
    assert.equal(upgradedScene.kind, 'video');
    assert.equal(vault.resolveMediaFile(installedScene.id, '../../outside'), null);
    assert.notEqual(vault.resolveMediaFile(installedScene.id, upgradedScene.mediaRel), null);

    assert.equal(vault.remove(installedVideo.id), true);
    assert.equal(vault.get(installedVideo.id), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('parseWorkshopInput and fetchWorkshopMetadata handle URLs, URIs, and mocked API', async () => {
  assert.equal(parseWorkshopInput('https://steamcommunity.com/sharedfiles/filedetails/?id=2841366957&searchtext=rain'), '2841366957');
  assert.equal(parseWorkshopInput('steam://url/CommunityFilePage/123456789'), '123456789');
  assert.equal(parseWorkshopInput('987654321'), '987654321');
  assert.equal(parseWorkshopInput('https://evil.example.com/?id=abc'), null);

  const meta = await fetchWorkshopMetadata('2841366957', {
    fetchImpl: async (url) => {
      assert.equal(url, 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/');
      return new Response(JSON.stringify({
        response: {
          publishedfiledetails: [{
            result: 1,
            consumer_app_id: 431960,
            title: 'Rainy Neon Alley',
            description: '4K loop',
            preview_url: 'https://steamuserimages-a.akamaihd.net/ugc/test.jpg',
            file_size: '1234567',
            tags: [{ tag: 'Cyberpunk' }],
          }],
        },
      }), { status: 200 });
    },
  });

  assert.equal(meta.title, 'Rainy Neon Alley');
  assert.equal(meta.isWallpaperEngine, true);
  assert.deepEqual(meta.tags, ['Cyberpunk']);
});

function buildSyntheticPkg(entries) {
  const magic = Buffer.from('PKGV0019', 'utf8');
  const headerParts = [Buffer.alloc(4), magic, Buffer.alloc(4)];
  headerParts[0].writeInt32LE(magic.length, 0);
  headerParts[2].writeInt32LE(entries.length, 0);

  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const row = Buffer.alloc(4 + nameBuf.length + 8);
    row.writeInt32LE(nameBuf.length, 0);
    nameBuf.copy(row, 4);
    row.writeInt32LE(offset, 4 + nameBuf.length);
    row.writeInt32LE(e.data.length, 8 + nameBuf.length);
    headerParts.push(row);
    offset += e.data.length;
  }
  return Buffer.concat([...headerParts, ...entries.map((e) => e.data)]);
}

function buildTexHeader({ format = 0, flags = 0, texW, texH, imgW, imgH, texbVer }) {
  const buf = Buffer.alloc(55);
  Buffer.from('TEXV0005\0', 'latin1').copy(buf, 0);
  Buffer.from('TEXI0001\0', 'latin1').copy(buf, 9);
  buf.writeInt32LE(format, 18);
  buf.writeInt32LE(flags, 22);
  buf.writeInt32LE(texW, 26);
  buf.writeInt32LE(texH, 30);
  buf.writeInt32LE(imgW, 34);
  buf.writeInt32LE(imgH, 38);
  Buffer.from(`${texbVer}\0`, 'latin1').copy(buf, 46);
  return buf;
}

function buildTexsTail({ version = 'TEXS0003', gifW = 0, gifH = 0, frames }) {
  const headerSize = version === 'TEXS0003' ? 9 + 12 : 9 + 4;
  const buf = Buffer.alloc(headerSize + frames.length * 32);
  Buffer.from(`${version}\0`, 'latin1').copy(buf, 0);
  let p = 9;
  buf.writeInt32LE(frames.length, p);
  p += 4;
  if (version === 'TEXS0003') {
    buf.writeInt32LE(gifW, p);
    buf.writeInt32LE(gifH, p + 4);
    p += 8;
  }
  for (const f of frames) {
    buf.writeInt32LE(f.imageId ?? 0, p);
    buf.writeFloatLE(f.duration ?? 0.1, p + 4);
    buf.writeFloatLE(f.x, p + 8);
    buf.writeFloatLE(f.y, p + 12);
    buf.writeFloatLE(f.width, p + 16);
    buf.writeFloatLE(0, p + 20);
    buf.writeFloatLE(0, p + 24);
    buf.writeFloatLE(f.height, p + 28);
    p += 32;
  }
  return buf;
}

function buildTexbRawPayload({ texbVer = 'TEXB0003', freeImageFmt = -1, mips }) {
  const parts = [];
  const metaSize = texbVer === 'TEXB0003' ? 8 : texbVer === 'TEXB0004' ? 12 : 4;
  const top = Buffer.alloc(metaSize + 4);
  top.writeInt32LE(1, 0); // imageCount
  if (texbVer === 'TEXB0003' || texbVer === 'TEXB0004') {
    top.writeInt32LE(freeImageFmt, 4);
  }
  if (texbVer === 'TEXB0004') {
    top.writeInt32LE(0, 8); // isVideoMp4
  }
  top.writeInt32LE(mips.length, metaSize); // mipCount
  parts.push(top);

  for (const m of mips) {
    const hdr = Buffer.alloc(texbVer === 'TEXB0001' ? 12 : 20);
    hdr.writeInt32LE(m.width, 0);
    hdr.writeInt32LE(m.height, 4);
    if (texbVer === 'TEXB0001') {
      hdr.writeInt32LE(m.data.length, 8);
    } else {
      hdr.writeInt32LE(m.isLz4 ? 1 : 0, 8);
      hdr.writeInt32LE(m.uncompressedSize ?? 0, 12);
      hdr.writeInt32LE(m.data.length, 16);
    }
    parts.push(hdr, m.data);
  }
  return Buffer.concat(parts);
}

test('scene-pkg-extractor parses PKGV tables, decompresses LZ4 RGBA8888, and extracts embedded PNGs', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-pkg-'));
  try {
    // 1. Embedded PNG inside TEXB0003
    const rgbaSmall = Buffer.alloc(4 * 4 * 4, 200);
    const png1 = encodeRgbaToPng(rgbaSmall, 4, 4, 4);
    assert.equal(png1.readUInt32BE(16), 4);
    assert.equal(png1.readUInt32BE(20), 4);

    // 2. LZ4-encoded RGBA8888 (literal-only block) inside TEXB0002 (2x2 image in 4x2 tex)
    const rawRgba = Buffer.alloc(4 * 2 * 4, 128);
    const lz4Token = Buffer.from([0xf0, rawRgba.length - 15]);
    const lz4Payload = Buffer.concat([lz4Token, rawRgba]);
    const decompressed = decompressLz4Block(lz4Payload, rawRgba.length);
    assert.equal(Buffer.compare(decompressed, rawRgba), 0);

    const texHeader2 = buildTexHeader({ format: 0, texW: 4, texH: 2, imgW: 2, imgH: 2, texbVer: 'TEXB0002' });
    const mipMeta2 = Buffer.alloc(28);
    mipMeta2.writeInt32LE(1, 0); // imageCount
    mipMeta2.writeInt32LE(1, 4); // mipCount
    mipMeta2.writeInt32LE(4, 8); // texW
    mipMeta2.writeInt32LE(2, 12); // texH
    mipMeta2.writeInt32LE(1, 16); // isLz4
    mipMeta2.writeInt32LE(rawRgba.length, 20);
    mipMeta2.writeInt32LE(lz4Payload.length, 24);
    const tex2 = Buffer.concat([texHeader2, mipMeta2, lz4Payload]);

    const pkgDirA = path.join(tempDir, 'pkg-a');
    fs.mkdirSync(pkgDirA, { recursive: true });
    const maskTex = Buffer.concat([buildTexHeader({ format: 0, texW: 4, texH: 4, imgW: 4, imgH: 4, texbVer: 'TEXB0003' }), Buffer.alloc(32), png1]);
    const bigPng = encodeRgbaToPng(Buffer.alloc(16 * 8 * 4, 90), 16, 16, 8);
    const mainTex3 = Buffer.concat([buildTexHeader({ format: 0, texW: 16, texH: 8, imgW: 16, imgH: 8, texbVer: 'TEXB0003' }), Buffer.alloc(20), bigPng]);
    const pkgA = buildSyntheticPkg([
      { name: 'materials/masks/glow_mask.tex', data: maskTex },
      { name: 'materials/background_main.tex', data: mainTex3 },
    ]);
    const parsedA = parsePkgEntries(pkgA);
    assert.equal(parsedA.entries.length, 2);
    fs.writeFileSync(path.join(pkgDirA, 'scene.pkg'), pkgA);
    const extractedA = extractSceneBackground(pkgDirA);
    assert.equal(extractedA.ext, '.png');
    assert.equal(extractedA.width, 16);
    assert.equal(extractedA.height, 8);

    const pkgDirB = path.join(tempDir, 'pkg-b');
    fs.mkdirSync(pkgDirB, { recursive: true });
    fs.writeFileSync(path.join(pkgDirB, 'scene.pkg'), buildSyntheticPkg([{ name: 'materials/hero.tex', data: tex2 }]));
    const extractedB = extractSceneBackground(pkgDirB);
    assert.equal(extractedB.ext, '.png');
    assert.equal(extractedB.width, 2);
    assert.equal(extractedB.height, 2);
    assert.equal(extractedB.spritesheet, undefined);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('scene-pkg-extractor parses TEXS0002 and TEXS0003 spritesheets with tight atlas cropping', () => {
  // 1. TEXS0003: 64x32 atlas with 4 frames of 12x10 in a 2x2 grid (trailing unused padding cropped to 24x20)
  const rgba = Buffer.alloc(64 * 32 * 4, 255);
  const framesIn = [
    { x: 0, y: 0, width: 12, height: 10, duration: 0.08 },
    { x: 12, y: 0, width: 12, height: 10, duration: 0.08 },
    { x: 0, y: 10, width: 12, height: 10, duration: 0.12 },
    { x: 12, y: 10, width: 12, height: 10, duration: 0.12 },
  ];
  const tex3 = Buffer.concat([
    buildTexHeader({ format: 0, flags: 7, texW: 64, texH: 32, imgW: 64, imgH: 32, texbVer: 'TEXB0003' }),
    buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 64, height: 32, data: rgba }] }),
    buildTexsTail({ version: 'TEXS0003', gifW: 12, gifH: 10, frames: framesIn }),
  ]);

  const parsed3 = parseTexAndExtractImage(tex3);
  assert.ok(parsed3);
  assert.equal(parsed3.ext, '.png');
  assert.equal(parsed3.width, 12);
  assert.equal(parsed3.height, 10);
  assert.ok(parsed3.spritesheet);
  assert.equal(parsed3.spritesheet.atlasWidth, 24);
  assert.equal(parsed3.spritesheet.atlasHeight, 20);
  assert.equal(parsed3.data.readUInt32BE(16), parsed3.spritesheet.atlasWidth);
  assert.equal(parsed3.data.readUInt32BE(20), parsed3.spritesheet.atlasHeight);
  assert.equal(parsed3.spritesheet.frames.length, 4);
  assert.deepEqual(parsed3.spritesheet.frames[0], { x: 0, y: 0, width: 12, height: 10, duration: 0.08 });
  assert.deepEqual(parsed3.spritesheet.frames[3], { x: 12, y: 10, width: 12, height: 10, duration: 0.12 });

  // 2. TEXS0002 (no gifW/gifH fields in header)
  const texs2Tail = buildTexsTail({
    version: 'TEXS0002',
    frames: [
      { x: 0, y: 0, width: 16, height: 8, duration: 0.15 },
      { x: 16, y: 0, width: 16, height: 8, duration: 0.15 },
    ],
  });
  const parsedTexs2 = parseTexsBlock(texs2Tail, 0);
  assert.equal(parsedTexs2.version, 'TEXS0002');
  assert.equal(parsedTexs2.frames.length, 2);
  assert.equal(parsedTexs2.frames[1].x, 16);
  assert.equal(parsedTexs2.frames[1].duration, 0.15);

  const tex2 = Buffer.concat([
    buildTexHeader({ format: 0, flags: 8, texW: 32, texH: 16, imgW: 32, imgH: 16, texbVer: 'TEXB0002' }),
    buildTexbRawPayload({ texbVer: 'TEXB0002', mips: [{ width: 32, height: 16, data: Buffer.alloc(32 * 16 * 4, 180) }] }),
    texs2Tail,
  ]);
  const extracted2 = parseTexAndExtractImage(tex2);
  assert.equal(extracted2.width, 16);
  assert.equal(extracted2.height, 8);
  assert.equal(extracted2.spritesheet.atlasWidth, 32);
  assert.equal(extracted2.spritesheet.atlasHeight, 8);
  assert.equal(extracted2.spritesheet.frames.length, 2);
});

test('scene-pkg-extractor decodes DXT1 (format 7), DXT3 (format 6), and DXT5 (format 4) blocks cleanly', () => {
  // Pure red RGB565 = 0xF800, pure blue RGB565 = 0x001F
  // 1. DXT1 opaque (c0 > c1): pixel 0 = c0 (red), pixel 1 = c1 (blue), pixel 2 = 2/3 red + 1/3 blue, pixel 3 = 1/3 red + 2/3 blue
  const dxt1Block = Buffer.alloc(8);
  dxt1Block.writeUInt16LE(0xf800, 0);
  dxt1Block.writeUInt16LE(0x001f, 2);
  dxt1Block.writeUInt32LE(0x000000e4, 4); // row 0 codes: 0, 1, 2, 3
  const rgba1 = decodeDxt1(dxt1Block, 4, 4);
  assert.deepEqual([...rgba1.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...rgba1.subarray(4, 8)], [0, 0, 255, 255]);
  assert.equal(rgba1[8], 170);
  assert.equal(rgba1[10], 85);
  assert.equal(rgba1[11], 255);

  // DXT1 1-bit transparent (c0 <= c1): code 3 -> (0,0,0,0)
  const dxt1Alpha = Buffer.alloc(8);
  dxt1Alpha.writeUInt16LE(0x001f, 0);
  dxt1Alpha.writeUInt16LE(0xf800, 2);
  dxt1Alpha.writeUInt32LE(0x000000c0, 4); // pixel 3 = code 3
  const rgba1a = decodeDxt1(dxt1Alpha, 4, 4);
  assert.deepEqual([...rgba1a.subarray(12, 16)], [0, 0, 0, 0]);

  // 2. DXT3 explicit 4-bit alpha: pixel 0 alpha=0xF (255), pixel 1 alpha=0x0 (0)
  const dxt3Block = Buffer.alloc(16);
  dxt3Block[0] = 0x0f; // low nibble = 0xF (px0), high nibble = 0x0 (px1)
  dxt3Block.writeUInt16LE(0x07e0, 8); // pure green
  dxt3Block.writeUInt16LE(0x07e0, 10);
  dxt3Block.writeUInt32LE(0, 12);
  const rgba3 = decodeDxt3(dxt3Block, 4, 4);
  assert.deepEqual([...rgba3.subarray(0, 4)], [0, 255, 0, 255]);
  assert.deepEqual([...rgba3.subarray(4, 8)], [0, 255, 0, 0]);

  // 3. DXT5 interpolated alpha (a0 = 0, a1 = 255, all 3-bit indices = 1 -> alpha = 255)
  const dxt5Block = Buffer.alloc(16);
  dxt5Block[0] = 0x00;
  dxt5Block[1] = 0xff;
  Buffer.from([0x49, 0x92, 0x24, 0x49, 0x92, 0x24]).copy(dxt5Block, 2);
  dxt5Block.writeUInt16LE(0xf800, 8);
  dxt5Block.writeUInt16LE(0x001f, 10);
  dxt5Block.writeUInt32LE(0x00000004, 12); // px0 = c0 (red), px1 = c1 (blue)
  const rgba5 = decodeDxt5(dxt5Block, 4, 4);
  assert.deepEqual([...rgba5.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...rgba5.subarray(4, 8)], [0, 0, 255, 255]);

  // 4. End-to-end parseTexAndExtractImage for DXT1 (format=7), DXT3 (format=6), DXT5 (format=4)
  for (const [format, block] of [
    [7, dxt1Block],
    [6, dxt3Block],
    [4, dxt5Block],
  ]) {
    const tex = Buffer.concat([
      buildTexHeader({ format, flags: 2, texW: 4, texH: 4, imgW: 4, imgH: 4, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 4, height: 4, data: block }] }),
    ]);
    const extracted = parseTexAndExtractImage(tex);
    assert.ok(extracted, `format ${format} should extract`);
    assert.equal(extracted.ext, '.png');
    assert.equal(extracted.width, 4);
    assert.equal(extracted.height, 4);
    assert.equal(extracted.spritesheet, undefined);
    const decodedPng = decodePngToRgba(extracted.data);
    assert.equal(decodedPng.width, 4);
    assert.equal(decodedPng.height, 4);
  }
});

test('scene-pkg-extractor downscales oversized >2560x1440 static textures cleanly and selects embedded mipmaps', () => {
  // 1. Direct bilinear downscale check (4x4 uniform RGBA -> 2x2)
  const src4 = Buffer.alloc(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    src4[i * 4] = 40;
    src4[i * 4 + 1] = 120;
    src4[i * 4 + 2] = 200;
    src4[i * 4 + 3] = 255;
  }
  const dst2 = downscaleRgbaBilinear(src4, 4, 4, 4, 2, 2);
  assert.equal(dst2.length, 2 * 2 * 4);
  assert.deepEqual([...dst2.subarray(0, 4)], [40, 120, 200, 255]);

  // 2. Oversized single-mip DXT5 texture (3840x2176, img 3840x2160) -> bilinearly downscaled to 2560x1440
  const dxt5Large = Buffer.alloc((3840 / 4) * (2176 / 4) * 16);
  for (let off = 0; off < dxt5Large.length; off += 16) {
    dxt5Large[off] = 0xff;
    dxt5Large[off + 1] = 0xff;
    dxt5Large.writeUInt16LE(0x001f, off + 8);
    dxt5Large.writeUInt16LE(0x001f, off + 10);
  }
  const largeDxtTex = Buffer.concat([
    buildTexHeader({ format: 4, flags: 2, texW: 3840, texH: 2176, imgW: 3840, imgH: 2160, texbVer: 'TEXB0003' }),
    buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 3840, height: 2176, data: dxt5Large }] }),
  ]);
  const downscaledDxt = parseTexAndExtractImage(largeDxtTex);
  assert.ok(downscaledDxt);
  assert.equal(downscaledDxt.width, 2560);
  assert.equal(downscaledDxt.height, 1440);
  assert.equal(downscaledDxt.data.readUInt32BE(16), 2560);
  assert.equal(downscaledDxt.data.readUInt32BE(20), 1440);
  assert.equal(downscaledDxt.spritesheet, undefined);

  // 3. Multi-mip embedded PNG (mip0 = 3840x2160, mip1 = 1920x1080) -> selects mip1 directly
  const png4k = encodeRgbaToPng(Buffer.alloc(3840 * 2160 * 4, 64), 3840, 3840, 2160);
  const png1080 = encodeRgbaToPng(Buffer.alloc(1920 * 1080 * 4, 128), 1920, 1920, 1080);
  const multiMipTex = Buffer.concat([
    buildTexHeader({ format: 0, flags: 2, texW: 4096, texH: 4096, imgW: 3840, imgH: 2160, texbVer: 'TEXB0003' }),
    buildTexbRawPayload({
      texbVer: 'TEXB0003',
      freeImageFmt: 13,
      mips: [
        { width: 3840, height: 2160, data: png4k },
        { width: 1920, height: 1080, data: png1080 },
      ],
    }),
  ]);
  const extractedMip = parseTexAndExtractImage(multiMipTex);
  assert.equal(extractedMip.width, 1920);
  assert.equal(extractedMip.height, 1080);
  assert.equal(extractedMip.data.readUInt32BE(16), 1920);
  assert.equal(extractedMip.data.readUInt32BE(20), 1080);
  assert.equal(extractedMip.spritesheet, undefined);
});

test('WallpaperVault installs scene-spritesheet and upgradeScenePreviews upgrades oversized & spritesheet scenes once', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-vault-upg-'));
  try {
    const vaultDir = path.join(tempDir, 'vault');
    const spriteSceneDir = path.join(tempDir, 'scene-sprite');
    const hugeSceneDir = path.join(tempDir, 'scene-huge');
    fs.mkdirSync(spriteSceneDir, { recursive: true });
    fs.mkdirSync(hugeSceneDir, { recursive: true });
    fs.writeFileSync(path.join(spriteSceneDir, 'preview.gif'), Buffer.from('GIF89a'));
    fs.writeFileSync(path.join(hugeSceneDir, 'preview.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    // Build spritesheet scene.pkg (64x32 atlas, 2 frames of 32x16)
    const spriteTex = Buffer.concat([
      buildTexHeader({ format: 0, flags: 7, texW: 64, texH: 32, imgW: 64, imgH: 32, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 64, height: 32, data: Buffer.alloc(64 * 32 * 4, 200) }] }),
      buildTexsTail({
        version: 'TEXS0003',
        gifW: 32,
        gifH: 16,
        frames: [
          { x: 0, y: 0, width: 32, height: 16, duration: 0.07 },
          { x: 32, y: 0, width: 32, height: 16, duration: 0.07 },
        ],
      }),
    ]);
    fs.writeFileSync(path.join(spriteSceneDir, 'scene.pkg'), buildSyntheticPkg([{ name: 'materials/bonfire.tex', data: spriteTex }]));

    // Build oversized multi-mip scene.pkg (3840x2160 -> 1920x1080)
    const png4k = encodeRgbaToPng(Buffer.alloc(3840 * 2160 * 4, 32), 3840, 3840, 2160);
    const png1080 = encodeRgbaToPng(Buffer.alloc(1920 * 1080 * 4, 96), 1920, 1920, 1080);
    const hugeTex = Buffer.concat([
      buildTexHeader({ format: 0, flags: 2, texW: 4096, texH: 4096, imgW: 3840, imgH: 2160, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({
        texbVer: 'TEXB0003',
        freeImageFmt: 13,
        mips: [
          { width: 3840, height: 2160, data: png4k },
          { width: 1920, height: 1080, data: png1080 },
        ],
      }),
    ]);
    fs.writeFileSync(path.join(hugeSceneDir, 'scene.pkg'), buildSyntheticPkg([{ name: 'materials/elden.tex', data: hugeTex }]));

    const weSprite = {
      sourceKey: 'we-ws-100001',
      workshopId: '100001',
      title: 'Bonfire Test',
      type: 'scene',
      folderDir: spriteSceneDir,
      previewPath: path.join(spriteSceneDir, 'preview.gif'),
    };
    const weHuge = {
      sourceKey: 'we-ws-100002',
      workshopId: '100002',
      title: 'Huge Scene Test',
      type: 'scene',
      folderDir: hugeSceneDir,
      previewPath: path.join(hugeSceneDir, 'preview.jpg'),
    };

    const vault = new WallpaperVault(vaultDir);
    vault.load();

    // Direct fresh install produces scene-spritesheet + extractorVersion
    const freshSprite = vault.installFromWallpaperEngine(weSprite);
    assert.equal(freshSprite.kind, 'scene-spritesheet');
    assert.equal(freshSprite.width, 32);
    assert.equal(freshSprite.height, 16);
    assert.equal(freshSprite.extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.equal(freshSprite.spritesheet.frames.length, 2);
    assert.equal(freshSprite.spritesheet.atlasWidth, 64);
    assert.equal(freshSprite.spritesheet.atlasHeight, 16);

    // Simulate legacy v1 vault records (both stored as scene-image without extractorVersion)
    const legacySpriteDir = path.join(vaultDir, 'we-ws-100001');
    const legacyHugeDir = path.join(vaultDir, 'we-ws-100002');
    fs.mkdirSync(legacyHugeDir, { recursive: true });
    fs.writeFileSync(path.join(legacyHugeDir, 'scene-bg.png'), png4k);
    vault.items = [
      {
        id: 'we-ws-100001',
        sourceKey: 'we-ws-100001',
        workshopId: '100001',
        title: 'Bonfire Test',
        kind: 'scene-image',
        originalType: 'scene',
        mediaRel: 'scene-bg.png',
        previewRel: 'preview.gif',
        sizeBytes: 1234,
        width: 64,
        height: 32,
      },
      {
        id: 'we-ws-100002',
        sourceKey: 'we-ws-100002',
        workshopId: '100002',
        title: 'Huge Scene Test',
        kind: 'scene-image',
        originalType: 'scene',
        mediaRel: 'scene-bg.png',
        previewRel: 'preview.jpg',
        sizeBytes: png4k.length,
        width: 3840,
        height: 2160,
      },
    ];
    vault.save();

    const firstPass = vault.upgradeScenePreviews([weSprite, weHuge]);
    assert.equal(firstPass, 2);

    const upgSprite = vault.get('we-ws-100001');
    assert.equal(upgSprite.kind, 'scene-spritesheet');
    assert.equal(upgSprite.width, 32);
    assert.equal(upgSprite.height, 16);
    assert.equal(upgSprite.spritesheet.frames.length, 2);
    assert.equal(upgSprite.extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.ok(fs.existsSync(path.join(legacySpriteDir, 'scene-bg.png')));

    const upgHuge = vault.get('we-ws-100002');
    assert.equal(upgHuge.kind, 'scene-image');
    assert.equal(upgHuge.width, 1920);
    assert.equal(upgHuge.height, 1080);
    assert.equal(upgHuge.spritesheet, undefined);
    assert.equal(upgHuge.extractorVersion, SCENE_EXTRACTOR_VERSION);

    // Subsequent startup pass must be an instant no-op (0 upgraded)
    const secondPass = vault.upgradeScenePreviews([weSprite, weHuge]);
    assert.equal(secondPass, 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('scene-pkg-extractor decodes R8 (fmt=9), RG88 (fmt=8), gifscene.pkg, and flags&32 embedded MP4 .tex', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-masks-gif-'));
  try {
    // 1. R8 (fmt=9) -> R=G=B=v, A=255
    const r8Raw = Buffer.from([0, 64, 128, 255]);
    const r8Rgba = decodeR8(r8Raw, 2, 2);
    assert.deepEqual([...r8Rgba.subarray(0, 4)], [0, 0, 0, 255]);
    assert.deepEqual([...r8Rgba.subarray(4, 8)], [64, 64, 64, 255]);
    assert.deepEqual([...r8Rgba.subarray(12, 16)], [255, 255, 255, 255]);

    const r8Tex = Buffer.concat([
      buildTexHeader({ format: 9, flags: 2, texW: 2, texH: 2, imgW: 2, imgH: 2, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 2, height: 2, data: r8Raw }] }),
    ]);
    assert.equal(parseTexAndExtractImage(r8Tex), null); // Ignored unless allowMasks=true
    const r8Extracted = parseTexAndExtractImage(r8Tex, { allowMasks: true });
    assert.ok(r8Extracted);
    assert.equal(r8Extracted.texFormat, 9);
    assert.deepEqual([...decodePngToRgba(r8Extracted.data).rgba.subarray(4, 8)], [64, 64, 64, 255]);

    // 2. RG88 (fmt=8) -> R=u, G=v, B=0, A=255
    const rg88Raw = Buffer.from([127, 200, 10, 250, 0, 0, 255, 127]);
    const rg88Rgba = decodeRg88(rg88Raw, 2, 2);
    assert.deepEqual([...rg88Rgba.subarray(0, 4)], [127, 200, 0, 255]);
    assert.deepEqual([...rg88Rgba.subarray(4, 8)], [10, 250, 0, 255]);

    const rg88Tex = Buffer.concat([
      buildTexHeader({ format: 8, flags: 2, texW: 2, texH: 2, imgW: 2, imgH: 2, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 2, height: 2, data: rg88Raw }] }),
    ]);
    const rg88Extracted = parseTexAndExtractImage(rg88Tex, { allowMasks: true });
    assert.ok(rg88Extracted);
    assert.equal(rg88Extracted.texFormat, 8);
    assert.deepEqual([...decodePngToRgba(rg88Extracted.data).rgba.subarray(0, 4)], [127, 200, 0, 255]);

    // 3. gifscene.pkg -> scene-spritesheet
    const gifDir = path.join(tempDir, 'gifscene-item');
    const gifOut = path.join(tempDir, 'gifscene-out');
    fs.mkdirSync(gifDir, { recursive: true });
    const gifTex = Buffer.concat([
      buildTexHeader({ format: 0, flags: 7, texW: 64, texH: 32, imgW: 64, imgH: 32, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 64, height: 32, data: Buffer.alloc(64 * 32 * 4, 150) }] }),
      buildTexsTail({
        version: 'TEXS0003',
        gifW: 32,
        gifH: 16,
        frames: [
          { x: 0, y: 0, width: 32, height: 16, duration: 0.08 },
          { x: 32, y: 0, width: 32, height: 16, duration: 0.08 },
        ],
      }),
    ]);
    fs.writeFileSync(path.join(gifDir, 'gifscene.pkg'), buildSyntheticPkg([{ name: 'materials/background.tex', data: gifTex }]));
    const gifRes = extractSceneBundle(gifDir, gifOut);
    assert.equal(gifRes.kind, 'scene-spritesheet');
    assert.equal(gifRes.width, 32);
    assert.equal(gifRes.height, 16);
    assert.equal(gifRes.spritesheet.frames.length, 2);

    // 4. Embedded MP4 video .tex (flags & 32) -> kind: 'video'
    const vidDir = path.join(tempDir, 'vidtex-item');
    const vidOut = path.join(tempDir, 'vidtex-out');
    fs.mkdirSync(vidDir, { recursive: true });
    const fakeMp4 = Buffer.alloc(600 * 1024, 0);
    Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]).copy(fakeMp4, 0);
    const vidTex = Buffer.concat([
      buildTexHeader({ format: 0, flags: 34, texW: 1920, texH: 1080, imgW: 1920, imgH: 1080, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 1920, height: 1080, data: fakeMp4 }] }),
    ]);
    fs.writeFileSync(path.join(vidDir, 'scene.pkg'), buildSyntheticPkg([{ name: 'materials/bg_vid.tex', data: vidTex }]));
    const vidRes = extractSceneBundle(vidDir, vidOut);
    assert.equal(vidRes.kind, 'video');
    assert.equal(vidRes.mediaRel, 'media.mp4');
    assert.equal(vidRes.width, 1920);
    assert.equal(vidRes.height, 1080);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('v4 exact-only extraction replaces v3 synthetic scene-bundle, preserves capturedFromWe, and serves safe HTTP routes', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-v4-exact-'));
  let server = null;
  try {
    const sceneDir = path.join(tempDir, 'cat-scene');
    const dataDir = path.join(tempDir, 'data');
    fs.mkdirSync(sceneDir, { recursive: true });

    fs.writeFileSync(
      path.join(sceneDir, 'project.json'),
      JSON.stringify({
        title: 'Synthetic Lonely Cat',
        type: 'scene',
        file: 'scene.json',
        preview: 'preview.gif',
        general: {
          properties: {
            language: { type: 'combo', value: '1' },
            fireflies: { type: 'bool', value: true },
          },
        },
      })
    );
    fs.writeFileSync(path.join(sceneDir, 'preview.gif'), Buffer.from('GIF89a'));

    const bgTex = Buffer.concat([
      buildTexHeader({ format: 0, flags: 2, texW: 16, texH: 8, imgW: 16, imgH: 8, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 16, height: 8, data: Buffer.alloc(16 * 8 * 4, 180) }] }),
    ]);
    const rippleMaskTex = Buffer.concat([
      buildTexHeader({ format: 9, flags: 2, texW: 8, texH: 4, imgW: 8, imgH: 4, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 8, height: 4, data: Buffer.alloc(8 * 4, 240) }] }),
    ]);
    const sceneJson = {
      general: { orthogonalprojection: { width: 1920, height: 1080 } },
      objects: [
        {
          id: 1,
          name: 'Cat ENG',
          visible: { user: { name: 'language', condition: '1' }, value: true },
          image: 'models/cat.json',
          origin: '960 540 0',
          size: '1920 1080',
          effects: [
            {
              file: 'effects/waterripple/effect.json',
              visible: true,
              passes: [{ constantshadervalues: { animationspeed: 0.08, ripplestrength: 0.14 }, textures: [null, 'masks/ripple_mask'] }],
            },
          ],
        },
      ],
    };

    const pkg = buildSyntheticPkg([
      { name: 'scene.json', data: Buffer.from(JSON.stringify(sceneJson)) },
      { name: 'models/cat.json', data: Buffer.from(JSON.stringify({ material: 'materials/cat.json' })) },
      { name: 'materials/cat.json', data: Buffer.from(JSON.stringify({ passes: [{ blending: 'translucent', textures: ['cat'] }] })) },
      { name: 'materials/cat.tex', data: bgTex },
      { name: 'materials/masks/ripple_mask.tex', data: rippleMaskTex },
    ]);
    fs.writeFileSync(path.join(sceneDir, 'scene.pkg'), pkg);

    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    const weItem = {
      sourceKey: 'we-ws-900001',
      workshopId: '900001',
      title: 'Synthetic Lonely Cat',
      type: 'scene',
      folderDir: sceneDir,
      previewPath: path.join(sceneDir, 'preview.gif'),
    };

    // 1. Fresh install emits scene-live with exact scene-bg.png + scene-bundle.json + extracted mask
    const record = vault.installFromWallpaperEngine(weItem);
    assert.equal(record.kind, 'scene-live');
    assert.equal(record.extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.equal(record.manifestRel, 'scene-bundle.json');
    assert.equal(record.hasMotion, true);
    assert.equal(record.sourceDir, sceneDir);
    assert.ok(record.bundlePath && fs.existsSync(record.bundlePath));
    const freshBundle = JSON.parse(fs.readFileSync(record.bundlePath, 'utf8'));
    assert.equal(freshBundle.version, SCENE_BUNDLE_VERSION);
    assert.equal(freshBundle.baseImage, record.mediaRel);
    assert.ok(freshBundle.baseEffects.some((fx) => fx.type === 'waterripple' && fx.maskSrc === 'assets/mask-0.png'));

    // 2. Simulate a legacy v3 scene-bundle entry -> upgradeScenePreviews() upgrades it cleanly to latest scene-live
    const itemDir = path.join(vault.wallpapersDir, record.id);
    const fakeBundle = path.join(itemDir, 'scene-bundle.json');
    const fakeAssets = path.join(itemDir, 'assets');
    fs.mkdirSync(fakeAssets, { recursive: true });
    fs.writeFileSync(fakeBundle, '{"version":1,"layers":[]}', 'utf8');
    fs.writeFileSync(path.join(fakeAssets, 'stale-mask.png'), Buffer.from('PNG'));
    vault.items[0].kind = 'scene-bundle';
    vault.items[0].extractorVersion = 3;
    vault.items[0].bundlePath = fakeBundle;
    vault.items[0].assetDir = fakeAssets;
    vault.items[0].sceneStats = { layerCount: 1, effectCount: 1, particleCount: 0, effectTypes: ['waterripple'] };
    delete vault.items[0].manifestRel;
    vault.save();

    const upgCount = vault.upgradeScenePreviews([weItem]);
    assert.equal(upgCount, 1);
    const upgradedLive = vault.get(record.id);
    assert.equal(upgradedLive.kind, 'scene-live');
    assert.equal(upgradedLive.extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.equal(upgradedLive.manifestRel, 'scene-bundle.json');
    assert.equal(upgradedLive.hasMotion, true);
    assert.equal(fs.existsSync(path.join(fakeAssets, 'stale-mask.png')), false);
    assert.equal(JSON.parse(fs.readFileSync(fakeBundle, 'utf8')).version, SCENE_BUNDLE_VERSION);
    assert.equal(vault.upgradeScenePreviews([weItem]), 0); // Idempotent

    // 3. captureSceneWithWallpaperEngine upgrades to kind='video', capturedFromWe=true, and is NEVER overwritten by upgradeScenePreviews()
    const captured = await vault.captureSceneWithWallpaperEngine(record.id, {
      sourceDir: sceneDir,
      captureFn: async ({ outputPath }) => {
        const fakeMp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0]);
        fs.writeFileSync(outputPath, fakeMp4);
        return { outputPath, sizeBytes: fakeMp4.length, width: 1920, height: 1080, fps: 30, durationSec: 10 };
      },
    });
    assert.equal(captured.kind, 'video');
    assert.equal(captured.mediaRel, 'we-capture.mp4');
    assert.equal(captured.capturedFromWe, true);
    assert.equal(captured.manifestRel, undefined);
    assert.equal(vault.upgradeScenePreviews([weItem]), 0);
    assert.equal(vault.get(record.id).kind, 'video');

    // 4. HTTP routes: /api/media/:id, /api/wallpapers/capture-status, and path traversal block on /asset/
    server = new AtelierServer({ store, vault });
    const { url } = await server.listen(0);

    const bareRes = await fetch(`${url}/api/media/${record.id}`);
    assert.equal(bareRes.status, 200);
    assert.equal(bareRes.headers.get('content-type'), 'video/mp4');

    const capStatusRes = await fetch(`${url}/api/wallpapers/capture-status`);
    assert.equal(capStatusRes.status, 200);
    const capStatus = await capStatusRes.json();
    assert.equal(typeof capStatus.available, 'boolean');
    assert.equal(typeof capStatus.interactiveDesktop, 'boolean');

    const trav1 = await fetch(`${url}/api/media/${record.id}/asset/..%2Fvault.json`);
    assert.ok(trav1.status === 403 || trav1.status === 404);
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('we-capture builds valid WE -playInWindow CLI args, compiles C# helper via csc.exe, and encodes BGRA -> MP4 via ffmpeg', async () => {
  const args = buildWallpaperEngineWindowArgs('C:\\Workshop\\12345\\project.json', {
    windowTitle: 'AtelierCapture_abc',
    width: 1920,
    height: 1080,
  });
  assert.deepEqual(args.slice(0, 3), ['-control', 'openWallpaper', '-file']);
  assert.ok(args.includes('-playInWindow'));
  assert.ok(args.includes('AtelierCapture_abc'));
  assert.ok(args.includes('-borderless'));
  assert.equal(args[args.indexOf('-width') + 1], '1920');
  assert.equal(args[args.indexOf('-height') + 1], '1080');

  const tools = detectCaptureTools();
  if (!tools.isWindows || !tools.csc || !tools.ffmpeg) return;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-we-cap-test-'));
  try {
    // 1. Compile self-contained C# capture helper cleanly via built-in .NET csc.exe
    const exePath = ensureCaptureHelper(path.join(tempDir, 'bin'), tools);
    assert.ok(fs.existsSync(exePath));
    assert.ok(fs.statSync(exePath).size > 4096);

    // 2. --check-desktop returns structured JSON
    const desktop = checkInteractiveDesktop(path.join(tempDir, 'bin'), tools);
    assert.equal(typeof desktop.interactive, 'boolean');
    assert.equal(typeof desktop.windowCount, 'number');

    // 3. Synthetic BGRA stream from compiled helper -> piped into real ffmpeg -> valid faststart H.264 MP4
    const outMp4 = path.join(tempDir, 'synthetic-loop.mp4');
    const helperProc = spawn(
      exePath,
      ['--synthetic-test', '--width', '160', '--height', '90', '--fps', '15', '--frames', '15'],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    const encoded = await encodeBgraProcessToMp4({
      sourceProc: helperProc,
      ffmpegPath: tools.ffmpeg,
      width: 160,
      height: 90,
      fps: 15,
      outputPath: outMp4,
    });
    assert.ok(fs.existsSync(encoded.outputPath));
    assert.ok(encoded.sizeBytes > 1024);
    const mp4Head = fs.readFileSync(encoded.outputPath).subarray(0, 64);
    assert.ok(mp4Head.indexOf('ftyp') >= 0, 'MP4 must contain ftyp box');
    assert.ok(fs.readFileSync(encoded.outputPath).indexOf('avc1') >= 0, 'MP4 must be H.264 avc1');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('v5 multi-layer compositor handles BG + foreground alpha, additive blend, conditional visibility, TEXS frame-0, opacity masks, puppet skinning, and v4->v5 upgrade', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-v5-comp-'));
  try {
    const makeSolidRgba = (w, h, r, g, b, a) => {
      const buf = Buffer.alloc(w * h * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = a;
      }
      return buf;
    };
    const wrapRgbaTex = (w, h, rgba, texsTail = null) => {
      const parts = [
        buildTexHeader({ format: 0, flags: texsTail ? 7 : 2, texW: w, texH: h, imgW: w, imgH: h, texbVer: 'TEXB0003' }),
        buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: w, height: h, data: rgba }] }),
      ];
      if (texsTail) parts.push(texsTail);
      return Buffer.concat(parts);
    };

    // 1. Multi-layer scene (64x64 ortho):
    // - BG: dark blue (20, 40, 80, 255)
    // - Foreground default suit (suit == "1"): red square (220, 30, 30, 255) at center (32, 32), size 20x20, with R8 opacity mask (left half 255, right half 0)
    // - Hidden alt suit (suit == "2"): bright yellow (255, 255, 0, 255) — MUST NOT render!
    // - Additive glow layer (colorBlendMode: 9): green (0, 100, 0, 255) at top-left (8, 56 in WE Y-up => top-left 0..16, 0..16 in Y-down)
    // - TEXS spritesheet overlay (2 frames: frame 0 = cyan (0, 200, 200), frame 1 = magenta (200, 0, 200)) at bottom-right (56, 8 in WE Y-up => x=48..64, y=48..64 in Y-down)
    // - UI widget layer ("Clock") — MUST be skipped!
    const sceneDir = path.join(tempDir, 'multi-scene');
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.writeFileSync(path.join(sceneDir, 'preview.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(
      path.join(sceneDir, 'project.json'),
      JSON.stringify({
        title: 'Multi-Layer Test Scene',
        type: 'scene',
        file: 'scene.json',
        preview: 'preview.jpg',
        general: {
          properties: {
            suit: { type: 'combo', value: '1' },
            enableglow: { type: 'bool', value: true },
          },
        },
      })
    );

    const bgTex = wrapRgbaTex(64, 64, makeSolidRgba(64, 64, 20, 40, 80, 255));
    const suit1Tex = wrapRgbaTex(20, 20, makeSolidRgba(20, 20, 220, 30, 30, 255));
    const suit2Tex = wrapRgbaTex(20, 20, makeSolidRgba(20, 20, 255, 255, 0, 255));
    const glowTex = wrapRgbaTex(16, 16, makeSolidRgba(16, 16, 0, 100, 0, 255));
    const clockTex = wrapRgbaTex(16, 16, makeSolidRgba(16, 16, 255, 255, 255, 255));

    // R8 opacity mask (20x20): left half = 255, right half = 0
    const maskR8 = Buffer.alloc(20 * 20);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        maskR8[y * 20 + x] = x < 10 ? 255 : 0;
      }
    }
    const maskTex = Buffer.concat([
      buildTexHeader({ format: 9, flags: 2, texW: 20, texH: 20, imgW: 20, imgH: 20, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 20, height: 20, data: maskR8 }] }),
    ]);

    // 32x16 TEXS spritesheet: frame 0 (0..16) = cyan (0, 200, 200), frame 1 (16..32) = magenta (200, 0, 200)
    const spriteRgba = Buffer.alloc(32 * 16 * 4);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 32; x++) {
        const off = (y * 32 + x) * 4;
        if (x < 16) {
          spriteRgba[off] = 0;
          spriteRgba[off + 1] = 200;
          spriteRgba[off + 2] = 200;
          spriteRgba[off + 3] = 255;
        } else {
          spriteRgba[off] = 200;
          spriteRgba[off + 1] = 0;
          spriteRgba[off + 2] = 200;
          spriteRgba[off + 3] = 255;
        }
      }
    }
    const spriteTex = wrapRgbaTex(
      32,
      16,
      spriteRgba,
      buildTexsTail({
        version: 'TEXS0003',
        gifW: 16,
        gifH: 16,
        frames: [
          { x: 0, y: 0, width: 16, height: 16, duration: 0.1 },
          { x: 16, y: 0, width: 16, height: 16, duration: 0.1 },
        ],
      })
    );

    const sceneJson = {
      general: { orthogonalprojection: { width: 64, height: 64 }, clearcolor: '0 0 0' },
      objects: [
        { id: 1, name: 'Background', visible: true, image: 'models/bg.json', origin: '32 32 0', size: '64 64' },
        {
          id: 2,
          name: 'HeroGroup',
          visible: true,
          origin: '32 32 0',
          scale: '1 1 1',
        },
        {
          id: 3,
          parent: 2,
          name: 'Suit1',
          visible: { user: { name: 'suit', condition: '1' }, value: true },
          image: 'models/suit1.json',
          origin: '0 0 0',
          size: '20 20',
          effects: [{ file: 'effects/opacity/effect.json', visible: true, passes: [{ constantshadervalues: { alpha: 1 }, textures: [null, 'masks/half_mask'] }] }],
        },
        {
          id: 4,
          parent: 2,
          name: 'Suit2Hidden',
          visible: { user: { name: 'suit', condition: '2' }, value: false },
          image: 'models/suit2.json',
          origin: '0 0 0',
          size: '20 20',
        },
        {
          id: 5,
          name: 'GlowAdditive',
          visible: { user: 'enableglow', value: true },
          colorBlendMode: 9,
          image: 'models/glow.json',
          origin: '8 56 0',
          size: '16 16',
        },
        {
          id: 6,
          name: 'NeonSignSprite',
          visible: true,
          image: 'models/sign.json',
          origin: '56 8 0',
          size: '16 16',
        },
        {
          id: 7,
          name: 'Clock',
          visible: true,
          image: 'models/clock.json',
          origin: '32 56 0',
          size: '16 16',
        },
      ],
    };

    const mkModel = (m) => Buffer.from(JSON.stringify({ material: `materials/${m}.json` }));
    const mkMat = (t) => Buffer.from(JSON.stringify({ passes: [{ blending: 'translucent', textures: [t] }] }));

    const pkg = buildSyntheticPkg([
      { name: 'scene.json', data: Buffer.from(JSON.stringify(sceneJson)) },
      { name: 'models/bg.json', data: mkModel('bg') },
      { name: 'materials/bg.json', data: mkMat('bg') },
      { name: 'materials/bg.tex', data: bgTex },
      { name: 'models/suit1.json', data: mkModel('suit1') },
      { name: 'materials/suit1.json', data: mkMat('suit1') },
      { name: 'materials/suit1.tex', data: suit1Tex },
      { name: 'models/suit2.json', data: mkModel('suit2') },
      { name: 'materials/suit2.json', data: mkMat('suit2') },
      { name: 'materials/suit2.tex', data: suit2Tex },
      { name: 'models/glow.json', data: mkModel('glow') },
      { name: 'materials/glow.json', data: mkMat('glow') },
      { name: 'materials/glow.tex', data: glowTex },
      { name: 'models/sign.json', data: mkModel('sign') },
      { name: 'materials/sign.json', data: mkMat('sign') },
      { name: 'materials/sign.tex', data: spriteTex },
      { name: 'models/clock.json', data: mkModel('clock') },
      { name: 'materials/clock.json', data: mkMat('clock') },
      { name: 'materials/clock.tex', data: clockTex },
      { name: 'materials/masks/half_mask.tex', data: maskTex },
    ]);
    fs.writeFileSync(path.join(sceneDir, 'scene.pkg'), pkg);

    // Direct decodeTexToRgba frame-0 check on spritesheet
    const decSprite = decodeTexToRgba(spriteTex, { firstFrameOnly: true });
    assert.equal(decSprite.width, 16);
    assert.equal(decSprite.height, 16);
    assert.deepEqual([...decSprite.rgba.subarray(0, 4)], [0, 200, 200, 255]);

    const res = extractSceneBackground(sceneDir);
    assert.ok(res);
    assert.equal(res.ext, '.png');
    assert.equal(res.width, 64);
    assert.equal(res.height, 64);
    assert.equal(res.spritesheet, undefined);
    assert.equal(res.compositedLayers, 4); // BG + Suit1 + GlowAdditive + NeonSignSprite (Suit2 hidden, Clock skipped)

    const dec = decodePngToRgba(res.data);
    const pxAt = (x, y) => {
      const o = (y * dec.width + x) * 4;
      return [dec.rgba[o], dec.rgba[o + 1], dec.rgba[o + 2], dec.rgba[o + 3]];
    };

    // Suit1 left half (x=26, y=32): opaque red (220, 30, 30, 255) — NOT yellow Suit2!
    assert.deepEqual(pxAt(26, 32), [220, 30, 30, 255]);
    // Suit1 right half (x=37, y=32): masked out by R8 opacity mask -> BG dark blue (20, 40, 80, 255)!
    assert.deepEqual(pxAt(37, 32), [20, 40, 80, 255]);
    // Additive glow at top-left (x=8, y=8): BG (20,40,80) + (0,100,0) = (20, 140, 80, 255)!
    assert.deepEqual(pxAt(8, 8), [20, 140, 80, 255]);
    // Spritesheet overlay at bottom-right (x=56, y=56): frame 0 cyan (0, 200, 200, 255) — NOT frame 1 magenta!
    assert.deepEqual(pxAt(56, 56), [0, 200, 200, 255]);
    // Clock area at top-center (x=32, y=8): skipped -> BG dark blue (20, 40, 80, 255)!
    assert.deepEqual(pxAt(32, 8), [20, 40, 80, 255]);

    // 2. Verify synthetic MDLV + MDLS + MDLA puppet parser (52B stride 0x01800009, 1 quad = 4 verts / 2 tris, 1 bone animated +20px X)
    const matStr = Buffer.from('materials/p.json\0', 'utf8');
    const mdlHead = Buffer.alloc(21 + matStr.length + 8);
    Buffer.from('MDLV0016\0', 'ascii').copy(mdlHead, 0);
    matStr.copy(mdlHead, 21);
    const vFmtPos = 21 + matStr.length;
    mdlHead.writeUInt32LE(0x01800009, vFmtPos);
    mdlHead.writeUInt32LE(4 * 52, vFmtPos + 4);
    const vBuf = Buffer.alloc(4 * 52);
    const quadVerts = [
      [-10, -10, 0, 1],
      [10, -10, 1, 1],
      [10, 10, 1, 0],
      [-10, 10, 0, 0],
    ];
    for (let i = 0; i < 4; i++) {
      const o = i * 52;
      vBuf.writeFloatLE(quadVerts[i][0], o);
      vBuf.writeFloatLE(quadVerts[i][1], o + 4);
      vBuf.writeInt32LE(0, o + 12); // bone 0
      vBuf.writeFloatLE(1.0, o + 28); // weight 1.0
      vBuf.writeFloatLE(quadVerts[i][2], o + 44);
      vBuf.writeFloatLE(quadVerts[i][3], o + 48);
    }
    const idxBuf = Buffer.alloc(4 + 12);
    idxBuf.writeUInt32LE(12, 0);
    [0, 1, 2, 0, 2, 3].forEach((vi, k) => idxBuf.writeUInt16LE(vi, 4 + k * 2));
    const mdlsBuf = Buffer.alloc(9 + 4 + 4 + 1 + 4 + 4 + 4 + 64 + 1);
    Buffer.from('MDLS0002\0', 'ascii').copy(mdlsBuf, 0);
    mdlsBuf.writeUInt32LE(1, 13); // boneCount = 1
    mdlsBuf.writeInt32LE(-1, 22); // parent = -1
    mdlsBuf.writeUInt32LE(64, 26); // matBytes = 64
    const idMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    idMat.forEach((mv, k) => mdlsBuf.writeFloatLE(mv, 30 + k * 4));
    const parsedMdl = parseMdlPuppet(Buffer.concat([mdlHead, vBuf, idxBuf, mdlsBuf]));
    assert.ok(parsedMdl);
    assert.equal(parsedMdl.vCount, 4);
    assert.equal(parsedMdl.indices.length, 6);
    assert.equal(parsedMdl.bones.length, 1);

    // 3. v4 -> v5 upgrade upgrades v4 scene-image while preserving capturedFromWe & native video
    const vaultDir = path.join(tempDir, 'vault-v5');
    const vault = new WallpaperVault(vaultDir);
    vault.load();
    const weItem = {
      sourceKey: 'we-ws-555001',
      workshopId: '555001',
      title: 'Multi-Layer Test Scene',
      type: 'scene',
      folderDir: sceneDir,
      previewPath: path.join(sceneDir, 'preview.jpg'),
    };
    const v4ItemDir = path.join(vaultDir, 'we-ws-555001');
    const capItemDir = path.join(vaultDir, 'we-ws-555002');
    fs.mkdirSync(v4ItemDir, { recursive: true });
    fs.mkdirSync(capItemDir, { recursive: true });
    fs.writeFileSync(path.join(v4ItemDir, 'scene-bg.png'), encodeRgbaToPng(makeSolidRgba(64, 64, 20, 40, 80, 255), 64, 64, 64));
    fs.writeFileSync(path.join(capItemDir, 'we-capture.mp4'), Buffer.from('CAPTURED_MP4'));
    vault.items = [
      {
        id: 'we-ws-555001',
        sourceKey: 'we-ws-555001',
        workshopId: '555001',
        title: 'Multi-Layer Test Scene',
        kind: 'scene-image',
        originalType: 'scene',
        mediaRel: 'scene-bg.png',
        previewRel: 'preview.jpg',
        sizeBytes: 100,
        width: 64,
        height: 64,
        extractorVersion: 4,
      },
      {
        id: 'we-ws-555002',
        sourceKey: 'we-ws-555002',
        workshopId: '555002',
        title: 'Captured Scene',
        kind: 'video',
        originalType: 'scene',
        mediaRel: 'we-capture.mp4',
        previewRel: 'preview.jpg',
        capturedFromWe: true,
        extractorVersion: 4,
      },
    ];
    vault.save();

    const upgradedCount = vault.upgradeScenePreviews([weItem, { ...weItem, sourceKey: 'we-ws-555002', workshopId: '555002' }]);
    assert.equal(upgradedCount, 1);
    assert.equal(vault.get('we-ws-555001').extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.equal(vault.get('we-ws-555001').kind, 'scene-live');
    assert.equal(vault.get('we-ws-555001').manifestRel, 'scene-bundle.json');
    assert.equal(vault.get('we-ws-555001').hasMotion, true);
    assert.equal(vault.get('we-ws-555002').kind, 'video');
    assert.equal(vault.get('we-ws-555002').capturedFromWe, true);
    assert.equal(vault.upgradeScenePreviews([weItem]), 0); // Idempotent

    // 4. resolveSceneEntryFile prefers project.json over scene.pkg
    assert.equal(path.basename(resolveSceneEntryFile(sceneDir)), 'project.json');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('real Workshop v8 live scene fixture check (authored audioWidgets, truthful audio gating, Hero X / Navia / Lonely Cat / Edgerunners / Frieren-Pagoda / Summer / Ado / Arknights)', () => {
  const scan = scanWallpaperEngineLibrary();
  const byId = (id) => scan.items.find((i) => i.workshopId === id);
  const lonely = byId('3299228616');
  const bonfire = byId('2325500626');
  const heroX = byId('3465847096');
  const navia = byId('3120893874');
  const grass = byId('3232161614');
  const summer = byId('3000562427');
  const frieren = byId('3426865175');
  const cyberpunk = byId('2885492021');
  const ado = byId('3531765756');
  const arknights = byId('3774938573');
  const elden = byId('2523184763');
  const alpine = byId('3269762902');
  if (!lonely || !bonfire) return;

  // 1. Verify discovery audio-sync & motion metadata on real Workshop items
  assert.equal(lonely.supportsAudioSync, true);
  assert.equal(lonely.hasMotion, true);
  assert.equal(lonely.audioMeta.supported, true);
  assert.equal(lonely.audioMeta.style, 'bars');
  assert.equal(lonely.audioMeta.visualizerType, 'bars');
  assert.equal(lonely.audioMeta.widgetCount, 1);
  assert.equal(lonely.audioMeta.barCount, 35);
  assert.ok(lonely.audioMeta.colors.includes('#FFFFFF'));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-real-v8-'));
  try {
    // Lonely Cat -> v8 scene-live with Bar 1 parented under Clock Layer 1 (negative scale, rot PI, SHAPE 9, TRANSPARENCY 4)
    const lonelyRes = extractSceneBundle(lonely.folderDir, path.join(tempDir, 'lonely'));
    assert.equal(lonelyRes.kind, 'scene-live');
    assert.equal(lonelyRes.manifestRel, 'scene-bundle.json');
    assert.equal(lonelyRes.width, 2560);
    assert.equal(lonelyRes.height, 1440);
    assert.equal(lonelyRes.hasMotion, true);
    assert.equal(lonelyRes.supportsAudioSync, true);
    assert.equal(lonelyRes.bundle.version, SCENE_BUNDLE_VERSION);
    assert.equal(lonelyRes.bundle.compositeMode, 'base-plus-fx');
    assert.equal(lonelyRes.bundle.baseImage, lonelyRes.mediaRel);
    assert.ok(lonelyRes.bundle.baseEffects.length >= 2, 'Lonely Cat should preserve real shader effects');
    assert.ok(lonelyRes.bundle.particles.length >= 1, 'Lonely Cat should extract particle emitters');
    assert.equal(lonelyRes.bundle.audioReactive.style, 'bars');
    assert.equal(lonelyRes.bundle.audioReactive.visualizerType, 'bars');
    assert.equal(lonelyRes.bundle.audioReactive.hasAuthoredWidgets, true);
    assert.equal(lonelyRes.bundle.audioWidgets.length, 1);
    const catBar = lonelyRes.bundle.audioWidgets[0];
    assert.equal(catBar.kind, 'shader-bars');
    assert.equal(catBar.name, 'Bar 1');
    assert.equal(catBar.rawShapeCode, 9);
    assert.equal(catBar.shape, 'mirrored-bars');
    assert.equal(catBar.resolution, 16);
    assert.equal(catBar.barCount, 35);
    assert.equal(catBar.rawTransparencyCode, 4);
    assert.equal(catBar.transparencyMode, 'intersect');
    assert.equal(catBar.blending, 'additive');
    assert.equal(catBar.colorHex, '#FFFFFF');
    assert.ok(catBar.scale[0] < 0, 'Lonely Cat Bar 1 must preserve negative X scale flip');
    assert.ok(Math.abs(catBar.origin[0] - 1917.23) < 2 && Math.abs(catBar.origin[1] - 439.42) < 2);
    assert.ok(Math.abs(catBar.rotation - Math.PI) < 0.02);

    // Dark Souls Bonfire -> stays untouched pure scene-spritesheet
    const bonfireRes = extractSceneBundle(bonfire.folderDir, path.join(tempDir, 'bonfire'));
    assert.equal(bonfireRes.kind, 'scene-spritesheet');
    assert.equal(bonfireRes.width, 770);
    assert.equal(bonfireRes.height, 370);
    assert.equal(bonfireRes.spritesheet.frames.length, 16);

    // Hero X -> v8 scene-live with authored SHAPE 7 mirrored-bars (cyan #62FFFF, 121.23 bars) + audio-reactive chromatic aberration
    if (heroX) {
      assert.equal(heroX.supportsAudioSync, true);
      assert.equal(heroX.audioMeta.style, 'bars');
      const heroRes = extractSceneBundle(heroX.folderDir, path.join(tempDir, 'herox'));
      assert.equal(heroRes.kind, 'scene-live');
      assert.equal(heroRes.width, 1366);
      assert.equal(heroRes.height, 768);
      assert.equal(heroRes.bundle.compositeMode, 'base-plus-fx');
      assert.equal(heroRes.bundle.audioWidgets.length, 1);
      const heroBar = heroRes.bundle.audioWidgets[0];
      assert.equal(heroBar.kind, 'shader-bars');
      assert.equal(heroBar.rawShapeCode, 7);
      assert.equal(heroBar.shape, 'mirrored-bars');
      assert.equal(heroBar.colorHex, '#62FFFF');
      assert.equal(heroBar.barCount, 121.23);
      assert.equal(heroBar.blending, 'additive');
      assert.equal(heroBar.transparencyMode, 'preserve');
      assert.equal(heroBar.clipLow, true);
      const chromFx = heroRes.bundle.baseEffects.find((e) => e.type === 'chromatic');
      assert.ok(chromFx, 'Hero X chromatic_aberration must map to canonical chromatic effect');
      assert.equal(chromFx.audio.reactive, true);
      assert.ok(Math.abs(chromFx.params.rOffset + 0.094) < 0.005);
      assert.ok(Math.abs(chromFx.params.gOffset - 0.094) < 0.005);
      const dec = decodePngToRgba(fs.readFileSync(heroRes.filePath));
      const o = (220 * dec.width + 660) * 4;
      assert.equal(dec.rgba[o + 3], 255);
    }

    // Navia -> rotated vertical SHAPE 7 audio bars resolving user prop audiobarcolor (#66A0EF) + masked audio pulse
    if (navia) {
      assert.equal(navia.supportsAudioSync, true);
      assert.equal(navia.audioMeta.style, 'bars');
      const naviaRes = extractSceneBundle(navia.folderDir, path.join(tempDir, 'navia'));
      assert.equal(naviaRes.kind, 'scene-live');
      assert.equal(naviaRes.bundle.audioWidgets.length, 1);
      const navBar = naviaRes.bundle.audioWidgets[0];
      assert.equal(navBar.kind, 'shader-bars');
      assert.equal(navBar.rawShapeCode, 7);
      assert.equal(navBar.shape, 'mirrored-bars');
      assert.equal(navBar.barCount, 64);
      assert.equal(navBar.colorHex, '#66A0EF');
      assert.equal(navBar.clipHigh, true);
      assert.ok(Math.abs(navBar.rotation + 1.5654) < 0.02, 'Navia bar must preserve -90deg rotation');
      assert.ok(naviaRes.bundle.baseEffects.some((e) => e.type === 'pulse' && e.audio.reactive === true));
      assert.ok(naviaRes.bundle.baseEffects.some((e) => e.type === 'shake' && e.audio.reactive === false));
    }

    // grass -> stays untouched embedded MP4 video
    if (grass) {
      const grassRes = extractSceneBundle(grass.folderDir, path.join(tempDir, 'grass'));
      assert.equal(grassRes.kind, 'video');
      assert.equal(grassRes.mediaRel, 'media.mp4');
    }

    // Summer in the City -> Media Integration + audio-reactive firefly particles (effects-only, NO fake bars!)
    if (summer) {
      assert.equal(summer.supportsAudioSync, true);
      assert.equal(summer.supportsMediaIntegration, true);
      assert.equal(summer.audioMeta.style, 'effects-only');
      const summerRes = extractSceneBundle(summer.folderDir, path.join(tempDir, 'summer'));
      assert.equal(summerRes.kind, 'scene-live');
      assert.equal(summerRes.bundle.version, SCENE_BUNDLE_VERSION);
      assert.equal(summerRes.bundle.compositeMode, 'base-plus-fx');
      assert.equal(summerRes.supportsAudioSync, true);
      assert.equal(summerRes.supportsMediaIntegration, true);
      assert.equal(summerRes.audioMeta.style, 'effects-only');
      assert.equal(summerRes.audioMeta.visualizerType, 'pulse');
      assert.equal(summerRes.bundle.audioWidgets.length, 0);
      assert.equal(summerRes.bundle.audioReactive.hasAudioEffects, true);
      assert.ok(summerRes.bundle.particles.some((p) => p.audio?.reactive === true));
    }

    // Frieren-Pagoda -> puppet scene uses base-plus-fx + parallax + particles + Workshop pulse_ mapped to audio-reactive pulse
    if (frieren) {
      assert.equal(frieren.supportsAudioSync, true);
      assert.equal(frieren.audioMeta.style, 'effects-only');
      const frierenRes = extractSceneBundle(frieren.folderDir, path.join(tempDir, 'frieren'));
      assert.equal(frierenRes.kind, 'scene-live');
      assert.equal(frierenRes.bundle.version, SCENE_BUNDLE_VERSION);
      assert.equal(frierenRes.bundle.compositeMode, 'base-plus-fx');
      assert.equal(frierenRes.bundle.stats.hasPuppets, true);
      assert.equal(frierenRes.bundle.camera.parallax, true);
      assert.ok(frierenRes.bundle.particles.length >= 1);
      assert.equal(frierenRes.audioMeta.style, 'effects-only');
      assert.equal(frierenRes.audioMeta.visualizerType, 'pulse');
      assert.equal(frierenRes.bundle.audioWidgets.length, 0);
      const pulseFx = frierenRes.bundle.baseEffects.find((e) => e.type === 'pulse' && e.audio?.reactive === true);
      assert.ok(pulseFx, 'Frieren-Pagoda workshop pulse_ must map to audio-reactive pulse in baseEffects');
      assert.ok(Array.isArray(pulseFx.params.tintHigh) && pulseFx.params.tintHigh[0] > 0.7);
      assert.ok(Array.isArray(pulseFx.params.tintLow));
      assert.ok(pulseFx.maskSrc && pulseFx.maskSrc.startsWith('assets/mask-'));
    }

    // Cyberpunk Edgerunners -> grouped scripted-bars widget with 9 individual solidlayer bars
    if (cyberpunk) {
      assert.equal(cyberpunk.supportsAudioSync, true);
      assert.equal(cyberpunk.audioMeta.style, 'scripted-bars');
      const cpRes = extractSceneBundle(cyberpunk.folderDir, path.join(tempDir, 'cyberpunk'));
      assert.equal(cpRes.kind, 'scene-live');
      assert.equal(cpRes.bundle.version, SCENE_BUNDLE_VERSION);
      assert.equal(cpRes.bundle.compositeMode, 'base-plus-fx');
      assert.equal(cpRes.supportsAudioSync, true);
      assert.equal(cpRes.audioMeta.style, 'scripted-bars');
      assert.equal(cpRes.bundle.audioWidgets.length, 1);
      const scripted = cpRes.bundle.audioWidgets[0];
      assert.equal(scripted.kind, 'scripted-bars');
      assert.equal(scripted.bars.length, 9);
      assert.equal(scripted.bars[0].axis, 'y');
      assert.equal(scripted.bars[0].alignment, 'bottomleft');
      assert.equal(scripted.bars[0].smoothing, 3);
      assert.equal(scripted.bars[0].origin[1], 348);
    }

    // Ado Music Wallpaper -> STRICTLY supportsAudioSync=false (tags:['Music'] + .mp3 sound is NOT audio-reactive!)
    if (ado) {
      assert.equal(ado.supportsAudioSync, false);
      assert.equal(ado.audioMeta.style, 'none');
      assert.equal(ado.audioMeta.visualizerType, 'none');
      assert.equal(ado.audioMeta.widgetCount, 0);
      const adoRes = extractSceneBundle(ado.folderDir, path.join(tempDir, 'ado'));
      assert.equal(adoRes.kind, 'scene-live');
      assert.equal(adoRes.bundle.version, SCENE_BUNDLE_VERSION);
      assert.equal(adoRes.supportsAudioSync, false);
      assert.equal(adoRes.audioMeta.style, 'none');
      assert.equal(adoRes.bundle.audioWidgets.length, 0);
      assert.ok(adoRes.bundle.baseEffects.every((e) => e.audio.reactive === false));
      assert.ok(adoRes.bundle.particles.every((p) => p.audio.reactive === false));
      assert.ok(adoRes.bundle.baseEffects.length >= 2);
      assert.equal(adoRes.bundle.particles.length, 2);
      assert.equal(adoRes.bundle.particles[0].spritesheet.frames.length, 4);
      assert.equal(adoRes.bundle.particles[0].animationMode, 'randomframe');
      assert.equal(adoRes.bundle.particles[0].sizeExponent, 2);
      assert.deepEqual(adoRes.bundle.particles[0].angularVelocityMax, [5, 5, 5]);
    }

    // Arknights Endfield Sue -> STRICTLY supportsAudioSync=false (unused audiobar props + .mp3 sound is NOT audio-reactive!)
    if (arknights) {
      assert.equal(arknights.supportsAudioSync, false);
      assert.equal(arknights.audioMeta.style, 'none');
      assert.equal(arknights.audioMeta.visualizerType, 'none');
      const arkRes = extractSceneBundle(arknights.folderDir, path.join(tempDir, 'arknights'));
      assert.equal(arkRes.kind, 'scene-live');
      assert.equal(arkRes.supportsAudioSync, false);
      assert.equal(arkRes.bundle.audioWidgets.length, 0);
      assert.ok(arkRes.bundle.baseEffects.every((e) => e.audio.reactive === false));
      assert.ok(arkRes.bundle.particles.every((p) => p.audio.reactive === false));
    }

    // Elden Ring -> godrays/waterwaves/waterflow + capped diversified particles, no audio sync
    if (elden) {
      assert.equal(elden.supportsAudioSync, false);
      const eldenRes = extractSceneBundle(elden.folderDir, path.join(tempDir, 'elden'));
      assert.equal(eldenRes.kind, 'scene-live');
      assert.equal(eldenRes.bundle.version, SCENE_BUNDLE_VERSION);
      assert.equal(eldenRes.supportsAudioSync, false);
      assert.ok(eldenRes.bundle.baseEffects.length >= 2);
      assert.ok(eldenRes.bundle.particles.length >= 4 && eldenRes.bundle.particles.length <= 12);
    }

    // Alpine Village w lofi -> puppet scene, title 'lofi' + .mp3 sound MUST NOT trigger audio sync
    if (alpine) {
      assert.equal(alpine.supportsAudioSync, false);
      const alpineRes = extractSceneBundle(alpine.folderDir, path.join(tempDir, 'alpine'));
      assert.equal(alpineRes.kind, 'scene-live');
      assert.equal(alpineRes.bundle.compositeMode, 'base-plus-fx');
      assert.equal(alpineRes.bundle.camera.parallax, true);
      assert.equal(alpineRes.supportsAudioSync, false);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('video-optimizer builds safe ffmpeg Eco/Thumbnail/Spritesheet args and vault converts + reverts spritesheet losslessly', async () => {
  const ecoArgs = buildEcoVideoArgs('/tmp/in.mp4', '/tmp/out.mp4');
  assert.equal(ecoArgs.includes('-an'), true);
  assert.equal(ecoArgs.includes('libx264'), true);
  assert.equal(ecoArgs.includes('yuv420p'), true);
  assert.equal(ecoArgs.includes('+faststart'), true);
  assert.equal(ecoArgs.includes('23'), true);
  const vfIdx = ecoArgs.indexOf('-vf');
  assert.equal(vfIdx >= 0 && ecoArgs[vfIdx + 1].includes("scale='min(1920,iw)'") && ecoArgs[vfIdx + 1].includes('fps=30'), true);

  const lowProfileArgs = buildEcoVideoArgs('/tmp/in.mp4', '/tmp/out.mp4', { profile: 'eco-720p24' });
  assert.equal(lowProfileArgs.includes('25'), true);
  const lowVf = lowProfileArgs[lowProfileArgs.indexOf('-vf') + 1];
  assert.equal(lowVf.includes('1280') && lowVf.includes('720') && lowVf.includes('fps=24'), true);

  const thumbArgs = buildThumbnailArgs('/tmp/in.mp4', '/tmp/thumb.jpg');
  assert.equal(thumbArgs.includes('-frames:v'), true);
  assert.equal(thumbArgs[thumbArgs.indexOf('-vf') + 1].includes('480'), true);

  const ssArgs = buildSpritesheetVideoArgs({
    frameWidth: 320,
    frameHeight: 180,
    inputFps: 12,
    outputPath: '/tmp/ss.mp4',
    profile: 'balanced-1080p30',
  });
  assert.equal(ssArgs.includes('rawvideo'), true);
  assert.equal(ssArgs.includes('rgba'), true);
  assert.equal(ssArgs.includes('320x180'), true);

  // Vault enrichment + ecoRecommended threshold + spritesheet-to-video + revert
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-eco-vault-'));
  try {
    const vault = new WallpaperVault(tempDir);
    vault.load();

    // Seed a synthetic 64x32 PNG spritesheet (2 frames of 32x32)
    const ssDir = path.join(tempDir, 'ss-1');
    fs.mkdirSync(ssDir, { recursive: true });
    const rgba = Buffer.alloc(64 * 32 * 4);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 64; x++) {
        const o = (y * 64 + x) * 4;
        rgba[o] = x < 32 ? 220 : 40;
        rgba[o + 1] = x < 32 ? 80 : 180;
        rgba[o + 2] = 240;
        rgba[o + 3] = 255;
      }
    }
    const pngBuf = encodeRgbaToPng(rgba, 64, 64, 32);
    fs.writeFileSync(path.join(ssDir, 'scene-bg.png'), pngBuf);

    // Seed heavy video record (> 15 MiB metadata) to verify ecoRecommended flag
    const heavyDir = path.join(tempDir, 'vid-heavy');
    fs.mkdirSync(heavyDir, { recursive: true });
    fs.writeFileSync(path.join(heavyDir, 'media.mp4'), Buffer.alloc(2048, 1));

    vault.items = [
      {
        id: 'ss-1',
        sourceKey: 'ss-1',
        title: 'Pixel Bonfire',
        kind: 'scene-spritesheet',
        mediaRel: 'scene-bg.png',
        previewRel: 'scene-bg.png',
        sizeBytes: pngBuf.length,
        width: 32,
        height: 32,
        spritesheet: {
          atlasWidth: 64,
          atlasHeight: 32,
          frames: [
            { x: 0, y: 0, width: 32, height: 32, duration: 0.1 },
            { x: 32, y: 0, width: 32, height: 32, duration: 0.1 },
          ],
        },
      },
      {
        id: 'vid-heavy',
        sourceKey: 'vid-heavy',
        title: 'Heavy 4K Video',
        kind: 'video',
        mediaRel: 'media.mp4',
        previewRel: '',
        sizeBytes: ECO_RECOMMENDED_BYTES + 1024,
      },
    ];
    vault.save();

    const listed = vault.list();
    const listedHeavy = listed.find((i) => i.id === 'vid-heavy');
    const listedSs = listed.find((i) => i.id === 'ss-1');
    assert.equal(listedHeavy.ecoRecommended, true);
    assert.equal(listedHeavy.ecoOptimized, false);
    assert.equal(listedSs.ecoRecommended, false);

    // Real ffmpeg spritesheet-to-video roundtrip when ffmpeg is available on host (otherwise mocked)
    const convertOpts = isFfmpegAvailable()
      ? { profile: 'eco-720p24' }
      : {
          profile: 'eco-720p24',
          spritesheetFn: async ({ outputPath, inputPath }) => {
            const fakeMp4 = Buffer.concat([Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), Buffer.alloc(1500, 7)]);
            fs.writeFileSync(outputPath, fakeMp4);
            const origSize = fs.statSync(inputPath).size;
            return { outputPath, originalSizeBytes: origSize, ecoSizeBytes: fakeMp4.length, savedBytes: Math.max(0, origSize - fakeMp4.length) };
          },
        };

    const converted = await vault.convertWallpaperToVideo('ss-1', convertOpts);
    assert.equal(converted.kind, 'video');
    assert.equal(converted.mediaRel, 'eco-media.mp4');
    assert.equal(converted.convertedToVideo, true);
    assert.equal(converted.ecoOptimized, true);
    assert.equal(converted.videoProfile, 'eco-720p24');
    assert.equal(converted.originalKind, 'scene-spritesheet');
    assert.equal(fs.existsSync(path.join(ssDir, 'eco-media.mp4')), true);
    assert.equal(fs.existsSync(path.join(ssDir, 'scene-bg.png')), true, 'original spritesheet PNG must stay untouched on disk');
    if (isFfmpegAvailable()) {
      const mp4Head = fs.readFileSync(path.join(ssDir, 'eco-media.mp4')).subarray(4, 8).toString('ascii');
      assert.equal(mp4Head, 'ftyp');
    }

    // Revert restores exact original scene-spritesheet + frames and removes eco-media.mp4
    const rev = vault.revertEcoOptimization('ss-1');
    assert.equal(rev.reverted, true);
    assert.equal(rev.item.kind, 'scene-spritesheet');
    assert.equal(rev.item.mediaRel, 'scene-bg.png');
    assert.equal(rev.item.ecoOptimized, false);
    assert.equal(rev.item.convertedToVideo, false);
    assert.equal(rev.item.spritesheet.frames.length, 2);
    assert.equal(fs.existsSync(path.join(ssDir, 'eco-media.mp4')), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('parseWindowsProbeOutput parses PowerShell TSV, reg.exe query, JSON, running WE processes, and filters non-path noise', () => {
  // 1. PowerShell TSV output covering all 5 registry keys + running wallpaper64.exe + casing dedup
  const psTsv = [
    'REG\tHKCU_STEAM\tSteamPath\tc:/program files (x86)/steam',
    'REG\tHKCU_STEAM\tSteamExe\tc:/program files (x86)/steam/steam.exe',
    'REG\tHKLM_STEAM32\tInstallPath\tC:\\Program Files (x86)\\Steam',
    'REG\tHKLM_STEAM64\tInstallPath\tD:\\Games\\Steam',
    'REG\tUNINSTALL_431960\tInstallLocation\tD:\\SteamLibrary\\steamapps\\common\\wallpaper_engine',
    'REG\tUNINSTALL_431960\tDisplayIcon\tC:\\Program Files (x86)\\Steam\\steam\\games\\431960.ico',
    'REG\tUNINSTALL_431960\tUninstallString\t"C:\\Program Files (x86)\\Steam\\steam.exe" steam://uninstall/431960',
    'REG\tHKCU_WE\tinstallPath\t"E:\\Games\\Wallpaper Engine\\wallpaper64.exe" -silent',
    'REG\tHKCU_WE\tconfigPath\tE:\\Games\\Wallpaper Engine\\config.json',
    'REG\tHKCU_WE\tinitialVersion\t2.4.82',
    'REG\tHKCU_WE\tsomeHash\tfe38490da555adbe233ca450e17727434c98e700cc12bd1e19087176043cc47f',
    'REG\tHKCU_WE\thomepage\thttps://www.wallpaperengine.io/',
    'PROC\twallpaper64\tF:\\Portable\\Wallpaper Engine\\wallpaper64.exe',
  ].join('\n');

  const parsedTs = parseWindowsProbeOutput(psTsv);
  assert.deepEqual(parsedTs.steamRoots, [
    'C:\\Program Files (x86)\\Steam',
    'D:\\Games\\Steam',
    'D:\\SteamLibrary',
  ]);
  assert.deepEqual(parsedTs.wallpaperEngineDirs, [
    'D:\\SteamLibrary\\steamapps\\common\\wallpaper_engine',
    'E:\\Games\\Wallpaper Engine',
    'F:\\Portable\\Wallpaper Engine',
  ]);
  assert.deepEqual(parsedTs.runningProcesses, [
    'F:\\Portable\\Wallpaper Engine\\wallpaper64.exe',
  ]);
  assert.equal(
    parsedTs.wallpaperEngineDirs.some((d) => /steam[\\/]games/i.test(d)),
    false,
    'Steam .ico icon folder must never be misclassified as a Wallpaper Engine dir'
  );

  // 2. Standard `reg.exe query` output parsing
  const regQueryText = `
HKEY_CURRENT_USER\\Software\\Valve\\Steam
    SteamPath    REG_SZ    c:/steam
    SteamExe    REG_SZ    c:/steam/steam.exe

HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Valve\\Steam
    InstallPath    REG_SZ    C:\\Steam

HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 431960
    InstallLocation    REG_SZ    G:\\SteamLibrary\\steamapps\\common\\wallpaper_engine
    DisplayIcon    REG_SZ    "G:\\SteamLibrary\\steamapps\\common\\wallpaper_engine\\launcher.exe",0

HKEY_CURRENT_USER\\Software\\WallpaperEngine
    installPath    REG_SZ    H:\\Wallpaper Engine\\wallpaper32.exe
`;
  const parsedReg = parseWindowsProbeOutput(regQueryText);
  assert.deepEqual(parsedReg.steamRoots, ['C:\\Steam', 'G:\\SteamLibrary']);
  assert.deepEqual(parsedReg.wallpaperEngineDirs, [
    'G:\\SteamLibrary\\steamapps\\common\\wallpaper_engine',
    'H:\\Wallpaper Engine',
  ]);

  // 3. probeWindowsWallpaperEngineHost: PowerShell fails -> falls back to reg.exe cleanly; both fail -> safe empty result
  let calls = 0;
  const fallbackProbe = probeWindowsWallpaperEngineHost({
    platform: 'win32',
    execImpl: (cmd) => {
      calls++;
      if (cmd === 'powershell.exe') throw new Error('powershell disabled');
      return regQueryText;
    },
  });
  assert.equal(calls, 2);
  assert.equal(fallbackProbe.probeSource, 'reg');
  assert.deepEqual(fallbackProbe.steamRoots, ['C:\\Steam', 'G:\\SteamLibrary']);

  const failedProbe = probeWindowsWallpaperEngineHost({
    platform: 'win32',
    execImpl: () => {
      throw new Error('blocked');
    },
  });
  assert.equal(failedProbe.probeSource, 'unavailable');
  assert.deepEqual(failedProbe.steamRoots, []);
  assert.deepEqual(failedProbe.wallpaperEngineDirs, []);

  // Non-Windows skips cleanly
  const nonWinProbe = probeWindowsWallpaperEngineHost({ platform: 'linux' });
  assert.equal(nonWinProbe.probeSource, 'non-windows');
  assert.deepEqual(nonWinProbe.steamRoots, []);

  // Pure helper checks
  assert.equal(normalizeDiscoveryPath('c:/program files/steam/', 'win32'), 'C:\\program files\\steam');
  assert.equal(
    normalizePathKey('C:\\Program Files (x86)\\Steam\\', 'win32'),
    normalizePathKey('c:/program files (x86)/steam', 'win32')
  );
  assert.equal(
    inferSteamRootFromPath('D:\\Games\\SteamLibrary\\steamapps\\workshop\\content\\431960\\123456', 'win32'),
    'D:\\Games\\SteamLibrary'
  );
});

test('parseWallpaperEngineConfig extracts multi-user active desktop wallpapers, playlists, custom project folders, and inferred Steam roots', () => {
  const sampleConfig = {
    '?installdirectory': 'E:/Apps/Wallpaper Engine',
    testuser: {
      general: {
        wallpaperconfig: {
          selectedwallpapers: {
            Monitor0: { file: 'G:/SteamLibrary/steamapps/workshop/content/431960/2841366957/project.json' },
            Monitor1: { file: 'H:/CustomProjects/rainy_desk/project.json' },
          },
        },
        playlists: [
          {
            name: 'Night Vibes',
            items: [
              'G:/SteamLibrary/steamapps/workshop/content/431960/111222333/project.json',
              'H:/PlaylistClips/synthwave_road/project.json',
            ],
          },
        ],
        browser: {
          folders: [
            { title: 'Favorites', items: { 'H:/FolderWallpapers/aurora_sky/project.json': 1 } },
          ],
        },
        editor: {
          recentfiles: ['H:/MyEdits/cyber_city/project.json'],
        },
      },
    },
  };

  const parsed = parseWallpaperEngineConfig(sampleConfig, 'win32');
  assert.equal(parsed.activeIds.has('2841366957'), true);
  assert.equal(parsed.activeIds.has('111222333'), false, 'playlist items should not be falsely marked active');
  assert.equal(parsed.activePaths.has(path.normalize('H:/CustomProjects/rainy_desk/project.json').toLowerCase()), true);
  assert.deepEqual(parsed.installDirectories, ['E:\\Apps\\Wallpaper Engine']);
  assert.deepEqual(parsed.inferredSteamRoots, ['G:\\SteamLibrary']);
  assert.equal(parsed.playlistPaths.length, 2);
  assert.ok(parsed.projectDirs.includes('H:\\CustomProjects\\rainy_desk'));
  assert.ok(parsed.projectDirs.includes('H:\\PlaylistClips\\synthwave_road'));
  assert.ok(parsed.projectDirs.includes('H:\\FolderWallpapers\\aurora_sky'));
  assert.ok(parsed.projectDirs.includes('H:\\MyEdits\\cyber_city'));
});

test('multi-drive SteamLibrary + Workshop 431960 + standalone WE folder + config.json playlist auto-discovery', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-multidrive-'));
  try {
    const driveC = path.join(tempDir, 'DriveC');
    const driveD = path.join(tempDir, 'DriveD');
    const driveE = path.join(tempDir, 'DriveE');
    const driveF = path.join(tempDir, 'DriveF');

    // Drive C: Program Files (x86)\Steam with libraryfolders.vdf pointing to DriveF\CustomSteamLib
    const steamC = path.join(driveC, 'Program Files (x86)', 'Steam');
    const steamF = path.join(driveF, 'CustomSteamLib');
    fs.mkdirSync(path.join(steamC, 'steamapps'), { recursive: true });
    fs.mkdirSync(path.join(steamF, 'steamapps', 'workshop', 'content', '431960', '500001'), { recursive: true });
    fs.writeFileSync(
      path.join(steamC, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders" { "0" { "path" "${steamC.replace(/\\/g, '\\\\')}" } "1" { "path" "${steamF.replace(/\\/g, '\\\\')}" } }`,
      'utf8'
    );
    const wsItemF = path.join(steamF, 'steamapps', 'workshop', 'content', '431960', '500001');
    fs.writeFileSync(path.join(wsItemF, 'project.json'), JSON.stringify({ title: 'VDF Library Fog', type: 'video', file: 'fog.mp4' }));
    fs.writeFileSync(path.join(wsItemF, 'fog.mp4'), Buffer.from('MP4'));

    // Drive D: Games\SteamLibrary with Workshop 431960 (NOT in VDF — found via multi-drive scan!)
    const steamD = path.join(driveD, 'Games', 'SteamLibrary');
    const wsItemD = path.join(steamD, 'steamapps', 'workshop', 'content', '431960', '500002');
    fs.mkdirSync(wsItemD, { recursive: true });
    fs.writeFileSync(path.join(wsItemD, 'project.json'), JSON.stringify({ title: 'Drive D Ocean Loop', type: 'video', file: 'ocean.mp4' }));
    fs.writeFileSync(path.join(wsItemD, 'ocean.mp4'), Buffer.from('MP4'));

    // Drive F external custom playlist project referenced by standalone WE config.json
    const playlistProjDir = path.join(driveF, 'PlaylistCustom', 'neon_grid');
    fs.mkdirSync(playlistProjDir, { recursive: true });
    fs.writeFileSync(path.join(playlistProjDir, 'project.json'), JSON.stringify({ title: 'Neon Grid Playlist', type: 'web', file: 'index.html' }));
    fs.writeFileSync(path.join(playlistProjDir, 'index.html'), '<html><body>Grid</body></html>');

    // Drive E: Standalone non-Steam WE folder under Games\Wallpaper Engine
    const standaloneWe = path.join(driveE, 'Games', 'Wallpaper Engine');
    const myProjDir = path.join(standaloneWe, 'projects', 'myprojects', 'aurora_loop');
    fs.mkdirSync(myProjDir, { recursive: true });
    fs.writeFileSync(path.join(standaloneWe, 'wallpaper64.exe'), Buffer.from('MZ'));
    fs.writeFileSync(path.join(myProjDir, 'project.json'), JSON.stringify({ title: 'Standalone Aurora', type: 'video', file: 'aurora.webm' }));
    fs.writeFileSync(path.join(myProjDir, 'aurora.webm'), Buffer.from('WEBM'));
    fs.writeFileSync(
      path.join(standaloneWe, 'config.json'),
      JSON.stringify({
        '?installdirectory': standaloneWe,
        player1: {
          general: {
            wallpaperconfig: {
              selectedwallpapers: {
                Monitor0: { file: path.join(wsItemD, 'project.json') },
              },
            },
            playlists: [
              { name: 'Chill', items: [path.join(playlistProjDir, 'project.json')] },
            ],
          },
        },
      })
    );

    // Drive E decoy empty folder (no WE markers -> MUST be ignored!)
    const decoyWe = path.join(driveE, 'Wallpaper Engine');
    fs.mkdirSync(decoyWe, { recursive: true });
    assert.equal(isWallpaperEngineInstallDir(standaloneWe), true);
    assert.equal(isWallpaperEngineInstallDir(decoyWe), false);

    // Pure drive helpers check
    const mockDrives = getMountedWindowsDrives({
      driveLetters: ['C', 'D', 'E', 'Z'],
      existsSync: (p) => p === 'C:\\' || p === 'E:\\',
    });
    assert.deepEqual(mockDrives, ['C:\\', 'E:\\']);
    const candidates = buildMultiDriveCandidates(['C:\\', 'D:\\'], 'win32');
    assert.ok(candidates.steamCandidates.includes('D:\\Games\\SteamLibrary'));
    assert.ok(candidates.standaloneWeCandidates.includes('D:\\Games\\Wallpaper Engine'));

    const scan = scanWallpaperEngineLibrary({
      autoDiscover: true,
      defaultRoots: [],
      drives: [driveC, driveD, driveE],
      windowsProbe: false,
    });

    assert.equal(scan.warnings.length, 0);
    assert.equal(scan.steamRoots.length, 3);
    assert.equal(scan.workshopDirs.length, 2);
    assert.deepEqual(scan.standaloneWeDirs, [normalizeDiscoveryPath(standaloneWe)]);
    assert.deepEqual(scan.configProjectDirs, [normalizeDiscoveryPath(playlistProjDir)]);
    assert.equal(scan.items.length, 4);

    const activeOcean = scan.items.find((i) => i.workshopId === '500002');
    assert.ok(activeOcean);
    assert.equal(activeOcean.activeOnDesktop, true);
    assert.equal(scan.items[0].workshopId, '500002', 'desktop-active wallpaper sorts first');
    assert.ok(scan.items.find((i) => i.workshopId === '500001'));
    assert.ok(scan.items.find((i) => i.title === 'Standalone Aurora' && i.sourceKind === 'myproject'));
    assert.ok(scan.items.find((i) => i.title === 'Neon Grid Playlist' && i.sourceKind === 'config'));

    assert.ok(scan.sources.driveScan.length >= 2);
    assert.ok(scan.sources.vdf.length >= 1);
    assert.ok(scan.sources.config.length >= 1);
    assert.ok(scan.detectedRoots.some((r) => r.kind === 'wallpaper_engine' && r.source === 'drive_scan'));
    assert.ok(scan.detectedRoots.some((r) => r.kind === 'steam' && r.source === 'vdf'));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('discovery deduplicates case/slash variants, preserves customPaths priority, infers Steam root from WE config, and respects autoDiscover=false', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-dedup-prio-'));
  try {
    clearDiscoveryCache();

    const customSteam = path.join(tempDir, 'CustomSteam');
    const customWsItem = path.join(customSteam, 'steamapps', 'workshop', 'content', '431960', '600001');
    fs.mkdirSync(customWsItem, { recursive: true });
    fs.writeFileSync(path.join(customWsItem, 'project.json'), JSON.stringify({ title: 'Priority Steam Item', type: 'video', file: 'a.mp4' }));
    fs.writeFileSync(path.join(customWsItem, 'a.mp4'), Buffer.from('MP4'));

    const regSteam = path.join(tempDir, 'RegistrySteam');
    const regWsItem = path.join(regSteam, 'steamapps', 'workshop', 'content', '431960', '600002');
    fs.mkdirSync(regWsItem, { recursive: true });
    fs.writeFileSync(path.join(regWsItem, 'project.json'), JSON.stringify({ title: 'Registry Steam Item', type: 'video', file: 'b.mp4' }));
    fs.writeFileSync(path.join(regWsItem, 'b.mp4'), Buffer.from('MP4'));

    // Steam root NOT in registry or drives — inferred purely from running standalone WE's config.json!
    const inferredSteam = path.join(tempDir, 'InferredSteam');
    const inferredWsItem = path.join(inferredSteam, 'steamapps', 'workshop', 'content', '431960', '777001');
    fs.mkdirSync(inferredWsItem, { recursive: true });
    fs.writeFileSync(path.join(inferredWsItem, 'project.json'), JSON.stringify({ title: 'Config Inferred Workshop', type: 'video', file: 'c.mp4' }));
    fs.writeFileSync(path.join(inferredWsItem, 'c.mp4'), Buffer.from('MP4'));

    // Running standalone WE detected via mocked process probe
    const procWeDir = path.join(tempDir, 'RunningWE');
    fs.mkdirSync(procWeDir, { recursive: true });
    const fakeExe = path.join(procWeDir, 'wallpaper64.exe');
    fs.writeFileSync(fakeExe, Buffer.from('MZ'));
    fs.writeFileSync(
      path.join(procWeDir, 'config.json'),
      JSON.stringify({
        userA: {
          general: {
            wallpaperconfig: {
              selectedwallpapers: {
                Monitor0: { file: path.join(inferredWsItem, 'project.json') },
              },
            },
          },
        },
      })
    );

    // Direct custom wallpaper folder
    const customDirect = path.join(tempDir, 'DirectCustomWallpaper');
    fs.mkdirSync(customDirect, { recursive: true });
    fs.writeFileSync(path.join(customDirect, 'project.json'), JSON.stringify({ title: 'My Direct Custom', type: 'image', file: 'art.png' }));
    fs.writeFileSync(path.join(customDirect, 'art.png'), Buffer.from('PNG'));

    // Feed customSteam in BOTH customPaths AND mocked Windows Registry with forward slashes / lowercase variant
    const customSteamVariant = `${customSteam.replace(/\\/g, '/').toLowerCase()}/`;
    const probeOutput = [
      `REG\tHKCU_STEAM\tSteamPath\t${customSteamVariant}`,
      `REG\tHKLM_STEAM32\tInstallPath\t${regSteam}`,
      `PROC\twallpaper64\t${fakeExe}`,
    ].join('\n');

    const scan = scanWallpaperEngineLibrary({
      autoDiscover: true,
      defaultRoots: [],
      drives: [],
      customPaths: [customSteam, `${customSteam}/`, customDirect],
      windowsProbe: () => probeOutput,
    });

    // 1. customSteam is FIRST (customPaths priority) and NOT duplicated across slash/case variants!
    assert.equal(scan.steamRoots.length, 3);
    assert.equal(normalizePathKey(scan.steamRoots[0]), normalizePathKey(customSteam));
    const customRootMeta = scan.detectedRoots.find(
      (r) => r.kind === 'steam' && normalizePathKey(r.path) === normalizePathKey(customSteam)
    );
    assert.ok(customRootMeta);
    assert.equal(customRootMeta.source, 'custom');
    assert.ok(customRootMeta.sources.includes('custom'));
    assert.ok(customRootMeta.sources.includes('registry'));

    // 2. Running process detected + inferred Steam root from its config.json!
    assert.equal(scan.runningProcesses.length, 1);
    assert.deepEqual(scan.standaloneWeDirs, [normalizeDiscoveryPath(procWeDir)]);
    assert.ok(scan.steamRoots.some((r) => normalizePathKey(r) === normalizePathKey(inferredSteam)));

    // 3. All 4 items found without duplicates, and 777001 is activeOnDesktop
    assert.equal(scan.items.length, 4);
    const activeInferred = scan.items.find((i) => i.workshopId === '777001');
    assert.ok(activeInferred);
    assert.equal(activeInferred.activeOnDesktop, true);
    assert.ok(scan.items.find((i) => i.title === 'My Direct Custom' && i.sourceKind === 'custom'));

    // 4. autoDiscover: false skips registry, processes, and drives completely
    const manualOnly = discoverSteamRoots({
      autoDiscover: false,
      customPaths: [customDirect],
      windowsProbe: () => {
        throw new Error('windowsProbe must not be invoked when autoDiscover is false');
      },
    });
    assert.deepEqual(manualOnly.steamRoots, []);
    assert.deepEqual(manualOnly.extraCustomDirs, [normalizeDiscoveryPath(customDirect)]);
    assert.deepEqual(manualOnly.runningProcesses, []);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('weColorToHex and analyzeWallpaperAudioAndMotion parse WE RGB colors, audio visualizers, media integration, and motion flags', () => {
  assert.equal(weColorToHex('0.14902 0.14902 0.35294'), '#26265A');
  assert.equal(weColorToHex('1 1 1'), '#FFFFFF');
  assert.equal(weColorToHex('255 128 0'), '#FF8000');
  assert.equal(weColorToHex('#abc'), '#AABBCC');
  assert.equal(weColorToHex({ value: '0 0.5 1' }), '#0080FF');
  assert.equal(weColorToHex('not-a-color'), '');

  // 1. Audio visualizer with barcolor*, barstyle*, and Simple_Audio_Bars Bar Count
  const visMeta = analyzeWallpaperAudioAndMotion({
    type: 'scene',
    peekScene: false,
    project: {
      title: 'Chill Cat: Audio visualizer',
      tags: ['Animal'],
      general: {
        supportsaudioprocessing: true,
        properties: {
          barcolor: { type: 'color', value: '0.2 0.8 1', text: 'Bar Color' },
          barstyle: { type: 'combo', value: '1', text: 'Bar Style' },
          schemecolor: { type: 'color', value: '0 0 0' },
        },
      },
    },
    sceneJson: {
      general: { orthogonalprojection: { width: 1920, height: 1080 } },
      objects: [
        {
          name: 'Bar 1',
          origin: '960 120 0',
          effects: [
            {
              file: 'effects/workshop/2084198056/Simple_Audio_Bars/effect.json',
              passes: [{ constantshadervalues: { 'Bar Count': 42, 'Bar Color': { user: 'barcolor', value: '1 1 1' } } }],
            },
          ],
        },
      ],
    },
  });
  assert.equal(visMeta.supportsAudioSync, true);
  assert.equal(visMeta.hasMotion, true);
  assert.equal(visMeta.audioMeta.supported, true);
  assert.equal(visMeta.audioMeta.visualizerType, 'bars');
  assert.equal(visMeta.audioMeta.barCount, 42);
  assert.equal(visMeta.audioMeta.position, 'bottom');
  assert.equal(visMeta.audioMeta.colors[0], '#33CCFF');

  // 2. Music tag / title / embedded .mp3 sound object MUST NOT set supportsAudioSync=true (Ado / Arknights truth!)
  const musicMeta = analyzeWallpaperAudioAndMotion({
    type: 'scene',
    peekScene: false,
    project: {
      title: 'Ado Music Wallpaper',
      tags: ['Music'],
      general: {
        properties: {
          schemecolor: { type: 'color', value: '0.14902 0.14902 0.35294' },
          audiobar: { type: 'bool', value: true },
          audiobarcolor: { type: 'color', value: '1 1 1' },
        },
      },
    },
    sceneJson: {
      general: { orthogonalprojection: { width: 3840, height: 2160 } },
      objects: [{ id: 1, name: 'BGM', sound: ['sounds/song.mp3'] }],
    },
  });
  assert.equal(musicMeta.supportsAudioSync, false);
  assert.equal(musicMeta.audioMeta.supported, false);
  assert.equal(musicMeta.audioMeta.style, 'none');
  assert.equal(musicMeta.audioMeta.visualizerType, 'none');
  assert.equal(musicMeta.audioMeta.widgetCount, 0);
  assert.deepEqual(musicMeta.audioMeta.colors, []);

  // 2b. Even if supportsaudioprocessing is true in project.json, a scene.json with ZERO audio evidence resolves to false!
  const falseFlagScene = analyzeWallpaperAudioAndMotion({
    type: 'scene',
    peekScene: false,
    project: {
      title: 'Empty Audio Flag Scene',
      general: { supportsaudioprocessing: true },
    },
    sceneJson: {
      general: { orthogonalprojection: { width: 1920, height: 1080 } },
      objects: [{ id: 1, name: 'BG', image: 'models/bg.json', effects: [{ file: 'effects/godrays/effect.json', passes: [] }] }],
    },
  });
  assert.equal(falseFlagScene.supportsAudioSync, false);
  assert.equal(falseFlagScene.audioMeta.style, 'none');
  assert.equal(falseFlagScene.audioMeta.visualizerType, 'none');

  // 3. Atmospheric audio-reactive scene (peekScene: false without sceneJson -> trusts project.general.supportsaudioprocessing === true)
  const pulseMeta = analyzeWallpaperAudioAndMotion({
    type: 'scene',
    peekScene: false,
    project: {
      title: 'Atmospheric City',
      tags: ['Cyberpunk'],
      general: {
        supportsaudioprocessing: true,
        supportsmediaintegration: true,
        properties: {
          schemecolor: { type: 'color', value: '0 0 0' },
        },
      },
    },
  });
  assert.equal(pulseMeta.supportsAudioSync, true);
  assert.equal(pulseMeta.supportsMediaIntegration, true);
  assert.equal(pulseMeta.audioMeta.style, 'effects-only');
  assert.equal(pulseMeta.audioMeta.visualizerType, 'pulse');
  assert.ok(pulseMeta.audioMeta.colors.length >= 1);
  assert.notEqual(pulseMeta.audioMeta.colors[0], '#000000');

  // 4. Audio ring scene
  const ringMeta = analyzeWallpaperAudioAndMotion({
    type: 'scene',
    peekScene: false,
    project: {
      title: 'Orbit Ring',
      general: { supportsaudioprocessing: true },
    },
    sceneJson: {
      objects: [{ name: 'Ring', effects: [{ file: 'effects/workshop/2504730727/audio_ring/effect.json', passes: [] }] }],
    },
  });
  assert.equal(ringMeta.audioMeta.style, 'ring');
  assert.equal(ringMeta.audioMeta.visualizerType, 'ring');
  assert.equal(ringMeta.audioMeta.widgetCount, 1);
  assert.equal(ringMeta.audioMeta.position, 'center');
  assert.equal(ringMeta.audioMeta.barCount, 64);

  // 5. Static image -> no motion, no audio sync
  const staticMeta = analyzeWallpaperAudioAndMotion({
    type: 'image',
    peekScene: false,
    project: { title: 'Mountain Photo', tags: ['Landscape'], general: {} },
  });
  assert.equal(staticMeta.supportsAudioSync, false);
  assert.equal(staticMeta.hasMotion, false);
  assert.equal(staticMeta.audioMeta.style, 'none');
  assert.equal(staticMeta.audioMeta.visualizerType, 'none');
  assert.equal(staticMeta.audioMeta.barCount, 0);

  // 6. Web wallpaper: true ONLY if supportsaudioprocessing===true or HTML/JS references wallpaperRegisterAudioListener
  const webTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-web-audio-'));
  try {
    const plainWeb = path.join(webTmp, 'plain');
    const listenerWeb = path.join(webTmp, 'listener');
    fs.mkdirSync(plainWeb, { recursive: true });
    fs.mkdirSync(listenerWeb, { recursive: true });
    fs.writeFileSync(path.join(plainWeb, 'index.html'), '<html><body>Clock</body></html>');
    fs.writeFileSync(path.join(listenerWeb, 'index.html'), '<html><script src="app.js"></script></html>');
    fs.writeFileSync(path.join(listenerWeb, 'app.js'), 'window.wallpaperRegisterAudioListener(function(arr){});');

    const plainRes = analyzeWallpaperAudioAndMotion({
      folderDir: plainWeb,
      type: 'web',
      project: { title: 'Plain Web Music Clock', tags: ['Music'], file: 'index.html', general: {} },
    });
    assert.equal(plainRes.supportsAudioSync, false);
    assert.equal(plainRes.audioMeta.style, 'none');

    const listenerRes = analyzeWallpaperAudioAndMotion({
      folderDir: listenerWeb,
      type: 'web',
      project: { title: 'Canvas EQ', file: 'index.html', general: {} },
    });
    assert.equal(listenerRes.supportsAudioSync, true);
    assert.equal(listenerRes.audioMeta.style, 'web-audio');
  } finally {
    fs.rmSync(webTmp, { recursive: true, force: true });
  }
});

test('v6 scene-live extraction handles dual R8+RG88 masks, audio-reactive effects, base-plus-fx vs full-layers, and non-destructive v5->v6 upgrade + backfill', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-v6-live-'));
  try {
    const makeTex = (w, h, r, g, b, a = 255) => {
      const buf = Buffer.alloc(w * h * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = a;
      }
      return Buffer.concat([
        buildTexHeader({ format: 0, flags: 2, texW: w, texH: h, imgW: w, imgH: h, texbVer: 'TEXB0003' }),
        buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: w, height: h, data: buf }] }),
      ]);
    };

    // 1. Animated single-layer scene with dual R8 mask + RG88 flowmap on shake + Audio Responsive Pulse + particle
    const liveDir = path.join(tempDir, 'ws-live');
    fs.mkdirSync(liveDir, { recursive: true });
    fs.writeFileSync(path.join(liveDir, 'preview.gif'), Buffer.from('GIF89a'));
    fs.writeFileSync(
      path.join(liveDir, 'project.json'),
      JSON.stringify({
        title: 'Neon Cat: Audio visualizer',
        type: 'scene',
        file: 'scene.json',
        preview: 'preview.gif',
        tags: ['Music'],
        general: {
          supportsaudioprocessing: true,
          supportsmediaintegration: true,
          properties: {
            barcolor: { type: 'color', value: '0.4 0.7 1', text: 'Bar Color' },
          },
        },
      })
    );

    const r8MaskTex = Buffer.concat([
      buildTexHeader({ format: 9, flags: 2, texW: 4, texH: 4, imgW: 4, imgH: 4, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 4, height: 4, data: Buffer.alloc(16, 220) }] }),
    ]);
    const rg88FlowTex = Buffer.concat([
      buildTexHeader({ format: 8, flags: 2, texW: 4, texH: 4, imgW: 4, imgH: 4, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: 4, height: 4, data: Buffer.alloc(32, 180) }] }),
    ]);
    const particleJson = {
      material: 'materials/spark.json',
      maxcount: 24,
      emitter: [{ name: 'boxrandom', rate: 6, distancemax: '100 100 0' }],
      initializer: [{ name: 'lifetimerandom', min: 2, max: 4 }],
      operator: [{ name: 'movement', gravity: '0 -10 0', drag: 0.2 }],
    };
    const liveSceneJson = {
      general: { orthogonalprojection: { width: 64, height: 64 }, cameraparallax: true, cameraparallaxamount: 0.4 },
      objects: [
        {
          id: 1,
          name: 'Backdrop',
          visible: true,
          image: 'models/bg.json',
          origin: '32 32 0',
          size: '64 64',
          parallaxDepth: '0.5 0.5',
          effects: [
            {
              file: 'effects/shake/effect.json',
              visible: true,
              passes: [{ constantshadervalues: { speed: 1.1, strength: 0.12 }, textures: [null, 'masks/shake_r8', 'masks/shake_flow'] }],
            },
            {
              file: 'effects/pulse/effect.json',
              name: 'Audio Reponsive Pulse',
              visible: true,
              passes: [{ constantshadervalues: { audioamount: 0.9, frequencymin: 0, frequencymax: 2 } }],
            },
          ],
        },
        {
          id: 2,
          name: 'Fireflies',
          visible: true,
          particle: 'particles/spark.json',
          origin: '32 32 0',
        },
        {
          id: 3,
          name: 'Audio Bar Layer',
          visible: true,
          image: 'models/util/composelayer.json',
          origin: '32 8 0',
          size: '64 16',
          effects: [
            {
              file: 'effects/workshop/2084198056/Simple_Audio_Bars/effect.json',
              visible: true,
              passes: [
                {
                  combos: { SHAPE: 0, RESOLUTION: 32, ANTIALIAS: 1, TRANSPARENCY: 1 },
                  constantshadervalues: {
                    'Bar Color': { user: 'barcolor', value: '1 1 1' },
                    'Bar Count': 40,
                    'Bar Spacing': 0.3,
                  },
                },
              ],
            },
          ],
        },
      ],
    };

    const livePkg = buildSyntheticPkg([
      { name: 'scene.json', data: Buffer.from(JSON.stringify(liveSceneJson)) },
      { name: 'models/bg.json', data: Buffer.from(JSON.stringify({ material: 'materials/bg.json' })) },
      { name: 'materials/bg.json', data: Buffer.from(JSON.stringify({ passes: [{ blending: 'translucent', textures: ['bg'] }] })) },
      { name: 'materials/bg.tex', data: makeTex(64, 64, 30, 60, 120) },
      { name: 'materials/masks/shake_r8.tex', data: r8MaskTex },
      { name: 'materials/masks/shake_flow.tex', data: rg88FlowTex },
      { name: 'particles/spark.json', data: Buffer.from(JSON.stringify(particleJson)) },
      { name: 'materials/spark.json', data: Buffer.from(JSON.stringify({ passes: [{ blending: 'additive', textures: ['spark'] }] })) },
      { name: 'materials/spark.tex', data: makeTex(8, 8, 255, 220, 100) },
    ]);
    fs.writeFileSync(path.join(liveDir, 'scene.pkg'), livePkg);

    // 2. Truly static scene (0 effects, 0 particles, no camera, no audio) -> must stay scene-image!
    const staticDir = path.join(tempDir, 'ws-static');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'preview.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(
      path.join(staticDir, 'project.json'),
      JSON.stringify({ title: 'Still Painting', type: 'scene', file: 'scene.json', preview: 'preview.jpg' })
    );
    fs.writeFileSync(
      path.join(staticDir, 'scene.pkg'),
      buildSyntheticPkg([
        {
          name: 'scene.json',
          data: Buffer.from(
            JSON.stringify({
              general: { orthogonalprojection: { width: 32, height: 32 } },
              objects: [{ id: 1, name: 'Still', visible: true, image: 'models/still.json', origin: '16 16 0', size: '32 32' }],
            })
          ),
        },
        { name: 'models/still.json', data: Buffer.from(JSON.stringify({ material: 'materials/still.json' })) },
        { name: 'materials/still.json', data: Buffer.from(JSON.stringify({ passes: [{ blending: 'translucent', textures: ['still'] }] })) },
        { name: 'materials/still.tex', data: makeTex(32, 32, 80, 90, 100) },
      ])
    );

    const staticOut = extractSceneBundle(staticDir, path.join(tempDir, 'out-static'));
    assert.equal(staticOut.kind, 'scene-image');
    assert.equal(staticOut.hasMotion, false);
    assert.equal(staticOut.supportsAudioSync, false);

    // 3. Direct v6 extraction of animated scene
    const liveOut = extractSceneBundle(liveDir, path.join(tempDir, 'out-live'));
    assert.equal(liveOut.kind, 'scene-live');
    assert.equal(liveOut.manifestRel, 'scene-bundle.json');
    assert.equal(liveOut.bundle.version, SCENE_BUNDLE_VERSION);
    assert.equal(liveOut.bundle.compositeMode, 'full-layers');
    assert.equal(liveOut.bundle.baseImage, 'scene-bg.png');
    assert.equal(liveOut.bundle.camera.parallax, true);
    assert.equal(liveOut.bundle.audioReactive.supported, true);
    assert.equal(liveOut.bundle.audioReactive.visualizerType, 'bars');
    assert.deepEqual(liveOut.bundle.audioReactive.colors, ['#66B3FF']);
    assert.equal(liveOut.bundle.layers[0].src, 'scene-bg.png');
    assert.deepEqual(liveOut.bundle.layers[0].parallaxDepth, [0.5, 0.5]);

    const shakeFx = liveOut.bundle.baseEffects.find((f) => f.type === 'shake');
    assert.ok(shakeFx, 'shake effect should be extracted');
    assert.ok(shakeFx.maskSrc && shakeFx.maskSrc.startsWith('assets/mask-'), 'shake R8 mask extracted');
    assert.ok(shakeFx.flowSrc && shakeFx.flowSrc.startsWith('assets/mask-'), 'shake RG88 flowmap extracted');
    const pulseFx = liveOut.bundle.baseEffects.find((f) => f.type === 'pulse');
    assert.ok(pulseFx && pulseFx.audio.reactive === true && pulseFx.audio.weight >= 0.8);
    assert.equal(liveOut.bundle.particles.length, 1);
    assert.ok(liveOut.bundle.particles[0].src.startsWith('assets/particle-'));

    // 4. Vault auto-upgrade from v5 scene-image via sourceDir (even without weItems!) + audioMeta backfill on video/web items
    const webDir = path.join(tempDir, 'ws-web-audio');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, 'project.json'),
      JSON.stringify({
        title: 'Web Spectrum',
        type: 'web',
        file: 'index.html',
        general: { supportsaudioprocessing: true, properties: { schemecolor: { type: 'color', value: '1 0.2 0.5' } } },
      })
    );
    fs.writeFileSync(path.join(webDir, 'index.html'), '<html></html>');

    const vaultDir = path.join(tempDir, 'vault-v6');
    const vault = new WallpaperVault(vaultDir);
    vault.load();
    const v5ItemDir = path.join(vaultDir, 'we-ws-888001');
    const webItemDir = path.join(vaultDir, 'we-ws-888002');
    fs.mkdirSync(v5ItemDir, { recursive: true });
    fs.mkdirSync(path.join(webItemDir, 'web'), { recursive: true });
    fs.writeFileSync(path.join(v5ItemDir, 'scene-bg.png'), Buffer.from('OLD_V5_PNG'));
    fs.writeFileSync(path.join(webItemDir, 'web', 'index.html'), '<html></html>');

    vault.items = [
      {
        id: 'we-ws-888001',
        sourceKey: 'we-ws-888001',
        workshopId: '888001',
        title: 'Neon Cat: Audio visualizer',
        kind: 'scene-image',
        originalType: 'scene',
        mediaRel: 'scene-bg.png',
        previewRel: 'preview.gif',
        sourceDir: liveDir,
        sizeBytes: 10,
        width: 64,
        height: 64,
        extractorVersion: 5,
      },
      {
        id: 'we-ws-888002',
        sourceKey: 'we-ws-888002',
        workshopId: '888002',
        title: 'Web Spectrum',
        kind: 'web',
        originalType: 'web',
        mediaRel: 'web/index.html',
        previewRel: '',
        sourceDir: webDir,
        sizeBytes: 13,
      },
    ];
    vault.save();

    // Auto-upgrade runs using item.sourceDir even when weItems is empty!
    const upg1 = vault.upgradeScenePreviews([]);
    assert.equal(upg1, 1);

    const upgradedCat = vault.get('we-ws-888001');
    assert.equal(upgradedCat.kind, 'scene-live');
    assert.equal(upgradedCat.extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.equal(upgradedCat.manifestRel, 'scene-bundle.json');
    assert.equal(upgradedCat.hasMotion, true);
    assert.equal(upgradedCat.supportsAudioSync, true);
    assert.equal(upgradedCat.supportsMediaIntegration, true);
    assert.equal(upgradedCat.audioMeta.visualizerType, 'bars');
    assert.ok(vault.resolveBundleFile('we-ws-888001'));
    assert.ok(vault.resolveAssetFile('we-ws-888001', 'scene-bg.png'));

    // Web item had audioMeta + supportsAudioSync + hasMotion backfilled non-destructively
    const backfilledWeb = vault.get('we-ws-888002');
    assert.equal(backfilledWeb.kind, 'web');
    assert.equal(backfilledWeb.hasMotion, true);
    assert.equal(backfilledWeb.supportsAudioSync, true);
    assert.equal(backfilledWeb.audioMeta.colors[0], '#FF3380');

    // Second pass is an instant 0-upgrade no-op
    assert.equal(vault.upgradeScenePreviews([]), 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('extractSceneBundle preserves 3D particle tumbling, emitter origin, randomframe, sRGB colorn, and drops OOB TEXS frames', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-petal-'));
  try {
    const pkgDir = path.join(tempDir, 'petal-scene');
    const outDir = path.join(tempDir, 'out');
    fs.mkdirSync(pkgDir, { recursive: true });

    const bgRgba = Buffer.alloc(64 * 64 * 4, 200);
    const bgTex = Buffer.concat([
      buildTexHeader({ format: 0, texW: 64, texH: 64, imgW: 64, imgH: 64, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ mips: [{ width: 64, height: 64, data: bgRgba }] }),
    ]);
    // Build a 128x32 spritesheet with 4 valid 32x32 frames + 1 out-of-bounds 5th frame at y=32 (matching rosepetals.tex)
    const petalRgba = Buffer.alloc(128 * 32 * 4, 240);
    const texsFrames = [
      { x: 0, y: 0, width: 32, height: 32, duration: 0.2 },
      { x: 32, y: 0, width: 32, height: 32, duration: 0.2 },
      { x: 64, y: 0, width: 32, height: 32, duration: 0.2 },
      { x: 96, y: 0, width: 32, height: 32, duration: 0.2 },
      { x: 0, y: 32, width: 32, height: 32, duration: 0.2 }, // Out of bounds!
    ];
    const petalTex = Buffer.concat([
      buildTexHeader({ format: 0, texW: 128, texH: 32, imgW: 128, imgH: 32, texbVer: 'TEXB0003' }),
      buildTexbRawPayload({ mips: [{ width: 128, height: 32, data: petalRgba }] }),
      buildTexsTail({ version: 'TEXS0003', gifW: 32, gifH: 32, frames: texsFrames }),
    ]);

    const sceneJson = {
      general: { orthogonalprojection: { width: 3840, height: 2160 } },
      objects: [
        { id: 1, name: 'Backdrop', image: 'models/bg.json', origin: '1920 1080 0', size: '3840 2160' },
        {
          id: 2,
          name: 'Petals',
          particle: 'particles/leaves.json',
          origin: '2400 1500 0',
          scale: '4.0 3.0 1.8',
          instanceoverride: { colorn: '0.12941 0.11765 0.77255', size: 1.64 },
        },
      ],
    };
    const particleJson = {
      animationmode: 'randomframe',
      sequencemultiplier: 3,
      starttime: 3,
      maxcount: 100,
      material: 'materials/leaves.json',
      emitter: [{ name: 'sphererandom', origin: '350 750 0', distancemax: 750, directions: '1 0.1 1', rate: 20 }],
      initializer: [
        { name: 'lifetimerandom', min: 8, max: 10 },
        { name: 'sizerandom', min: 20, max: 50, exponent: 2 },
        { name: 'velocityrandom', min: '-100 -100 0', max: '-50 -15 0' },
        { name: 'turbulentvelocityrandom', speedmin: 35, speedmax: 100, scale: 0.5 },
        { name: 'colorrandom', min: '255 255 255', max: '255 192 248' },
        { name: 'rotationrandom', min: '0 0 0', max: '6.283 6.283 6.283' },
        { name: 'angularvelocityrandom', min: '-5 -5 -5', max: '5 5 5' },
      ],
      operator: [{ name: 'movement', gravity: '0 0 0' }, { name: 'alphafade', fadeintime: 0.1, fadeouttime: 0.9 }],
    };
    const pkg = buildSyntheticPkg([
      { name: 'scene.json', data: Buffer.from(JSON.stringify(sceneJson)) },
      { name: 'models/bg.json', data: Buffer.from(JSON.stringify({ material: 'materials/bg.json' })) },
      { name: 'materials/bg.json', data: Buffer.from(JSON.stringify({ passes: [{ textures: ['bg'] }] })) },
      { name: 'materials/bg.tex', data: bgTex },
      { name: 'particles/leaves.json', data: Buffer.from(JSON.stringify(particleJson)) },
      { name: 'materials/leaves.json', data: Buffer.from(JSON.stringify({ passes: [{ blending: 'translucent', textures: ['leaves'] }] })) },
      { name: 'materials/leaves.tex', data: petalTex },
    ]);
    fs.writeFileSync(path.join(pkgDir, 'scene.pkg'), pkg);

    const res = extractSceneBundle(pkgDir, outDir);
    assert.ok(res && res.kind === 'scene-live');
    assert.equal(res.bundle.particles.length, 1);
    const p = res.bundle.particles[0];

    // Out-of-bounds 5th frame dropped cleanly
    assert.ok(p.spritesheet, 'spritesheet preserved');
    assert.equal(p.spritesheet.frames.length, 4);
    assert.ok(p.spritesheet.frames.every((f) => f.height === 32 && f.y === 0));

    // Exact emitter origin, exponent, randomframe, default alpha=1, 3D tumbling, additive turbulence, sRGB colorn
    assert.deepEqual(p.emitter.origin, [350, -750]);
    assert.equal(p.sizeExponent, 2);
    assert.equal(p.animationMode, 'randomframe');
    assert.equal(p.sequenceMultiplier, 3);
    assert.equal(p.startTime, 3);
    assert.deepEqual(p.alpha, [1, 1]);
    assert.deepEqual(p.rotationMax, [6.283, 6.283, 6.283]);
    assert.deepEqual(p.angularVelocityMin, [-5, -5, -5]);
    assert.deepEqual(p.angularVelocityMax, [5, 5, 5]);
    assert.ok(p.turbulentVel && p.turbulentVel.speedMin === 35 && p.turbulentVel.speedMax === 100);
    // Gamma-aware colorn: R ~ 0.12941^(1/2.2) ~ 0.394 (rich violet-purple on pink petals, not flat dark blue)
    assert.ok(p.colorMin[0] > 0.35 && p.colorMin[0] < 0.44);
    assert.ok(p.colorMin[2] > 0.84 && p.colorMin[2] < 0.94);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('v8 authored audioWidgets extraction handles SHAPE 0..9, parent-child negative scale & conditions, scripted-bars, pulse_/chromatic mapping, and v7->v8 vault upgrade', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-v8-audio-'));
  try {
    const makeTex = (w, h, r, g, b, a = 255) => {
      const buf = Buffer.alloc(w * h * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = a;
      }
      return Buffer.concat([
        buildTexHeader({ format: 0, flags: 2, texW: w, texH: h, imgW: w, imgH: h, texbVer: 'TEXB0003' }),
        buildTexbRawPayload({ texbVer: 'TEXB0003', mips: [{ width: w, height: h, data: buf }] }),
      ]);
    };

    // 1. Synthetic shader-bars scene with parent-child Clock Layer 1, conditional barstyle/clocklocation,
    //    negative scale, SHAPE 4 (ring) & SHAPE 9 (mirrored-bars) & A_SMOOTH_CURVE (wave), chromatic_aberration, pulse_, and non-audio godrays
    const sabDir = path.join(tempDir, 'sab-scene');
    fs.mkdirSync(sabDir, { recursive: true });
    fs.writeFileSync(path.join(sabDir, 'preview.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(
      path.join(sabDir, 'project.json'),
      JSON.stringify({
        title: 'Synthetic Audio Suite',
        type: 'scene',
        file: 'scene.json',
        general: {
          supportsaudioprocessing: true,
          properties: {
            barstyle: { type: 'combo', value: '1' },
            clocklocation: { type: 'combo', value: '1' },
            barcolor: { type: 'color', value: '0.2 0.9 1' },
          },
        },
      })
    );

    const sabScene = {
      general: { orthogonalprojection: { width: 1920, height: 1080 } },
      objects: [
        {
          id: 10,
          name: 'Backdrop',
          visible: true,
          image: 'models/bg.json',
          origin: '960 540 0',
          size: '1920 1080',
          effects: [
            {
              file: 'effects/godrays/effect.json',
              visible: true,
              passes: [{ constantshadervalues: { rayintensity: 0.4 } }],
            },
            {
              file: 'effects/workshop/2423877731/chromatic_aberration/effect.json',
              visible: true,
              passes: [
                {
                  combos: { AUDIOPROCESSING: 3, BLENDMODE: 11 },
                  constantshadervalues: {
                    'Red Channel Offset': -0.05,
                    'Green Channel Offset': 0.04,
                    'Blue Channel Offset': 0.01,
                    Alpha: 0.9,
                    audioamount: 0.35,
                    audiobounds: '0.1 1',
                    audioexponent: 0.5,
                    frequencymax: 12,
                  },
                },
              ],
            },
            {
              file: 'effects/workshop/2718465779/pulse_/effect.json',
              visible: true,
              passes: [
                {
                  combos: { BLENDMODE: 9 },
                  constantshadervalues: {
                    audioamount: 0.95,
                    tinthigh: '0.8 0.25 0.15',
                    tintlow: '1 1 1',
                    frequencymax: 1,
                  },
                },
              ],
            },
          ],
        },
        {
          id: 210,
          name: 'Clock Layer 1',
          parent: 10,
          visible: { user: { name: 'clocklocation', condition: '1' }, value: true },
          origin: '10 20 0',
          angles: '0 0 0',
          alpha: 0, // Invisible pivot container: WE does not inherit parent alpha onto child audio widgets!
        },
        {
          id: 151,
          name: 'Bar 1',
          parent: 210,
          visible: { user: { name: 'clocklocation', condition: '1' }, value: true },
          image: 'models/util/composelayer.json',
          origin: '-10 200 0',
          size: '800 300',
          scale: '-0.5 0.4 1',
          angles: '0 0 -3.14159',
          effects: [
            {
              file: 'effects/workshop/2084198056/Simple_Audio_Bars/effect.json',
              visible: { user: { name: 'barstyle', condition: '1' }, value: true },
              passes: [
                {
                  combos: { SHAPE: 9, RESOLUTION: 16, TRANSPARENCY: 4, BLENDMODE: 31, ANTIALIAS: 1, CLIP_LOW: 1 },
                  constantshadervalues: {
                    'Bar Color': { user: 'barcolor', value: '1 1 1' },
                    'Bar Count': 35,
                    'Bar Spacing': 0.5,
                    'Lower/Upper Bar Bounds': '0.0, 0.6',
                    ui_editor_properties_opacity: 0.85,
                  },
                },
              ],
            },
          ],
        },
        {
          id: 152,
          name: 'Bar 2 Hidden',
          parent: 210,
          visible: { user: { name: 'clocklocation', condition: '1' }, value: true },
          image: 'models/util/composelayer.json',
          origin: '0 0 0',
          size: '800 300',
          effects: [
            {
              file: 'effects/workshop/2084198056/Simple_Audio_Bars/effect.json',
              visible: { user: { name: 'barstyle', condition: '2' }, value: false },
              passes: [{ combos: { SHAPE: 1 }, constantshadervalues: { 'Bar Count': 12 } }],
            },
          ],
        },
        {
          id: 153,
          name: 'Ring Viz',
          visible: true,
          image: 'models/util/composelayer.json',
          origin: '960 540 0',
          size: '400 400',
          effects: [
            {
              file: 'effects/workshop/2084198056/Simple_Audio_Bars/effect.json',
              visible: true,
              passes: [
                {
                  combos: { SHAPE: 4, RESOLUTION: 64, CLIP_HIGH: 1 },
                  constantshadervalues: {
                    'Bar Color': '1 0.5 0',
                    'Bar Count': 48,
                    'Circle Start/End Angles': '0.0, 360.0',
                  },
                },
              ],
            },
          ],
        },
        {
          id: 154,
          name: 'Wave Viz',
          visible: true,
          image: 'models/util/composelayer.json',
          origin: '960 120 0',
          size: '1200 200',
          effects: [
            {
              file: 'effects/workshop/2084198056/Simple_Audio_Bars/effect.json',
              visible: true,
              passes: [
                {
                  combos: { SHAPE: 0, A_SMOOTH_CURVE: 1, RESOLUTION: 64 },
                  constantshadervalues: { 'Bar Color': '0.5 1 0.5' },
                },
              ],
            },
          ],
        },
      ],
    };

    fs.writeFileSync(
      path.join(sabDir, 'scene.pkg'),
      buildSyntheticPkg([
        { name: 'scene.json', data: Buffer.from(JSON.stringify(sabScene)) },
        { name: 'models/bg.json', data: Buffer.from(JSON.stringify({ material: 'materials/bg.json' })) },
        { name: 'materials/bg.json', data: Buffer.from(JSON.stringify({ passes: [{ textures: ['bg'] }] })) },
        { name: 'materials/bg.tex', data: makeTex(64, 36, 20, 30, 50) },
      ])
    );

    const sabOut = extractSceneBundle(sabDir, path.join(tempDir, 'sab-out'));
    assert.equal(sabOut.kind, 'scene-live');
    assert.equal(sabOut.bundle.version, SCENE_BUNDLE_VERSION);
    assert.equal(sabOut.supportsAudioSync, true);
    assert.equal(sabOut.audioMeta.style, 'bars');
    assert.equal(sabOut.audioMeta.widgetCount, 3);
    assert.equal(sabOut.bundle.audioWidgets.length, 3);

    const [wBar, wRing, wWave] = sabOut.bundle.audioWidgets;
    assert.equal(wBar.name, 'Bar 1');
    assert.equal(wBar.kind, 'shader-bars');
    assert.equal(wBar.rawShapeCode, 9);
    assert.equal(wBar.shape, 'mirrored-bars');
    assert.deepEqual(wBar.origin, [960, 320]); // Y-UP: 540+20+200=760 -> Y-DOWN: 1080-760=320
    assert.deepEqual(wBar.scale, [-0.5, 0.4]);
    assert.ok(Math.abs(wBar.rotation - Math.PI) < 0.001);
    assert.equal(wBar.colorHex, '#33E6FF');
    assert.deepEqual(wBar.bounds, [0, 0.6]);
    assert.equal(wBar.resolution, 16);
    assert.equal(wBar.transparencyMode, 'intersect');
    assert.equal(wBar.rawTransparencyCode, 4);
    assert.equal(wBar.blending, 'additive');
    assert.equal(wBar.clipLow, true);
    assert.equal(wBar.antiAlias, true);
    assert.equal(wBar.opacity, 0.85);

    assert.equal(wRing.rawShapeCode, 4);
    assert.equal(wRing.shape, 'ring');
    assert.equal(wRing.clipHigh, true);
    assert.equal(wRing.colorHex, '#FF8000');

    assert.equal(wWave.smoothCurve, true);
    assert.equal(wWave.shape, 'wave');

    // Effects: chromatic + pulse are audio.reactive=true; godrays is strictly audio.reactive=false!
    const fxChrom = sabOut.bundle.baseEffects.find((e) => e.type === 'chromatic');
    const fxPulse = sabOut.bundle.baseEffects.find((e) => e.type === 'pulse');
    const fxRays = sabOut.bundle.baseEffects.find((e) => e.type === 'godrays');
    assert.ok(fxChrom && fxChrom.audio.reactive === true && fxChrom.params.rOffset === -0.05 && fxChrom.audio.band === 'mid');
    assert.ok(fxPulse && fxPulse.audio.reactive === true && Math.abs(fxPulse.params.tintHigh[0] - 0.8) < 0.01);
    assert.ok(fxRays && fxRays.audio.reactive === false && fxRays.audio.weight === 0);

    // 2. Synthetic scripted-bars scene (grouped solidlayer bars with registerAudioBuffers)
    const sbDir = path.join(tempDir, 'scripted-scene');
    fs.mkdirSync(sbDir, { recursive: true });
    fs.writeFileSync(path.join(sbDir, 'preview.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(
      path.join(sbDir, 'project.json'),
      JSON.stringify({
        title: 'Synthetic Edgerunners EQ',
        type: 'scene',
        file: 'scene.json',
        general: {
          supportsaudioprocessing: true,
          properties: { eqcol: { type: 'color', value: '1 0.9 0.1' } },
        },
      })
    );
    const makeBarScript = (res, idx, axis = 'y') =>
      `let frequencyResolution = ${res};\nlet sourceFrequency = ${idx};\nlet smoothingRate = 4;\nlet minimumValue = 0.05;\nlet maximumValue = 1.2;\nlet audioBuffer = engine.registerAudioBuffers(frequencyResolution);\nexport function update(value) { value.${axis} = audioBuffer.average[sourceFrequency]; return value; }`;
    const sbScene = {
      general: { orthogonalprojection: { width: 1920, height: 1080 } },
      objects: [
        { id: 1, name: 'BG', visible: true, image: 'models/bg.json', origin: '960 540 0', size: '1920 1080' },
        {
          id: 2,
          name: 'Bar B',
          visible: true,
          image: 'models/util/solidlayer.json',
          origin: '1000 200 0',
          size: '20 260',
          alignment: 'bottomleft',
          color: { user: 'eqcol', value: '1 1 1' },
          scale: { script: makeBarScript(64, 42, 'y'), value: '1 1 1' },
        },
        {
          id: 3,
          name: 'Bar A',
          visible: true,
          image: 'models/util/solidlayer.json',
          origin: '940 200 0',
          size: '20 260',
          alignment: 'bottomleft',
          color: { user: 'eqcol', value: '1 1 1' },
          scale: { script: makeBarScript(32, 8, 'x'), value: '1 1 1' },
        },
      ],
    };
    fs.writeFileSync(
      path.join(sbDir, 'scene.pkg'),
      buildSyntheticPkg([
        { name: 'scene.json', data: Buffer.from(JSON.stringify(sbScene)) },
        { name: 'models/bg.json', data: Buffer.from(JSON.stringify({ material: 'materials/bg.json' })) },
        { name: 'materials/bg.json', data: Buffer.from(JSON.stringify({ passes: [{ textures: ['bg'] }] })) },
        { name: 'materials/bg.tex', data: makeTex(64, 36, 15, 20, 35) },
      ])
    );

    const sbOut = extractSceneBundle(sbDir, path.join(tempDir, 'sb-out'));
    assert.equal(sbOut.kind, 'scene-live');
    assert.equal(sbOut.supportsAudioSync, true);
    assert.equal(sbOut.audioMeta.style, 'scripted-bars');
    assert.equal(sbOut.audioMeta.widgetCount, 1);
    assert.equal(sbOut.audioMeta.barCount, 2);
    assert.equal(sbOut.bundle.audioWidgets.length, 1);
    const grouped = sbOut.bundle.audioWidgets[0];
    assert.equal(grouped.kind, 'scripted-bars');
    assert.equal(grouped.colorHex, '#FFE61A');
    assert.equal(grouped.bars.length, 2);
    assert.equal(grouped.bars[0].origin[0], 940);
    assert.equal(grouped.bars[0].origin[1], 880);
    assert.equal(grouped.bars[0].axis, 'x');
    assert.equal(grouped.bars[0].freqResolution, 32);
    assert.equal(grouped.bars[0].freqIndex, 8);
    assert.equal(grouped.bars[1].origin[0], 1000);
    assert.equal(grouped.bars[1].axis, 'y');
    assert.equal(grouped.bars[1].freqResolution, 64);
    assert.equal(grouped.bars[1].freqIndex, 42);
    assert.equal(grouped.bars[1].smoothing, 4);
    assert.equal(grouped.bars[1].minScale, 0.05);
    assert.equal(grouped.bars[1].maxScale, 1.2);

    // 3. Vault v7 -> v8 automatic upgrade persists audioMeta.style & widgetCount and bumps extractorVersion to 8
    const vaultDir = path.join(tempDir, 'vault-v8');
    const vault = new WallpaperVault(vaultDir);
    vault.load();
    const v7Dir = path.join(vaultDir, 'we-ws-777888');
    fs.mkdirSync(v7Dir, { recursive: true });
    fs.writeFileSync(path.join(v7Dir, 'scene-bg.png'), Buffer.from('OLD_V7'));
    fs.writeFileSync(path.join(v7Dir, 'scene-bundle.json'), JSON.stringify({ version: 7 }));
    vault.items = [
      {
        id: 'we-ws-777888',
        sourceKey: 'we-ws-777888',
        workshopId: '777888',
        title: 'Synthetic Edgerunners EQ',
        kind: 'scene-live',
        originalType: 'scene',
        mediaRel: 'scene-bg.png',
        manifestRel: 'scene-bundle.json',
        previewRel: 'preview.jpg',
        sourceDir: sbDir,
        sizeBytes: 6,
        extractorVersion: 7,
      },
    ];
    vault.save();

    assert.equal(vault.upgradeScenePreviews([]), 1);
    const upg = vault.get('we-ws-777888');
    assert.equal(upg.extractorVersion, SCENE_EXTRACTOR_VERSION);
    assert.equal(upg.audioMeta.style, 'scripted-bars');
    assert.equal(upg.audioMeta.widgetCount, 1);
    assert.equal(upg.audioMeta.barCount, 2);
    const diskBundle = JSON.parse(fs.readFileSync(path.join(v7Dir, 'scene-bundle.json'), 'utf8'));
    assert.equal(diskBundle.version, SCENE_BUNDLE_VERSION);
    assert.equal(diskBundle.audioWidgets.length, 1);
    assert.equal(vault.upgradeScenePreviews([]), 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
