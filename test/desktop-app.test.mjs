import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { parseDesktopCliArgs } from '../cli/desktop-app.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import {
  ensureStudioIcon,
  generateStudioIconBuffer,
  ICON_SIZES,
  inspectIcoBuffer,
  renderLogoRgba,
} from '../src/desktop/icon-gen.mjs';
import {
  buildDesktopStudioUrl,
  buildEdgeAppFallbackArgs,
  buildNativeHostArgs,
  buildNativeStudioBinary,
  DESKTOP_USER_AGENT_TOKEN,
  detectDesktopCapabilities,
  getDesktopPaths,
  launchNativeDesktopStudio,
  REPO_ROOT,
} from '../src/desktop/native-app.mjs';
import { AtelierServer } from '../src/server/http-server.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';

const execFileAsync = promisify(execFile);

function safeRmDir(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  } catch {
    // Best-effort cleanup on Windows transient handles
  }
}

test('pure-JS .ico generator produces valid multi-size PNG-in-ICO (16, 32, 48, 256px) with prismatic logo', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-ico-'));
  try {
    const buf = generateStudioIconBuffer();
    const info = inspectIcoBuffer(buf);
    assert.equal(info.valid, true);
    assert.equal(info.count, 4);
    assert.deepEqual(
      info.entries.map((e) => e.width),
      [...ICON_SIZES]
    );
    for (const entry of info.entries) {
      assert.equal(entry.isPng, true);
      assert.equal(entry.pngWidth, entry.width);
      assert.equal(entry.pngHeight, entry.height);
      assert.equal(entry.bitCount, 32);
      assert.ok(entry.bytesInRes > 100);
    }

    // Verify rendered RGBA contains dark squircle background + vivid colorful prismatic pixels
    const rgba = renderLogoRgba(48);
    assert.equal(rgba.length, 48 * 48 * 4);
    let opaqueCount = 0;
    let colorfulCount = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const a = rgba[i + 3];
      if (a > 200) opaqueCount++;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      if (a > 200 && spread > 90) colorfulCount++;
    }
    assert.ok(opaqueCount > 1500, 'Expected substantial opaque squircle coverage');
    assert.ok(colorfulCount > 250, 'Expected vibrant prismatic 4-color A pixels');

    // Verify ensureStudioIcon caches across repeated calls
    const iconPath = path.join(tempDir, 'studio.ico');
    const first = ensureStudioIcon(iconPath);
    assert.equal(first.created, true);
    assert.ok(first.sizeBytes > 1024);
    const second = ensureStudioIcon(iconPath);
    assert.equal(second.created, false);
    assert.equal(second.hash, first.hash);
  } finally {
    safeRmDir(tempDir);
  }
});

