import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installPlugin, parseInstallCliArgs, REPO_URL } from '../cli/install-plugin.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const EXPECTED_REPO_SLUG = 'HaydernCenterpoint/Antigravity-Enhanced';

// Built dynamically so this test file itself never contains personal identifiers verbatim.
const FORBIDDEN_PATTERNS = [
  new RegExp(Buffer.from('QzpcXFVzZXJzXFxkYXRtaw==', 'base64').toString('utf8'), 'i'),
  new RegExp(Buffer.from('ZGF0bWs=', 'base64').toString('utf8'), 'i'),
  new RegExp(`\\b${Buffer.from('R2lhbmc=', 'base64').toString('utf8')}\\b`, 'i'),
];

const OWNED_FILES = [
  'install.ps1',
  'install.cmd',
  'install.sh',
  'uninstall.ps1',
  'uninstall.cmd',
  'uninstall.sh',
  'start-atelier-silent.sh',
  'launch-antigravity-with-atelier.sh',
  'launch-studio-app.sh',
  'INSTALL_AGENT.md',
  'cli/install-plugin.mjs',
  'skills/atelier/SKILL.md',
  'plugin.json',
  'README.md',
  'CHANGELOG.md',
];

function parsePowerShell51Ast(filePath) {
  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$target = $env:AG_TEST_PS1_PATH
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($target, [ref]$tokens, [ref]$errors)
$params = @()
if ($null -ne $ast.ParamBlock) {
  foreach ($p in $ast.ParamBlock.Parameters) {
    $params += [string]$p.Name.VariablePath.UserPath
  }
}
$errList = @()
foreach ($e in @($errors)) {
  $errList += [PSCustomObject]@{
    line = $e.Extent.StartLineNumber
    col = $e.Extent.StartColumnNumber
    message = [string]$e.Message
  }
}
$badOps = @()
foreach ($t in @($tokens)) {
  if ($t.Text -in @('&&', '||', '??', '??=')) {
    $badOps += [PSCustomObject]@{
      line = $t.Extent.StartLineNumber
      text = [string]$t.Text
    }
  }
}
# Also validate ParseInput (simulates 'irm ... | iex' execution path)
$rawText = [System.IO.File]::ReadAllText($target, [System.Text.Encoding]::UTF8)
$inTokens = $null
$inErrors = $null
$null = [System.Management.Automation.Language.Parser]::ParseInput($rawText, [ref]$inTokens, [ref]$inErrors)
[PSCustomObject]@{
  ok = ($errList.Count -eq 0 -and @($inErrors).Count -eq 0 -and $badOps.Count -eq 0)
  errorCount = $errList.Count
  inputErrorCount = @($inErrors).Count
  errors = $errList
  badOps = $badOps
  params = $params
} | ConvertTo-Json -Depth 5 -Compress
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const stdout = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, AG_TEST_PS1_PATH: filePath },
    }
  );
  return JSON.parse(stdout.trim());
}

test('install.ps1 and uninstall.ps1 parse with 0 PowerShell 5.1 AST errors and expose expected parameters', (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows PowerShell 5.1 AST check runs on win32');
    return;
  }

  const installResult = parsePowerShell51Ast(path.join(REPO_ROOT, 'install.ps1'));
  assert.equal(installResult.errorCount, 0, `install.ps1 AST errors: ${JSON.stringify(installResult.errors)}`);
  assert.equal(installResult.inputErrorCount, 0, 'install.ps1 must parse cleanly via ParseInput (irm | iex)');
  assert.equal(installResult.badOps.length, 0, `install.ps1 uses PS7-only operators: ${JSON.stringify(installResult.badOps)}`);
  assert.equal(installResult.ok, true);
  for (const expectedParam of ['InstallDir', 'LocalDir', 'Branch', 'NoLaunch', 'NoAutoStart', 'Silent']) {
    assert.ok(installResult.params.includes(expectedParam), `install.ps1 missing param -${expectedParam}`);
  }

  const uninstallResult = parsePowerShell51Ast(path.join(REPO_ROOT, 'uninstall.ps1'));
  assert.equal(uninstallResult.errorCount, 0, `uninstall.ps1 AST errors: ${JSON.stringify(uninstallResult.errors)}`);
  assert.equal(uninstallResult.inputErrorCount, 0, 'uninstall.ps1 must parse cleanly via ParseInput');
  assert.equal(uninstallResult.badOps.length, 0, `uninstall.ps1 uses PS7-only operators: ${JSON.stringify(uninstallResult.badOps)}`);
  assert.equal(uninstallResult.ok, true);
  for (const expectedParam of ['InstallDir', 'LocalDir', 'PurgeData', 'Silent']) {
    assert.ok(uninstallResult.params.includes(expectedParam), `uninstall.ps1 missing param -${expectedParam}`);
  }
});

