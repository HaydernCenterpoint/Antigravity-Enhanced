import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../src/config/paths.mjs';
import { DEFAULT_CONFIG, validateConfig } from '../src/config/schema.mjs';
import { AutoUpdater, UPDATE_CHANNELS } from '../src/updater/auto-updater.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

const VALID_COMMANDS = new Set(['status', 'check', 'apply', 'rollback']);

export function parseUpdateCliArgs(argv = process.argv.slice(2)) {
  const args = {
    command: 'status',
    json: false,
    force: false,
    dryRun: false,
    channel: null,
    restartAntigravity: false,
    noRestart: false,
    dataDir: null,
    repoRoot: null,
    help: false,
  };

  let positionalSet = false;
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--json') args.json = true;
    else if (cur === '--force') args.force = true;
    else if (cur === '--dry-run') args.dryRun = true;
    else if (cur === '--restart-antigravity') args.restartAntigravity = true;
    else if (cur === '--no-restart') args.noRestart = true;
    else if (cur === '--help' || cur === '-h') args.help = true;
    else if (cur === '--channel' && argv[i + 1]) {
      const ch = String(argv[++i]).trim().toLowerCase();
      if (UPDATE_CHANNELS.includes(ch)) args.channel = ch;
    } else if (cur.startsWith('--channel=')) {
      const ch = cur.slice(10).trim().toLowerCase();
      if (UPDATE_CHANNELS.includes(ch)) args.channel = ch;
    } else if (cur === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (cur.startsWith('--data-dir=')) args.dataDir = cur.slice(11);
    else if (cur === '--repo-root' && argv[i + 1]) args.repoRoot = argv[++i];
    else if (cur.startsWith('--repo-root=')) args.repoRoot = cur.slice(12);
    else if (!cur.startsWith('-') && !positionalSet && VALID_COMMANDS.has(cur.toLowerCase())) {
      args.command = cur.toLowerCase();
      positionalSet = true;
    }
  }

  return args;
}

function printHelp() {
  console.log('Antigravity Enhanced — Updater CLI');
  console.log('');
  console.log('Usage:');
  console.log('  node cli/update.mjs <command> [options]');
  console.log('');
  console.log('Commands:');
  console.log('  status                  Show current local update & rollback status (default)');
  console.log('  check                   Check GitHub for available updates');
  console.log('  apply                   Download & apply update (Hot-Reload daemon by default)');
  console.log('  rollback                Roll back to previous backed-up version/commit');
  console.log('');
  console.log('Options:');
  console.log('  --json                  Emit a single JSON response to stdout');
  console.log('  --channel <latest|stable> Select update channel before running');
  console.log('  --force                 Bypass check TTL cache or dirty-worktree guard');
  console.log('  --dry-run               Preview apply plan without mutating files or restarting');
  console.log('  --restart-antigravity   Also close and relaunch Antigravity desktop app');
  console.log('  --no-restart            Apply/rollback files without restarting daemon or Antigravity');
  console.log('  --data-dir <path>       Override .atelier-data directory');
  console.log('  --help, -h              Show this help message');
}

function readConfigDefaults(dataDir) {
  try {
    const cfgPath = path.join(dataDir, 'config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const cfg = validateConfig(parsed);
      return {
        autoUpdate: cfg.ui.autoUpdate,
        channel: cfg.ui.updateChannel,
      };
    }
  } catch {
    // Fallback to defaults cleanly
  }
  return {
    autoUpdate: DEFAULT_CONFIG.ui.autoUpdate,
    channel: DEFAULT_CONFIG.ui.updateChannel,
  };
}