test('desktop capability detector, CLI arg builders, and fallback launch modes work cleanly', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-desk-cap-'));
  try {
    // 1. Native WebView2 mode when csc + WebView2 runtime exist
    const nativeCap = detectDesktopCapabilities({
      platform: 'win32',
      dataDir: tempDir,
      cscPath: 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
      webView2DllPath: 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\158.0.0.0\\EBWebView\\x64\\EmbeddedBrowserWebView.dll',
      edgePath: '',
    });
    assert.equal(nativeCap.supported, true);
    assert.equal(nativeCap.mode, 'native-webview2');
    assert.equal(nativeCap.cscAvailable, true);
    assert.equal(nativeCap.webView2Available, true);

    // 2. Graceful Edge --app fallback when csc & WebView2 are unavailable
    const edgeCap = detectDesktopCapabilities({
      platform: 'win32',
      dataDir: tempDir,
      cscPath: '',
      webView2DllPath: '',
      edgePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    });
    assert.equal(edgeCap.supported, true);
    assert.equal(edgeCap.mode, 'edge-app');

    // 3. Browser fallback on non-Windows
    const nonWinCap = detectDesktopCapabilities({
      platform: 'linux',
      dataDir: tempDir,
    });
    assert.equal(nonWinCap.supported, false);
    assert.equal(nonWinCap.mode, 'browser');

    // 4. URL & launcher arg builders
    assert.equal(buildDesktopStudioUrl('http://127.0.0.1:19420'), 'http://127.0.0.1:19420/?desktop=1');
    const paths = getDesktopPaths({ dataDir: tempDir });
    const nativeArgs = buildNativeHostArgs({
      studioUrl: 'http://127.0.0.1:19420',
      webView2ProfileDir: paths.webView2ProfileDir,
      statePath: paths.statePath,
      iconPath: paths.iconPath,
    });
    assert.ok(nativeArgs.includes('--url'));
    assert.ok(nativeArgs.includes('http://127.0.0.1:19420/?desktop=1'));
    assert.ok(nativeArgs.includes('--user-data-dir'));
    assert.ok(nativeArgs.includes('--state'));
    assert.ok(nativeArgs.includes('--icon'));

    const edgeArgs = buildEdgeAppFallbackArgs({
      studioUrl: 'http://127.0.0.1:19420',
      edgeProfileDir: paths.edgeProfileDir,
    });
    assert.ok(edgeArgs.includes('--app=http://127.0.0.1:19420/?desktop=1'));
    assert.ok(edgeArgs.some((a) => a.startsWith('--user-data-dir=')));
    assert.ok(edgeArgs.includes('--window-size=1220,820'));
    assert.ok(edgeArgs.includes('--class=AntigravityEnhancedStudio'));

    // 5. Mocked Edge --app fallback spawn (never launches real GUI)
    const spawned = [];
    const mockSpawn = (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      return { pid: 42424, unref() {} };
    };
    const edgeLaunch = await launchNativeDesktopStudio({
      platform: 'win32',
      dataDir: tempDir,
      studioUrl: 'http://127.0.0.1:19420',
      cscPath: '',
      webView2DllPath: '',
      edgePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      spawnImpl: mockSpawn,
    });
    assert.equal(edgeLaunch.ok, true);
    assert.equal(edgeLaunch.mode, 'edge-app');
    assert.equal(edgeLaunch.pid, 42424);
    assert.equal(spawned.length, 1);
    assert.ok(spawned[0].args.includes('--class=AntigravityEnhancedStudio'));

    // 6. Non-interactive/hidden desktop session refuses to spawn an invisible ghost window
    const hiddenLaunch = await launchNativeDesktopStudio({
      platform: 'win32',
      dataDir: tempDir,
      studioUrl: 'http://127.0.0.1:19420',
      interactiveDesktop: false,
      spawnImpl: mockSpawn,
    });
    assert.equal(hiddenLaunch.ok, false);
    assert.equal(hiddenLaunch.code, 'NON_INTERACTIVE_DESKTOP');
    assert.equal(hiddenLaunch.interactiveDesktop, false);
    assert.equal(spawned.length, 1, 'must not spawn invisible GUI process on non-interactive desktop');

    // 6. CLI arg parser
    const parsedCli = parseDesktopCliArgs(['--build-only', '--status', '--shortcut', '--port', '19421', '--force']);
    assert.equal(parsedCli.buildOnly, true);
    assert.equal(parsedCli.status, true);
    assert.equal(parsedCli.shortcut, true);
    assert.equal(parsedCli.port, 19421);
    assert.equal(parsedCli.force, true);
  } finally {
    safeRmDir(tempDir);
  }
});

