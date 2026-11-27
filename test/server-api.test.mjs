import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer } from '../src/server/http-server.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';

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