test('all installer artifacts exist, reference the real GitHub repository, and stay hygiene-clean', () => {
  for (const rel of OWNED_FILES) {
    const abs = path.join(REPO_ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing required file: ${rel}`);
    const content = fs.readFileSync(abs, 'utf8');
    assert.ok(content.trim().length > 0, `File is empty: ${rel}`);

    for (const pattern of FORBIDDEN_PATTERNS) {
      assert.equal(pattern.test(content), false, `Personal identifier leaked in ${rel}`);
    }
  }

  // Verify real GitHub repo URL across scripts and docs
  for (const rel of ['install.ps1', 'INSTALL_AGENT.md', 'README.md', 'skills/atelier/SKILL.md']) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(content.includes(EXPECTED_REPO_SLUG), `${rel} must reference ${EXPECTED_REPO_SLUG}`);
  }

  // Verify install.ps1 supports both remote GitHub ZIP archive and local build/autostart steps
  const installPs1 = fs.readFileSync(path.join(REPO_ROOT, 'install.ps1'), 'utf8');
  assert.ok(installPs1.includes('/archive/refs/heads/$Branch.zip'), 'install.ps1 must support zero-git ZIP fallback');
  assert.ok(installPs1.includes('--build-only'), 'install.ps1 must build Native Desktop App via --build-only');
  assert.ok(installPs1.includes('--shortcut'), 'install.ps1 must create Desktop/Start Menu shortcuts');
  assert.ok(installPs1.includes('autostart.mjs'), 'install.ps1 must configure Auto-Start');
  assert.ok(installPs1.includes('/api/health'), 'install.ps1 must verify Studio daemon /api/health');

  // Verify CMD double-click wrappers invoke the corresponding PS1 scripts cleanly
  const installCmd = fs.readFileSync(path.join(REPO_ROOT, 'install.cmd'), 'utf8');
  assert.ok(installCmd.includes('install.ps1') && installCmd.includes('-LocalDir'), 'install.cmd must invoke install.ps1 -LocalDir');

  const uninstallCmd = fs.readFileSync(path.join(REPO_ROOT, 'uninstall.cmd'), 'utf8');
  assert.ok(uninstallCmd.includes('uninstall.ps1') && uninstallCmd.includes('-LocalDir'), 'uninstall.cmd must invoke uninstall.ps1 -LocalDir');

  // Verify README.md documents Windows, macOS/Linux 1-click installers and AI-agent installation commands
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes(`https://raw.githubusercontent.com/${EXPECTED_REPO_SLUG}/main/install.ps1`), 'README.md must include 1-line irm install URL');
  assert.ok(readme.includes(`https://raw.githubusercontent.com/${EXPECTED_REPO_SLUG}/main/install.sh`), 'README.md must include 1-line curl install.sh URL');
  assert.ok(readme.includes('install.cmd'), 'README.md must mention install.cmd');
  assert.ok(readme.includes('uninstall.sh'), 'README.md must mention uninstall.sh');
  assert.ok(readme.includes('INSTALL_AGENT.md'), 'README.md must link to INSTALL_AGENT.md');
  assert.ok(readme.includes('cli/install-plugin.mjs --agent --json'), 'README.md must document agent CLI command');

  // Verify shell scripts use LF-only line endings (no CRLF) and valid bash syntax
  const shFiles = [
    'install.sh',
    'uninstall.sh',
    'start-atelier-silent.sh',
    'launch-antigravity-with-atelier.sh',
    'launch-studio-app.sh',
  ];
  for (const rel of shFiles) {
    const raw = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(raw.startsWith('#!/usr/bin/env bash\n'), `${rel} must start with POSIX bash shebang and LF`);
    assert.equal(raw.includes('\r'), false, `${rel} must use LF-only line endings (no CRLF)`);
  }
  const installSh = fs.readFileSync(path.join(REPO_ROOT, 'install.sh'), 'utf8');
  assert.ok(installSh.includes(EXPECTED_REPO_SLUG), 'install.sh must reference official repo');
  assert.ok(installSh.includes('cli/install-plugin.mjs'), 'install.sh must invoke cli/install-plugin.mjs');
  assert.ok(installSh.includes('/api/health'), 'install.sh must verify Studio /api/health');

  const uninstallSh = fs.readFileSync(path.join(REPO_ROOT, 'uninstall.sh'), 'utf8');
  assert.ok(uninstallSh.includes('cli/autostart.mjs'), 'uninstall.sh must disable Auto-Start');
  assert.ok(uninstallSh.includes('--purge-data'), 'uninstall.sh must support --purge-data');

  // Verify plugin.json validity and CLI hygiene (0 HTML sinks)
  const pluginMeta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  assert.equal(pluginMeta.name, 'antigravity-enhanced');
  assert.equal(pluginMeta.displayName, 'Antigravity Enhanced');
  assert.ok(Array.isArray(pluginMeta.suggestedPrompts) && pluginMeta.suggestedPrompts.length === 3);

  const installCliSrc = fs.readFileSync(path.join(REPO_ROOT, 'cli', 'install-plugin.mjs'), 'utf8');
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(installCliSrc), false, 'HTML sink found in cli/install-plugin.mjs');

  const updateCliSrc = fs.readFileSync(path.join(REPO_ROOT, 'cli', 'update.mjs'), 'utf8');
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(updateCliSrc), false, 'HTML sink found in cli/update.mjs');

  const autoUpdaterSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'updater', 'auto-updater.mjs'), 'utf8');
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(autoUpdaterSrc), false, 'HTML sink found in src/updater/auto-updater.mjs');
});

