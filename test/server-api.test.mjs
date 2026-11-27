import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer, MAX_MEDIA_UPLOAD_BODY } from '../src/server/http-server.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';
import { findFfmpegPath } from '../src/wallpaper/video-optimizer.mjs';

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