function formatStatusSummary(status, title = 'Update Status') {
  const shortSha = (sha) => (sha ? String(sha).slice(0, 7) : 'none');
  const lines = [
    '',
    `[Antigravity Enhanced] ${title}`,
    '----------------------------------------------------------------',
    `  State           : ${status.state}${status.stage ? ` (${status.stage})` : ''}`,
    `  Install Mode    : ${status.installMode}`,
    `  Channel         : ${status.channel}`,
    `  Current         : v${status.currentVersion || '?'} (${shortSha(status.currentSha)})`,
  ];
  if (status.latestVersion || status.latestSha) {
    lines.push(
      `  Latest          : v${status.latestVersion || '?'} (${shortSha(status.latestSha)})${status.latestTag ? ` [${status.latestTag}]` : ''}`
    );
  }
  lines.push(`  Update Available: ${status.updateAvailable ? (status.isSkipped ? 'yes (skipped)' : 'yes') : 'no'}`);
  lines.push(`  Restart Required: ${status.restartRequired ? 'yes' : 'no'}`);
  if (status.canRollback && status.rollbackInfo) {
    lines.push(
      `  Rollback Ready  : v${status.rollbackInfo.previousVersion || '?'} (${shortSha(status.rollbackInfo.previousSha)})`
    );
  }
  if (status.error) {
    lines.push(`  Error           : ${status.error}`);
  }
  lines.push('');
  return lines.join('\n');
}

export async function runUpdateCli(argv = process.argv.slice(2)) {
  const args = parseUpdateCliArgs(argv);

  if (args.help) {
    printHelp();
    return { ok: true, action: 'help' };
  }

  const repoRoot = args.repoRoot ? path.resolve(args.repoRoot) : REPO_ROOT;
  const dataDir = args.dataDir
    ? path.resolve(args.dataDir)
    : args.repoRoot
      ? path.join(repoRoot, '.atelier-data')
      : resolveDataDir();
  const cfgDefaults = readConfigDefaults(dataDir);

  const updater = new AutoUpdater({
    repoRoot,
    dataDir,
    autoUpdate: cfgDefaults.autoUpdate,
    ...(args.channel ? { channel: args.channel } : { channel: cfgDefaults.channel }),
  });

  if (args.channel) {
    updater.setChannel(args.channel);
  }

  const restartDaemon = !args.noRestart;
  const restartAntigravity = args.noRestart ? false : Boolean(args.restartAntigravity);

  let result;
  if (args.command === 'check') {
    const status = await updater.checkForUpdates({ force: args.force || true });
    result = { ok: status.state !== 'error', command: 'check', status };
  } else if (args.command === 'apply') {
    const applyRes = await updater.applyUpdate({
      restartDaemon,
      restartAntigravity,
      dryRun: args.dryRun,
      force: args.force,
    });
    result = { command: 'apply', ...applyRes };
  } else if (args.command === 'rollback') {
    const rollbackRes = await updater.rollbackUpdate({
      restartDaemon,
      restartAntigravity,
      force: args.force,
    });
    result = { command: 'rollback', ...rollbackRes };
  } else {
    result = { ok: true, command: 'status', status: updater.getStatus() };
  }

  updater.stop();

  if (args.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (args.command === 'apply') {
    console.log(
      formatStatusSummary(
        result.status,
        args.dryRun ? 'Update Dry-Run Plan' : result.ok ? 'Update Applied' : 'Update Failed'
      )
    );
  } else if (args.command === 'rollback') {
    console.log(
      formatStatusSummary(result.status, result.ok ? 'Rollback Complete' : 'Rollback Failed')
    );
  } else {
    console.log(
      formatStatusSummary(result.status, args.command === 'check' ? 'Update Check' : 'Update Status')
    );
  }

  return result;
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectEntry) {
  runUpdateCli()
    .then((res) => {
      if (res && res.ok === false) process.exit(1);
    })
    .catch((err) => {
      const wantsJson = process.argv.includes('--json');
      if (wantsJson) {
        process.stdout.write(`${JSON.stringify({ ok: false, error: err.message }, null, 2)}\n`);
      } else {
        console.error(`[Antigravity Enhanced] Update failed: ${err.message}`);
      }
      process.exit(1);
    });
}
