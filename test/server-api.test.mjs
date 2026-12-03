import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer, MAX_MEDIA_UPLOAD_BODY } from '../src/server/http-server.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';
import { findFfmpegPath } from '../src/wallpaper/video-optimizer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function rawHttpRequest(port, method, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('AtelierServer serves Studio, validates Host/Origin, streams 206 Range media, scans WE, and computes context', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-api-'));
  const dataDir = path.join(tempDir, 'data');
  const steamRoot = path.join(tempDir, 'Steam');
  const brainDir = path.join(tempDir, 'brain');
  let server = null;

  try {
    // Fixture WE item
    const wsDir = path.join(steamRoot, 'steamapps', 'workshop', 'content', '431960', '555666777');
    fs.mkdirSync(wsDir, { recursive: true });
    fs.writeFileSync(path.join(wsDir, 'project.json'), JSON.stringify({
      title: 'Test Loop',
      type: 'video',
      file: 'clip.mp4',
      preview: 'thumb.png',
    }));
    fs.writeFileSync(path.join(wsDir, 'clip.mp4'), Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'));
    fs.writeFileSync(path.join(wsDir, 'thumb.png'), Buffer.from('PNG_PREVIEW'));

    // Fixture brain transcript (with PLANNER_RESPONSE timestamps + token counts)
    const convId = '11111111-2222-3333-4444-555555555555';
    const logDir = path.join(brainDir, convId, '.system_generated', 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const now = Date.now();
    const transcriptLines = [
      JSON.stringify({ type: 'USER_INPUT', created_at: new Date(now - 6000).toISOString(), content: 'hi' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: new Date(now - 2000).toISOString(),
        model: 'gemini-4-neon',
        input_tokens: 1200,
        cache_read_tokens: 48000,
        output_tokens: 320,
      }),
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(logDir, 'transcript.jsonl'), transcriptLines, 'utf8');

    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [steamRoot],
      brainDir,
    });
    const { port, url: baseUrl } = await server.listen(0);

    // Static HTML (single-column Studio without Live Preview Sandbox)
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.equal(homeHtml.includes('Antigravity Enhanced'), true);
    assert.equal(homeHtml.includes('live-preview-frame'), false);

    // Config GET + PUT including composer fields & language switch
    const putRes = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ui: { language: 'en' },
        theme: { preset: 'nord-snow' },
        composer: { contextMeterStyle: 'bar', modelLogoSize: 18 },
      }),
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.config.ui.language, 'en');
    assert.equal(putJson.config.theme.preset, 'nord-snow');
    assert.equal(putJson.config.composer.contextMeterStyle, 'bar');

    // Context API: valid transcript (exact breakdown + speed), missing UUID, invalid ID
    const ctxOk = await (await fetch(`${baseUrl}/api/context?conversationId=${convId}`)).json();
    assert.equal(ctxOk.source, 'transcript');
    assert.equal(ctxOk.tokens, 49520);
    assert.equal(ctxOk.breakdown.inputTokens, 1200);
    assert.equal(ctxOk.breakdown.cacheReadTokens, 48000);
    assert.equal(ctxOk.breakdown.outputTokens, 320);
    assert.equal(ctxOk.speedTokPerSec, 80);

    const usageOk = await (await fetch(`${baseUrl}/api/usage`)).json();
    assert.equal(usageOk.source, 'local-transcripts');
    assert.equal(usageOk.window5h.turns, 1);
    assert.equal(usageOk.window5h.totalTokens, 49520);
    assert.equal(usageOk.window7d.turns, 1);

    const ctxMissing = await (await fetch(`${baseUrl}/api/context?conversationId=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`)).json();
    assert.equal(ctxMissing.source, 'unavailable');

    const ctxBad = await fetch(`${baseUrl}/api/context?conversationId=../etc`);
    assert.equal(ctxBad.status, 400);

    // WE scan + preview + install
    const scanJson = await (await fetch(`${baseUrl}/api/we/scan`)).json();
    assert.equal(scanJson.items.length, 1);

    const previewOk = await fetch(`${baseUrl}/api/we/preview?id=${encodeURIComponent(scanJson.items[0].id)}`);
    assert.equal(previewOk.status, 200);
    const previewMiss = await fetch(`${baseUrl}/api/we/preview?id=unknown-id`);
    assert.equal(previewMiss.status, 404);

    const installRes = await fetch(`${baseUrl}/api/we/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: scanJson.items[0].id, apply: true }),
    });
    assert.equal(installRes.status, 201);
    const installJson = await installRes.json();

    // HTTP 206 Partial Content Range streaming + immutable ETag cache + 304 Not Modified
    const mediaPath = `/api/media/${encodeURIComponent(installJson.item.id)}/${installJson.item.mediaRel}`;
    const mediaRes = await fetch(`${baseUrl}${mediaPath}`, {
      headers: { Range: 'bytes=0-9' },
    });
    assert.equal(mediaRes.status, 206);
    assert.equal(mediaRes.headers.get('content-range'), 'bytes 0-9/36');
    assert.equal(mediaRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(mediaRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(mediaRes.headers.get('cache-control').includes('immutable'), true);
    const etag = mediaRes.headers.get('etag');
    assert.equal(Boolean(etag), true);
    assert.equal(await mediaRes.text(), '0123456789');

    const notMod = await fetch(`${baseUrl}${mediaPath}`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notMod.status, 304);

    // Reject foreign Host and foreign Origin
    const badHost = await rawHttpRequest(port, 'GET', '/api/health', { Host: 'evil.example.com:19420' });
    assert.equal(badHost.status, 403);

    const badOrigin = await rawHttpRequest(port, 'POST', '/api/config/reset', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example.com',
    });
    assert.equal(badOrigin.status, 403);
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AtelierServer supports suffix/416/HEAD Range streaming, ?thumb=1 cache/fallback, /api/perf, /api/advisor, and optimize-eco/convert-video with revert', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-eco-api-'));
  const dataDir = path.join(tempDir, 'data');
  let server = null;

  try {
    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    // Seed an uploaded heavy video (> 250 KiB so ?thumb=1 invokes generator)
    const videoPayload = Buffer.alloc(300 * 1024, 0x41);
    Buffer.from('TAIL_6').copy(videoPayload, videoPayload.length - 6);
    const uploadedVid = vault.installFromUpload({
      filename: 'heavy-loop.mp4',
      buffer: videoPayload,
      title: 'Heavy Loop',
    });
    const uploadedImg = vault.installFromUpload({
      filename: 'tiny-card.png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
      title: 'Tiny Card',
    });

    store.update({ wallpaper: { activeId: uploadedVid.id, enabled: true, ecoMode: true } });

    let thumbGenCalls = 0;
    const mockInjector = {
      runtimeBytes: 184320,
      stats: { injectCount: 2, noopReconcileCount: 9 },
      getStatus: () => ({ connected: true, port: 9222, targetCount: 1, lastSyncAt: new Date().toISOString(), lastError: '' }),
      syncAuto: async () => mockInjector.getStatus(),
    };

    server = new AtelierServer({
      store,
      vault,
      injector: mockInjector,
      defaultSteamRoots: [],
      ffmpegPath: '', // Force fallback unless custom fns provided
      getDaemonPerf: () => ({ cdpPollIntervalMs: 15000 }),
      hardwareProfileProvider: () => ({
        platform: 'win32',
        cpuModel: 'Test CPU',
        cpuCores: 8,
        ramGb: 16,
        gpuName: 'NVIDIA GeForce RTX 4060',
        isIntegrated: false,
        vramMb: 8192,
        gpus: [],
        displayWidth: 1920,
        displayHeight: 1080,
        refreshHz: 144,
        tier: 'mid',
        recommendedVideoProfile: 'balanced-1080p30',
        probeSource: 'mock',
        detectedAt: new Date().toISOString(),
      }),
      thumbGenFn: async ({ outputPath }) => {
        thumbGenCalls++;
        fs.mkdirSync(path.dirname(outputPath), { recursive: true });
        const fakeJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(256, 0x55), Buffer.from([0xff, 0xd9])]);
        fs.writeFileSync(outputPath, fakeJpg);
        return { outputPath, sizeBytes: fakeJpg.length };
      },
      ecoTranscodeFn: async ({ inputPath, outputPath }) => {
        const origSize = fs.statSync(inputPath).size;
        const ecoBuf = Buffer.alloc(4096, 0x42);
        fs.writeFileSync(outputPath, ecoBuf);
        return {
          outputPath,
          originalSizeBytes: origSize,
          ecoSizeBytes: ecoBuf.length,
          savedBytes: Math.max(0, origSize - ecoBuf.length),
        };
      },
    });

    const { url: baseUrl } = await server.listen(0);

    // 1. Suffix Range, 416 Range Not Satisfiable, and HEAD headers
    const mediaUrl = `${baseUrl}/api/media/${encodeURIComponent(uploadedVid.id)}/${uploadedVid.mediaRel}?v=${uploadedVid.sizeBytes}`;
    const suffixRes = await fetch(mediaUrl, { headers: { Range: 'bytes=-6' } });
    assert.equal(suffixRes.status, 206);
    assert.equal(await suffixRes.text(), 'TAIL_6');

    const oobRes = await fetch(mediaUrl, { headers: { Range: 'bytes=999999-1000500' } });
    assert.equal(oobRes.status, 416);
    assert.equal(oobRes.headers.get('content-range'), `bytes */${videoPayload.length}`);

    const emptyRangeRes = await fetch(mediaUrl, { headers: { Range: 'bytes=-' } });
    assert.equal(emptyRangeRes.status, 416);

    const headRes = await fetch(mediaUrl, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(Boolean(headRes.headers.get('etag')), true);
    assert.equal(headRes.headers.get('cache-control').includes('immutable'), true);

    // 2. ?thumb=1 lazy generation -> cached hit on 2nd request + alias /api/wallpapers/:id/thumb
    const thumb1 = await fetch(`${baseUrl}/api/media/${encodeURIComponent(uploadedVid.id)}/${uploadedVid.mediaRel}?thumb=1`);
    assert.equal(thumb1.status, 200);
    assert.equal(thumb1.headers.get('content-type'), 'image/jpeg');
    assert.equal(thumb1.headers.get('x-atelier-thumb'), 'generated');
    assert.equal(thumbGenCalls, 1);

    const thumb2 = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(uploadedVid.id)}/thumb`);
    assert.equal(thumb2.status, 200);
    assert.equal(thumb2.headers.get('x-atelier-thumb'), 'cached');
    assert.equal(thumbGenCalls, 1);

    // Small static image bypasses ffmpeg cleanly with fallback header
    const smallThumb = await fetch(`${baseUrl}/api/media/${encodeURIComponent(uploadedImg.id)}/${uploadedImg.mediaRel}?thumb=1`);
    assert.equal(smallThumb.status, 200);
    assert.equal(smallThumb.headers.get('x-atelier-thumb'), 'fallback');

    // 3. GET /api/perf telemetry contract
    const perfRes = await fetch(`${baseUrl}/api/perf`);
    assert.equal(perfRes.status, 200);
    const perf = await perfRes.json();
    assert.equal(typeof perf.daemonRssMb, 'number');
    assert.equal(typeof perf.heapUsedMb, 'number');
    assert.equal(perf.runtimeBundleBytes, 184320);
    assert.equal(perf.cdpPollIntervalMs, 15000);
    assert.equal(perf.cdpConnected, true);
    assert.equal(perf.targetCount, 1);
    assert.equal(perf.noopReconcileCount, 9);
    assert.equal(perf.injectCount, 2);
    assert.equal(perf.ecoMode, true);
    assert.equal(perf.thumbCacheCount, 1);
    assert.equal(perf.activeWallpaper.id, uploadedVid.id);
    assert.equal(perf.activeWallpaper.ecoOptimized, false);

    // 4. GET /api/advisor hardware + risk contract
    const advRes = await fetch(`${baseUrl}/api/advisor`);
    assert.equal(advRes.status, 200);
    const adv = await advRes.json();
    assert.equal(adv.hardware.tier, 'mid');
    assert.equal(adv.summary.total, 2);
    assert.ok(adv.itemsById[uploadedVid.id]);
    assert.ok(adv.profiles['balanced-1080p30']);

    // 5. POST /api/wallpapers/:id/optimize-eco -> non-destructive eco proxy + revert
    const nonVidRes = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(uploadedImg.id)}/optimize-eco`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(nonVidRes.status, 400);

    const ecoRes = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(uploadedVid.id)}/convert-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'auto' }),
    });
    assert.equal(ecoRes.status, 200);
    const ecoJson = await ecoRes.json();
    assert.equal(ecoJson.ok, true);
    assert.equal(ecoJson.reverted, false);
    assert.equal(ecoJson.profile, 'balanced-1080p30');
    assert.equal(ecoJson.item.ecoOptimized, true);
    assert.equal(ecoJson.item.convertedToVideo, true);
    assert.equal(ecoJson.item.mediaRel, 'eco-media.mp4');
    assert.equal(ecoJson.originalSizeBytes, videoPayload.length);
    assert.equal(ecoJson.ecoSizeBytes, 4096);
    assert.equal(ecoJson.savedBytes, videoPayload.length - 4096);

    // Revert restores original file losslessly
    const revRes = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(uploadedVid.id)}/optimize-eco`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revert: true }),
    });
    assert.equal(revRes.status, 200);
    const revJson = await revRes.json();
    assert.equal(revJson.ok, true);
    assert.equal(revJson.reverted, true);
    assert.equal(revJson.item.ecoOptimized, false);
    assert.equal(revJson.item.mediaRel, uploadedVid.mediaRel);
    assert.equal(revJson.item.sizeBytes, videoPayload.length);
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

