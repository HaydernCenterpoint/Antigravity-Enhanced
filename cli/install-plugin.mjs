import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkDaemonHealth,
  enableAutostart,
  ensureDaemonRunning,
  getAutostartStatus,
} from '../src/autostart/windows-autostart.mjs';
import { AtelierInjector } from '../src/cdp/injector.mjs';
import { discoverCdpPort } from '../src/cdp/transport.mjs';
import { resolveDataDir } from '../src/config/paths.mjs';
import { DEFAULT_CONFIG, validateConfig } from '../src/config/schema.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import {
  buildNativeStudioBinary,
  createDesktopShortcuts,
  getDesktopStatus,
  launchNativeDesktopStudio,
} from '../src/desktop/native-app.mjs';
import { compileThemeCss } from '../src/themes/compiler.mjs';
import { listPresets } from '../src/themes/presets.mjs';
import { scanWallpaperEngineLibrary } from '../src/wallpaper/discovery.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');
export const REPO_URL = 'https://github.com/HaydernCenterpoint/Antigravity-Enhanced';

export const INSTALL_ITEMS = Object.freeze([
  'plugin.json',
  'hooks.json',
  'package.json',
  'README.md',
  'CHANGELOG.md',
  'INSTALL_AGENT.md',
  'install.ps1',
  'install.cmd',
  'install.sh',
  'uninstall.ps1',
  'uninstall.cmd',
  'uninstall.sh',
  'start-atelier.cmd',
  'start-atelier-silent.vbs',
  'start-atelier-silent.sh',
  'launch-antigravity-with-atelier.vbs',
  'launch-antigravity-with-atelier.sh',
  'launch-studio-app.vbs',
  'launch-studio-app.sh',
  'assets',
  'themes',
  'sidecars',
  'skills',
  'src',
  'studio',
  'cli',
]);

function readPluginMetadata(repoRoot = REPO_ROOT) {
  const pluginJsonPath = path.join(repoRoot, 'plugin.json');
  try {
    const raw = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
    if (raw && typeof raw === 'object') {
      return {
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'antigravity-enhanced',
        displayName:
          typeof raw.displayName === 'string' && raw.displayName.trim()
            ? raw.displayName.trim()
            : 'Antigravity Enhanced',
        version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '1.2.0',
      };
    }
  } catch {
    // Fallback metadata if plugin.json is missing or unreadable
  }
  return {
    name: 'antigravity-enhanced',
    displayName: 'Antigravity Enhanced',
    version: '1.2.0',
  };
}

function readConfigReadOnly(dataDir) {
  const configPath = path.join(path.resolve(dataDir), 'config.json');
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return validateConfig(parsed);
    }
  } catch {
    // Fall back to defaults without mutating disk
  }
  return validateConfig(DEFAULT_CONFIG);
}

