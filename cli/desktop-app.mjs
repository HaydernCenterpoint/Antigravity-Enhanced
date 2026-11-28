import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDaemonHealth } from '../src/autostart/windows-autostart.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import {
  buildNativeStudioBinary,
  createDesktopShortcuts,
  getDesktopStatus,
  launchNativeDesktopStudio,
} from '../src/desktop/native-app.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export function parseDesktopCliArgs(argv = process.argv.slice(2)) {
  const args = {
    buildOnly: false,
    status: false,
    shortcut: false,
    noDesktopShortcut: false,
    force: false,
    json: false,
    help: false,
    port: null,
    dataDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--build-only') args.buildOnly = true;
    else if (cur === '--status') args.status = true;
    else if (cur === '--shortcut') args.shortcut = true;
    else if (cur === '--no-desktop-shortcut') args.noDesktopShortcut = true;
    else if (cur === '--force') args.force = true;
    else if (cur === '--json') args.json = true;
    else if (cur === '--help' || cur === '-h') args.help = true;
    else if (cur === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (cur.startsWith('--port=')) args.port = Number(cur.slice(7));
    else if (cur === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (cur.startsWith('--data-dir=')) args.dataDir = cur.slice(11);
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ensures the Atelier Config Studio HTTP daemon is healthy on 127.0.0.1:<port>.
 * If not running, spawns cli/studio.mjs silently in the background and waits up to 5s.
 */
export async function ensureDaemonRunning(options = {}) {
  const port = Number(options.port) || 19420;
  const dataDir = options.dataDir || null;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const spawnImpl = options.spawnImpl || spawn;
  const waitTimeoutMs = options.waitTimeoutMs ?? 5000;

  const initial = await checkDaemonHealth(port, { fetchImpl, timeoutMs: 450 });
  if (initial.healthy) {
    return {
      started: false,
      healthy: true,
      port: initial.port,
      studioUrl: initial.studioUrl || `http://127.0.0.1:${port}`,
    };
  }

  const studioScript = path.join(REPO_ROOT, 'cli', 'studio.mjs');
  const spawnArgs = [studioScript, '--port', String(port)];
  if (dataDir) {
    spawnArgs.push('--data-dir', path.resolve(dataDir));
  }
  const child = spawnImpl(process.execPath, spawnArgs, {
    cwd: REPO_ROOT,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child?.unref?.();

  const deadline = Date.now() + waitTimeoutMs;
  while (Date.now() < deadline) {
    await sleep(140);
    const probe = await checkDaemonHealth(port, { fetchImpl, timeoutMs: 400 });
    if (probe.healthy) {
      return {
        started: true,
        healthy: true,
        port: probe.port,
        studioUrl: probe.studioUrl || `http://127.0.0.1:${port}`,
      };
    }
  }

  return {
    started: true,
    healthy: false,
    port,
    studioUrl: `http://127.0.0.1:${port}`,
  };
}

function printHelp() {
  console.log('Antigravity Enhanced — Cross-Platform Desktop App (Windows, macOS, Linux)');
  console.log('');
  console.log('Usage:');
  console.log('  node cli/desktop-app.mjs [options]');
  console.log('');
  console.log('Options:');
  console.log('  --build-only          Build standalone Desktop App (.exe / .app / Linux launcher) without opening GUI');
  console.log('  --status              Print JSON capability and binary status');
  console.log('  --shortcut            Create/update Application Menu & Desktop shortcuts');
  console.log('  --no-desktop-shortcut With --shortcut, skip Desktop icon and create menu/Applications entry only');
  console.log('  --force               Force rebuild even if cache hash matches');
  console.log('  --json                Emit raw JSON output for --build-only / --shortcut');
  console.log('  --port <n>            Studio daemon port (default: config studioPort or 19420)');
  console.log('  --data-dir <path>     Override persistent .atelier-data directory');
  console.log('  --help                Show this help');
}

export async function runDesktopCli(argv = process.argv.slice(2)) {
  const args = parseDesktopCliArgs(argv);
  if (args.help) {
    printHelp();
    return { ok: true, action: 'help' };
  }

  if (args.status) {
    const status = getDesktopStatus({ dataDir: args.dataDir });
    console.log(JSON.stringify(status, null, 2));
    return { ok: true, action: 'status', status };
  }

  if (args.buildOnly) {
    const build = buildNativeStudioBinary({ dataDir: args.dataDir, force: args.force });
    const status = getDesktopStatus({ dataDir: args.dataDir });
    const exePath = build.distBinaryPath || build.binaryPath;
    const out = {
      ok: true,
      ...build,
      exePath,
      shortcutCommand: 'npm run app -- --shortcut',
      launchCommand: 'npm run app',
      status,
    };
    if (args.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      const kb = (Number(build.sizeBytes || 0) / 1024).toFixed(1);
      console.log('');
      console.log('Antigravity Enhanced — Native Windows Desktop App Built');
      console.log('--------------------------------------------------------');
      console.log(`  Executable : ${exePath}`);
      if (build.distBinaryPath && build.binaryPath && build.distBinaryPath !== build.binaryPath) {
        console.log(`  Cache Bin  : ${build.binaryPath}`);
      }
      console.log(`  Icon (.ico): ${build.iconPath}`);
      console.log(`  Size / Hash: ${kb} KB (${build.hash})${build.cached ? ' [cached]' : ''}`);
      if (build.distLockedInUse || build.lockedInUse) {
        console.log('  Note       : Existing app window is open (close it and rebuild to overwrite the locked .exe).');
      }
      console.log(`  WebView2   : ${status.webView2Available ? status.webView2Version : 'not detected'}`);
      console.log(`  Launch     : Double-click the .exe or run "npm run app"`);
      console.log(`  Shortcut   : npm run app -- --shortcut`);
      console.log('');
    }
    return out;
  }

  if (args.shortcut) {
    let build = null;
    try {
      build = buildNativeStudioBinary({ dataDir: args.dataDir, force: args.force });
    } catch {
      // Shortcut still uses generated .ico and launch-studio-app.vbs even without csc
    }
    const shortcuts = await createDesktopShortcuts({
      dataDir: args.dataDir,
      includeDesktop: !args.noDesktopShortcut,
    });
    const out = { ok: shortcuts.ok, build, ...shortcuts };
    if (args.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log('');
      console.log('Antigravity Enhanced — Windows Shortcuts Created');
      console.log('------------------------------------------------');
      for (const sc of shortcuts.shortcuts || []) {
        console.log(`  Shortcut : ${sc}`);
      }
      if (build?.distBinaryPath || build?.binaryPath) {
        console.log(`  Target   : ${build.distBinaryPath || build.binaryPath}`);
      }
      console.log('');
    }
    return out;
  }

  const store = new ConfigStore({ dataDir: args.dataDir });
  store.load();
  const port = Number(args.port) || Number(store.get()?.ui?.studioPort) || 19420;
  const daemon = await ensureDaemonRunning({ port, dataDir: args.dataDir });
  if (!daemon.healthy) {
    console.warn(`[Antigravity Enhanced] Warning: Studio daemon did not respond on :${port} within 5s; opening anyway.`);
  }

  const launch = await launchNativeDesktopStudio({
    studioUrl: daemon.studioUrl,
    dataDir: args.dataDir,
    force: args.force,
  });

  if (launch.ok === false) {
    console.error(
      `[Antigravity Enhanced] Could not open Desktop App (${launch.code || 'ERROR'}): ${launch.fallbackHint || launch.fallbackReason || 'Unavailable'}`
    );
    return { ok: false, daemon, launch };
  }

  console.log(
    `[Antigravity Enhanced] Desktop App (${launch.mode}) ${launch.focused ? 'focused' : 'launched'}: ${launch.binaryPath || launch.url}`
  );
  return { ok: true, daemon, launch };
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectEntry) {
  runDesktopCli()
    .then((res) => {
      if (res && res.ok === false) process.exit(1);
    })
    .catch((err) => {
      console.error(`[Antigravity Enhanced] Desktop Studio failed: ${err.message}`);
      process.exit(1);
    });
}