function buildMinimalPng(width, height) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8;
  ihdr[17] = 6;
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([sig, ihdr, iend]);
}

function buildMinimalWebp(width, height) {
  const payload = Buffer.alloc(5);
  payload[0] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  payload.writeUInt32LE(packed >>> 0, 1);
  const vp8l = Buffer.alloc(14);
  vp8l.write('VP8L', 0, 4, 'ascii');
  vp8l.writeUInt32LE(5, 4);
  payload.copy(vp8l, 8);
  const riff = Buffer.alloc(12 + vp8l.length);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(4 + vp8l.length, 4);
  riff.write('WEBP', 8, 4, 'ascii');
  vp8l.copy(riff, 12);
  return riff;
}

function buildMinimalBmp(width, height) {
  const buf = Buffer.alloc(54);
  buf[0] = 0x42;
  buf[1] = 0x4d;
  buf.writeUInt32LE(54, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  return buf;
}

function buildMinimalAvif(width, height) {
  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write('ftyp', 4, 4, 'ascii');
  ftyp.write('avif', 8, 4, 'ascii');
  ftyp.writeUInt32BE(0, 12);
  ftyp.write('mif1', 16, 4, 'ascii');
  ftyp.write('avif', 20, 4, 'ascii');
  const ispe = Buffer.alloc(20);
  ispe.writeUInt32BE(20, 0);
  ispe.write('ispe', 4, 4, 'ascii');
  ispe.writeUInt32BE(0, 8);
  ispe.writeUInt32BE(width, 12);
  ispe.writeUInt32BE(height, 16);
  return Buffer.concat([ftyp, ispe]);
}

function listRemainingTempUploads(wallpapersDir) {
  const tmpDir = path.join(wallpapersDir, '.tmp-uploads');
  if (!fs.existsSync(tmpDir)) return [];
  return fs.readdirSync(tmpDir);
}

test('POST /api/wallpapers/upload supports raw binary local image & video uploads, auto video preview, advisor/eco integration, and strict validation/413 cleanup', async () => {
  assert.equal(MAX_MEDIA_UPLOAD_BODY, 512 * 1024 * 1024);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-upload-api-'));
  const dataDir = path.join(tempDir, 'data');
  let server = null;
  let cappedServer = null;

  try {
    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    const realFfmpeg = findFfmpegPath();
    let mockPreviewCalls = 0;

    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
      hardwareProfileProvider: () => ({
        platform: 'win32',
        cpuModel: 'Test CPU',
        cpuCores: 8,
        ramGb: 16,
        gpuName: 'NVIDIA GeForce RTX 4060',
        isIntegrated: false,
        vramMb: 8192,
        gpus: [],
        displayWidth: 1920,
        displayHeight: 1080,
        refreshHz: 144,
        tier: 'mid',
        recommendedVideoProfile: 'balanced-1080p30',
        probeSource: 'mock',
        detectedAt: new Date().toISOString(),
      }),
      ...(realFfmpeg
        ? {}
        : {
            thumbGenFn: async ({ outputPath }) => {
              mockPreviewCalls++;
              fs.mkdirSync(path.dirname(outputPath), { recursive: true });
              const fakeJpg = Buffer.concat([
                Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
                Buffer.alloc(256, 0x44),
                Buffer.from([0xff, 0xd9]),
              ]);
              fs.writeFileSync(outputPath, fakeJpg);
              return { outputPath, sizeBytes: fakeJpg.length };
            },
            ecoTranscodeFn: async ({ inputPath, outputPath }) => {
              const origSize = fs.statSync(inputPath).size;
              const ecoBuf = Buffer.alloc(2048, 0x33);
              fs.writeFileSync(outputPath, ecoBuf);
              return {
                outputPath,
                originalSizeBytes: origSize,
                ecoSizeBytes: ecoBuf.length,
                savedBytes: Math.max(0, origSize - ecoBuf.length),
              };
            },
          }),
    });
    const { url: baseUrl } = await server.listen(0);

    // 1. Raw binary local PNG upload with ?apply=1 -> 201, vault installed, activeId updated, retrievable via /api/media
    const pngBuf = buildMinimalPng(1920, 1080);
    const pngRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=1`, {
      method: 'POST',
      headers: {
        'X-Filename': encodeURIComponent('Neon Skyline (2026).png'),
        'Content-Type': 'image/png',
      },
      body: pngBuf,
    });
    assert.equal(pngRes.status, 201);
    const pngJson = await pngRes.json();
    assert.equal(pngJson.item.kind, 'image');
    assert.equal(pngJson.item.title, 'Neon Skyline (2026)');
    assert.equal(pngJson.item.mediaRel, 'media.png');
    assert.equal(pngJson.item.previewRel, 'media.png');
    assert.equal(pngJson.item.sizeBytes, pngBuf.length);
    assert.equal(pngJson.item.width, 1920);
    assert.equal(pngJson.item.height, 1080);
    assert.equal(pngJson.config.wallpaper.activeId, pngJson.item.id);
    assert.equal(pngJson.config.wallpaper.enabled, true);
    assert.ok(pngJson.vault.some((v) => v.id === pngJson.item.id));
    assert.deepEqual(listRemainingTempUploads(store.paths.wallpapersDir), []);

    const pngFetch = await fetch(`${baseUrl}/api/media/${encodeURIComponent(pngJson.item.id)}/${pngJson.item.mediaRel}`);
    assert.equal(pngFetch.status, 200);
    assert.equal(pngFetch.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await pngFetch.arrayBuffer()), pngBuf);

    const pngThumb = await fetch(`${baseUrl}/api/media/${encodeURIComponent(pngJson.item.id)}/${pngJson.item.mediaRel}?thumb=1`);
    assert.equal(pngThumb.status, 200);
    assert.equal(pngThumb.headers.get('content-type'), 'image/png');

    // 2. Raw binary WebP, AVIF, and BMP uploads with ?apply=0 (must NOT overwrite activeId)
    const webpBuf = buildMinimalWebp(1440, 900);
    const webpRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: {
        'X-Filename': encodeURIComponent('Soft Pastel...Art.webp'),
        'Content-Type': 'image/webp',
      },
      body: webpBuf,
    });
    assert.equal(webpRes.status, 201);
    const webpJson = await webpRes.json();
    assert.equal(webpJson.item.kind, 'image');
    assert.equal(webpJson.item.mediaRel, 'media.webp');
    assert.equal(webpJson.item.width, 1440);
    assert.equal(webpJson.item.height, 900);
    assert.equal(webpJson.config.wallpaper.activeId, pngJson.item.id);

    const avifRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: { 'X-Filename': encodeURIComponent('hdr-shot.avif'), 'Content-Type': 'image/avif' },
      body: buildMinimalAvif(2560, 1440),
    });
    assert.equal(avifRes.status, 201);
    const avifJson = await avifRes.json();
    assert.equal(avifJson.item.kind, 'image');
    assert.equal(avifJson.item.mediaRel, 'media.avif');
    assert.equal(avifJson.item.width, 2560);
    assert.equal(avifJson.item.height, 1440);
    const avifThumb = await fetch(`${baseUrl}/api/media/${encodeURIComponent(avifJson.item.id)}/media.avif?thumb=1`);
    assert.equal(avifThumb.status, 200);
    assert.equal(avifThumb.headers.get('content-type'), 'image/avif');

    const bmpRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: { 'X-Filename': encodeURIComponent('retro.bmp'), 'Content-Type': 'image/bmp' },
      body: buildMinimalBmp(800, 600),
    });
    assert.equal(bmpRes.status, 201);
    const bmpJson = await bmpRes.json();
    assert.equal(bmpJson.item.kind, 'image');
    assert.equal(bmpJson.item.mediaRel, 'media.bmp');
    assert.equal(bmpJson.item.width, 800);
    assert.equal(bmpJson.item.height, 600);
    const bmpMedia = await fetch(`${baseUrl}/api/media/${encodeURIComponent(bmpJson.item.id)}/media.bmp?thumb=1`);
    assert.equal(bmpMedia.status, 200);
    assert.equal(bmpMedia.headers.get('content-type'), 'image/bmp');

    // 3. Raw binary video uploads (.mp4, .webm, .mkv) -> streaming install, auto preview.jpg, Range 206, Advisor + Eco MP4
    let mp4Buf;
    let mkvBuf;
    if (realFfmpeg) {
      const mp4Fixture = path.join(tempDir, 'sample.mp4');
      const mkvFixture = path.join(tempDir, 'sample.mkv');
      execFileSync(
        realFfmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x38bdf8:s=320x180:r=24:d=0.6',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-y',
          mp4Fixture,
        ],
        { stdio: 'ignore', timeout: 15000, windowsHide: true }
      );
      execFileSync(
        realFfmpeg,
        ['-hide_banner', '-loglevel', 'error', '-i', mp4Fixture, '-c', 'copy', '-y', mkvFixture],
        { stdio: 'ignore', timeout: 15000, windowsHide: true }
      );
      mp4Buf = fs.readFileSync(mp4Fixture);
      mkvBuf = fs.readFileSync(mkvFixture);
    } else {
      mp4Buf = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]), Buffer.alloc(64 * 1024, 0x56)]);
      mkvBuf = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(48 * 1024, 0x4d)]);
    }

    const mp4Res = await fetch(`${baseUrl}/api/wallpapers/upload?apply=1`, {
      method: 'POST',
      headers: {
        'X-Filename': encodeURIComponent('Cyber Rain Loop.mp4'),
        'Content-Type': 'video/mp4',
      },
      body: mp4Buf,
    });
    assert.equal(mp4Res.status, 201);
    const mp4Json = await mp4Res.json();
    assert.equal(mp4Json.item.kind, 'video');
    assert.equal(mp4Json.item.mediaRel, 'media.mp4');
    assert.equal(mp4Json.item.sizeBytes, mp4Buf.length);
    assert.equal(mp4Json.item.previewRel, 'preview.jpg');
    assert.equal(mp4Json.config.wallpaper.activeId, mp4Json.item.id);
    assert.deepEqual(listRemainingTempUploads(store.paths.wallpapersDir), []);
    if (!realFfmpeg) assert.ok(mockPreviewCalls >= 1);

    // Extracted preview.jpg is immediately served via ?thumb=1 and /thumb as a real JPEG
    const vidPreviewRes = await fetch(
      `${baseUrl}/api/media/${encodeURIComponent(mp4Json.item.id)}/${mp4Json.item.previewRel}?thumb=1`
    );
    assert.equal(vidPreviewRes.status, 200);
    assert.equal(vidPreviewRes.headers.get('content-type'), 'image/jpeg');
    const previewBytes = Buffer.from(await vidPreviewRes.arrayBuffer());
    assert.equal(previewBytes[0], 0xff);
    assert.equal(previewBytes[1], 0xd8);

    const vidThumbAlias = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(mp4Json.item.id)}/thumb`);
    assert.equal(vidThumbAlias.status, 200);
    assert.equal(vidThumbAlias.headers.get('content-type'), 'image/jpeg');

    // Video supports HTTP 206 Range streaming
    const vidRange = await fetch(`${baseUrl}/api/media/${encodeURIComponent(mp4Json.item.id)}/media.mp4`, {
      headers: { Range: 'bytes=0-15' },
    });
    assert.equal(vidRange.status, 206);
    assert.equal(vidRange.headers.get('content-type'), 'video/mp4');
    assert.equal((await vidRange.arrayBuffer()).byteLength, 16);

    // Synthetic/unparseable .webm still installs cleanly (non-fatal graceful preview fallback!)
    const webmBuf = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(16 * 1024, 0x77)]);
    const webmRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: {
        'X-Filename': encodeURIComponent('ambient-clip.webm'),
        'Content-Type': 'video/webm',
      },
      body: webmBuf,
    });
    assert.equal(webmRes.status, 201);
    const webmJson = await webmRes.json();
    assert.equal(webmJson.item.kind, 'video');
    assert.equal(webmJson.item.mediaRel, 'media.webm');
    assert.equal(webmJson.item.sizeBytes, webmBuf.length);
    assert.deepEqual(listRemainingTempUploads(store.paths.wallpapersDir), []);

    // .mkv upload -> Risk Advisor recommends Eco MP4 conversion, and convert-video succeeds!
    const mkvRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: {
        'X-Filename': encodeURIComponent('anime-loop.mkv'),
        'Content-Type': 'application/octet-stream',
      },
      body: mkvBuf,
    });
    assert.equal(mkvRes.status, 201);
    const mkvJson = await mkvRes.json();
    assert.equal(mkvJson.item.kind, 'video');
    assert.equal(mkvJson.item.mediaRel, 'media.mkv');
    assert.equal(mkvJson.item.sizeBytes, mkvBuf.length);
    assert.equal(mkvJson.item.previewRel, 'preview.jpg');

    const advisorRes = await fetch(`${baseUrl}/api/advisor`);
    assert.equal(advisorRes.status, 200);
    const advisor = await advisorRes.json();
    assert.ok(advisor.itemsById[pngJson.item.id]);
    assert.ok(advisor.itemsById[mp4Json.item.id]);
    assert.ok(advisor.itemsById[mkvJson.item.id]);
    assert.equal(advisor.itemsById[mkvJson.item.id].conversion.canConvertToVideo, true);
    assert.equal(advisor.itemsById[mkvJson.item.id].conversion.strategy, 'video-eco-transcode');
    assert.ok(advisor.itemsById[mkvJson.item.id].risks.some((r) => r.code === 'non-hw-codec-or-audio'));

    const mkvConvert = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(mkvJson.item.id)}/convert-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'eco-720p24' }),
    });
    assert.equal(mkvConvert.status, 200);
    const mkvConvertJson = await mkvConvert.json();
    assert.equal(mkvConvertJson.item.ecoOptimized, true);
    assert.equal(mkvConvertJson.item.mediaRel, 'eco-media.mp4');

    // 4. Backward compatibility: JSON base64 upload still works
    const legacyRes = await fetch(`${baseUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'legacy-card.png',
        title: 'Legacy Upload',
        dataBase64: pngBuf.toString('base64'),
      }),
    });
    assert.equal(legacyRes.status, 201);
    const legacyJson = await legacyRes.json();
    assert.equal(legacyJson.item.title, 'Legacy Upload');
    assert.equal(legacyJson.item.kind, 'image');
    assert.equal(legacyJson.item.sizeBytes, pngBuf.length);

    // 5. Reject unsupported extensions, path traversal, null bytes, invalid filenames, and empty uploads with HTTP 400
    for (const badName of [
      'malware.exe',
      'page.html',
      'vector.svg',
      'script.js',
      'noextension',
      '../escape.png',
      '..\\escape.png',
      'sub/dir.png',
      'C:stream.png',
      'bad\0null.png',
      '..',
      '.png',
    ]) {
      const badRes = await fetch(`${baseUrl}/api/wallpapers/upload`, {
        method: 'POST',
        headers: {
          'X-Filename': encodeURIComponent(badName),
          'Content-Type': 'application/octet-stream',
        },
        body: Buffer.from('FAKE_BYTES'),
      });
      assert.equal(badRes.status, 400, `Expected 400 for filename "${badName}", got ${badRes.status}`);
      const badJson = await badRes.json();
      assert.ok(typeof badJson.error === 'string' && badJson.error.length > 0);
    }

    // Invalid URI encoding in X-Filename -> 400
    const badUriRes = await fetch(`${baseUrl}/api/wallpapers/upload`, {
      method: 'POST',
      headers: { 'X-Filename': '%E0%A4%A.png', 'Content-Type': 'image/png' },
      body: pngBuf,
    });
    assert.equal(badUriRes.status, 400);

    // Empty body -> 400
    const emptyRes = await fetch(`${baseUrl}/api/wallpapers/upload`, {
      method: 'POST',
      headers: { 'X-Filename': 'empty.png', 'Content-Type': 'image/png' },
      body: Buffer.alloc(0),
    });
    assert.equal(emptyRes.status, 400);
    assert.deepEqual(listRemainingTempUploads(store.paths.wallpapersDir), []);

    // 6. 413 Payload Too Large (both Content-Length and chunked stream) + temp file cleanup!
    const cappedDataDir = path.join(tempDir, 'capped-data');
    const cappedStore = new ConfigStore({ dataDir: cappedDataDir });
    cappedStore.load();
    const cappedVault = new WallpaperVault(cappedStore.paths.wallpapersDir);
    cappedVault.load();
    cappedServer = new AtelierServer({
      store: cappedStore,
      vault: cappedVault,
      defaultSteamRoots: [],
      ffmpegPath: '',
      maxMediaUploadBytes: 32 * 1024, // 32 KiB test cap
    });
    const { port: cappedPort, url: cappedUrl } = await cappedServer.listen(0);

    // 6a. Oversized with Content-Length -> immediate 413
    const overClRes = await fetch(`${cappedUrl}/api/wallpapers/upload`, {
      method: 'POST',
      headers: { 'X-Filename': 'huge.mp4', 'Content-Type': 'video/mp4' },
      body: Buffer.alloc(48 * 1024, 0x41),
    });
    assert.equal(overClRes.status, 413);
    const overClJson = await overClRes.json();
    assert.equal(overClJson.code, 'PAYLOAD_TOO_LARGE');
    assert.deepEqual(listRemainingTempUploads(cappedStore.paths.wallpapersDir), []);

    // 6b. Oversized chunked streaming upload (no Content-Length) -> 413 mid-stream + temp file cleaned up!
    const chunked413 = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: cappedPort,
          method: 'POST',
          path: '/api/wallpapers/upload',
          headers: {
            'X-Filename': 'streamed-huge.mp4',
            'Content-Type': 'video/mp4',
            'Transfer-Encoding': 'chunked',
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
          });
        }
      );
      req.on('error', (err) => {
        // Ignore socket write error if server closed after sending 413
        if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') reject(err);
      });
      // Write 16 KiB chunks totaling 64 KiB (> 32 KiB cap)
      for (let i = 0; i < 4; i++) {
        req.write(Buffer.alloc(16 * 1024, 0x55));
      }
      req.end();
    });
    assert.equal(chunked413.status, 413);
    assert.equal(JSON.parse(chunked413.body).code, 'PAYLOAD_TOO_LARGE');
    assert.deepEqual(listRemainingTempUploads(cappedStore.paths.wallpapersDir), []);

    // 6c. Within-cap video upload when ffmpeg is disabled -> 201 graceful fallback (previewRel === '')
    const okNoFfmpegRes = await fetch(`${cappedUrl}/api/wallpapers/upload?apply=0`, {
      method: 'POST',
      headers: { 'X-Filename': 'small-clip.mov', 'Content-Type': 'video/quicktime' },
      body: Buffer.alloc(12 * 1024, 0x22),
    });
    assert.equal(okNoFfmpegRes.status, 201);
    const okNoFfmpegJson = await okNoFfmpegRes.json();
    assert.equal(okNoFfmpegJson.item.kind, 'video');
    assert.equal(okNoFfmpegJson.item.mediaRel, 'media.mov');
    assert.equal(okNoFfmpegJson.item.previewRel, '');
    assert.equal(okNoFfmpegJson.item.sizeBytes, 12 * 1024);
    assert.deepEqual(listRemainingTempUploads(cappedStore.paths.wallpapersDir), []);
  } finally {
    if (cappedServer) await cappedServer.close();
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AtelierServer exposes /api/audio/status, /api/audio/stream SSE refcount lifecycle, safe scene-live bundle/assets serving, and web audio shim', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-audio-api-'));
  const dataDir = path.join(tempDir, 'data');
  let server = null;

  class MockAudioSync extends EventEmitter {
    constructor() {
      super();
      this.consumers = 0;
      this.stopped = false;
      this.lastConfig = null;
      this.latestFrame = null;
    }
    setConfig(cfg) {
      this.lastConfig = cfg;
    }
    addConsumer() {
      this.consumers++;
    }
    removeConsumer() {
      this.consumers = Math.max(0, this.consumers - 1);
    }
    getStatus() {
      return {
        supported: true,
        running: this.consumers > 0,
        active: Boolean(this.latestFrame?.active),
        consumers: this.consumers,
      };
    }
    getLatestFrame() {
      return this.latestFrame;
    }
    emitSampleFrame(frame) {
      this.latestFrame = frame;
      this.emit('frame', frame);
    }
    stop() {
      this.stopped = true;
      this.consumers = 0;
    }
  }

  try {
    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    // Seed a v6 scene-live vault item with scene-bundle.json and assets/particle.png
    const sceneId = 'we-ws-999001';
    const sceneDir = path.join(store.paths.wallpapersDir, sceneId);
    fs.mkdirSync(path.join(sceneDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(sceneDir, 'scene-bg.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]));
    fs.writeFileSync(
      path.join(sceneDir, 'scene-bundle.json'),
      JSON.stringify({ version: 6, compositeMode: 'base-plus-fx', baseImage: 'scene-bg.jpg', layers: [] }),
      'utf8'
    );
    fs.writeFileSync(path.join(sceneDir, 'assets', 'particle.png'), buildMinimalPng(16, 16));

    // Seed a web wallpaper item
    const webId = 'we-ws-999002';
    const webDir = path.join(store.paths.wallpapersDir, webId, 'web');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, 'index.html'),
      '<!doctype html><html><head><title>Audio Web</title></head><body><canvas></canvas></body></html>',
      'utf8'
    );

    vault.items.push(
      {
        id: sceneId,
        sourceKey: sceneId,
        workshopId: '999001',
        title: 'Lonely Cat Audio',
        kind: 'scene-live',
        originalType: 'scene',
        mediaRel: 'scene-bg.jpg',
        previewRel: 'scene-bg.jpg',
        manifestRel: 'scene-bundle.json',
        supportsAudioSync: true,
        supportsMediaIntegration: true,
        hasMotion: true,
        audioMeta: { supported: true, visualizerType: 'bars', colors: ['#38BDF8'], barCount: 64, position: 'bottom' },
        sizeBytes: 8,
        extractorVersion: 6,
      },
      {
        id: webId,
        sourceKey: webId,
        workshopId: '999002',
        title: 'Web Visualizer',
        kind: 'web',
        originalType: 'web',
        mediaRel: 'web/index.html',
        previewRel: '',
        supportsAudioSync: true,
        hasMotion: true,
        sizeBytes: 96,
      }
    );
    vault.save();

    const mockAudio = new MockAudioSync();
    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
      audioSync: mockAudio,
      detectAudioSyncCapability: () => ({ supported: true, cscPath: 'mock-csc', binaryPath: 'mock.exe', reason: '' }),
    });
    const { port, url: baseUrl } = await server.listen(0);

    // 1. GET /api/audio/status returns { capability, status, latestFrame } and enforces Origin allowlist
    const statusRes = await fetch(`${baseUrl}/api/audio/status`, {
      headers: { Origin: 'vscode-file://vscode-app' },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    const statusJson = await statusRes.json();
    assert.equal(statusJson.capability.supported, true);
    assert.equal(statusJson.status.consumers, 0);
    assert.equal(statusJson.latestFrame, null);

    const badOriginStatus = await rawHttpRequest(port, 'GET', '/api/audio/status', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example.com',
    });
    assert.equal(badOriginStatus.status, 403);

    const badOriginStream = await rawHttpRequest(port, 'GET', '/api/audio/stream', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example.com',
    });
    assert.equal(badOriginStream.status, 403);

    // 2. PUT /api/config updates new audio/motion/host-i18n fields & syncs AudioSyncService
    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ui: { language: 'en', translateHostUi: false },
        wallpaper: {
          audioSync: true,
          audioSensitivity: 1.85,
          audioVisualizer: 'bars',
          sceneMotion: true,
          parallax: false,
        },
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.config.ui.translateHostUi, false);
    assert.equal(cfgJson.config.wallpaper.audioSensitivity, 1.85);
    assert.equal(cfgJson.config.wallpaper.audioVisualizer, 'bars');
    assert.equal(cfgJson.config.wallpaper.parallax, false);
    assert.equal(cfgJson.audioSyncStatus.supported, true);
    assert.equal(mockAudio.lastConfig.sensitivity, 1.85);
    assert.equal(mockAudio.lastConfig.enabled, true);

    // 3. Vault listing includes audioSyncStatus + manifestRel / supportsAudioSync / supportsMediaIntegration / hasMotion / audioMeta
    const vaultRes = await (await fetch(`${baseUrl}/api/wallpapers`)).json();
    assert.ok(vaultRes.audioSyncStatus);
    const liveEntry = vaultRes.vault.find((v) => v.id === sceneId);
    assert.equal(liveEntry.kind, 'scene-live');
    assert.equal(liveEntry.manifestRel, 'scene-bundle.json');
    assert.equal(liveEntry.supportsAudioSync, true);
    assert.equal(liveEntry.supportsMediaIntegration, true);
    assert.equal(liveEntry.hasMotion, true);
    assert.equal(liveEntry.audioMeta.visualizerType, 'bars');

    // 4. Safe serving of scene-bundle.json, assets/*, and baseImage under /api/wallpapers/:id/... + traversal protection
    const bundleRes = await fetch(`${baseUrl}/api/wallpapers/${sceneId}/scene-bundle.json`);
    assert.equal(bundleRes.status, 200);
    assert.equal(bundleRes.headers.get('access-control-allow-origin'), '*');
    const bundleJson = await bundleRes.json();
    assert.equal(bundleJson.version, 6);
    assert.equal(bundleJson.compositeMode, 'base-plus-fx');

    const assetRes = await fetch(`${baseUrl}/api/wallpapers/${sceneId}/assets/particle.png`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('content-type'), 'image/png');

    const baseRes = await fetch(`${baseUrl}/api/wallpapers/${sceneId}/scene-bg.jpg`);
    assert.equal(baseRes.status, 200);
    assert.equal(baseRes.headers.get('content-type'), 'image/jpeg');

    for (const evilPath of [
      `/api/wallpapers/${sceneId}/assets/%2e%2e/%2e%2e/vault.json`,
      `/api/wallpapers/${sceneId}/%2e%2e/vault.json`,
      `/api/wallpapers/${sceneId}/assets/../../vault.json`,
      `/api/media/${sceneId}/assets/%2e%2e/vault.json`,
    ]) {
      const evilRes = await rawHttpRequest(port, 'GET', evilPath, { Host: `127.0.0.1:${port}` });
      assert.equal(evilRes.status, 403, `Expected 403 for traversal ${evilPath}, got ${evilRes.status}`);
    }

    // 5. Web wallpaper HTML receives wallpaperRegisterAudioListener postMessage bridge shim
    const webHtmlRes = await fetch(`${baseUrl}/api/media/${webId}/web/index.html`);
    assert.equal(webHtmlRes.status, 200);
    const webHtml = await webHtmlRes.text();
    assert.equal(webHtml.includes('wallpaperRegisterAudioListener'), true);
    assert.equal(webHtml.includes('ag-atelier-audio'), true);

    // 6. GET /api/audio/stream SSE consumer refcount + live frame streaming + detach cleanup
    const sampleFrame = {
      ts: 123456,
      active: true,
      rms: 0.42,
      bass: 0.78,
      mid: 0.35,
      treble: 0.21,
      beat: 0.9,
      bands: Array.from({ length: 64 }, () => 0.25),
      bands128: Array.from({ length: 128 }, () => 0.25),
    };

    const receivedFrame = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: '/api/audio/stream',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: 'app://antigravity',
          },
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers['content-type'].includes('text/event-stream'), true);
          assert.equal(res.headers['access-control-allow-origin'], 'app://antigravity');
          let buf = '';
          res.on('data', (chunk) => {
            buf += chunk.toString('utf8');
            if (buf.includes(': connected') && mockAudio.consumers === 1 && !mockAudio.latestFrame) {
              mockAudio.emitSampleFrame(sampleFrame);
            }
            const m = /data: (\{[^\n]+\})\n\n/.exec(buf);
            if (m) {
              const parsed = JSON.parse(m[1]);
              req.destroy();
              resolve(parsed);
            }
          });
        }
      );
      req.on('error', (err) => {
        if (err.code !== 'ECONNRESET') reject(err);
      });
      req.end();
    });

    assert.equal(receivedFrame.active, true);
    assert.equal(receivedFrame.bass, 0.78);
    assert.equal(receivedFrame.bands.length, 64);
    assert.equal(receivedFrame.bands128.length, 128);

    // Wait briefly for socket close event to propagate removeConsumer()
    for (let i = 0; i < 20 && mockAudio.consumers > 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(mockAudio.consumers, 0);

    await server.close();
    server = null;
    assert.equal(mockAudio.stopped, true);

    // 7. Verify real lazy dynamic import of src/wallpaper/audio-sync.mjs without mock DI
    const realAudioServer = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
    });
    try {
      const { url: realUrl } = await realAudioServer.listen(0);
      assert.equal(realAudioServer.audioSync, null, 'AudioSyncService must remain lazy until requested');
      const realStatus = await (await fetch(`${realUrl}/api/audio/status`)).json();
      assert.equal(typeof realStatus.capability.supported, 'boolean');
      assert.equal(typeof realStatus.status.running, 'boolean');
      assert.equal(realStatus.status.running, false);
    } finally {
      await realAudioServer.close();
    }
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('in-app-runtime wires scene-live mount, audio SSE lifecycle, web iframe bridge, host-i18n hook, and has zero HTML sinks', async () => {
  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  const wpUiSrc = fs.readFileSync(path.resolve(__dirname, '../studio/wallpaper-ui.js'), 'utf8');
  const appUiSrc = fs.readFileSync(path.resolve(__dirname, '../studio/app.js'), 'utf8');

  // Hard security rule: zero innerHTML / outerHTML / insertAdjacentHTML sinks
  for (const [label, src] of [
    ['in-app-runtime.js', runtimeSrc],
    ['studio/wallpaper-ui.js', wpUiSrc],
    ['studio/app.js', appUiSrc],
  ]) {
    assert.equal(/\.\s*(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(src), false, `Forbidden HTML sink in ${label}`);
  }

  // Minimal safe DOM mock to verify scene-live + audio EventSource + host-i18n wiring
  class MockEl {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.nodeType = 1;
      this.attrs = new Map();
      this.style = {
        props: new Map(),
        setProperty: (k, v) => this.style.props.set(k, v),
        getPropertyValue: (k) => this.style.props.get(k) || '',
        removeProperty: (k) => this.style.props.delete(k),
      };
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.className = '';
      this.id = '';
      this.dataset = {};
      this.classList = {
        contains: (c) => String(this.className).split(/\s+/).includes(c),
        add: () => {},
        remove: () => {},
        toggle: () => {},
      };
    }
    get isConnected() {
      return Boolean(this.parentNode);
    }
    get firstChild() {
      return this.children[0] || null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    appendChild(child) {
      if (child && typeof child === 'object') {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    }
    insertBefore(child, ref) {
      if (!child) return child;
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    removeEventListener(ev, fn) {
      const arr = this.listeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    attachShadow() {
      const shadow = new MockEl('shadow-root');
      shadow.parentNode = this;
      return shadow;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (
            (sel.includes('.ag-atelier-wp-media') && c.classList?.contains('ag-atelier-wp-media')) ||
            (sel === 'video' && c.tagName === 'VIDEO') ||
            (sel === 'img' && c.tagName === 'IMG')
          ) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const head = new MockEl('head');
  const body = new MockEl('body');
  const docEl = new MockEl('html');
  docEl.appendChild(head);
  docEl.appendChild(body);
  const docListeners = new Map();

  const findById = (node, id) => {
    if (node.id === id) return node;
    for (const c of node.children || []) {
      const found = findById(c, id);
      if (found) return found;
    }
    return null;
  };

  const esInstances = [];
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.closed = false;
      this.onmessage = null;
      this.onerror = null;
      esInstances.push(this);
    }
    addEventListener() {}
    close() {
      this.closed = true;
      this.readyState = 2;
    }
  }

  const sceneMountCalls = [];
  const sceneFrames = [];
  let scenePaused = false;
  let sceneDestroyed = false;

  const hostI18nCalls = [];
  let hostI18nDestroyed = false;

  const webMessages = [];
  const win = {
    innerWidth: 1280,
    innerHeight: 720,
    EventSource: MockEventSource,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    fetch: async (url) => {
      if (String(url).includes('scene-bundle.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ version: 6, compositeMode: 'base-plus-fx', baseImage: 'scene-bg.jpg', layers: [] }),
        };
      }
      return { ok: false, status: 404 };
    },
    __AG_ATELIER_SCENE_RENDERER__: {
      mount(container, opts) {
        sceneMountCalls.push({ container, opts });
        return {
          ready: Promise.resolve(),
          setAudioFrame(frame) {
            sceneFrames.push(frame);
          },
          setOptions() {},
          setPaused(p) {
            scenePaused = Boolean(p);
          },
          setMouse() {},
          resize() {},
          getStats() {
            return { ok: true };
          },
          destroy() {
            sceneDestroyed = true;
          },
        };
      },
    },
    __AG_ATELIER_HOST_I18N__: {
      setLanguage(lang, enabled) {
        hostI18nCalls.push({ lang, enabled });
      },
      destroy() {
        hostI18nDestroyed = true;
      },
    },
    document: {
      title: 'Antigravity',
      hidden: false,
      head,
      body,
      documentElement: docEl,
      getElementById: (id) => findById(docEl, id),
      createElement: (tag) => {
        const node = new MockEl(tag);
        if (String(tag).toLowerCase() === 'iframe') {
          node.contentWindow = {
            postMessage(payload) {
              webMessages.push(payload);
            },
          };
        }
        return node;
      },
      createElementNS: (_ns, tag) => new MockEl(tag),
      createTextNode: (txt) => ({ nodeType: 3, nodeValue: String(txt) }),
      querySelector: (sel) => docEl.querySelector(sel),
      querySelectorAll: (sel) => docEl.querySelectorAll(sel),
      addEventListener: (ev, fn) => {
        if (!docListeners.has(ev)) docListeners.set(ev, []);
        docListeners.get(ev).push(fn);
      },
      removeEventListener: (ev, fn) => {
        const arr = docListeners.get(ev);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
    },
  };
  win.window = win;
  win.globalThis = win;

  vm.runInNewContext(runtimeSrc, win);
  assert.ok(win.__AG_ATELIER__);

  win.__AG_ATELIER__.applyUpdate({
    studioUrl: 'http://127.0.0.1:19420',
    compiledCss: 'body{}',
    config: {
      ui: { language: 'vi', showQuickLauncher: true, translateHostUi: true },
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassBlur: 18, customCssEnabled: false },
      wallpaper: {
        enabled: true,
        activeId: 'wp-live-1',
        opacity: 0.72,
        blur: 0,
        dim: 0.16,
        fit: 'cover',
        ecoMode: true,
        audioSync: true,
        audioSensitivity: 1.4,
        audioVisualizer: 'auto',
        sceneMotion: true,
        parallax: true,
      },
      composer: { showContextMeter: false, showModelLogos: false },
    },
    vault: [
      {
        id: 'wp-live-1',
        title: 'Lonely Cat',
        kind: 'scene-live',
        mediaRel: 'scene-bg.jpg',
        manifestRel: 'scene-bundle.json',
        supportsAudioSync: true,
        hasMotion: true,
        sizeBytes: 1234,
      },
    ],
  });

  // Let async scene-bundle.json fetch resolve
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(hostI18nCalls.length >= 1, true);
  assert.deepEqual(hostI18nCalls[hostI18nCalls.length - 1], { lang: 'vi', enabled: true });
  assert.equal(sceneMountCalls.length, 1);
  // AudioSyncService scales /api/audio/stream frames once; runtime passes 1.0 to prevent squaring
  assert.equal(sceneMountCalls[0].opts.audioSensitivity, 1.0);
  // baseImg uses crossOrigin='anonymous' to share CORS Blink MemoryCache with WebGL2 texture loads
  const baseImgNode = findById(docEl, 'ag-atelier-wallpaper-root')?.querySelector?.('img');
  assert.equal(baseImgNode?.crossOrigin, 'anonymous');

  const audioEs = esInstances.find((e) => e.url === 'http://127.0.0.1:19420/api/audio/stream');
  assert.ok(audioEs, 'Expected EventSource to connect to /api/audio/stream');
  assert.equal(audioEs.closed, false);

  // Incoming SSE audio frame flows into live scene controller
  audioEs.onmessage({ data: JSON.stringify({ ts: 1, active: true, bass: 0.65, mid: 0.4, treble: 0.2, beat: 0.8, bands: [0.5], bands128: [] }) });
  assert.equal(sceneFrames.length, 1);
  assert.equal(sceneFrames[0].bass, 0.65);

  // Hiding document immediately pauses WebGL scene & disconnects /api/audio/stream (0% idle overhead)
  win.document.hidden = true;
  for (const fn of docListeners.get('visibilitychange') || []) fn();
  assert.equal(scenePaused, true);
  assert.equal(audioEs.closed, true);

  // Unhiding + switching to a web wallpaper bridges 128-float bands via postMessage
  win.document.hidden = false;
  win.__AG_ATELIER__.applyUpdate({
    studioUrl: 'http://127.0.0.1:19420',
    compiledCss: 'body{}',
    config: {
      ui: { language: 'en', showQuickLauncher: true, translateHostUi: true },
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassBlur: 18, customCssEnabled: false },
      wallpaper: {
        enabled: true,
        activeId: 'wp-web-1',
        opacity: 0.72,
        blur: 0,
        dim: 0.16,
        fit: 'cover',
        ecoMode: true,
        audioSync: true,
        audioSensitivity: 1.2,
        audioVisualizer: 'auto',
        sceneMotion: true,
        parallax: true,
      },
      composer: { showContextMeter: false, showModelLogos: false },
    },
    vault: [
      {
        id: 'wp-web-1',
        title: 'Web Audio',
        kind: 'web',
        mediaRel: 'web/index.html',
        supportsAudioSync: true,
        hasMotion: true,
        sizeBytes: 512,
      },
    ],
  });
  const webAudioEs = esInstances.filter((e) => e.url === 'http://127.0.0.1:19420/api/audio/stream').pop();
  assert.ok(webAudioEs && !webAudioEs.closed);
  webAudioEs.onmessage({
    data: JSON.stringify({
      ts: 2,
      active: true,
      bass: 0.5,
      mid: 0.3,
      treble: 0.1,
      beat: 0.7,
      bands: Array.from({ length: 64 }, () => 0.4),
    }),
  });
  assert.equal(webMessages.length >= 1, true);
  assert.equal(webMessages[0].type, 'ag-atelier-audio');
  assert.equal(webMessages[0].bands128.length, 128);

  // Destroying runtime tears down scene renderer and host-i18n cleanly
  win.__AG_ATELIER__.destroy();
  assert.equal(sceneDestroyed, true);
  assert.equal(hostI18nDestroyed, true);
  assert.equal(webAudioEs.closed, true);
});

test('AtelierServer wires Auto-Update endpoints, config sync, SSE update-status, real lazy AutoUpdater, and Quick Panel .update-pill', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-update-api-'));
  const dataDir = path.join(tempDir, 'data');
  let server = null;

  class MockAutoUpdater extends EventEmitter {
    constructor() {
      super();
      this.autoUpdate = true;
      this.channel = 'latest';
      this.checkCalls = [];
      this.applyCalls = [];
      this.rollbackCalls = [];
      this.skipCalls = [];
      this.ackCount = 0;
      this.periodicStarted = false;
      this.stopped = false;
      this.nextApplyResult = null;
      this.status = {
        currentVersion: '1.0.0',
        currentSha: '1111111111111111111111111111111111111111',
        latestVersion: null,
        latestSha: null,
        latestTag: null,
        releaseUrl: null,
        releaseNotes: null,
        publishedAt: null,
        updateAvailable: false,
        restartRequired: false,
        state: 'idle',
        progress: 0,
        error: null,
        lastCheckedAt: null,
        autoUpdate: true,
        installMode: 'git',
        stage: null,
        downloadedBytes: 0,
        totalBytes: null,
        channel: 'latest',
        canRollback: false,
        rollbackInfo: null,
        skippedVersion: null,
        isSkipped: false,
        justUpdated: null,
        rateLimitResetAt: null,
        dirtyFiles: [],
      };
    }
    getStatus() {
      return { ...this.status };
    }
    setAutoUpdate(enabled) {
      this.autoUpdate = Boolean(enabled);
      this.status.autoUpdate = this.autoUpdate;
      this.emit('status', this.getStatus());
      return this.getStatus();
    }
    setChannel(channel) {
      this.channel = channel === 'stable' ? 'stable' : 'latest';
      this.status.channel = this.channel;
      this.emit('status', this.getStatus());
      return this.getStatus();
    }
    skipUpdate(version = null) {
      this.skipCalls.push(version);
      this.status.skippedVersion = version || this.status.latestVersion || '2.1.0';
      this.status.isSkipped = true;
      this.emit('status', this.getStatus());
      return this.getStatus();
    }
    clearSkippedUpdate() {
      this.skipCalls.push(null);
      this.status.skippedVersion = null;
      this.status.isSkipped = false;
      this.emit('status', this.getStatus());
      return this.getStatus();
    }
    acknowledgeUpdate() {
      this.ackCount++;
      this.status.justUpdated = null;
      this.emit('status', this.getStatus());
      return this.getStatus();
    }
    async rollbackUpdate(opts = {}) {
      this.rollbackCalls.push(opts);
      this.status = {
        ...this.status,
        currentVersion: '1.0.0',
        canRollback: false,
        rollbackInfo: null,
        restartRequired: true,
        state: opts.restartDaemon || opts.restartAntigravity ? 'restarting' : 'up-to-date',
      };
      this.emit('status', this.getStatus());
      return {
        ok: true,
        mode: 'git',
        rolledBackToVersion: '1.0.0',
        restarting: Boolean(opts.restartDaemon || opts.restartAntigravity),
        status: this.getStatus(),
      };
    }
    async checkForUpdates(opts = {}) {
      this.checkCalls.push(opts);
      this.status = {
        ...this.status,
        latestVersion: '2.1.0',
        latestSha: '2222222222222222222222222222222222222222',
        latestTag: 'v2.1.0',
        updateAvailable: true,
        state: 'available',
        lastCheckedAt: '2026-11-28T00:00:00.000Z',
      };
      this.emit('status', this.getStatus());
      return this.getStatus();
    }
    async applyUpdate(opts = {}) {
      this.applyCalls.push(opts);
      if (this.nextApplyResult) {
        const res = this.nextApplyResult;
        this.nextApplyResult = null;
        return res;
      }
      this.status = {
        ...this.status,
        currentVersion: '2.1.0',
        updateAvailable: false,
        restartRequired: true,
        state: opts.restartDaemon || opts.restartAntigravity ? 'restarting' : 'up-to-date',
        progress: 100,
      };
      this.emit('status', this.getStatus());
      return {
        ok: true,
        updatedVersion: '2.1.0',
        updatedSha: '2222222222222222222222222222222222222222',
        restarting: Boolean(opts.restartDaemon || opts.restartAntigravity),
        status: this.getStatus(),
      };
    }
    startPeriodicChecks() {
      this.periodicStarted = true;
    }
    stop() {
      this.stopped = true;
    }
  }

  try {
    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    const mockUpdater = new MockAutoUpdater();
    let cdpSyncCount = 0;
    const mockInjector = {
      getStatus: () => ({ connected: true, port: 9222, targetCount: 1 }),
      syncAuto: async () => {
        cdpSyncCount++;
        return { connected: true, port: 9222, targetCount: 1 };
      },
    };

    server = new AtelierServer({
      store,
      vault,
      injector: mockInjector,
      defaultSteamRoots: [],
      autoUpdater: mockUpdater,
    });
    const { port, url: baseUrl } = await server.listen(0);

    // 1. Periodic checks are skipped automatically in test context
    assert.equal(mockUpdater.periodicStarted, false);

    // 2. GET /api/update/status honors Origin allowlist and returns updater snapshot
    const statusRes = await fetch(`${baseUrl}/api/update/status`, {
      headers: { Origin: 'vscode-file://vscode-app' },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    const statusJson = await statusRes.json();
    assert.equal(statusJson.currentVersion, '1.0.0');
    assert.equal(statusJson.updateAvailable, false);
    assert.equal(statusJson.autoUpdate, true);

    const badOriginRes = await rawHttpRequest(port, 'GET', '/api/update/status', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example.com',
    });
    assert.equal(badOriginRes.status, 403);

    // 3. GET /api/config includes updateStatus, and PUT /api/config syncs ui.autoUpdate
    const initCfg = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(initCfg.config.ui.autoUpdate, true);
    assert.equal(initCfg.updateStatus.currentVersion, '1.0.0');

    const putCfg = await (
      await fetch(`${baseUrl}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ui: { autoUpdate: false, updateChannel: 'stable', updateRestartAntigravity: true } }),
      })
    ).json();
    assert.equal(putCfg.config.ui.autoUpdate, false);
    assert.equal(putCfg.config.ui.updateChannel, 'stable');
    assert.equal(putCfg.config.ui.updateRestartAntigravity, true);
    assert.equal(mockUpdater.autoUpdate, false);
    assert.equal(mockUpdater.channel, 'stable');
    assert.equal(putCfg.updateStatus.autoUpdate, false);
    assert.equal(putCfg.updateStatus.channel, 'stable');

    // 4. POST /api/update/check broadcasts SSE `update-status` event & triggers CDP sync
    const sseReceived = new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: '/api/events',
          headers: { Host: `127.0.0.1:${port}` },
        },
        (res) => {
          let buf = '';
          res.on('data', (chunk) => {
            buf += chunk.toString('utf8');
            if (buf.includes('event: connected') && mockUpdater.checkCalls.length === 0) {
              fetch(`${baseUrl}/api/update/check`, { method: 'POST' }).catch(reject);
            }
            const m = /event: update-status\ndata: (\{[^\n]+\})\n\n/.exec(buf);
            if (m) {
              req.destroy();
              resolve(JSON.parse(m[1]));
            }
          });
        }
      );
      req.on('error', (err) => {
        if (err.code !== 'ECONNRESET') reject(err);
      });
      req.end();
    });

    const sseStatus = await sseReceived;
    assert.equal(mockUpdater.checkCalls.length, 1);
    assert.equal(mockUpdater.checkCalls[0].force, true);
    assert.equal(sseStatus.updateAvailable, true);
    assert.equal(sseStatus.latestVersion, '2.1.0');
    assert.equal(cdpSyncCount >= 1, true);

    // 5. POST /api/update/apply forwards flags & maps ok:false to 409
    mockUpdater.nextApplyResult = {
      ok: false,
      code: 'DIRTY_WORKTREE',
      error: 'Uncommitted changes',
      status: { ...mockUpdater.getStatus(), state: 'error', error: 'Uncommitted changes' },
    };
    const conflictRes = await fetch(`${baseUrl}/api/update/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartAntigravity: true }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictJson = await conflictRes.json();
    assert.equal(conflictJson.code, 'DIRTY_WORKTREE');

    const applyRes = await fetch(`${baseUrl}/api/update/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartAntigravity: true, restartDaemon: true, dryRun: false, force: true }),
    });
    assert.equal(applyRes.status, 200);
    const applyJson = await applyRes.json();
    assert.equal(applyJson.ok, true);
    assert.equal(applyJson.restarting, true);
    assert.deepEqual(mockUpdater.applyCalls[mockUpdater.applyCalls.length - 1], {
      restartAntigravity: true,
      restartDaemon: true,
      dryRun: false,
      force: true,
    });

    // 5b. POST /api/update/skip, /api/update/ack, /api/update/rollback wire cleanly + honor Origin allowlist
    const skipRes = await fetch(`${baseUrl}/api/update/skip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 'v2.1.0' }),
    });
    assert.equal(skipRes.status, 200);
    const skipJson = await skipRes.json();
    assert.equal(skipJson.skippedVersion, 'v2.1.0');
    assert.equal(skipJson.isSkipped, true);

    const unskipRes = await fetch(`${baseUrl}/api/update/skip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clear: true }),
    });
    assert.equal(unskipRes.status, 200);
    assert.equal((await unskipRes.json()).isSkipped, false);

    const ackRes = await fetch(`${baseUrl}/api/update/ack`, { method: 'POST' });
    assert.equal(ackRes.status, 200);
    assert.equal(mockUpdater.ackCount, 1);

    const rbRes = await fetch(`${baseUrl}/api/update/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartAntigravity: false, restartDaemon: true }),
    });
    assert.equal(rbRes.status, 200);
    const rbJson = await rbRes.json();
    assert.equal(rbJson.ok, true);
    assert.equal(rbJson.restarting, true);
    assert.deepEqual(mockUpdater.rollbackCalls[0], {
      restartAntigravity: false,
      restartDaemon: true,
      force: false,
    });

    const badRbOrigin = await rawHttpRequest(port, 'POST', '/api/update/rollback', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example.com',
    });
    assert.equal(badRbOrigin.status, 403);

    await server.close();
    server = null;
    assert.equal(mockUpdater.stopped, true);

    // 6. Verify real lazy dynamic import of src/updater/auto-updater.mjs without mock DI
    const realServer = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
    });
    try {
      const { url: realUrl } = await realServer.listen(0);
      assert.equal(realServer.autoUpdater, null, 'AutoUpdater must remain lazy until requested in test mode');
      const realStatus = await (await fetch(`${realUrl}/api/update/status`)).json();
      assert.equal(typeof realStatus.currentVersion, 'string');
      assert.equal(realStatus.state, 'idle');
      assert.equal(realStatus.updateAvailable, false);
      assert.equal(realStatus.restartRequired, false);
      assert.equal(realStatus.installMode === 'git' || realStatus.installMode === 'zip', true);
    } finally {
      await realServer.close();
    }
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  // 7. Quick Panel .update-pill visibility, placement right before .lang-wrap, and 1-click apply
  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/runtime/in-app-runtime.js'), 'utf8');
  class QpEl {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.nodeType = 1;
      this.attrs = new Map();
      this.style = {
        display: '',
        props: new Map(),
        setProperty: (k, v) => this.style.props.set(k, v),
        getPropertyValue: (k) => this.style.props.get(k) || '',
        removeProperty: (k) => this.style.props.delete(k),
      };
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.className = '';
      this.id = '';
      this.textContent = '';
      this.hidden = false;
      this.disabled = false;
      this.title = '';
      this.dataset = {};
      this.shadowRoot = null;
      this.classList = {
        contains: (c) => String(this.className).split(/\s+/).filter(Boolean).includes(c),
        add: (...cs) => {
          const set = new Set(String(this.className).split(/\s+/).filter(Boolean));
          for (const c of cs) set.add(c);
          this.className = Array.from(set).join(' ');
        },
        remove: (...cs) => {
          const set = new Set(String(this.className).split(/\s+/).filter(Boolean));
          for (const c of cs) set.delete(c);
          this.className = Array.from(set).join(' ');
        },
        toggle: (c, force) => {
          const has = this.classList.contains(c);
          const next = force === undefined ? !has : Boolean(force);
          if (next) this.classList.add(c);
          else this.classList.remove(c);
          return next;
        },
      };
    }
    get isConnected() {
      return Boolean(this.parentNode);
    }
    get firstChild() {
      return this.children[0] || null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    appendChild(child) {
      if (child && typeof child === 'object') {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    }
    insertBefore(child, ref) {
      if (!child) return child;
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    removeEventListener(ev, fn) {
      const arr = this.listeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    click() {
      const fns = this.listeners.get('click') || [];
      for (const fn of fns) fn({ stopPropagation() {}, preventDefault() {}, target: this });
    }
    attachShadow() {
      const shadow = new QpEl('shadow-root');
      shadow.parentNode = this;
      this.shadowRoot = shadow;
      return shadow;
    }
    _matches(sel) {
      if (sel.startsWith('.')) {
        return this.classList.contains(sel.slice(1));
      }
      if (sel.startsWith('#')) {
        return this.id === sel.slice(1);
      }
      return this.tagName === sel.toUpperCase();
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c._matches && c._matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const head = new QpEl('head');
  const body = new QpEl('body');
  const docEl = new QpEl('html');
  docEl.appendChild(head);
  docEl.appendChild(body);
  const findById = (n, id) => {
    if (n.id === id) return n;
    for (const c of n.children || []) {
      const r = findById(c, id);
      if (r) return r;
    }
    return null;
  };

  const fetchCalls = [];
  const qpWin = {
    innerWidth: 1280,
    innerHeight: 720,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, restarting: true, status: { state: 'restarting', restartRequired: true } }),
      };
    },
    document: {
      title: 'Antigravity',
      hidden: false,
      head,
      body,
      documentElement: docEl,
      getElementById: (id) => findById(docEl, id),
      createElement: (tag) => new QpEl(tag),
      createElementNS: (_ns, tag) => new QpEl(tag),
      createTextNode: (txt) => ({ nodeType: 3, nodeValue: String(txt) }),
      querySelector: (sel) => docEl.querySelector(sel),
      querySelectorAll: (sel) => docEl.querySelectorAll(sel),
      addEventListener() {},
      removeEventListener() {},
    },
  };
  qpWin.window = qpWin;
  qpWin.globalThis = qpWin;

  vm.runInNewContext(runtimeSrc, qpWin);
  const basePayload = {
    studioUrl: 'http://127.0.0.1:19420',
    compiledCss: 'body{}',
    config: {
      ui: { language: 'en', showQuickLauncher: true, translateHostUi: true, autoUpdate: true },
      theme: { enabled: true, preset: 'midnight-glass', mode: 'dark', glassBlur: 18, customCssEnabled: false },
      wallpaper: { enabled: false, activeId: '', opacity: 0.72, blur: 0, dim: 0.16, fit: 'cover', ecoMode: true },
      composer: { showContextMeter: false, showModelLogos: false },
    },
    vault: [],
  };

  // Up-to-date: .update-pill must stay hidden
  qpWin.__AG_ATELIER__.applyUpdate({
    ...basePayload,
    updateStatus: { currentVersion: '1.0.0', latestVersion: '1.0.0', updateAvailable: false, restartRequired: false, state: 'up-to-date' },
  });
  const panelHost = findById(docEl, 'ag-atelier-panel-host');
  assert.ok(panelHost?.shadowRoot);
  const launcherBtn = panelHost.shadowRoot.querySelector('.launcher');
  assert.ok(launcherBtn);
  launcherBtn.click();
  const headActions = panelHost.shadowRoot.querySelector('.head-actions');
  assert.ok(headActions);
  assert.equal(headActions.children[0].classList.contains('update-pill'), true);
  assert.equal(headActions.children[1].classList.contains('lang-wrap'), true);
  const updatePill = headActions.children[0];
  assert.equal(updatePill.hidden, true);
  assert.equal(updatePill.style.display, 'none');

  // Skipped update hides .update-pill until restartRequired is true
  qpWin.__AG_ATELIER__.applyUpdate({
    ...basePayload,
    updateStatus: { currentVersion: '1.0.0', latestVersion: '2.1.0', updateAvailable: true, isSkipped: true, restartRequired: false, state: 'available' },
  });
  assert.equal(updatePill.hidden, true);
  assert.equal(updatePill.style.display, 'none');

  // Update available: .update-pill becomes visible with "Update"
  qpWin.__AG_ATELIER__.applyUpdate({
    ...basePayload,
    updateStatus: { currentVersion: '1.0.0', latestVersion: '2.1.0', updateAvailable: true, isSkipped: false, restartRequired: false, state: 'available' },
  });
  assert.equal(updatePill.hidden, false);
  assert.equal(updatePill.style.display, 'inline-flex');
  assert.equal(updatePill.querySelector('.update-pill-label').textContent, 'Update');

  // Restart required (background auto-update completed): .update-pill shows restart label
  qpWin.__AG_ATELIER__.applyUpdate({
    ...basePayload,
    updateStatus: { currentVersion: '2.1.0', latestVersion: '2.1.0', updateAvailable: false, restartRequired: true, state: 'up-to-date' },
  });
  assert.equal(updatePill.hidden, false);
  assert.equal(updatePill.style.display, 'inline-flex');
  assert.equal(updatePill.querySelector('.update-pill-label').textContent, 'Restart');

  // Default Hot-Reload: click .update-pill -> POST /api/update/apply with { restartAntigravity: false } -> label becomes "Restarting…"
  updatePill.click();
  await new Promise((r) => setTimeout(r, 20));
  const applyCall = fetchCalls.find((c) => String(c.url) === 'http://127.0.0.1:19420/api/update/apply');
  assert.ok(applyCall, 'Expected .update-pill click to call POST /api/update/apply');
  assert.equal(applyCall.init.method, 'POST');
  assert.deepEqual(JSON.parse(applyCall.init.body), { restartAntigravity: false });
  assert.equal(updatePill.querySelector('.update-pill-label').textContent, 'Restarting…');

  // Reset state cleanly via SSE/applyUpdate and test opt-in restartAntigravity: true
  qpWin.__AG_ATELIER__.applyUpdate({
    config: { ...basePayload.config, ui: { ...basePayload.config.ui, updateRestartAntigravity: true } },
    compiledCss: basePayload.compiledCss,
    vault: [],
    studioUrl: basePayload.studioUrl,
    updateStatus: { currentVersion: '2.1.0', latestVersion: '2.2.0', updateAvailable: true, restartRequired: false, state: 'available' },
  });
  assert.equal(updatePill.querySelector('.update-pill-label').textContent, 'Update');
  updatePill.click();
  await new Promise((r) => setTimeout(r, 20));
  const applyCalls = fetchCalls.filter((c) => String(c.url) === 'http://127.0.0.1:19420/api/update/apply');
  assert.equal(applyCalls.length, 2);
  assert.deepEqual(JSON.parse(applyCalls[1].init.body), { restartAntigravity: true });

  qpWin.__AG_ATELIER__.destroy();
});