function readSourceCommitSha(repoRoot) {
  try {
    const dotGitPath = path.join(repoRoot, '.git');
    if (fs.existsSync(dotGitPath)) {
      let gitDir = dotGitPath;
      if (fs.lstatSync(dotGitPath).isFile()) {
        const pointer = fs.readFileSync(dotGitPath, 'utf8').trim();
        const m = /^gitdir:\s*(.+)$/i.exec(pointer);
        if (m) gitDir = path.resolve(repoRoot, m[1].trim());
      }
      const headPath = path.join(gitDir, 'HEAD');
      if (fs.existsSync(headPath)) {
        const head = fs.readFileSync(headPath, 'utf8').trim();
        if (/^[0-9a-f]{7,40}$/i.test(head)) return head.toLowerCase();
        const refMatch = /^ref:\s*(.+)$/i.exec(head);
        if (refMatch) {
          const refName = refMatch[1].trim();
          const loose = path.join(gitDir, ...refName.split('/'));
          if (fs.existsSync(loose)) {
            const sha = fs.readFileSync(loose, 'utf8').trim();
            if (/^[0-9a-f]{7,40}$/i.test(sha)) return sha.toLowerCase();
          }
          const packed = path.join(gitDir, 'packed-refs');
          if (fs.existsSync(packed)) {
            for (const line of fs.readFileSync(packed, 'utf8').split(/\r?\n/)) {
              if (!line || line.startsWith('#') || line.startsWith('^')) continue;
              const parts = line.trim().split(/\s+/);
              if (parts.length >= 2 && parts[1] === refName && /^[0-9a-f]{7,40}$/i.test(parts[0])) {
                return parts[0].toLowerCase();
              }
            }
          }
        }
      }
    }
    const commitFile = path.join(repoRoot, '.atelier-data', 'installed-commit.txt');
    if (fs.existsSync(commitFile)) {
      const sha = fs.readFileSync(commitFile, 'utf8').trim();
      if (/^[0-9a-f]{7,40}$/i.test(sha)) return sha.toLowerCase();
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function resolvePluginTargetDir(installDir, pluginName) {
  if (installDir && typeof installDir === 'string' && installDir.trim()) {
    const resolved = path.resolve(installDir.trim());
    const base = path.basename(resolved).toLowerCase();
    if (base === 'plugins') {
      return path.join(resolved, pluginName);
    }
    return resolved;
  }
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', pluginName);
}

/**
 * Installs or updates the self-contained Antigravity Enhanced plugin bundle into targetBase.
 * Never modifies ~/.gemini/config/config.json, app.asar, or host databases.
 */
export function installPlugin(targetBase = path.join(os.homedir(), '.gemini', 'config', 'plugins'), options = {}) {
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const meta = readPluginMetadata(repoRoot);
  const pluginName = options.pluginName || meta.name || 'antigravity-enhanced';
  const targetDir = options.exactTargetDir
    ? path.resolve(targetBase)
    : path.join(path.resolve(targetBase), pluginName);

  const normalizedRepo = path.resolve(repoRoot).toLowerCase();
  const normalizedTarget = path.resolve(targetDir).toLowerCase();
  if (normalizedRepo === normalizedTarget) {
    return targetDir;
  }

  fs.mkdirSync(targetDir, { recursive: true });

  for (const item of INSTALL_ITEMS) {
    const src = path.join(repoRoot, item);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(targetDir, item);
    fs.rmSync(dest, { recursive: true, force: true });
    copyRecursive(src, dest);
  }

  return targetDir;
}

export function parseInstallCliArgs(argv = process.argv.slice(2)) {
  const args = {
    agent: false,
    json: false,
    dryRun: false,
    noLaunch: false,
    launch: false,
    noAutostart: false,
    noShortcuts: false,
    pluginOnly: false,
    force: false,
    help: false,
    dataDir: null,
    installDir: null,
    port: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--agent') args.agent = true;
    else if (cur === '--json') args.json = true;
    else if (cur === '--dry-run') args.dryRun = true;
    else if (cur === '--no-launch') args.noLaunch = true;
    else if (cur === '--launch' || cur === '--open') args.launch = true;
    else if (cur === '--no-autostart') args.noAutostart = true;
    else if (cur === '--no-shortcuts') args.noShortcuts = true;
    else if (cur === '--plugin-only') args.pluginOnly = true;
    else if (cur === '--force') args.force = true;
    else if (cur === '--help' || cur === '-h') args.help = true;
    else if (cur === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (cur.startsWith('--data-dir=')) args.dataDir = cur.slice(11);
    else if (cur === '--install-dir' && argv[i + 1]) args.installDir = argv[++i];
    else if (cur.startsWith('--install-dir=')) args.installDir = cur.slice(14);
    else if (cur === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (cur.startsWith('--port=')) args.port = Number(cur.slice(7));
  }

  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectDetectedWeFolders(scan) {
  const set = new Set();
  const addList = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (typeof item === 'string' && item.trim()) {
        set.add(item.trim());
      } else if (item && typeof item === 'object' && typeof item.path === 'string' && item.path.trim()) {
        set.add(item.path.trim());
      }
    }
  };
  addList(scan?.detectedRoots);
  addList(scan?.weInstallDirs);
  addList(scan?.workshopDirs);
  addList(scan?.steamRoots);
  addList(scan?.extraCustomDirs);
  return [...set];
}

function buildInjectPayload(store, vault) {
  const config = store.get();
  const customCss = store.getCustomCss();
  return {
    config,
    customCss,
    compiledCss: compileThemeCss(config, customCss),
    vault: vault.list(),
    presets: listPresets(),
    studioUrl: `http://127.0.0.1:${config.ui.studioPort}`,
  };
}

/**
 * Runs the full non-interactive, idempotent installation pipeline for AI agents and scripts.
 * In dryRun mode, performs strictly read-only probes with zero filesystem, registry, shortcut, or process side effects.
 */
export async function runAgentInstall(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const dryRun = Boolean(options.dryRun);
  const noLaunch = options.noLaunch !== undefined ? Boolean(options.noLaunch) : !options.launch;
  const noAutostart = Boolean(options.noAutostart);
  const noShortcuts = Boolean(options.noShortcuts);
  const force = Boolean(options.force);
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : resolveDataDir();
  const meta = readPluginMetadata(repoRoot);
  const config = readConfigReadOnly(dataDir);
  const port = Number.isInteger(options.port) && options.port > 0 ? options.port : config.ui.studioPort || 19420;
  const studioUrl = `http://127.0.0.1:${port}`;
  const warnings = [];

  const targetPluginDir = resolvePluginTargetDir(options.installDir, meta.name);
  const existingItems = INSTALL_ITEMS.filter((item) => fs.existsSync(path.join(repoRoot, item)));

  // Step 1: Register / update Antigravity plugin, native themes, skill, and SessionStart hook bundle safely
  let pluginStep;
  const countNativeThemes = (dirPath) => {
    try {
      const themesDir = path.join(dirPath, 'themes');
      if (!fs.existsSync(themesDir)) return 0;
      return fs.readdirSync(themesDir).filter((f) => f.endsWith('.json')).length;
    } catch {
      return 0;
    }
  };
  if (dryRun) {
    const nativeThemesCount = countNativeThemes(repoRoot);
    pluginStep = {
      ok: true,
      dryRun: true,
      action: 'planned',
      pluginName: meta.name,
      displayName: meta.displayName,
      version: meta.version,
      targetDir: targetPluginDir,
      items: existingItems,
      hasThemes: nativeThemesCount > 0,
      nativeThemesCount,
      hasSkill: fs.existsSync(path.join(repoRoot, 'skills', 'atelier', 'SKILL.md')),
      hasHooks: fs.existsSync(path.join(repoRoot, 'hooks.json')),
      hostConfigUntouched: true,
    };
  } else {
    const installedDir = installPlugin(targetPluginDir, {
      repoRoot,
      pluginName: meta.name,
      exactTargetDir: true,
    });
    const commitFile = path.join(dataDir, 'installed-commit.txt');
    if (!fs.existsSync(path.join(installedDir, '.git')) && !fs.existsSync(commitFile)) {
      const sha = readSourceCommitSha(repoRoot);
      if (sha) {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(commitFile, `${sha}\n`, 'utf8');
      }
    }
    const nativeThemesCount = countNativeThemes(installedDir);
    pluginStep = {
      ok: true,
      dryRun: false,
      action: 'installed',
      pluginName: meta.name,
      displayName: meta.displayName,
      version: meta.version,
      targetDir: installedDir,
      items: existingItems,
      hasThemes: nativeThemesCount > 0,
      nativeThemesCount,
      hasSkill: fs.existsSync(path.join(installedDir, 'skills', 'atelier', 'SKILL.md')),
      hasHooks: fs.existsSync(path.join(installedDir, 'hooks.json')),
      hostConfigUntouched: true,
    };
  }

  // Step 2: Build standalone Desktop App & application/desktop shortcuts (Windows, macOS, Linux)
  let desktopStep;
  const targetPlatform = options.platform ?? process.platform;
  const desktopStatusBefore = getDesktopStatus({ dataDir, platform: targetPlatform });
  const desktopPlatform = desktopStatusBefore.platform || targetPlatform;
  const isSupportedDesktopPlatform =
    desktopPlatform === 'win32' || desktopPlatform === 'darwin' || desktopPlatform === 'linux';
  if (dryRun) {
    desktopStep = {
      ok: true,
      dryRun: true,
      action: 'planned',
      platform: desktopPlatform,
      mode: desktopStatusBefore.mode,
      cscAvailable: desktopStatusBefore.cscAvailable,
      webView2Available: desktopStatusBefore.webView2Available,
      webView2Version: desktopStatusBefore.webView2Version || null,
      swiftcAvailable: Boolean(desktopStatusBefore.swiftcAvailable),
      chromiumAvailable: Boolean(desktopStatusBefore.chromiumAvailable),
      distBinaryPath: desktopStatusBefore.distBinaryPath,
      distBinaryExists: desktopStatusBefore.distBinaryExists,
      shortcutsPlanned: !noShortcuts && isSupportedDesktopPlatform,
    };
  } else if (!isSupportedDesktopPlatform) {
    desktopStep = {
      ok: true,
      dryRun: false,
      skipped: true,
      reason: `Desktop packaging is supported on Windows, macOS, and Linux (current: ${desktopPlatform}); browser Studio remains available.`,
      platform: desktopPlatform,
      mode: desktopStatusBefore.mode,
      distBinaryPath: null,
      shortcuts: [],
    };
  } else {
    try {
      const build = buildNativeStudioBinary({ dataDir, force, platform: desktopPlatform, repoRoot });
      let shortcuts = [];
      if (!noShortcuts) {
        try {
          const sc = await createDesktopShortcuts({ dataDir, repoRoot, platform: desktopPlatform });
          shortcuts = sc.shortcuts || [];
        } catch (scErr) {
          warnings.push(`Desktop shortcut creation warning: ${scErr.message}`);
        }
      }
      desktopStep = {
        ok: true,
        dryRun: false,
        action: build.cached ? 'cached' : 'built',
        platform: desktopPlatform,
        built: Boolean(build.built),
        cached: Boolean(build.cached),
        binaryPath: build.binaryPath,
        distBinaryPath: build.distBinaryPath || build.binaryPath,
        iconPath: build.iconPath,
        sizeBytes: build.sizeBytes,
        hash: build.hash,
        shortcuts,
        webView2Available: desktopStatusBefore.webView2Available,
        webView2Version: desktopStatusBefore.webView2Version || null,
        swiftcAvailable: Boolean(desktopStatusBefore.swiftcAvailable),
        chromiumAvailable: Boolean(desktopStatusBefore.chromiumAvailable),
      };
    } catch (err) {
      warnings.push(`Native Desktop App build skipped: ${err.message}`);
      desktopStep = {
        ok: false,
        dryRun: false,
        platform: desktopPlatform,
        action: 'failed',
        error: err.message,
        fallbackMode: desktopStatusBefore.mode,
        distBinaryPath: desktopStatusBefore.distBinaryExists ? desktopStatusBefore.distBinaryPath : null,
        shortcuts: [],
      };
    }
  }

  // Step 3: Wallpaper Engine auto-discovery (always read-only and safe)
  let weStep;
  try {
    const scan = scanWallpaperEngineLibrary({
      autoDiscover: true,
      customPaths: config.wallpaperEngine?.customPaths || [],
    });
    const detectedFolders = collectDetectedWeFolders(scan);
    weStep = {
      ok: true,
      autoDiscover: true,
      detectedFolders,
      steamRoots: scan.steamRoots || [],
      workshopDirs: scan.workshopDirs || [],
      extraCustomDirs: scan.extraCustomDirs || [],
      ...(Array.isArray(scan.detectedRoots) ? { detectedRoots: scan.detectedRoots } : {}),
      ...(scan.sources ? { sources: scan.sources } : {}),
      stats: scan.stats || { total: 0, video: 0, web: 0, scene: 0, image: 0, installed: 0 },
      warnings: scan.warnings || [],
    };
  } catch (err) {
    warnings.push(`Wallpaper Engine discovery warning: ${err.message}`);
    weStep = {
      ok: false,
      autoDiscover: true,
      detectedFolders: [],
      steamRoots: [],
      workshopDirs: [],
      extraCustomDirs: [],
      stats: { total: 0, video: 0, web: 0, scene: 0, image: 0, installed: 0 },
      warnings: [err.message],
    };
  }

  // Step 4: Antigravity Auto-Start (Windows .lnk, macOS LaunchAgent + wrapper .app, Linux systemd/XDG + .desktop)
  let autostartStep;
  if (dryRun || noAutostart) {
    try {
      const status = await getAutostartStatus({ dataDir, port, repoRoot, platform: targetPlatform });
      autostartStep = {
        ok: true,
        dryRun,
        skipped: noAutostart,
        action: noAutostart ? 'skipped' : 'planned',
        ...status,
      };
    } catch (err) {
      autostartStep = {
        ok: false,
        dryRun,
        skipped: noAutostart,
        action: 'probe-failed',
        error: err.message,
      };
    }
  } else {
    try {
      const status = await enableAutostart({ dataDir, port, repoRoot, platform: targetPlatform });
      autostartStep = {
        ok: Boolean(status.ok),
        dryRun: false,
        action: 'enabled',
        ...status,
      };
    } catch (err) {
      warnings.push(`Auto-Start setup warning: ${err.message}`);
      autostartStep = {
        ok: false,
        dryRun: false,
        action: 'failed',
        error: err.message,
      };
    }
  }

  // Step 5: Ensure background Studio daemon is healthy & apply into running Antigravity
  let daemonStep;
  let injectionStep;
  let launchStep = null;

  if (dryRun) {
    const health = await checkDaemonHealth(port, { timeoutMs: 400 });
    const cdpPort = discoverCdpPort();
    daemonStep = {
      ok: true,
      dryRun: true,
      action: health.healthy ? 'already-healthy' : 'planned-start',
      healthy: Boolean(health.healthy),
      port,
      studioUrl: health.studioUrl || studioUrl,
    };
    injectionStep = {
      ok: true,
      dryRun: true,
      action: cdpPort ? 'planned-inject' : 'restart-required-after-enable',
      cdpPort: cdpPort || null,
      injected: false,
      targetCount: 0,
      restartAntigravityRequired: !cdpPort,
    };
  } else {
    let ensureRes = null;
    try {
      ensureRes = await ensureDaemonRunning({
        port,
        dataDir,
        repoRoot,
      });
    } catch (err) {
      warnings.push(`Studio daemon launch warning: ${err.message}`);
    }

    let health = await checkDaemonHealth(port, { timeoutMs: 500 });
    if (!health.healthy) {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        await sleep(200);
        health = await checkDaemonHealth(port, { timeoutMs: 500 });
        if (health.healthy) break;
      }
    }

    daemonStep = {
      ok: Boolean(health.healthy),
      dryRun: false,
      started: Boolean(ensureRes?.started),
      alreadyRunning: Boolean(ensureRes?.alreadyRunning),
      healthy: Boolean(health.healthy),
      port: health.port || port,
      studioUrl: health.studioUrl || studioUrl,
      health: health.data || null,
    };

    const cdpPort = discoverCdpPort();
    if (cdpPort) {
      try {
        const store = new ConfigStore({ dataDir });
        store.load();
        const vault = new WallpaperVault(store.paths.wallpapersDir);
        vault.load();
        const injector = new AtelierInjector({ wallpapersDir: vault.wallpapersDir });
        const status = await injector.injectIntoPort(cdpPort, buildInjectPayload(store, vault));
        await injector.closeAllSessions?.();
        injectionStep = {
          ok: true,
          dryRun: false,
          cdpPort,
          injected: true,
          targetCount: Number(status?.targetCount || 0),
          restartAntigravityRequired: false,
        };
      } catch (err) {
        warnings.push(`Direct CDP injection warning: ${err.message}`);
        injectionStep = {
          ok: false,
          dryRun: false,
          cdpPort,
          injected: false,
          targetCount: 0,
          error: err.message,
          restartAntigravityRequired: true,
        };
      }
    } else {
      const restartHint =
        targetPlatform === 'darwin'
          ? 'No active CDP port detected. Quit Antigravity and launch "Antigravity (Enhanced).app" from ~/Applications to activate Enhanced.'
          : targetPlatform === 'linux'
            ? 'No active CDP port detected. Close and reopen Antigravity once via your Application Menu launcher (or with --remote-debugging-port=0) to activate Enhanced.'
            : 'No active CDP port detected. Close and reopen Antigravity once via its Desktop or Start Menu shortcut to activate Enhanced.';
      injectionStep = {
        ok: true,
        dryRun: false,
        cdpPort: null,
        injected: false,
        targetCount: 0,
        restartAntigravityRequired: true,
        hint: restartHint,
      };
    }

    if (!noLaunch) {
      try {
        launchStep = await launchNativeDesktopStudio({
          studioUrl: daemonStep.studioUrl,
          dataDir,
        });
      } catch (err) {
        launchStep = { ok: false, error: err.message };
      }
    }
  }

  const desktopExe = desktopStep.distBinaryPath || desktopStep.binaryPath || null;
  const overallOk = Boolean(pluginStep.ok && (dryRun || daemonStep.ok || desktopStep.ok));

  return {
    ok: overallOk,
    mode: options.agent ? 'agent' : 'cli',
    dryRun,
    version: meta.version,
    repoUrl: REPO_URL,
    repoRoot,
    dataDir,
    safety: {
      zeroAsar: true,
      hostDbUntouched: true,
      hostConfigUntouched: true,
      shortcutBackupReversible: true,
    },
    steps: {
      plugin: pluginStep,
      desktopApp: desktopStep,
      wallpaperEngine: weStep,
      autostart: autostartStep,
      daemon: daemonStep,
      injection: injectionStep,
      ...(launchStep ? { launch: launchStep } : {}),
    },
    summary: {
      pluginDir: pluginStep.targetDir,
      studioUrl: daemonStep.studioUrl,
      desktopExe,
      wallpaperEngineFolders: weStep.detectedFolders,
      wallpaperEngineItems: Number(weStep.stats?.total || 0),
      autostartEnabled: Boolean(autostartStep.enabled),
      daemonHealthy: Boolean(daemonStep.healthy),
      injectedTargets: Number(injectionStep.targetCount || 0),
      restartAntigravityRequired: Boolean(injectionStep.restartAntigravityRequired),
      presetsCount: listPresets().length,
    },
    warnings,
  };
}

function printHelp() {
  console.log('Antigravity Enhanced — Plugin & AI-Agent Installer');
  console.log('');
  console.log('Usage:');
  console.log('  node cli/install-plugin.mjs [options]');
  console.log('');
  console.log('Options:');
  console.log('  --agent               Run full non-interactive AI-agent installation pipeline');
  console.log('  --json                Emit a single clean JSON result to stdout');
  console.log('  --dry-run             Read-only plan & environment probe (zero disk/registry/process writes)');
  console.log('  --no-launch           Do not open the Desktop App GUI after installation');
  console.log('  --launch              Open the Native Desktop App GUI after installation');
  console.log('  --no-autostart        Skip Antigravity Windows Auto-Start & shortcut wrapping');
  console.log('  --no-shortcuts        Skip Desktop & Start Menu shortcut creation');
  console.log('  --plugin-only         Only copy the plugin bundle into ~/.gemini/config/plugins');
  console.log('  --install-dir <path>  Override target plugin installation directory');
  console.log('  --data-dir <path>     Override persistent .atelier-data directory');
  console.log('  --port <n>            Override Studio daemon HTTP port (default: 19420)');
  console.log('  --force               Force rebuild of dist/Antigravity Enhanced.exe');
  console.log('  --help, -h            Show this help message');
}

function formatHumanSummary(result) {
  const lines = [
    '',
    `[Antigravity Enhanced v${result.version}] ${result.dryRun ? 'Dry-Run Plan' : 'Installation Complete'}`,
    '----------------------------------------------------------------',
    `  Plugin Bundle     : ${result.summary.pluginDir}`,
    `  Desktop App (.exe): ${result.summary.desktopExe || '(browser fallback)'}`,
    `  Config Studio URL : ${result.summary.studioUrl} (${result.summary.daemonHealthy ? 'healthy' : 'starting/stopped'})`,
    `  Auto-Start        : ${result.summary.autostartEnabled ? 'enabled (original .lnk backed up)' : 'not enabled'}`,
    `  Wallpaper Engine  : ${result.summary.wallpaperEngineFolders.length} folder(s), ${result.summary.wallpaperEngineItems} item(s)`,
    `  Live Injection    : ${result.summary.injectedTargets > 0 ? `applied to ${result.summary.injectedTargets} target(s)` : 'restart Antigravity once via shortcut'}`,
    `  Safety            : Zero-ASAR · Host DB untouched · Reversible shortcuts`,
  ];
  if (result.warnings.length > 0) {
    lines.push('  Warnings:');
    for (const w of result.warnings) {
      lines.push(`    - ${w}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export async function runInstallCli(argv = process.argv.slice(2)) {
  const args = parseInstallCliArgs(argv);

  if (args.help) {
    printHelp();
    return { ok: true, action: 'help' };
  }

  // Legacy default mode (no --agent, no --json, no --dry-run) or explicit --plugin-only
  const useAgentPipeline = args.agent || args.json || args.dryRun || (!args.pluginOnly && (args.noLaunch || args.noAutostart || args.dataDir));

  if (!useAgentPipeline) {
    const meta = readPluginMetadata(REPO_ROOT);
    const targetDir = resolvePluginTargetDir(args.installDir, meta.name);
    installPlugin(targetDir, { repoRoot: REPO_ROOT, pluginName: meta.name, exactTargetDir: true });
    console.log(`[Antigravity Enhanced] Installed plugin bundle to: ${targetDir}`);
    console.log('[Antigravity Enhanced] Next steps:');
    console.log('  1. Run "node cli/install-plugin.mjs --agent --json" for full automated setup (Desktop .exe + Auto-Start + Daemon).');
    console.log('  2. Or run "npm run autostart:install" to enable silent instant dual-launcher auto-attach.');
    console.log('  3. Launch the native Windows Desktop Studio anytime with: npm run app');
    return { ok: true, action: 'plugin-only', targetDir };
  }

  const result = await runAgentInstall(args);
  if (args.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    console.log(formatHumanSummary(result));
  }
  return result;
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectEntry) {
  runInstallCli()
    .then((res) => {
      if (res && res.ok === false) process.exit(1);
    })
    .catch((err) => {
      const wantsJson = process.argv.includes('--json');
      if (wantsJson) {
        process.stdout.write(`${JSON.stringify({ ok: false, error: err.message }, null, 2)}\n`);
      } else {
        console.error(`[Antigravity Enhanced] Install failed: ${err.message}`);
      }
      process.exit(1);
    });
}