test('buildNativeStudioBinary compiles valid PE executable with hash caching and passes live WebView2 self-test on Windows', async (t) => {
  const cap = detectDesktopCapabilities();
  if (process.platform !== 'win32' || !cap.cscAvailable) {
    t.skip('Windows .NET csc.exe compiler not available on this host');
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-native-build-'));
  try {
    // 1. Fresh build
    const first = buildNativeStudioBinary({ dataDir: tempDir });
    assert.equal(first.built, true);
    assert.equal(first.cached, false);
    assert.equal(fs.existsSync(first.binaryPath), true);
    assert.equal(fs.existsSync(first.iconPath), true);
    assert.ok(first.sizeBytes > 16384, `Expected non-trivial PE size, got ${first.sizeBytes}`);

    // Verify PE MZ header
    const binBuf = fs.readFileSync(first.binaryPath);
    assert.equal(binBuf[0], 0x4d); // 'M'
    assert.equal(binBuf[1], 0x5a); // 'Z'

    // 2. Cached rebuild (hash match)
    const second = buildNativeStudioBinary({ dataDir: tempDir });
    assert.equal(second.built, false);
    assert.equal(second.cached, true);
    assert.equal(second.hash, first.hash);

    // 3. Live WebView2 self-test if WebView2 runtime is present
    if (cap.webView2Available) {
      let seenUa = '';
      const srv = http.createServer((req, res) => {
        if (!seenUa && req.headers['user-agent']) seenUa = req.headers['user-agent'];
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body style="background:#0d1018;color:#fff">Studio OK</body></html>');
      });
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const port = srv.address().port;
      const outFile = path.join(tempDir, 'selftest.json');
      const profileDir = path.join(tempDir, 'webview2-profile');
      try {
        await execFileAsync(
          first.binaryPath,
          [
            '--self-test',
            '--url',
            `http://127.0.0.1:${port}/?desktop=1`,
            '--user-data-dir',
            profileDir,
            '--self-test-out',
            outFile,
            '--timeout',
            '12000',
          ],
          { timeout: 20000 }
        );
      } finally {
        await new Promise((resolve) => srv.close(resolve));
      }

      assert.equal(fs.existsSync(outFile), true);
      const report = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      assert.equal(report.ok, true, `Self-test failed: ${report.reason}`);
      assert.equal(report.darkBgVerified, true);
      assert.equal(report.hasDesktopUa, true);
      assert.ok(seenUa.includes(DESKTOP_USER_AGENT_TOKEN), `Expected desktop UA token in "${seenUa}"`);
    }
  } finally {
    safeRmDir(tempDir);
  }
});

test('AtelierServer exposes GET /api/studio/desktop-status and CORS-enabled POST /api/studio/open', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-studio-api-'));
  let server = null;
  try {
    const store = new ConfigStore({ dataDir: tempDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    const openCalls = [];
    server = new AtelierServer({
      store,
      vault,
      desktopStatusProvider: async ({ dataDir }) => ({
        supported: true,
        mode: 'native-webview2',
        binaryExists: true,
        iconExists: true,
        webView2Available: true,
        cscAvailable: true,
        binaryPath: path.join(dataDir, 'bin', 'AntigravityEnhancedStudio.exe'),
      }),
      desktopLauncher: async (opts) => {
        openCalls.push(opts);
        return {
          ok: true,
          mode: 'native-webview2',
          pid: 12345,
          focused: false,
          binaryPath: path.join(opts.dataDir, 'bin', 'AntigravityEnhancedStudio.exe'),
          url: `${opts.studioUrl}/?desktop=1`,
        };
      },
    });
    const { url: baseUrl } = await server.listen(0);

    // GET /api/studio/desktop-status
    const statusRes = await fetch(`${baseUrl}/api/studio/desktop-status`, {
      headers: { Origin: 'app://antigravity' },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('access-control-allow-origin'), 'app://antigravity');
    const statusJson = await statusRes.json();
    assert.equal(statusJson.supported, true);
    assert.equal(statusJson.mode, 'native-webview2');
    assert.equal(statusJson.binaryExists, true);
    assert.equal(statusJson.iconExists, true);
    assert.equal(statusJson.webView2Available, true);
    assert.equal(statusJson.cscAvailable, true);

    // POST /api/studio/open from Antigravity Quick Panel origin
    const openRes = await fetch(`${baseUrl}/api/studio/open`, {
      method: 'POST',
      headers: { Origin: 'app://antigravity' },
    });
    assert.equal(openRes.status, 200);
    assert.equal(openRes.headers.get('access-control-allow-origin'), 'app://antigravity');
    const openJson = await openRes.json();
    assert.equal(openJson.ok, true);
    assert.equal(openJson.mode, 'native-webview2');
    assert.equal(openJson.pid, 12345);
    assert.equal(openJson.focused, false);
    assert.ok(openJson.binaryPath.endsWith('AntigravityEnhancedStudio.exe'));
    assert.equal(openCalls.length, 1);
    assert.equal(openCalls[0].studioUrl, baseUrl);
    assert.equal(openCalls[0].dataDir, store.paths.dataDir);

    // Reject foreign Origin on POST /api/studio/open
    const badRes = await fetch(`${baseUrl}/api/studio/open`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(badRes.status, 403);
  } finally {
    if (server) await server.close();
    safeRmDir(tempDir);
  }
});

test('Studio HTML, VBS launcher, and package.json uphold zero-dep and native polish invariants', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.scripts.app, 'node cli/desktop-app.mjs');
  assert.equal(pkg.scripts.desktop, 'node cli/desktop-app.mjs');
  assert.equal(pkg.scripts['build:desktop'], 'node cli/desktop-app.mjs --build-only --force');

  const html = fs.readFileSync(path.join(REPO_ROOT, 'studio', 'index.html'), 'utf8');
  assert.ok(html.includes('Antigravity Enhanced'));
  assert.ok(html.includes('#4285F4'));
  assert.ok(html.includes('#EA4335'));
  assert.ok(html.includes('#FBBC05'));
  assert.ok(html.includes('#34A853'));

  const vbs = fs.readFileSync(path.join(REPO_ROOT, 'launch-studio-app.vbs'), 'utf8');
  assert.ok(vbs.includes('cli\\desktop-app.mjs'));
  assert.equal(/C:\\Users\\[A-Za-z0-9._-]+/i.test(vbs), false);
});

test('Redesigned Studio enforces Left Sidebar workstation shell, Eco/Advisor wiring, zero HTML sinks, and zero Native App pill', () => {
  const studioDir = path.join(REPO_ROOT, 'studio');
  const html = fs.readFileSync(path.join(studioDir, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(studioDir, 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(studioDir, 'app.js'), 'utf8');
  const motionJs = fs.readFileSync(path.join(studioDir, 'm3-motion.js'), 'utf8');
  const wpJs = fs.readFileSync(path.join(studioDir, 'wallpaper-ui.js'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(studioDir, 'i18n.js'), 'utf8');

  // 1. Left Sidebar 2-pane workstation shell present; legacy topbar/tab-bar removed
  assert.ok(html.includes('<aside class="app-sidebar"'));
  assert.ok(html.includes('<main class="app-workspace">'));
  assert.ok(html.includes('id="sidebar-nav"'));
  assert.ok(html.includes('id="sidebar-footer"'));
  assert.ok(html.includes('id="pane-header"'));
  assert.ok(html.includes('id="rail-toggle-btn"'));
  assert.ok(html.includes('id="studio-progress"'));
  assert.equal(html.includes('class="tab-bar"'), false);
  assert.equal(html.includes('class="topbar"'), false);

  assert.ok(css.includes('grid-template-columns: 236px minmax(0, 1fr)'));
  assert.ok(css.includes('@media (max-width: 820px)'));
  assert.ok(css.includes('aspect-ratio: 16 / 9'));
  // Material 3 Expressive tokens, spring motion, switches, sliders, connected button groups, ripple, snackbar
  assert.ok(css.includes('--md-sys-color-surface-container'));
  assert.ok(css.includes('--md-motion-spring-fast-spatial'));
  assert.ok(css.includes('.m3-switch-control'));
  assert.ok(css.includes('.m3-slider-tooltip'));
  assert.ok(css.includes('.m3-connected-group'));
  assert.ok(css.includes('.m3-search-bar'));
  assert.ok(css.includes('.m3-ripple-wave'));
  assert.ok(css.includes('.nav-active-pill'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
  assert.ok(motionJs.includes('initMaterialRipples'));
  assert.ok(motionJs.includes('syncVerticalNavIndicator'));
  assert.ok(motionJs.includes('applyDynamicAccent'));

  // 2. Native App pill completely removed across all Studio assets
  for (const [name, content] of [
    ['index.html', html],
    ['styles.css', css],
    ['app.js', appJs],
    ['m3-motion.js', motionJs],
    ['wallpaper-ui.js', wpJs],
    ['i18n.js', i18nJs],
  ]) {
    assert.equal(content.includes('Native App'), false, `${name} must not contain "Native App" pill`);
    assert.equal(content.includes('native-app-pill'), false, `${name} must not contain .native-app-pill`);
    assert.equal(content.includes('desktopModeBadge'), false, `${name} must not contain #desktopModeBadge`);
    assert.equal(content.includes('desktop-pill'), false, `${name} must not contain .desktop-pill`);
    assert.equal(
      /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(content),
      false,
      `${name} must contain zero HTML sinks`
    );
  }

  // 3. Keyboard shortcuts, Perf telemetry, Eco Mode, Advisor & lazy thumbnails wired
  assert.ok(appJs.includes("ev.altKey"));
  assert.ok(appJs.includes('/api/perf'));
  assert.ok(appJs.includes('/api/advisor'));
  assert.ok(wpJs.includes('ecoMode'));
  assert.ok(wpJs.includes('?thumb=1'));
  assert.ok(wpJs.includes("loading: 'lazy'"));
  assert.ok(wpJs.includes("decoding: 'async'"));
  assert.ok(wpJs.includes('/convert-video'));
  assert.ok(wpJs.includes('/optimize-eco'));
  assert.ok(wpJs.includes('advisor-panel'));
});
