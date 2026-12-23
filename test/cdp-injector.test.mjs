import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { AtelierInjector, getRuntimeBundle } from '../src/cdp/injector.mjs';
import {
  ALLOWED_CDP_METHODS,
  CdpSession,
  isEligibleSwarmTarget,
  isEligibleTarget,
  isSwarmTargetInfo,
  listAllEligibleTargets,
  listSwarmTargets,
  watchCdpTargets,
} from '../src/cdp/transport.mjs';
import { startAtelierDaemon } from '../sidecars/daemon/main.mjs';

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function createWsFrameDecoder(onText, onClose) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;

      let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) {
          unmasked[i] = payload[i] ^ mask[i % 4];
        }
        payload = unmasked;
      }
      buf = buf.subarray(offset + maskLen + len);

      if (opcode === 0x8) {
        if (onClose) onClose();
        return;
      }
      if (opcode === 0x1) onText(payload.toString('utf8'));
    }
  };
}

test('isEligibleTarget filters Antigravity windows accurately', () => {
  assert.equal(isEligibleTarget({
    type: 'page',
    url: 'vscode-file://vscode-app/workbench.html',
    title: 'Antigravity',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1',
  }), true);

  assert.equal(isEligibleTarget({
    type: 'page',
    url: 'devtools://devtools/bundled/inspector.html',
    title: 'DevTools',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2',
  }), false);

  assert.equal(isEligibleTarget({
    type: 'page',
    url: 'plugin://antigravity-atelier/',
    title: 'Plugin',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3',
  }), false);

  assert.equal(isEligibleTarget({
    type: 'page',
    url: 'http://127.0.0.1:19420/?desktop=1',
    title: 'Antigravity Enhanced — Config Studio',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/4',
  }), false);

  assert.equal(isEligibleTarget({
    type: 'page',
    url: 'http://localhost:19420/',
    title: 'Antigravity',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/5',
  }), false);
});

test('AtelierInjector default lean bundle excludes unused WebGL2 renderer and caches SHA-256 digest', () => {
  const leanInjector = new AtelierInjector();
  const leanBundle = getRuntimeBundle();
  assert.equal(leanInjector.includeExperimentalWebgl, false);
  // Lean default bundle must NOT inline the ~52 KB WebGL2 shader renderer
  assert.equal(leanInjector.runtimeSource.includes('#version 300 es'), false);
  assert.equal(leanInjector.runtimeSource.includes('FULLSCREEN_VS'), false);
  assert.equal(leanInjector.runtimeSource.includes('G.__AG_ATELIER__ = {'), true);
  assert.equal(typeof leanInjector.runtimeVersion, 'string');
  assert.equal(leanInjector.runtimeVersion.length, 12);
  assert.equal(leanInjector.runtimeVersion, leanBundle.version);
  assert.equal(leanInjector.runtimeBytes, leanBundle.bytes);
  assert.equal(getRuntimeBundle(), leanBundle); // cached object reuse

  // Explicit opt-in still bundles scene-webgl-renderer.js ahead of in-app-runtime.js
  const webglInjector = new AtelierInjector({ includeExperimentalWebgl: true });
  const engineIdx = webglInjector.runtimeSource.indexOf('#version 300 es');
  const runtimeIdx = webglInjector.runtimeSource.indexOf('G.__AG_ATELIER__ = {');
  assert.equal(webglInjector.includeExperimentalWebgl, true);
  assert.equal(engineIdx >= 0, true);
  assert.equal(runtimeIdx > engineIdx, true);
  assert.equal(webglInjector.runtimeBytes - leanInjector.runtimeBytes > 40000, true);
});

