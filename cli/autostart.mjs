import {
  disableAutostart,
  enableAutostart,
  ensureDaemonRunning,
  getAutostartStatus,
  repairAutostartShortcutsIfNeeded,
} from '../src/autostart/windows-autostart.mjs';
import { ConfigStore } from '../src/config/store.mjs';

function parseArgs(argv = process.argv.slice(2)) {
  const flags = {
    command: 'status',
    json: false,
    hookJson: false,
    start: false,
    port: null,
    dataDir: null,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--json') flags.json = true;
    else if (cur === '--hook-json') flags.hookJson = true;
    else if (cur === '--start') flags.start = true;
    else if (cur === '--port' && argv[i + 1]) flags.port = Number(argv[++i]);
    else if (cur.startsWith('--port=')) flags.port = Number(cur.slice(7));
    else if (cur === '--data-dir' && argv[i + 1]) flags.dataDir = argv[++i];
    else if (cur.startsWith('--data-dir=')) flags.dataDir = cur.slice(11);
    else if (!cur.startsWith('-')) positional.push(cur);
  }
  if (positional.length > 0) {
    flags.command = positional[0].toLowerCase();
  }
  return flags;
}

function formatStatusText(status) {
  const osLabel =
    status.platform === 'darwin' ? 'macOS' : status.platform === 'linux' ? 'Linux' : 'Windows';
  const lines = [
    `[Antigravity Atelier] ${osLabel} Auto-Start Status`,
    `  Supported:           ${status.supported ? 'yes' : 'no'}`,
    `  Enabled:             ${status.enabled ? 'YES' : 'NO'}`,
    `  Startup Registered:  ${status.startupRegistered ? 'yes' : 'no'} (${status.startupMethod})`,
    `  Daemon Lock Active:  ${status.daemonLockActive ? 'yes' : 'no'}`,
    `  Plugin Hook Support: ${status.pluginHookSupported ? 'yes (hooks.json SessionStart)' : 'no'}`,
    `  Antigravity Exe:     ${status.antigravityExe || '(not detected)'}`,
    `  Shortcuts Patched:   ${status.patchedShortcuts} / ${status.shortcutCount}`,
  ];
  for (const sc of status.shortcuts || []) {
    lines.push(
      `    - ${sc.name}: cdp=${sc.hasCdpFlag ? 'on' : 'off'}, backedUp=${sc.backedUp ? 'yes' : 'no'} (${sc.path})`
    );
  }
  if (Array.isArray(status.notes) && status.notes.length > 0) {
    lines.push('  Notes:');
    for (const note of status.notes) {
      lines.push(`    * ${note}`);
    }
  }
  return lines.join('\n');
}

function resolveConfiguredPort(flags) {
  if (Number.isInteger(flags.port) && flags.port > 0) return flags.port;
  try {
    const store = new ConfigStore({ dataDir: flags.dataDir });
    const loaded = store.load();
    return loaded.config?.ui?.studioPort || 19420;
  } catch {
    return 19420;
  }
}

async function main() {
  const flags = parseArgs();

  if (flags.command === 'help' || flags.command === '--help' || flags.command === '-h') {
    console.log('Usage: node cli/autostart.mjs <status|install|uninstall|repair|ensure-running> [--json] [--start]');
    return;
  }

  if (flags.command === 'ensure-running') {
    try {
      const port = resolveConfiguredPort(flags);
      const res = await ensureDaemonRunning({
        port,
        dataDir: flags.dataDir,
      });
      if (flags.hookJson) {
        process.stdout.write('{}\n');
      } else if (flags.json) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      } else {
        console.log(
          res.alreadyRunning
            ? `[Antigravity Atelier] Daemon already running at ${res.studioUrl}`
            : `[Antigravity Atelier] Launched background daemon for ${res.studioUrl}`
        );
      }
    } catch (err) {
      if (flags.hookJson) {
        // Never disrupt Antigravity SessionStart hook execution
        process.stdout.write('{}\n');
        return;
      }
      throw err;
    }
    return;
  }

  const opts = {
    dataDir: flags.dataDir,
    port: flags.port,
  };

  let status;
  if (flags.command === 'status') {
    status = await getAutostartStatus(opts);
  } else if (flags.command === 'install' || flags.command === 'enable') {
    status = await enableAutostart(opts);
    if (flags.start) {
      await ensureDaemonRunning({
        port: resolveConfiguredPort(flags),
        dataDir: flags.dataDir,
      });
      status = await getAutostartStatus(opts);
    }
  } else if (flags.command === 'uninstall' || flags.command === 'disable') {
    status = await disableAutostart(opts);
  } else if (flags.command === 'repair') {
    const repairRes = await repairAutostartShortcutsIfNeeded(opts);
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(repairRes, null, 2)}\n`);
    } else if (repairRes.status) {
      console.log(formatStatusText(repairRes.status));
    } else {
      console.log(`[Antigravity Atelier] Shortcut repair skipped (${repairRes.reason || 'not needed'}).`);
    }
    return;
  } else {
    console.error(`[Antigravity Atelier] Unknown command: ${flags.command}`);
    console.error('Usage: node cli/autostart.mjs <status|install|uninstall|repair|ensure-running> [--json]');
    process.exit(1);
  }

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  } else {
    console.log(formatStatusText(status));
  }
}

main().catch((err) => {
  console.error(`[Antigravity Atelier] Auto-start error: ${err.message}`);
  process.exit(1);
});