test('cli/update.mjs --help and status --json run cleanly with zero side effects', () => {
  const helpOut = execFileSync(process.execPath, [path.join(REPO_ROOT, 'cli', 'update.mjs'), '--help'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  assert.match(helpOut, /Updater CLI/i);
  assert.match(helpOut, /--restart-antigravity/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-update-cli-'));
  try {
    const statusOut = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, 'cli', 'update.mjs'), 'status', '--json', '--data-dir', path.join(tmpDir, 'data')],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
      }
    );
    const parsed = JSON.parse(statusOut);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.command, 'status');
    assert.equal(parsed.status.currentVersion, '1.2.0');
    assert.equal(parsed.status.channel, 'latest');
    assert.equal(fs.existsSync(path.join(tmpDir, 'data')), false, 'status must not create dataDir');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseInstallCliArgs parses agent, json, dry-run, and path flags cleanly', () => {
  const parsed = parseInstallCliArgs([
    '--agent',
    '--json',
    '--dry-run',
    '--no-launch',
    '--no-autostart',
    '--data-dir',
    'C:\\Temp\\ag-data',
    '--install-dir=C:\\Temp\\ag-plugin',
    '--port=19421',
  ]);
  assert.equal(parsed.agent, true);
  assert.equal(parsed.json, true);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.noLaunch, true);
  assert.equal(parsed.noAutostart, true);
  assert.equal(parsed.dataDir, 'C:\\Temp\\ag-data');
  assert.equal(parsed.installDir, 'C:\\Temp\\ag-plugin');
  assert.equal(parsed.port, 19421);
});

test('node cli/install-plugin.mjs --agent --json --dry-run returns valid JSON with exit code 0 and zero side effects', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-enhanced-dryrun-'));
  const nonExistentDataDir = path.join(tmpRoot, 'isolated-data');
  const nonExistentPluginDir = path.join(tmpRoot, 'isolated-plugin');

  try {
    const stdout = execFileSync(
      process.execPath,
      [
        path.join(REPO_ROOT, 'cli', 'install-plugin.mjs'),
        '--agent',
        '--json',
        '--dry-run',
        '--no-launch',
        '--data-dir',
        nonExistentDataDir,
        '--install-dir',
        nonExistentPluginDir,
      ],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 20000,
      }
    );

    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.equal(result.mode, 'agent');
    assert.equal(result.dryRun, true);
    assert.equal(result.repoUrl, REPO_URL);
    assert.equal(result.safety.zeroAsar, true);
    assert.equal(result.safety.hostDbUntouched, true);
    assert.equal(result.safety.hostConfigUntouched, true);
    assert.equal(result.safety.shortcutBackupReversible, true);

    assert.equal(result.steps.plugin.dryRun, true);
    assert.equal(result.steps.plugin.targetDir, path.resolve(nonExistentPluginDir));
    assert.equal(result.steps.desktopApp.dryRun, true);
    assert.equal(result.steps.desktopApp.platform, process.platform);
    assert.equal(
      result.steps.desktopApp.shortcutsPlanned,
      process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux'
    );
    assert.equal(result.steps.autostart.dryRun, true);
    assert.equal(result.steps.daemon.dryRun, true);
    assert.equal(result.steps.injection.dryRun, true);
    assert.ok(Array.isArray(result.steps.wallpaperEngine.detectedFolders));
    assert.equal(typeof result.steps.wallpaperEngine.stats.total, 'number');
    assert.equal(result.summary.presetsCount, 16);

    // Strictly verify ZERO filesystem side effects during --dry-run
    assert.equal(fs.existsSync(nonExistentDataDir), false, '--dry-run must not create dataDir');
    assert.equal(fs.existsSync(nonExistentPluginDir), false, '--dry-run must not create installDir');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installPlugin copies a self-contained plugin bundle into an isolated directory cleanly', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-enhanced-plugin-'));
  try {
    const installedDir = installPlugin(tmpBase);
    assert.equal(installedDir, path.join(tmpBase, 'antigravity-enhanced'));
    for (const rel of [
      'plugin.json',
      'hooks.json',
      'INSTALL_AGENT.md',
      'install.ps1',
      'install.sh',
      'uninstall.ps1',
      'uninstall.sh',
      'start-atelier-silent.sh',
      'launch-antigravity-with-atelier.sh',
      'launch-studio-app.sh',
      'cli/install-plugin.mjs',
      'skills/atelier/SKILL.md',
      'themes/sakura.json',
      'themes/tokyo-night.json',
    ]) {
      assert.ok(fs.existsSync(path.join(installedDir, rel)), `Installed bundle missing ${rel}`);
    }
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