test('AtelierInjector injects, pushes incremental updates, and cleanly removes on mock CDP server', async () => {
  const calls = [];
  let mounted = false;

  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'win-1',
          type: 'page',
          title: 'Antigravity',
          url: 'app://antigravity/index.html',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/win-1`,
        },
        {
          id: 'dt-1',
          type: 'page',
          title: 'DevTools',
          url: 'devtools://devtools/bundled/inspector.html',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/dt-1`,
        },
      ]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsSockets = new Set();
  server.on('upgrade', (req, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));

    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        calls.push({ method: msg.method, params: msg.params });

        let result = {};
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          result = { identifier: 'script-1' };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (expr.includes('Boolean(window.__AG_ATELIER__ && typeof')) {
            result = { result: { value: mounted } };
          } else if (expr.includes('hasMediaBlob')) {
            result = { result: { value: false } };
          } else if (expr.includes('destroy()')) {
            mounted = false;
            result = { result: { value: true } };
          } else {
            mounted = true;
            result = { result: { value: true } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cdp-'));
  const wpDir = path.join(tempDir, 'wp-1');
  fs.mkdirSync(wpDir, { recursive: true });
  fs.writeFileSync(path.join(wpDir, 'media.mp4'), Buffer.from('MOCK_MP4_STREAM_DATA'));

  try {
    const injector = new AtelierInjector({
      runtimeSource: 'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{},hasMediaBlob:()=>false,beginMediaBlob:()=>{},appendMediaBlobChunk:()=>{},finishMediaBlob:()=>{}};',
      wallpapersDir: tempDir,
    });
    const payload = {
      config: { theme: { enabled: true }, wallpaper: { enabled: true, activeId: 'wp-1' } },
      compiledCss: 'body{}',
      vault: [{ id: 'wp-1', kind: 'video', mediaRel: 'media.mp4', sizeBytes: 20 }],
      studioUrl: 'http://127.0.0.1:19420',
    };

    const st1 = await injector.injectIntoPort(port, payload);
    assert.equal(st1.connected, true);
    assert.equal(st1.targetCount, 1);
    assert.equal(injector.activeSessions.size, 0);
    assert.equal(calls.some((c) => c.method === 'Page.addScriptToEvaluateOnNewDocument'), true);
    assert.equal(calls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('beginMediaBlob')), true);
    assert.equal(calls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('appendMediaBlobChunk')), true);
    assert.equal(calls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('finishMediaBlob')), true);

    // Seed a stale target entry and verify pushUpdate prunes it cleanly
    injector.scriptIdsByTarget.set('closed-win-99', 'stale-script');
    injector.lastPushedDigestByTarget.set('closed-win-99', 'stale-digest');

    const st2 = await injector.pushUpdate(port, payload);
    assert.equal(st2.targetCount, 1);
    assert.equal(injector.activeSessions.size, 0);
    assert.equal(injector.scriptIdsByTarget.has('closed-win-99'), false);
    assert.equal(injector.lastPushedDigestByTarget.has('closed-win-99'), false);
    assert.equal(calls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('applyUpdate')), true);

    const removed = await injector.removeFromPort(port);
    assert.equal(removed.removedCount, 1);
    assert.equal(injector.activeSessions.size, 0);
    assert.equal(calls.some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument' && c.params?.identifier === 'script-1'), true);
    assert.equal(calls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('destroy()')), true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('AtelierInjector reconcileOnly is a strict 0-churn no-op when version & digest match and avoids duplicate new-doc scripts', async () => {
  const calls = [];
  let mountedVersion = null;
  let mountedDigest = null;
  let scriptSeq = 0;
  let targetList = [];

  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          targetList.map((id) => ({
            id,
            type: 'page',
            title: 'Antigravity',
            url: 'app://antigravity/index.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/${id}`,
          }))
        )
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsSockets = new Set();
  server.on('upgrade', (req, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));

    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        calls.push({ method: msg.method, params: msg.params });

        let result = {};
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          scriptSeq++;
          result = { identifier: `script-${scriptSeq}` };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (expr.includes('Boolean(window.__AG_ATELIER__ && typeof')) {
            const verMatch = /window\.__AG_ATELIER_VERSION__ === "([^"]+)"/.exec(expr);
            result = { result: { value: Boolean(mountedVersion && verMatch && mountedVersion === verMatch[1]) } };
          } else if (expr.startsWith('window.__AG_ATELIER_DIGEST__ ===')) {
            const digMatch = /=== "([^"]+)"/.exec(expr);
            result = { result: { value: Boolean(mountedDigest && digMatch && mountedDigest === digMatch[1]) } };
          } else {
            const setVer = /window\.__AG_ATELIER_VERSION__ = "([^"]+)"/.exec(expr);
            if (setVer) mountedVersion = setVer[1];
            const setDig = /window\.__AG_ATELIER_DIGEST__ = "([^"]+)"/.exec(expr);
            if (setDig) mountedDigest = setDig[1];
            result = { result: { value: true } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    targetList = ['win-1'];
    const injector = new AtelierInjector({
      runtimeSource: 'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{}};',
    });

    const basePayload = {
      config: { theme: { enabled: true, preset: 'midnight-glass' }, wallpaper: { enabled: false, activeId: '' } },
      compiledCss: 'html{color:#fff;}',
      vault: [],
      studioUrl: 'http://127.0.0.1:19420',
      cdpStatus: { connected: false, port: null, targetCount: 0, lastSyncAt: '2026-01-01T00:00:00.000Z' },
    };

    // 1. Initial discovery injects once & registers 1 addScriptToEvaluateOnNewDocument
    const st1 = await injector.pushUpdate(port, basePayload, { reconcileOnly: true });
    assert.equal(st1.connected, true);
    assert.equal(st1.targetCount, 1);
    assert.equal(injector.stats.injectCount, 1);
    assert.equal(injector.stats.scriptAddCount, 1);

    // 2. Three consecutive reconciles (even with changing volatile cdpStatus.lastSyncAt!) MUST be strict no-ops
    const callsBeforeReconcile = calls.length;
    for (let i = 1; i <= 3; i++) {
      const payloadWithNewTimestamp = {
        ...basePayload,
        cdpStatus: { connected: true, port, targetCount: 1, lastSyncAt: `2026-01-01T00:00:0${i}.000Z` },
      };
      const st = await injector.pushUpdate(port, payloadWithNewTimestamp, { reconcileOnly: true });
      assert.equal(st.connected, true);
      assert.equal(st.targetCount, 1);
      assert.equal(st.lastSyncAt, st1.lastSyncAt);
    }

    const reconcileCalls = calls.slice(callsBeforeReconcile);
    assert.equal(reconcileCalls.some((c) => c.method === 'Page.addScriptToEvaluateOnNewDocument'), false);
    assert.equal(reconcileCalls.some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument'), false);
    assert.equal(
      reconcileCalls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('applyUpdate(')),
      false
    );
    assert.equal(injector.stats.noopReconcileCount, 3);
    assert.equal(injector.stats.scriptAddCount, 1);

    // 3. Actual config change updates DOM and cleanly replaces prior script identifier (no duplicate)
    const callsBeforeUpdate = calls.length;
    const changedPayload = {
      ...basePayload,
      config: { theme: { enabled: true, preset: 'tokyo-night' }, wallpaper: { enabled: false, activeId: '' } },
      compiledCss: 'html{color:#7aa2f7;}',
    };
    await injector.pushUpdate(port, changedPayload, { reconcileOnly: true });
    const updateCalls = calls.slice(callsBeforeUpdate);
    assert.equal(
      updateCalls.some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument' && c.params?.identifier === 'script-1'),
      true
    );
    assert.equal(updateCalls.some((c) => c.method === 'Page.addScriptToEvaluateOnNewDocument'), true);
    assert.equal(
      updateCalls.some((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('applyUpdate(')),
      true
    );
    assert.equal(injector.scriptIdsByTarget.get('win-1'), 'script-2');

    // 4. Reload simulation (page loses runtime globals) -> injects immediately on first reconcile
    mountedVersion = null;
    mountedDigest = null;
    const stReload = await injector.pushUpdate(port, changedPayload, { reconcileOnly: true });
    assert.equal(stReload.connected, true);
    assert.equal(injector.stats.injectCount, 2);
    // Digest didn't change, so addScriptToEvaluateOnNewDocument did NOT duplicate!
    assert.equal(injector.stats.scriptAddCount, 2);
  } finally {
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Daemon watchDevToolsActivePort fast-attach burst attaches in < 400ms (zero 2.5s wait) and handles stale ports cleanly', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-burst-'));
  const dataDir = path.join(tempDir, 'data');
  const agDir = path.join(tempDir, 'AppData', 'Antigravity');
  fs.mkdirSync(agDir, { recursive: true });
  const portFile = path.join(agDir, 'DevToolsActivePort');

  // Seed a stale dead port file first to confirm daemon handles stale DevToolsActivePort without crashing/thrashing
  fs.writeFileSync(portFile, '59876\n/devtools/browser/stale\n');

  let mounted = false;
  let targetsReady = false;
  const wsSockets = new Set();

  const cdpServer = http.createServer((req, res) => {
    const addr = cdpServer.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          targetsReady
            ? [
                {
                  id: 'ag-win-1',
                  type: 'page',
                  title: 'Antigravity',
                  url: 'app://antigravity/index.html',
                  webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/ag-win-1`,
                },
              ]
            : []
        )
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  cdpServer.on('upgrade', (req, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        let result = {};
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          result = { identifier: 'burst-script-1' };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (expr.includes('Boolean(window.__AG_ATELIER__ && typeof')) {
            result = { result: { value: mounted } };
          } else {
            mounted = true;
            result = { result: { value: true } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => cdpServer.listen(0, '127.0.0.1', resolve));
  const cdpPort = cdpServer.address().port;

  let daemon = null;
  try {
    const customInjector = new AtelierInjector({
      runtimeSource: 'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{}};',
    });

    // Deliberately long disconnected poll (15s!) so ONLY event-driven fs.watch + 60ms burst can attach fast!
    daemon = await startAtelierDaemon({
      dataDir,
      port: 0,
      defaultSteamRoots: [],
      activePortPaths: [portFile],
      injector: customInjector,
      reconcileDisconnectedMs: 15000,
      reconcileConnectedMs: 6000,
      burstIntervalMs: 50,
      burstDurationMs: 2500,
      burstCdpTimeoutMs: 150,
      cdpFetchImpl: async (url, init) => {
        if (String(url).includes(':59876/')) {
          throw new Error('ECONNREFUSED stale port');
        }
        return globalThis.fetch(url, init);
      },
    });

    // Give initial stale tick a moment to settle (disconnected)
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(daemon.injector.getStatus().connected, false);

    // Now simulate Antigravity launching: writes DevToolsActivePort, target becomes ready 80ms later
    const tWrite = performance.now();
    fs.writeFileSync(portFile, `${cdpPort}\n/devtools/browser/live\n`);
    setTimeout(() => {
      targetsReady = true;
    }, 80);

    const deadline = Date.now() + 1500;
    while (!daemon.injector.getStatus().connected && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const attachLatencyMs = performance.now() - tWrite;

    assert.equal(daemon.injector.getStatus().connected, true);
    assert.equal(daemon.injector.getStatus().port, cdpPort);
    assert.equal(daemon.injector.getStatus().targetCount, 1);
    assert.equal(attachLatencyMs < 500, true, `Expected < 500ms event-driven attach, got ${attachLatencyMs.toFixed(1)}ms`);

    // POST /api/cdp/burst endpoint responds immediately with bursting: true
    const burstRes = await fetch(`${daemon.listenInfo.url}/api/cdp/burst`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationMs: 2000, reason: 'unit-test' }),
    });
    assert.equal(burstRes.status, 200);
    const burstJson = await burstRes.json();
    assert.equal(burstJson.ok, true);
    assert.equal(burstJson.bursting, true);
    assert.equal(burstJson.durationMs, 2000);
  } finally {
    if (daemon) await daemon.stop();
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    cdpServer.closeAllConnections?.();
    await new Promise((resolve) => cdpServer.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('CdpSession.send rejects cleanly with CDP WebSocket closed when socket closes mid-command (zero uncaught exception)', async () => {
  const wsSockets = new Set();
  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    // Deliberately close the WebSocket WITHOUT replying as soon as a CDP command arrives
    const decode = createWsFrameDecoder(() => {
      try {
        socket.write(Buffer.from([0x88, 0x00]));
        socket.end();
      } catch {
        // Ignore
      }
    });
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const uncaught = [];
  const onUncaught = (err) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  const session = new CdpSession(`ws://127.0.0.1:${port}/devtools/page/closing`);
  try {
    await session.connect();
    await assert.rejects(
      () => session.send('Runtime.evaluate', { expression: '1 + 1', returnByValue: true }),
      /CDP WebSocket closed/
    );
    assert.equal(session.pending.size, 0);
    // Allow any close event microtasks/ticks to flush and confirm zero uncaught exceptions
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(uncaught.length, 0);
  } finally {
    session.close();
    process.removeListener('uncaughtException', onUncaught);
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('isEligibleSwarmTarget accepts plugin://swarm--swarm_board-* iframes and rejects other iframes/pages', () => {
  const swarmIframe = {
    id: 'swarm-1',
    type: 'iframe',
    url: 'plugin://swarm--swarm_board-53074/?token=abc&conversationId=123',
    title: 'Swarm Board',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/swarm-1',
  };
  assert.equal(isEligibleSwarmTarget(swarmIframe), true);
  // Main page filter remains untouched and rejects Swarm iframes
  assert.equal(isEligibleTarget(swarmIframe), false);

  // Case-insensitive scheme/prefix match
  assert.equal(
    isEligibleSwarmTarget({
      type: 'iframe',
      url: 'PLUGIN://SWARM--SWARM_BOARD-999/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/swarm-2',
    }),
    true
  );

  // Rejects page targets even with swarm URL
  assert.equal(
    isEligibleSwarmTarget({
      type: 'page',
      url: 'plugin://swarm--swarm_board-53074/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/p1',
    }),
    false
  );

  // Rejects non-swarm iframes, missing wsUrl, and invalid inputs
  assert.equal(
    isEligibleSwarmTarget({
      type: 'iframe',
      url: 'plugin://antigravity-atelier/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/i1',
    }),
    false
  );
  assert.equal(
    isEligibleSwarmTarget({
      type: 'iframe',
      url: 'https://127.0.0.1:9999/swarm--swarm_board-1',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/i2',
    }),
    false
  );
  assert.equal(
    isEligibleSwarmTarget({
      type: 'iframe',
      url: 'plugin://swarm--swarm_board-53074/',
      webSocketDebuggerUrl: '',
    }),
    false
  );
  assert.equal(isEligibleSwarmTarget(null), false);
  assert.equal(isEligibleSwarmTarget(undefined), false);
  assert.equal(isEligibleSwarmTarget({}), false);
});

test('AtelierInjector injects Swarm iframe style, no-ops on reconcileOnly, updates on CSS change, isolates errors, and cleans up on removeFromPort', async () => {
  const callsByTarget = new Map();
  let jsonListFetches = 0;
  let mainMountedVersion = null;
  let mainMountedDigest = null;
  let scriptSeq = 0;
  let includeSwarm = true;
  let includeDeadSwarm = false;

  // Minimal fake DOM for executing injected Swarm snippet safely (with zero innerHTML support)
  function createFakeSwarmEnv() {
    const children = [];
    const byId = new Map();
    const head = {
      children,
      get lastElementChild() {
        return children.length ? children[children.length - 1] : null;
      },
      appendChild(node) {
        const prevIdx = children.indexOf(node);
        if (prevIdx >= 0) children.splice(prevIdx, 1);
        node.parentNode = head;
        children.push(node);
        if (node.id) byId.set(node.id, node);
        return node;
      },
      removeChild(node) {
        const idx = children.indexOf(node);
        if (idx >= 0) children.splice(idx, 1);
        node.parentNode = null;
        if (node.id && byId.get(node.id) === node) byId.delete(node.id);
        return node;
      },
    };
    let textContentWrites = 0;
    const doc = {
      readyState: 'complete',
      head,
      documentElement: head,
      getElementById(id) {
        return byId.get(id) || null;
      },
      createElement(tag) {
        let _id = '';
        let _text = '';
        const el = {
          tagName: String(tag).toUpperCase(),
          parentNode: null,
          get id() {
            return _id;
          },
          set id(v) {
            if (_id && byId.get(_id) === el) byId.delete(_id);
            _id = String(v);
            if (el.parentNode) byId.set(_id, el);
          },
          get textContent() {
            return _text;
          },
          set textContent(v) {
            textContentWrites++;
            _text = String(v);
          },
        };
        return el;
      },
      addEventListener() {},
    };
    const win = {};
    return {
      win,
      doc,
      getTextWrites: () => textContentWrites,
    };
  }

  let swarmEnv = createFakeSwarmEnv();

  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      jsonListFetches++;
      const list = [
        {
          id: 'win-1',
          type: 'page',
          title: 'Antigravity',
          url: 'app://antigravity/index.html',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/win-1`,
        },
        {
          id: 'other-iframe',
          type: 'iframe',
          title: 'Other Plugin',
          url: 'plugin://other-plugin-123/',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/other-iframe`,
        },
      ];
      if (includeSwarm) {
        list.push({
          id: 'swarm-1',
          type: 'iframe',
          title: 'Swarm Board',
          url: 'plugin://swarm--swarm_board-53074/?token=secret&conversationId=abc',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/swarm-1`,
        });
      }
      if (includeDeadSwarm) {
        list.push({
          id: 'swarm-dead',
          type: 'iframe',
          title: 'Closing Swarm',
          url: 'plugin://swarm--swarm_board-99999/',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/swarm-dead`,
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsSockets = new Set();
  server.on('upgrade', (req, socket) => {
    const targetId = String(req.url || '').split('/').pop();
    if (targetId === 'swarm-dead') {
      socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
      socket.destroy();
      return;
    }

    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));

    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    if (!callsByTarget.has(targetId)) callsByTarget.set(targetId, []);

    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        callsByTarget.get(targetId).push({ method: msg.method, params: msg.params });

        let result = {};
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          scriptSeq++;
          result = { identifier: `${targetId}-script-${scriptSeq}` };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (targetId === 'win-1') {
            if (expr.includes('Boolean(window.__AG_ATELIER__ && typeof')) {
              const verMatch = /window\.__AG_ATELIER_VERSION__ === "([^"]+)"/.exec(expr);
              result = { result: { value: Boolean(mainMountedVersion && verMatch && mainMountedVersion === verMatch[1]) } };
            } else if (expr.startsWith('window.__AG_ATELIER_DIGEST__ ===')) {
              const digMatch = /=== "([^"]+)"/.exec(expr);
              result = { result: { value: Boolean(mainMountedDigest && digMatch && mainMountedDigest === digMatch[1]) } };
            } else if (expr.includes('destroy()')) {
              mainMountedVersion = null;
              mainMountedDigest = null;
              result = { result: { value: true } };
            } else {
              const setVer = /window\.__AG_ATELIER_VERSION__ = "([^"]+)"/.exec(expr);
              if (setVer) mainMountedVersion = setVer[1];
              const setDig = /window\.__AG_ATELIER_DIGEST__ = "([^"]+)"/.exec(expr);
              if (setDig) mainMountedDigest = setDig[1];
              result = { result: { value: true } };
            }
          } else if (targetId === 'swarm-1') {
            const evalVal = vm.runInNewContext(expr, { window: swarmEnv.win, document: swarmEnv.doc });
            result = { result: { value: evalVal } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // Verify listSwarmTargets and listAllEligibleTargets fetch /json/list cleanly
    const onlySwarm = await listSwarmTargets(port);
    assert.equal(onlySwarm.length, 1);
    assert.equal(onlySwarm[0].id, 'swarm-1');

    const both = await listAllEligibleTargets(port);
    assert.equal(both.pageTargets.length, 1);
    assert.equal(both.pageTargets[0].id, 'win-1');
    assert.equal(both.swarmTargets.length, 1);
    assert.equal(both.swarmTargets[0].id, 'swarm-1');

    const injector = new AtelierInjector({
      runtimeSource: 'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{}};',
    });

    const cssV1 = 'html, body { background: transparent !important; } .o2-th.running { border-color: #4285F4; }';
    const payloadV1 = {
      config: { theme: { enabled: true, preset: 'midnight-glass' }, wallpaper: { enabled: false, activeId: '' } },
      compiledCss: 'html{color:#fff;}',
      compiledSwarmCss: cssV1,
      vault: [],
      studioUrl: 'http://127.0.0.1:19420',
    };

    // 1. Initial sync injects main page + Swarm iframe style using only ONE /json/list fetch
    const fetchesBefore = jsonListFetches;
    const st1 = await injector.pushUpdate(port, payloadV1, { reconcileOnly: true });
    assert.equal(jsonListFetches - fetchesBefore, 1);
    assert.equal(st1.connected, true);
    // Main page targetCount must stay 1 (not inflated by Swarm iframe)
    assert.equal(st1.targetCount, 1);
    assert.equal(callsByTarget.has('other-iframe'), false);

    const styleEl1 = swarmEnv.doc.getElementById('ag-atelier-swarm-css');
    assert.ok(styleEl1);
    assert.equal(styleEl1.textContent, cssV1);
    assert.equal(swarmEnv.getTextWrites(), 1);
    assert.equal(typeof swarmEnv.win.__AG_ATELIER_SWARM_DIGEST__, 'string');
    assert.equal(injector.swarmDigestByTarget.get('swarm-1'), swarmEnv.win.__AG_ATELIER_SWARM_DIGEST__);
    const firstSwarmScriptId = injector.swarmScriptIds.get('swarm-1');
    assert.ok(firstSwarmScriptId);
    assert.equal(injector.stats.swarmInjectCount, 1);
    assert.equal(injector.stats.swarmScriptAddCount, 1);

    // 2. Reconcile no-op: zero style writes, zero new-doc script calls, status.lastSyncAt preserved
    const swarmCallsBeforeNoop = callsByTarget.get('swarm-1').length;
    const stNoop = await injector.pushUpdate(port, payloadV1, { reconcileOnly: true });
    assert.equal(stNoop.targetCount, 1);
    assert.equal(stNoop.lastSyncAt, st1.lastSyncAt);
    const noopCalls = callsByTarget.get('swarm-1').slice(swarmCallsBeforeNoop);
    assert.equal(noopCalls.some((c) => c.method === 'Page.addScriptToEvaluateOnNewDocument'), false);
    assert.equal(noopCalls.some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument'), false);
    assert.equal(swarmEnv.getTextWrites(), 1);
    assert.equal(injector.stats.swarmNoopReconcileCount, 1);

    // 3. Updating compiledSwarmCss replaces new-doc script cleanly & updates style textContent
    const cssV2 = 'html, body { background: transparent !important; } .o2-m.working .o2-tile { color: #fff; }';
    const payloadV2 = { ...payloadV1, compiledSwarmCss: cssV2 };
    const swarmCallsBeforeUpdate = callsByTarget.get('swarm-1').length;
    await injector.pushUpdate(port, payloadV2, { reconcileOnly: true });
    const updateCalls = callsByTarget.get('swarm-1').slice(swarmCallsBeforeUpdate);
    assert.equal(
      updateCalls.some(
        (c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument' && c.params?.identifier === firstSwarmScriptId
      ),
      true
    );
    assert.equal(updateCalls.some((c) => c.method === 'Page.addScriptToEvaluateOnNewDocument'), true);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css').textContent, cssV2);
    assert.equal(swarmEnv.getTextWrites(), 2);
    const secondSwarmScriptId = injector.swarmScriptIds.get('swarm-1');
    assert.ok(secondSwarmScriptId && secondSwarmScriptId !== firstSwarmScriptId);

    // 4. Swarm iframe reload (loses DOM style + window digest) -> re-injects on reconcile without duplicating script
    swarmEnv = createFakeSwarmEnv();
    const stReload = await injector.pushUpdate(port, payloadV2, { reconcileOnly: true });
    assert.equal(stReload.connected, true);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css').textContent, cssV2);
    assert.equal(injector.swarmScriptIds.get('swarm-1'), secondSwarmScriptId);
    assert.equal(injector.stats.swarmScriptAddCount, 2);

    // 5. Failing/closing Swarm iframe never breaks main Antigravity sync
    includeDeadSwarm = true;
    const stWithDead = await injector.pushUpdate(port, payloadV2, { reconcileOnly: true });
    assert.equal(stWithDead.connected, true);
    assert.equal(stWithDead.targetCount, 1);
    assert.equal(stWithDead.lastError, '');
    assert.equal(injector.activeSessions.size, 0);
    includeDeadSwarm = false;

    // 6. Empty compiledSwarmCss (theme disabled) removes #ag-atelier-swarm-css & new-doc script
    await injector.pushUpdate(port, { ...payloadV2, compiledSwarmCss: '' }, { reconcileOnly: true });
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css'), null);
    assert.equal(injector.swarmScriptIds.has('swarm-1'), false);
    assert.equal(injector.swarmDigestByTarget.get('swarm-1'), 'empty');

    // Re-apply CSS, then verify removeFromPort cleans up DOM style, digest, and script identifier
    await injector.pushUpdate(port, payloadV2, { reconcileOnly: true });
    assert.ok(swarmEnv.doc.getElementById('ag-atelier-swarm-css'));
    const activeSwarmScriptId = injector.swarmScriptIds.get('swarm-1');
    assert.ok(activeSwarmScriptId);

    const swarmCallsBeforeRemove = callsByTarget.get('swarm-1').length;
    const removed = await injector.removeFromPort(port);
    assert.equal(removed.removedCount, 1);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css'), null);
    assert.equal(swarmEnv.win.__AG_ATELIER_SWARM_DIGEST__, undefined);
    const removeCalls = callsByTarget.get('swarm-1').slice(swarmCallsBeforeRemove);
    assert.equal(
      removeCalls.some(
        (c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument' && c.params?.identifier === activeSwarmScriptId
      ),
      true
    );
    assert.equal(injector.swarmScriptIds.size, 0);
    assert.equal(injector.swarmDigestByTarget.size, 0);
    assert.equal(injector.swarmScriptDigestByTarget.size, 0);

    // 7. Re-inject then close Swarm tab -> stale Swarm maps are pruned cleanly
    await injector.injectIntoPort(port, payloadV2);
    assert.equal(injector.swarmDigestByTarget.has('swarm-1'), true);
    includeSwarm = false;
    await injector.pushUpdate(port, payloadV2, { reconcileOnly: true });
    assert.equal(injector.swarmDigestByTarget.size, 0);
    assert.equal(injector.swarmScriptIds.size, 0);
    assert.equal(injector.swarmScriptDigestByTarget.size, 0);
    assert.equal(injector.activeSessions.size, 0);
  } finally {
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('AtelierInjector reconcileOnly detects missing or out-of-order Swarm <style> even with cached target ID and digest', async () => {
  let scriptSeq = 0;

  function createOrderedFakeDom() {
    const children = [];
    const byId = new Map();
    const head = {
      children,
      get lastElementChild() {
        return children.length ? children[children.length - 1] : null;
      },
      appendChild(node) {
        const prevIdx = children.indexOf(node);
        if (prevIdx >= 0) children.splice(prevIdx, 1);
        node.parentNode = head;
        children.push(node);
        if (node.id) byId.set(node.id, node);
        return node;
      },
      removeChild(node) {
        const idx = children.indexOf(node);
        if (idx >= 0) children.splice(idx, 1);
        node.parentNode = null;
        if (node.id && byId.get(node.id) === node) byId.delete(node.id);
        return node;
      },
    };
    const doc = {
      readyState: 'complete',
      head,
      documentElement: head,
      getElementById(id) {
        return byId.get(id) || null;
      },
      createElement(tag) {
        let _id = '';
        let _text = '';
        const el = {
          tagName: String(tag).toUpperCase(),
          parentNode: null,
          get nextElementSibling() {
            const idx = children.indexOf(el);
            return idx >= 0 && idx + 1 < children.length ? children[idx + 1] : null;
          },
          get id() {
            return _id;
          },
          set id(v) {
            if (_id && byId.get(_id) === el) byId.delete(_id);
            _id = String(v);
            if (el.parentNode) byId.set(_id, el);
          },
          get textContent() {
            return _text;
          },
          set textContent(v) {
            _text = String(v);
          },
        };
        return el;
      },
      addEventListener() {},
    };
    return { win: {}, doc };
  }

  let swarmEnv = createOrderedFakeDom();
  let mainVersion = null;
  let mainDigest = null;

  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'win-1',
            type: 'page',
            title: 'Antigravity',
            url: 'app://antigravity/index.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/win-1`,
          },
          {
            id: 'swarm-same',
            type: 'iframe',
            title: 'Swarm Board',
            url: 'plugin://swarm--swarm_board-58001/?token=tok&conversationId=conv-1',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/swarm-same`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsSockets = new Set();
  server.on('upgrade', (req, socket) => {
    const targetId = String(req.url || '').split('/').pop();
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        let result = {};
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          result = { identifier: `${targetId}-s-${++scriptSeq}` };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (targetId === 'win-1') {
            if (expr.includes('Boolean(window.__AG_ATELIER__ && typeof')) {
              const verMatch = /window\.__AG_ATELIER_VERSION__ === "([^"]+)"/.exec(expr);
              result = { result: { value: Boolean(mainVersion && verMatch && mainVersion === verMatch[1]) } };
            } else if (expr.startsWith('window.__AG_ATELIER_DIGEST__ ===')) {
              const digMatch = /=== "([^"]+)"/.exec(expr);
              result = { result: { value: Boolean(mainDigest && digMatch && mainDigest === digMatch[1]) } };
            } else {
              const setVer = /window\.__AG_ATELIER_VERSION__ = "([^"]+)"/.exec(expr);
              if (setVer) mainVersion = setVer[1];
              const setDig = /window\.__AG_ATELIER_DIGEST__ = "([^"]+)"/.exec(expr);
              if (setDig) mainDigest = setDig[1];
              result = { result: { value: true } };
            }
          } else if (targetId === 'swarm-same') {
            const evalVal = vm.runInNewContext(expr, { window: swarmEnv.win, document: swarmEnv.doc });
            result = { result: { value: evalVal } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const injector = new AtelierInjector({
      runtimeSource: 'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{}};',
    });
    const css = 'html,body{background:transparent!important;}';
    const payload = {
      config: { theme: { enabled: true }, wallpaper: { enabled: false, activeId: '' } },
      compiledCss: 'html{}',
      compiledSwarmCss: css,
      vault: [],
      studioUrl: 'http://127.0.0.1:19420',
    };

    // 1. Initial inject
    await injector.pushUpdate(port, payload, { reconcileOnly: true });
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, css);
    assert.equal(injector.stats.swarmInjectCount, 1);

    // 2. Style element removed from DOM while window digest STILL matches -> reconcileOnly MUST re-inject!
    const styleEl = swarmEnv.doc.getElementById('ag-atelier-swarm-css');
    swarmEnv.doc.head.removeChild(styleEl);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css'), null);
    assert.equal(typeof swarmEnv.win.__AG_ATELIER_SWARM_DIGEST__, 'string');

    await injector.pushUpdate(port, payload, { reconcileOnly: true });
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, css);
    assert.equal(injector.stats.swarmInjectCount, 2);

    // 3. A host stylesheet (<LINK>) is appended AFTER #ag-atelier-swarm-css -> reconcileOnly moves our <style> to the end!
    const lateLink = swarmEnv.doc.createElement('link');
    swarmEnv.doc.head.appendChild(lateLink);
    assert.equal(swarmEnv.doc.head.lastElementChild, lateLink);

    await injector.pushUpdate(port, payload, { reconcileOnly: true });
    assert.equal(swarmEnv.doc.head.lastElementChild, swarmEnv.doc.getElementById('ag-atelier-swarm-css'));
    assert.equal(injector.stats.swarmInjectCount, 3);

    // 4. Full in-place reload with SAME target.id (DOM + window globals wiped) -> reconcileOnly immediately re-injects!
    swarmEnv = createOrderedFakeDom();
    await injector.pushUpdate(port, payload, { reconcileOnly: true });
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, css);
    assert.equal(injector.stats.swarmInjectCount, 4);

    // 5. Healthy steady state stays strict 0-churn no-op
    const noopsBefore = injector.stats.swarmNoopReconcileCount;
    await injector.pushUpdate(port, payload, { reconcileOnly: true });
    assert.equal(injector.stats.swarmInjectCount, 4);
    assert.equal(injector.stats.swarmNoopReconcileCount, noopsBefore + 1);
  } finally {
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('AtelierInjector persistSwarmGuards keeps Page.addScriptToEvaluateOnNewDocument alive across in-place reloads and heals on Page events', async () => {
  // Simulate Chromium real session semantics: addScriptToEvaluateOnNewDocument scripts exist ONLY while that WS stays open!
  const sessionScripts = new Map(); // socket -> Map<id, source>
  const activeSwarmSockets = new Set();
  const removeErrors = [];
  let scriptSeq = 0;

  function createFakeDom() {
    const children = [];
    const byId = new Map();
    const head = {
      children,
      get lastElementChild() {
        return children.length ? children[children.length - 1] : null;
      },
      appendChild(node) {
        const prevIdx = children.indexOf(node);
        if (prevIdx >= 0) children.splice(prevIdx, 1);
        node.parentNode = head;
        children.push(node);
        if (node.id) byId.set(node.id, node);
        return node;
      },
      removeChild(node) {
        const idx = children.indexOf(node);
        if (idx >= 0) children.splice(idx, 1);
        node.parentNode = null;
        if (node.id && byId.get(node.id) === node) byId.delete(node.id);
        return node;
      },
    };
    const doc = {
      readyState: 'complete',
      head,
      documentElement: head,
      getElementById(id) {
        return byId.get(id) || null;
      },
      createElement(tag) {
        let _id = '';
        let _text = '';
        const el = {
          tagName: String(tag).toUpperCase(),
          parentNode: null,
          get nextElementSibling() {
            const idx = children.indexOf(el);
            return idx >= 0 && idx + 1 < children.length ? children[idx + 1] : null;
          },
          get id() {
            return _id;
          },
          set id(v) {
            if (_id && byId.get(_id) === el) byId.delete(_id);
            _id = String(v);
            if (el.parentNode) byId.set(_id, el);
          },
          get textContent() {
            return _text;
          },
          set textContent(v) {
            _text = String(v);
          },
        };
        return el;
      },
      addEventListener() {},
    };
    return { win: {}, doc };
  }

  let swarmEnv = createFakeDom();
  let pageEnableCount = 0;

  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'win-1',
            type: 'page',
            title: 'Antigravity',
            url: 'app://antigravity/index.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/win-1`,
          },
          {
            id: 'swarm-guard-1',
            type: 'iframe',
            title: 'Swarm Board',
            url: 'plugin://swarm--swarm_board-58001/?token=tok&conversationId=conv-1',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/swarm-guard-1`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsSockets = new Set();
  server.on('upgrade', (req, socket) => {
    const targetId = String(req.url || '').split('/').pop();
    wsSockets.add(socket);
    const ownedScripts = new Map();
    sessionScripts.set(socket, ownedScripts);
    if (targetId === 'swarm-guard-1') activeSwarmSockets.add(socket);

    socket.on('close', () => {
      wsSockets.delete(socket);
      activeSwarmSockets.delete(socket);
      // Real Chromium behavior: closing WS immediately discards all session scripts
      sessionScripts.delete(socket);
    });

    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        if (msg.method === 'Page.enable') {
          if (targetId === 'swarm-guard-1') pageEnableCount++;
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
          return;
        }
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          const id = `${targetId}-live-${++scriptSeq}`;
          ownedScripts.set(id, String(msg.params?.source || ''));
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: { identifier: id } })));
          return;
        }
        if (msg.method === 'Page.removeScriptToEvaluateOnNewDocument') {
          const id = msg.params?.identifier;
          if (!ownedScripts.has(id)) {
            if (targetId === 'swarm-guard-1') removeErrors.push(id);
            socket.write(
              encodeWsTextFrame(
                JSON.stringify({ id: msg.id, error: { code: -32000, message: 'Script not found' } })
              )
            );
          } else {
            ownedScripts.delete(id);
            socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
          }
          return;
        }
        let result = {};
        if (msg.method === 'Runtime.evaluate') {
          if (targetId === 'swarm-guard-1') {
            const evalVal = vm.runInNewContext(String(msg.params?.expression || ''), {
              window: swarmEnv.win,
              document: swarmEnv.doc,
            });
            result = { result: { value: evalVal } };
          } else {
            result = { result: { value: true } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const injector = new AtelierInjector({
    runtimeSource: 'window.__AG_ATELIER__={applyUpdate:()=>{},destroy:()=>{}};',
    persistSwarmGuards: true,
  });

  try {
    const cssV1 = 'html,body{background:transparent!important;}.v1{}';
    const cssV2 = 'html,body{background:transparent!important;}.v2{}';
    const payloadV1 = {
      config: { theme: { enabled: true }, wallpaper: { enabled: false, activeId: '' } },
      compiledCss: 'html{}',
      compiledSwarmCss: cssV1,
      vault: [],
      studioUrl: 'http://127.0.0.1:19420',
    };

    // 1. Initial sync attaches a persistent Swarm guard session with Page.enable + addScriptToEvaluateOnNewDocument
    await injector.pushUpdate(port, payloadV1, { reconcileOnly: true });
    assert.equal(injector.activeSessions.size, 0);
    assert.equal(injector.persistentSwarmSessions.size, 1);
    assert.equal(activeSwarmSockets.size, 1);
    assert.equal(pageEnableCount, 1);
    const guardSock = Array.from(activeSwarmSockets)[0];
    assert.equal(sessionScripts.get(guardSock).size, 1);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, cssV1);

    // 2. Simulate real Chromium in-place reload: wipe DOM, execute the LIVE open session's addScriptToEvaluateOnNewDocument!
    swarmEnv = createFakeDom();
    for (const src of sessionScripts.get(guardSock).values()) {
      vm.runInNewContext(src, { window: swarmEnv.win, document: swarmEnv.doc });
    }
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, cssV1);

    // 3. Simulate Page.domContentEventFired after an unstyled navigation (no addScript ran): guard self-heals immediately!
    swarmEnv = createFakeDom();
    guardSock.write(encodeWsTextFrame(JSON.stringify({ method: 'Page.domContentEventFired', params: { timestamp: 1 } })));
    const healDeadline = Date.now() + 800;
    while (!swarmEnv.doc.getElementById('ag-atelier-swarm-css') && Date.now() < healDeadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, cssV1);

    // 4. Updating CSS replaces the live script on the SAME open session with zero -32000 Script not found errors!
    await injector.pushUpdate(port, { ...payloadV1, compiledSwarmCss: cssV2 }, { reconcileOnly: true });
    assert.equal(removeErrors.length, 0);
    assert.equal(sessionScripts.get(guardSock).size, 1);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css')?.textContent, cssV2);

    // 5. removeFromPort cleanly removes DOM style, removes live script, and closes persistent guard session
    await injector.removeFromPort(port);
    assert.equal(removeErrors.length, 0);
    assert.equal(injector.persistentSwarmSessions.size, 0);
    assert.equal(swarmEnv.doc.getElementById('ag-atelier-swarm-css'), null);
  } finally {
    injector.closeAllSessions();
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Daemon Target.setDiscoverTargets immediately re-styles recreated Swarm iframe ("Open the Swarm UI") despite 15s steady backoff', async () => {
  assert.equal(ALLOWED_CDP_METHODS.has('Target.setDiscoverTargets'), true);
  assert.equal(ALLOWED_CDP_METHODS.has('Page.enable'), true);
  assert.equal(isSwarmTargetInfo({ type: 'iframe', url: 'plugin://swarm--swarm_board-58001/?auto_open=false' }), true);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-swarm-event-'));
  const dataDir = path.join(tempDir, 'data');
  const agDir = path.join(tempDir, 'AppData', 'Antigravity');
  fs.mkdirSync(agDir, { recursive: true });
  const portFile = path.join(agDir, 'DevToolsActivePort');

  function createFakeSwarmDom() {
    const children = [];
    const byId = new Map();
    const head = {
      children,
      get lastElementChild() {
        return children.length ? children[children.length - 1] : null;
      },
      appendChild(node) {
        const prevIdx = children.indexOf(node);
        if (prevIdx >= 0) children.splice(prevIdx, 1);
        node.parentNode = head;
        children.push(node);
        if (node.id) byId.set(node.id, node);
        return node;
      },
      removeChild(node) {
        const idx = children.indexOf(node);
        if (idx >= 0) children.splice(idx, 1);
        node.parentNode = null;
        if (node.id && byId.get(node.id) === node) byId.delete(node.id);
        return node;
      },
    };
    const doc = {
      readyState: 'complete',
      head,
      documentElement: head,
      getElementById(id) {
        return byId.get(id) || null;
      },
      createElement(tag) {
        let _id = '';
        let _text = '';
        const el = {
          tagName: String(tag).toUpperCase(),
          parentNode: null,
          get nextElementSibling() {
            const idx = children.indexOf(el);
            return idx >= 0 && idx + 1 < children.length ? children[idx + 1] : null;
          },
          get id() {
            return _id;
          },
          set id(v) {
            if (_id && byId.get(_id) === el) byId.delete(_id);
            _id = String(v);
            if (el.parentNode) byId.set(_id, el);
          },
          get textContent() {
            return _text;
          },
          set textContent(v) {
            _text = String(v);
          },
        };
        return el;
      },
      addEventListener() {},
    };
    return { win: {}, doc };
  }

  const swarmDoms = new Map([
    ['swarm-old', createFakeSwarmDom()],
    ['swarm-recreated', createFakeSwarmDom()],
  ]);
  let activeSwarmId = 'swarm-old';
  let browserSocket = null;
  let discoverSubscribed = false;
  let mainMounted = false;
  let scriptSeq = 0;
  const addScriptTargets = [];
  const wsSockets = new Set();

  const cdpServer = http.createServer((req, res) => {
    const addr = cdpServer.address();
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Browser: 'Chrome/152.0.0.0',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/browser/mock-browser`,
        })
      );
      return;
    }
    if (req.url === '/json/list') {
      const list = [
        {
          id: 'ag-win-1',
          type: 'page',
          title: 'Antigravity',
          url: 'app://antigravity/index.html',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/ag-win-1`,
        },
        {
          id: activeSwarmId,
          type: 'iframe',
          title: 'Swarm Board',
          url: `plugin://swarm--swarm_board-58001/?token=abc&conversationId=conv-1${activeSwarmId === 'swarm-recreated' ? '&auto_open=false' : ''}`,
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/${activeSwarmId}`,
        },
      ];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  cdpServer.on('upgrade', (req, socket) => {
    const reqUrl = String(req.url || '');
    const isBrowser = reqUrl.includes('/devtools/browser/');
    const targetId = reqUrl.split('/').pop();
    wsSockets.add(socket);
    if (isBrowser) browserSocket = socket;
    socket.on('close', () => {
      wsSockets.delete(socket);
      if (browserSocket === socket) browserSocket = null;
    });

    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const decode = createWsFrameDecoder(
      (text) => {
        const msg = JSON.parse(text);
        if (isBrowser && msg.method === 'Target.setDiscoverTargets') {
          discoverSubscribed = true;
          // Emit existing targetCreated before resolving setDiscoverTargets (matching real Chromium)
          socket.write(
            encodeWsTextFrame(
              JSON.stringify({
                method: 'Target.targetCreated',
                params: {
                  targetInfo: {
                    targetId: 'swarm-old',
                    type: 'iframe',
                    title: 'Swarm Board',
                    url: 'plugin://swarm--swarm_board-58001/?token=abc&conversationId=conv-1',
                  },
                },
              })
            )
          );
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
          return;
        }
        let result = {};
        if (msg.method === 'Page.enable') {
          result = {};
        } else if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          addScriptTargets.push(targetId);
          result = { identifier: `${targetId}-s-${++scriptSeq}` };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (targetId === 'ag-win-1') {
            if (expr.includes('Boolean(window.__AG_ATELIER__ && typeof')) {
              result = { result: { value: mainMounted } };
            } else {
              mainMounted = true;
              result = { result: { value: true } };
            }
          } else if (swarmDoms.has(targetId)) {
            const env = swarmDoms.get(targetId);
            const val = vm.runInNewContext(expr, { window: env.win, document: env.doc });
            result = { result: { value: val } };
          }
        }
        socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      () => {
        try {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
        } catch {
          // Ignore
        }
      }
    );
    socket.on('data', decode);
  });

  await new Promise((resolve) => cdpServer.listen(0, '127.0.0.1', resolve));
  const cdpPort = cdpServer.address().port;
  fs.writeFileSync(portFile, `${cdpPort}\n/devtools/browser/mock-browser\n`);

  let daemon = null;
  try {
    // Deliberately long 15s connected/steady reconcile so ONLY Target.setDiscoverTargets can style swarm-recreated fast!
    daemon = await startAtelierDaemon({
      dataDir,
      port: 0,
      defaultSteamRoots: [],
      activePortPaths: [portFile],
      reconcileConnectedMs: 15000,
      reconcileSteadyMs: 15000,
      burstIntervalMs: 40,
      burstDurationMs: 1500,
    });

    // Wait for initial attach + Target.setDiscoverTargets subscription
    const attachDeadline = Date.now() + 2000;
    while (
      (!daemon.injector.getStatus().connected ||
        !discoverSubscribed ||
        !swarmDoms.get('swarm-old').doc.getElementById('ag-atelier-swarm-css')) &&
      Date.now() < attachDeadline
    ) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(daemon.injector.getStatus().connected, true);
    assert.equal(discoverSubscribed, true);
    assert.ok(swarmDoms.get('swarm-old').doc.getElementById('ag-atelier-swarm-css'));
    assert.equal(daemon.injector.persistentSwarmSessions.has('swarm-old'), true);

    // Simulate clicking "Open the Swarm UI" (Antigravity yNc destroys old iframe & spawns brand-new iframe with ?auto_open=false)
    activeSwarmId = 'swarm-recreated';
    const tClick = performance.now();
    browserSocket.write(
      encodeWsTextFrame(
        JSON.stringify({
          method: 'Target.targetDestroyed',
          params: { targetId: 'swarm-old' },
        })
      )
    );
    // Real Chromium first creates iframe with empty URL, then emits targetInfoChanged with plugin://swarm--swarm_board-...
    browserSocket.write(
      encodeWsTextFrame(
        JSON.stringify({
          method: 'Target.targetCreated',
          params: {
            targetInfo: {
              targetId: 'swarm-recreated',
              type: 'iframe',
              title: '',
              url: '',
            },
          },
        })
      )
    );
    setTimeout(() => {
      browserSocket?.write(
        encodeWsTextFrame(
          JSON.stringify({
            method: 'Target.targetInfoChanged',
            params: {
              targetInfo: {
                targetId: 'swarm-recreated',
                type: 'iframe',
                title: 'Swarm Board',
                url: 'plugin://swarm--swarm_board-58001/?token=abc&conversationId=conv-1&auto_open=false',
              },
            },
          })
        )
      );
    }, 10);

    const styleDeadline = Date.now() + 1500;
    while (
      (!swarmDoms.get('swarm-recreated').doc.getElementById('ag-atelier-swarm-css') ||
        daemon.injector.stats.swarmEventSyncCount < 1) &&
      Date.now() < styleDeadline
    ) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const latencyMs = performance.now() - tClick;

    assert.ok(
      swarmDoms.get('swarm-recreated').doc.getElementById('ag-atelier-swarm-css'),
      'Recreated Swarm iframe must receive #ag-atelier-swarm-css immediately via Target.setDiscoverTargets'
    );
    assert.equal(
      latencyMs < 500,
      true,
      `Expected < 500ms event-driven Swarm re-style (not 15s poll), got ${latencyMs.toFixed(1)}ms`
    );
    assert.equal(daemon.injector.persistentSwarmSessions.has('swarm-old'), false);
    assert.equal(daemon.injector.persistentSwarmSessions.has('swarm-recreated'), true);
    assert.equal(addScriptTargets.includes('swarm-recreated'), true);
    assert.equal(daemon.injector.stats.swarmEventSyncCount >= 1, true);

    // Also confirm direct watchCdpTargets returns connected: false cleanly on unavailable port
    const deadWatcher = await watchCdpTargets(1, () => {}, {
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    assert.equal(deadWatcher.connected, false);
    deadWatcher.close();
  } finally {
    if (daemon) await daemon.stop();
    assert.equal(daemon?.injector?.persistentSwarmSessions?.size ?? 0, 0);
    for (const sock of wsSockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore
      }
    }
    cdpServer.closeAllConnections?.();
    await new Promise((resolve) => cdpServer.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
