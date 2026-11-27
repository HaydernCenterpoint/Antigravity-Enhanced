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
