import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  acquireDaemonLock,
  buildDualLaunchVbsContent,
  buildSilentVbsContent,
  buildStartupCommand,
  checkExistingInstance,
  disableAutostart,
  enableAutostart,
  ensureCdpArgument,
  ensureDaemonRunning,
  ensureSilentLauncherFiles,
  getAutostartStatus,
  getLockFilePath,
  getShortcutBackupPath,
  hasRemoteDebuggingFlag,
  isDaemonLockActive,
  readDaemonLock,
  readShortcutBackup,
  releaseDaemonLock,
  repairAutostartShortcutsIfNeeded,
  triggerDaemonBurst,
} from '../src/autostart/windows-autostart.mjs';
import { discoverCdpPort, watchDevToolsActivePort } from '../src/cdp/transport.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import { AtelierServer } from '../src/server/http-server.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';
import { startAtelierDaemon } from '../sidecars/daemon/main.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function runPs(script, envExtra = {}) {
  const encoded = Buffer.from(
    [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$ProgressPreference = "SilentlyContinue"',
      '$ErrorActionPreference = "Stop"',
      script,
    ].join('\n'),
    'utf16le'
  ).toString('base64');
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, ...envExtra },
    }
  ).trim();
}

function createTempShortcut(lnkPath, { targetPath, arguments: args = '', workingDirectory = '', iconLocation = '' }) {
  const payload = JSON.stringify({ lnkPath, targetPath, args, workingDirectory, iconLocation });
  runPs(
    `
    $cfg = $env:TEST_SC_CFG | ConvertFrom-Json
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($cfg.lnkPath)
    $sc.TargetPath = [string]$cfg.targetPath
    $sc.Arguments = [string]$cfg.args
    if ($cfg.workingDirectory) { $sc.WorkingDirectory = [string]$cfg.workingDirectory }
    if ($cfg.iconLocation) { $sc.IconLocation = [string]$cfg.iconLocation }
    $sc.Save()
    `,
    { TEST_SC_CFG: payload }
  );
}

function readTempShortcut(lnkPath) {
  const out = runPs(
    `
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($env:TEST_SC_PATH)
    [PSCustomObject]@{
      targetPath = [string]$sc.TargetPath
      arguments = [string]$sc.Arguments
      workingDirectory = [string]$sc.WorkingDirectory
      iconLocation = [string]$sc.IconLocation
    } | ConvertTo-Json -Compress
    `,
    { TEST_SC_PATH: lnkPath }
  );
  return JSON.parse(out);
}

test('discoverCdpPort checks both APPDATA and LOCALAPPDATA DevToolsActivePort without arbitrary probing', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cdp-port-'));
  try {
    const appData = path.join(tempDir, 'Roaming');
    const localAppData = path.join(tempDir, 'Local');
    fs.mkdirSync(path.join(appData, 'Antigravity'), { recursive: true });
    fs.mkdirSync(path.join(localAppData, 'Antigravity'), { recursive: true });

    // Nothing present -> returns null (never guesses ports)
    assert.equal(discoverCdpPort({ env: { APPDATA: appData, LOCALAPPDATA: localAppData } }), null);

    // LOCALAPPDATA fallback works when APPDATA has no file
    fs.writeFileSync(path.join(localAppData, 'Antigravity', 'DevToolsActivePort'), '43123\n/devtools/browser/abc\n');
    assert.equal(discoverCdpPort({ env: { APPDATA: appData, LOCALAPPDATA: localAppData } }), 43123);

    // APPDATA takes priority when both exist
    fs.writeFileSync(path.join(appData, 'Antigravity', 'DevToolsActivePort'), '45678\n/devtools/browser/xyz\n');
    assert.equal(discoverCdpPort({ env: { APPDATA: appData, LOCALAPPDATA: localAppData } }), 45678);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('CDP argument helpers preserve existing port and append --remote-debugging-port=0 only when absent', () => {
  assert.equal(hasRemoteDebuggingFlag(''), false);
  assert.equal(hasRemoteDebuggingFlag('--disable-gpu'), false);
  assert.equal(hasRemoteDebuggingFlag('--remote-debugging-port=0'), true);
  assert.equal(hasRemoteDebuggingFlag('--foo --remote-debugging-port=9222 --bar'), true);
  assert.equal(hasRemoteDebuggingFlag('--remote-debugging-port 9333'), true);

  assert.deepEqual(ensureCdpArgument(''), { arguments: '--remote-debugging-port=0', changed: true });
  assert.deepEqual(ensureCdpArgument('--new-window'), {
    arguments: '--new-window --remote-debugging-port=0',
    changed: true,
  });
  assert.deepEqual(ensureCdpArgument('--remote-debugging-port=9222'), {
    arguments: '--remote-debugging-port=9222',
    changed: false,
  });
});

test('VBS & startup command generation handles spaces in paths and window style 0', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier vbs test '));
  try {
    const vbs = buildSilentVbsContent({ nodeExe: 'C:\\Program Files\\nodejs\\node.exe' });
    assert.equal(vbs.includes('shell.Run cmd, 0, False'), true);
    assert.equal(vbs.includes('cli\\studio.mjs'), true);
    assert.equal(vbs.includes('C:\\Program Files\\nodejs\\node.exe'), true);

    const { vbsPath } = ensureSilentLauncherFiles({ repoRoot: tempDir, nodeExe: 'C:\\Program Files\\nodejs\\node.exe' });
    assert.equal(fs.existsSync(vbsPath), true);
    const cmd = buildStartupCommand(vbsPath);
    assert.equal(cmd.includes('wscript.exe'), true);
    assert.equal(cmd.includes('//B //NoLogo'), true);
    assert.equal(cmd.includes(`"${vbsPath}"`), true);

    // Repo ships real start-atelier.cmd, start-atelier-silent.vbs, launch-antigravity-with-atelier.vbs, and hooks.json
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'start-atelier.cmd')), true);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'start-atelier-silent.vbs')), true);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'launch-antigravity-with-atelier.vbs')), true);

    const dualVbs = buildDualLaunchVbsContent();
    assert.equal(dualVbs.includes('start-atelier-silent.vbs'), true);
    assert.equal(dualVbs.includes(', 0, False'), true);
    assert.equal(dualVbs.includes('shell.Run appCmd, 1, False'), true);
    assert.equal(dualVbs.includes('--remote-debugging-port=0'), true);
    assert.equal(dualVbs.includes('WScript.Sleep'), false);

    const hooks = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'hooks.json'), 'utf8'));
    assert.equal(Array.isArray(hooks['atelier-ensure-daemon']?.SessionStart), true);
    assert.equal(hooks['atelier-ensure-daemon'].SessionStart[0].type, 'command');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Single-instance lock cleans stale locks, detects healthy daemon, and prevents duplicate EADDRINUSE', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-lock-'));
  let daemon1 = null;
  let daemon2 = null;

  try {
    // Write a stale lock with an impossible dead PID
    const staleLockPath = getLockFilePath(tempDir);
    fs.writeFileSync(
      staleLockPath,
      JSON.stringify({ pid: 99999999, port: 59999, studioUrl: 'http://127.0.0.1:59999', startedAt: new Date(0).toISOString() })
    );
    assert.equal(isDaemonLockActive(tempDir), false);

    const staleCheck = await checkExistingInstance({ dataDir: tempDir, port: 0 });
    assert.equal(staleCheck.running, false);
    assert.equal(fs.existsSync(staleLockPath), false);

    // Start first real daemon on an ephemeral port and verify sub-second fast startup
    const t0 = performance.now();
    daemon1 = await startAtelierDaemon({
      dataDir: tempDir,
      port: 0,
      defaultSteamRoots: [],
      activePortPaths: [],
    });
    const startupMs = performance.now() - t0;
    assert.equal(daemon1.alreadyRunning, false);
    assert.equal(startupMs < 2000, true, `Expected fast daemon startup, got ${startupMs.toFixed(1)}ms`);

    const livePort = daemon1.listenInfo.port;
    const lock = readDaemonLock(tempDir);
    assert.equal(lock.pid, process.pid);
    assert.equal(lock.port, livePort);
    assert.equal(isDaemonLockActive(tempDir), true);

    // Second daemon targeting the SAME port detects running instance cleanly & wakes burst instead of EADDRINUSE
    let wakeBurstUrl = null;
    daemon2 = await startAtelierDaemon({
      dataDir: tempDir,
      port: livePort,
      defaultSteamRoots: [],
      activePortPaths: [],
      fetchImpl: async (url, init) => {
        if (String(url).endsWith('/api/cdp/burst')) wakeBurstUrl = String(url);
        return globalThis.fetch(url, init);
      },
    });
    assert.equal(daemon2.alreadyRunning, true);
    assert.equal(daemon2.listenInfo.port, livePort);
    assert.equal(wakeBurstUrl, `http://127.0.0.1:${livePort}/api/cdp/burst`);

    // ensureDaemonRunning should NOT spawn when already running and should wake /api/cdp/burst
    let spawned = false;
    const ensured = await ensureDaemonRunning({
      dataDir: tempDir,
      port: livePort,
      spawnImpl: () => {
        spawned = true;
        return { unref() {} };
      },
    });
    assert.equal(ensured.alreadyRunning, true);
    assert.equal(ensured.started, false);
    assert.equal(ensured.burstTriggered, true);
    assert.equal(spawned, false);

    // Direct triggerDaemonBurst helper returns ok on healthy daemon
    const directBurst = await triggerDaemonBurst(livePort);
    assert.equal(directBurst.ok, true);
    assert.equal(directBurst.triggered, true);
    assert.equal(directBurst.data?.bursting, true);

    // Release protection: another PID cannot delete our lock
    assert.equal(releaseDaemonLock(tempDir, process.pid + 12345), false);
    assert.equal(fs.existsSync(staleLockPath), true);

    await daemon1.backgroundReady;
    await daemon1.stop();
    daemon1 = null;
    assert.equal(fs.existsSync(staleLockPath), false);

    // Manual lock acquire & release round-trip
    const release = acquireDaemonLock({ dataDir: tempDir, port: 19421, studioUrl: 'http://127.0.0.1:19421' });
    assert.equal(isDaemonLockActive(tempDir), true);
    release();
    assert.equal(fs.existsSync(staleLockPath), false);
  } finally {
    if (daemon2) await daemon2.stop();
    if (daemon1) await daemon1.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AtelierServer memoizes compileThemeCss and caches scanWeLibrary with on-demand refresh', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cache-'));
  const dataDir = path.join(tempDir, 'data');
  const steamRoot = path.join(tempDir, 'Steam');
  let server = null;

  try {
    const wsDir = path.join(steamRoot, 'steamapps', 'workshop', 'content', '431960', '777888999');
    fs.mkdirSync(wsDir, { recursive: true });
    fs.writeFileSync(path.join(wsDir, 'project.json'), JSON.stringify({ title: 'Cache Clip', type: 'video', file: 'v.mp4' }));
    fs.writeFileSync(path.join(wsDir, 'v.mp4'), Buffer.from('FAKE_MP4'));

    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [steamRoot],
      weScanTtlMs: 30000,
    });

    // Memoized compileThemeCss
    const p1 = server.buildRuntimePayload();
    const p2 = server.buildRuntimePayload();
    assert.equal(p1.compiledCss, p2.compiledCss);
    assert.equal(server.compiledCssCompileCount, 1);

    // Changing config invalidates memoized CSS
    store.update({ theme: { preset: 'nord-snow' } });
    const p3 = server.buildRuntimePayload();
    assert.notEqual(p3.compiledCss, p1.compiledCss);
    assert.equal(server.compiledCssCompileCount, 2);

    // Cached scanWeLibrary
    const s1 = server.scanWeLibrary();
    const s2 = server.scanWeLibrary();
    assert.equal(s1.items.length, 1);
    assert.equal(s2.items.length, 1);
    assert.equal(server.weScanExecCount, 1);

    // Explicit force refresh re-scans
    server.scanWeLibrary({ force: true });
    assert.equal(server.weScanExecCount, 2);
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Real Windows temp .lnk backup, CDP patching, read-only skip, exact restore, and HTTP /api/autostart/* endpoints', { skip: process.platform !== 'win32' }, async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-autostart-win-'));
  const dataDir = path.join(tempDir, 'data');
  const repoDir = path.join(tempDir, 'repo');
  const desktopDir = path.join(tempDir, 'Desktop');
  const startMenuDir = path.join(tempDir, 'StartMenu');
  const startupDir = path.join(tempDir, 'Startup');
  const fakeExeDir = path.join(tempDir, 'App');
  const fakeExe = path.join(fakeExeDir, 'Antigravity.exe');
  const otherExe = path.join(fakeExeDir, 'Notepad.exe');
  let server = null;

  try {
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(desktopDir, { recursive: true });
    fs.mkdirSync(startMenuDir, { recursive: true });
    fs.mkdirSync(startupDir, { recursive: true });
    fs.mkdirSync(fakeExeDir, { recursive: true });
    fs.writeFileSync(fakeExe, 'MZ');
    fs.writeFileSync(otherExe, 'MZ');
    fs.writeFileSync(path.join(repoDir, 'hooks.json'), JSON.stringify({ test: { SessionStart: [] } }));

    // 1. Standard Antigravity shortcut with existing user args (no CDP flag)
    const desktopLnk = path.join(desktopDir, 'Antigravity.lnk');
    createTempShortcut(desktopLnk, {
      targetPath: fakeExe,
      arguments: '--existing-flag',
      workingDirectory: fakeExeDir,
      iconLocation: `${fakeExe},0`,
    });

    // 2. Shortcut that ALREADY has custom --remote-debugging-port=9222 (must be preserved untouched!)
    const customPortLnk = path.join(startMenuDir, 'Antigravity Dev.lnk');
    createTempShortcut(customPortLnk, {
      targetPath: fakeExe,
      arguments: '--remote-debugging-port=9222',
      workingDirectory: fakeExeDir,
    });

    // 3. Read-only shortcut (must be skipped cleanly without crashing)
    const readOnlyLnk = path.join(startMenuDir, 'Antigravity Locked.lnk');
    createTempShortcut(readOnlyLnk, {
      targetPath: fakeExe,
      arguments: '',
      workingDirectory: fakeExeDir,
    });
    fs.chmodSync(readOnlyLnk, 0o444);

    // 4. Unrelated shortcut (must NEVER be touched or listed)
    const unrelatedLnk = path.join(desktopDir, 'Antigravity Notes.lnk');
    createTempShortcut(unrelatedLnk, {
      targetPath: otherExe,
      arguments: 'notes.txt',
      workingDirectory: fakeExeDir,
    });

    const autostartOpts = {
      dataDir,
      repoRoot: repoDir,
      shortcutDirs: [desktopDir, startMenuDir],
      startupMethod: 'startup-folder',
      startupDir,
    };

    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
      autostartOptions: autostartOpts,
    });
    const { url: baseUrl } = await server.listen(0);

    // GET /api/autostart/status BEFORE enable
    const stBefore = await (await fetch(`${baseUrl}/api/autostart/status`)).json();
    assert.equal(stBefore.ok, true);
    assert.equal(stBefore.supported, true);
    assert.equal(stBefore.enabled, false);
    assert.equal(stBefore.startupRegistered, false);
    assert.equal(stBefore.startupMethod, 'startup-folder');
    assert.equal(stBefore.shortcutCount, 3);
    assert.equal(stBefore.patchedShortcuts, 1); // customPortLnk already had 9222
    assert.equal(stBefore.antigravityExe.toLowerCase(), fakeExe.toLowerCase());
    assert.equal(stBefore.pluginHookSupported, true);
    assert.equal(Array.isArray(stBefore.notes), true);

    // POST /api/autostart/enable
    const stEnabled = await (await fetch(`${baseUrl}/api/autostart/enable`, { method: 'POST' })).json();
    assert.equal(stEnabled.ok, true);
    assert.equal(stEnabled.enabled, true);
    assert.equal(stEnabled.startupRegistered, true);
    assert.equal(stEnabled.shortcutCount, 3);
    assert.equal(stEnabled.patchedShortcuts, 2); // desktopLnk patched + customPortLnk preserved; readOnly skipped
    assert.equal(stEnabled.notes.some((n) => n.toLowerCase().includes('read-only')), true);

    // Verify Startup launcher & both silent VBS files exist
    assert.equal(fs.existsSync(path.join(repoDir, 'start-atelier-silent.vbs')), true);
    assert.equal(fs.existsSync(path.join(repoDir, 'launch-antigravity-with-atelier.vbs')), true);
    assert.equal(fs.existsSync(path.join(startupDir, 'AntigravityAtelier.lnk')), true);

    // Verify desktopLnk wrapped with silent dual-launcher preserving --existing-flag, --remote-debugging-port=0, and Antigravity icon
    const afterDesktop = readTempShortcut(desktopLnk);
    assert.equal(afterDesktop.targetPath.toLowerCase().endsWith('wscript.exe'), true);
    assert.equal(afterDesktop.arguments.includes('launch-antigravity-with-atelier.vbs'), true);
    assert.equal(afterDesktop.arguments.includes(`--exe "${fakeExe}"`), true);
    assert.equal(afterDesktop.arguments.includes('--existing-flag --remote-debugging-port=0'), true);
    assert.equal(afterDesktop.iconLocation.toLowerCase().includes(fakeExe.toLowerCase()), true);

    // Verify customPortLnk preserved --remote-debugging-port=9222 untouched
    const afterCustom = readTempShortcut(customPortLnk);
    assert.equal(afterCustom.targetPath.toLowerCase(), fakeExe.toLowerCase());
    assert.equal(afterCustom.arguments, '--remote-debugging-port=9222');

    // Verify unrelatedLnk untouched
    const afterUnrelated = readTempShortcut(unrelatedLnk);
    assert.equal(afterUnrelated.arguments, 'notes.txt');

    // Verify backup saved exact original args and re-enabling NEVER overwrites original backup!
    const backup1 = readShortcutBackup(dataDir);
    const desktopKey = desktopLnk.toLowerCase();
    assert.equal(backup1.shortcuts[desktopKey].arguments, '--existing-flag');
    assert.equal(backup1.shortcuts[desktopKey].targetPath.toLowerCase(), fakeExe.toLowerCase());
    const originalBackedUpAt = backup1.shortcuts[desktopKey].backedUpAt;

    // Re-running enable is idempotent and preserves original backup timestamp & arguments
    await enableAutostart(autostartOpts);
    const backup2 = readShortcutBackup(dataDir);
    assert.equal(backup2.shortcuts[desktopKey].arguments, '--existing-flag');
    assert.equal(backup2.shortcuts[desktopKey].backedUpAt, originalBackedUpAt);

    // POST /api/autostart/disable -> removes Startup entry & restores exact original targetPath & args
    const stDisabled = await (await fetch(`${baseUrl}/api/autostart/disable`, { method: 'POST' })).json();
    assert.equal(stDisabled.ok, true);
    assert.equal(stDisabled.enabled, false);
    assert.equal(stDisabled.startupRegistered, false);
    assert.equal(stDisabled.patchedShortcuts, 1); // only pre-existing customPortLnk remains
    assert.equal(fs.existsSync(path.join(startupDir, 'AntigravityAtelier.lnk')), false);

    // Desktop shortcut restored to exact original TargetPath, Arguments, WorkingDirectory, and IconLocation
    const restoredDesktop = readTempShortcut(desktopLnk);
    assert.equal(restoredDesktop.targetPath.toLowerCase(), fakeExe.toLowerCase());
    assert.equal(restoredDesktop.arguments, '--existing-flag');
    assert.equal(restoredDesktop.workingDirectory.toLowerCase(), fakeExeDir.toLowerCase());
    assert.equal(restoredDesktop.iconLocation.toLowerCase(), `${fakeExe.toLowerCase()},0`);
    // Pre-existing custom port shortcut remained untouched
    const restoredCustom = readTempShortcut(customPortLnk);
    assert.equal(restoredCustom.arguments, '--remote-debugging-port=9222');
    // Backup file cleaned up after full restore
    assert.equal(fs.existsSync(getShortcutBackupPath(dataDir)), false);

    // Simulate upgrading a previously v1-patched shortcut (Antigravity.exe --remote-debugging-port=0 + existing backup)
    createTempShortcut(desktopLnk, {
      targetPath: fakeExe,
      arguments: '--remote-debugging-port=0',
      workingDirectory: fakeExeDir,
      iconLocation: ',0',
    });
    const backupFile = getShortcutBackupPath(dataDir);
    fs.mkdirSync(path.dirname(backupFile), { recursive: true });
    fs.writeFileSync(
      backupFile,
      JSON.stringify(
        {
          version: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          shortcuts: {
            [desktopKey]: {
              path: desktopLnk,
              name: 'Antigravity.lnk',
              targetPath: fakeExe,
              arguments: '',
              workingDirectory: fakeExeDir,
              iconLocation: ',0',
              backedUpAt: '2026-01-01T00:00:00.000Z',
            },
          },
        },
        null,
        2
      )
    );

    const stUpgraded = await enableAutostart(autostartOpts);
    assert.equal(stUpgraded.enabled, true);
    const upgradedDesktop = readTempShortcut(desktopLnk);
    assert.equal(upgradedDesktop.targetPath.toLowerCase().endsWith('wscript.exe'), true);
    assert.equal(upgradedDesktop.arguments.includes('launch-antigravity-with-atelier.vbs'), true);
    assert.equal(upgradedDesktop.arguments.includes(`--exe "${fakeExe}"`), true);
    assert.equal(upgradedDesktop.arguments.includes('--remote-debugging-port=0'), true);
    assert.equal(upgradedDesktop.iconLocation.toLowerCase(), `${fakeExe.toLowerCase()},0`);

    // Original backup timestamp & empty arguments were preserved untouched
    const backupAfterUpgrade = readShortcutBackup(dataDir);
    assert.equal(backupAfterUpgrade.shortcuts[desktopKey].backedUpAt, '2026-01-01T00:00:00.000Z');
    assert.equal(backupAfterUpgrade.shortcuts[desktopKey].arguments, '');

    // Disabling restores all 4 original fields cleanly (including ',0' iconLocation)
    await disableAutostart(autostartOpts);
    const restoredV1 = readTempShortcut(desktopLnk);
    assert.equal(restoredV1.targetPath.toLowerCase(), fakeExe.toLowerCase());
    assert.equal(restoredV1.arguments, '');
    assert.equal(restoredV1.workingDirectory.toLowerCase(), fakeExeDir.toLowerCase());
    assert.equal(restoredV1.iconLocation, ',0');
    assert.equal(fs.existsSync(backupFile), false);

    // Unsupported OS returns supported: false cleanly, while Linux & macOS are supported
    const unsupported = await getAutostartStatus({ ...autostartOpts, platform: 'freebsd' });
    assert.equal(unsupported.ok, true);
    assert.equal(unsupported.supported, false);
    assert.equal(unsupported.enabled, false);
    const unsupportedDis = await disableAutostart({ ...autostartOpts, platform: 'sunos' });
    assert.equal(unsupportedDis.supported, false);
  } finally {
    if (server) await server.close();
    try {
      fs.chmodSync(path.join(startMenuDir, 'Antigravity Locked.lnk'), 0o666);
    } catch {
      // Ignore
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('cli/autostart.mjs ensure-running --hook-json prints valid empty JSON object immediately when healthy', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-hook-cli-'));
  let daemon = null;
  try {
    const helpOut = execFileSync(process.execPath, [path.join(REPO_ROOT, 'cli', 'autostart.mjs'), 'help'], {
      encoding: 'utf8',
    });
    assert.equal(helpOut.includes('Usage: node cli/autostart.mjs'), true);

    daemon = await startAtelierDaemon({ dataDir: tempDir, port: 0, defaultSteamRoots: [], activePortPaths: [] });
    const hookOut = execFileSync(
      process.execPath,
      [
        path.join(REPO_ROOT, 'cli', 'autostart.mjs'),
        'ensure-running',
        '--hook-json',
        '--port',
        String(daemon.listenInfo.port),
        '--data-dir',
        tempDir,
      ],
      { encoding: 'utf8' }
    );
    assert.deepEqual(JSON.parse(hookOut.trim()), {});
  } finally {
    if (daemon) await daemon.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('watchDevToolsActivePort fires immediately on file creation, port update, and newer mtimeMs while ignoring missing dirs', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-port-watch-'));
  const appData = path.join(tempDir, 'Roaming');
  const localAppData = path.join(tempDir, 'Local');
  const agDir = path.join(appData, 'Antigravity');
  fs.mkdirSync(agDir, { recursive: true });
  // Intentionally leave localAppData/Antigravity missing to confirm graceful skip

  const events = [];
  const watcher = watchDevToolsActivePort(
    (info) => events.push({ ...info, seenAt: performance.now() }),
    { env: { APPDATA: appData, LOCALAPPDATA: localAppData } }
  );

  const waitForCount = async (expected, timeoutMs = 1500) => {
    const deadline = Date.now() + timeoutMs;
    while (events.length < expected && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
  };

  try {
    assert.equal(watcher.watchedDirs.length, 1);

    // Unrelated file write in %APPDATA%\Antigravity must NOT trigger callback
    fs.writeFileSync(path.join(agDir, 'Preferences'), '{}');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(events.length, 0);

    // 1. Creation of DevToolsActivePort fires immediately
    const portFile = path.join(agDir, 'DevToolsActivePort');
    const tCreate = performance.now();
    fs.writeFileSync(portFile, '44111\n/devtools/browser/aaa\n');
    await waitForCount(1);
    assert.equal(events.length >= 1, true);
    assert.equal(events[0].port, 44111);
    assert.equal(events[0].filePath.toLowerCase(), portFile.toLowerCase());
    assert.equal(typeof events[0].mtimeMs, 'number');
    assert.equal(events[0].seenAt - tCreate < 400, true, `Expected instant fs.watch event, got ${(events[0].seenAt - tCreate).toFixed(1)}ms`);

    // 2. Port change fires immediately
    const prevCount = events.length;
    fs.writeFileSync(portFile, '44222\n/devtools/browser/bbb\n');
    await waitForCount(prevCount + 1);
    assert.equal(events[events.length - 1].port, 44222);

    // 3. Newer mtimeMs with SAME port fires immediately
    const countBeforeMtime = events.length;
    const futureDate = new Date(Date.now() + 5000);
    fs.writeFileSync(portFile, '44222\n/devtools/browser/ccc\n');
    fs.utimesSync(portFile, futureDate, futureDate);
    await waitForCount(countBeforeMtime + 1);
    assert.equal(events.length >= countBeforeMtime + 1, true);
    assert.equal(events[events.length - 1].port, 44222);

    // 4. close() stops all further events cleanly
    watcher.close();
    const countAfterClose = events.length;
    fs.writeFileSync(portFile, '44333\n/devtools/browser/ddd\n');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(events.length, countAfterClose);
  } finally {
    watcher.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AtelierServer RAM hot cache serves active media with 200/206/304, invalidates on switch or file edit, and evicts on close', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-hotcache-'));
  const dataDir = path.join(tempDir, 'data');
  let server = null;

  try {
    const store = new ConfigStore({ dataDir });
    store.load();
    const vault = new WallpaperVault(store.paths.wallpapersDir);
    vault.load();

    const wp1 = vault.installFromUpload({
      filename: 'loop-one.mp4',
      buffer: Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
      title: 'Loop One',
    });
    const wp2 = vault.installFromUpload({
      filename: 'loop-two.mp4',
      buffer: Buffer.from('SECOND_WALLPAPER_PAYLOAD_DATA'),
      title: 'Loop Two',
    });

    store.update({ wallpaper: { activeId: wp1.id, enabled: true } });

    server = new AtelierServer({
      store,
      vault,
      defaultSteamRoots: [],
      maxHotMediaBytes: 1024,
    });
    const { url: baseUrl } = await server.listen(0);
    // Allow setImmediate pre-warm to populate RAM cache
    await new Promise((r) => setImmediate(r));
    assert.equal(server.activeMediaCache?.vaultId, wp1.id);
    assert.equal(server.activeMediaCacheLoads, 1);

    // 1. Bare /api/media/:id hits RAM cache (zero disk reload)
    const res1 = await fetch(`${baseUrl}/api/media/${encodeURIComponent(wp1.id)}`);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-atelier-cache'), 'ram');
    assert.equal(await res1.text(), '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    assert.equal(server.activeMediaCacheHits >= 1, true);
    assert.equal(server.activeMediaCacheLoads, 1);

    // 2. Range 206 & ETag 304 served straight from RAM cache
    const resRange = await fetch(`${baseUrl}/api/media/${encodeURIComponent(wp1.id)}/${wp1.mediaRel}`, {
      headers: { Range: 'bytes=10-15' },
    });
    assert.equal(resRange.status, 206);
    assert.equal(resRange.headers.get('x-atelier-cache'), 'ram');
    assert.equal(resRange.headers.get('content-range'), 'bytes 10-15/36');
    assert.equal(await resRange.text(), 'ABCDEF');

    const etag = resRange.headers.get('etag');
    const res304 = await fetch(`${baseUrl}/api/media/${encodeURIComponent(wp1.id)}`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(res304.status, 304);
    assert.equal(res304.headers.get('x-atelier-cache'), 'ram');

    // 3. File modification on disk auto-invalidates & reloads RAM cache
    const wp1File = vault.resolveMediaFile(wp1.id, '').filePath;
    fs.writeFileSync(wp1File, Buffer.from('UPDATED_MEDIA_BYTES_123456'));
    const bumped = new Date(Date.now() + 4000);
    fs.utimesSync(wp1File, bumped, bumped);

    const resUpdated = await fetch(`${baseUrl}/api/media/${encodeURIComponent(wp1.id)}`);
    assert.equal(resUpdated.status, 200);
    assert.equal(resUpdated.headers.get('x-atelier-cache'), 'ram');
    assert.equal(await resUpdated.text(), 'UPDATED_MEDIA_BYTES_123456');
    assert.equal(server.activeMediaCacheLoads, 2);

    // 4. Switching active wallpaper invalidates wp1 and warms wp2
    const applyRes = await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(wp2.id)}/apply`, {
      method: 'POST',
    });
    assert.equal(applyRes.status, 200);
    assert.equal(server.activeMediaCache?.vaultId, wp2.id);

    // Non-active wp1 streams from disk without polluting active cache
    const nonActiveRes = await fetch(`${baseUrl}/api/media/${encodeURIComponent(wp1.id)}`);
    assert.equal(nonActiveRes.status, 200);
    assert.equal(nonActiveRes.headers.get('x-atelier-cache'), null);
    assert.equal(server.activeMediaCache?.vaultId, wp2.id);

    // 5. Files exceeding maxHotMediaBytes bypass RAM cache cleanly
    const wpLarge = vault.installFromUpload({
      filename: 'too-big.mp4',
      buffer: Buffer.alloc(2048, 0x41),
      title: 'Too Big',
    });
    await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(wpLarge.id)}/apply`, { method: 'POST' });
    assert.equal(server.activeMediaCache, null);
    const largeRes = await fetch(`${baseUrl}/api/media/${encodeURIComponent(wpLarge.id)}`);
    assert.equal(largeRes.status, 200);
    assert.equal(largeRes.headers.get('x-atelier-cache'), null);

    // Switch back to wp2 so cache is populated, then verify close() evicts it cleanly
    await fetch(`${baseUrl}/api/wallpapers/${encodeURIComponent(wp2.id)}/apply`, { method: 'POST' });
    assert.notEqual(server.activeMediaCache, null);
    await server.close();
    assert.equal(server.activeMediaCache, null);
    server = null;
  } finally {
    if (server) await server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('repairAutostartShortcutsIfNeeded detects and repairs shortcuts overwritten by Antigravity updates without losing backups', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows shortcut repair test runs on win32');
    return;
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-repair-sc-'));
  try {
    const repoDir = path.join(tempDir, 'repo');
    const dataDir = path.join(tempDir, 'data');
    const startupDir = path.join(tempDir, 'startup');
    const shortcutDir = path.join(tempDir, 'shortcuts');
    const fakeAppDir = path.join(tempDir, 'app');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(startupDir, { recursive: true });
    fs.mkdirSync(shortcutDir, { recursive: true });
    fs.mkdirSync(fakeAppDir, { recursive: true });

    const fakeExe = path.join(fakeAppDir, 'Antigravity.exe');
    fs.writeFileSync(fakeExe, 'MZ');
    const lnkPath = path.join(shortcutDir, 'Antigravity.lnk');
    createTempShortcut(lnkPath, { targetPath: fakeExe, arguments: '--existing-flag', workingDirectory: fakeAppDir });

    const commonOpts = {
      repoRoot: repoDir,
      dataDir,
      startupDir,
      startupMethod: 'startup-folder',
      shortcutDirs: [shortcutDir],
      targetExeName: 'Antigravity.exe',
    };

    // Before enabling (no backup file): no-op cleanly
    const beforeEnable = await repairAutostartShortcutsIfNeeded(commonOpts);
    assert.equal(beforeEnable.repaired, false);
    assert.equal(beforeEnable.reason, 'no-backup');

    // Enable auto-start: patches shortcut and writes original backup
    const enabled = await enableAutostart(commonOpts);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.patchedShortcuts, 1);

    // Already patched: no-op
    const cleanCheck = await repairAutostartShortcutsIfNeeded(commonOpts);
    assert.equal(cleanCheck.checked, true);
    assert.equal(cleanCheck.repaired, false);
    assert.equal(cleanCheck.reason, 'already-patched');

    // Simulate Antigravity Desktop self-update overwriting Antigravity.lnk (stripping CDP & dual-launcher)
    createTempShortcut(lnkPath, { targetPath: fakeExe, arguments: '', workingDirectory: fakeAppDir });
    const drifted = await getAutostartStatus(commonOpts);
    assert.equal(drifted.patchedShortcuts, 0);

    // Repair re-patches the overwritten shortcut while preserving the original '--existing-flag' backup!
    const repaired = await repairAutostartShortcutsIfNeeded(commonOpts);
    assert.equal(repaired.ok, true);
    assert.equal(repaired.repaired, true);
    assert.equal(repaired.beforePatched, 0);
    assert.equal(repaired.afterPatched, 1);

    const patchedLnk = readTempShortcut(lnkPath);
    assert.equal(hasRemoteDebuggingFlag(patchedLnk.arguments), true);
    assert.equal(patchedLnk.arguments.includes('--existing-flag'), true);

    // Disable cleanly restores original shortcut
    const disabled = await disableAutostart(commonOpts);
    assert.equal(disabled.enabled, false);
    const restoredLnk = readTempShortcut(lnkPath);
    assert.equal(restoredLnk.arguments, '--existing-flag');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
