import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AutoUpdater,
  MAX_ARCHIVE_BYTES,
  MAX_BACKUPS_KEPT,
  REPO_SLUG,
  UPDATE_CHANNELS,
  USER_AGENT,
  buildUnixRestartScript,
  buildWindowsRestartScript,
  compareSemver,
  parseDirtyTrackedFiles,
  parseSemver,
  readLocalVersionSync,
} from '../src/updater/auto-updater.mjs';

function makeTempDir(prefix = 'ag-updater-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors on Windows
  }
}

function createJsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    },
    async arrayBuffer() {
      const buf = Buffer.from(JSON.stringify(data), 'utf8');
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  };
}

function createBufferResponse(buffer, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async arrayBuffer() {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
    async json() {
      throw new Error('Binary response');
    },
  };
}

function gitSync(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function createTempGitRepo(dir, { version = '1.0.0', extraFiles = {} } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  gitSync(dir, ['init', '-b', 'main']);
  gitSync(dir, ['config', 'user.email', 'test@example.com']);
  gitSync(dir, ['config', 'user.name', 'Test Author']);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'antigravity-enhanced', version }, null, 2) + '\n',
    'utf8'
  );
  fs.writeFileSync(path.join(dir, '.gitignore'), '.atelier-data/\nnode_modules/\n', 'utf8');
  for (const [rel, content] of Object.entries(extraFiles)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  gitSync(dir, ['add', '.']);
  gitSync(dir, ['commit', '-m', `Initial v${version}`]);
  return gitSync(dir, ['rev-parse', 'HEAD']);
}

function createMockFetch({
  release = null,
  releaseStatus = 200,
  commit = null,
  commitStatus = 200,
  pkg = null,
  pkgStatus = 200,
  zipBuffer = null,
  zipStatus = 200,
  onCall = null,
} = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (onCall) onCall(url, init);
    if (url.includes('/releases/latest')) {
      if (releaseStatus === 404 || release === null) {
        return createJsonResponse({ message: 'Not Found' }, 404);
      }
      return createJsonResponse(release, releaseStatus);
    }
    if (url.includes('/commits/')) {
      if (commit === null) return createJsonResponse({ message: 'Not Found' }, 404);
      return createJsonResponse(commit, commitStatus);
    }
    if (url.includes('raw.githubusercontent.com') && url.endsWith('/package.json')) {
      if (pkg === null) return createJsonResponse({ message: 'Not Found' }, 404);
      return createJsonResponse(pkg, pkgStatus);
    }
    if (url.endsWith('.zip')) {
      if (!zipBuffer) return createBufferResponse(Buffer.alloc(0), 404);
      return createBufferResponse(zipBuffer, zipStatus);
    }
    return createJsonResponse({ message: `Unexpected URL: ${url}` }, 404);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('REPO_SLUG constant and compareSemver helper cover v-prefixes, prereleases, and edge cases', () => {
  assert.equal(REPO_SLUG, 'HaydernCenterpoint/Antigravity-Enhanced');

  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('v1.2.3', '1.2.3'), 0);
  assert.equal(compareSemver('V1.2.3', 'v1.2.3'), 0);
  assert.equal(compareSemver('1.2.4', '1.2.3'), 1);
  assert.equal(compareSemver('1.2.3', '1.2.4'), -1);
  assert.equal(compareSemver('1.10.0', '1.2.9'), 1);
  assert.equal(compareSemver('v2.0.0', '1.99.99'), 1);
  assert.equal(compareSemver('1.2', '1.2.0'), 0);
  assert.equal(compareSemver('1.2.3', '1.2.3-beta.1'), 1);
  assert.equal(compareSemver('1.2.3-beta.1', '1.2.3'), -1);
  assert.equal(compareSemver('1.2.3-beta.2', '1.2.3-beta.1'), 1);
  assert.equal(compareSemver('1.2.3-beta.10', '1.2.3-beta.2'), 1);
  assert.equal(compareSemver('1.2.3+build.99', '1.2.3'), 0);
  assert.equal(compareSemver(null, null), 0);
  assert.equal(compareSemver('1.0.0', null), 1);
  assert.equal(compareSemver(null, '1.0.0'), -1);
  assert.equal(AutoUpdater.compareSemver('v1.3.0', '1.2.0'), 1);
  assert.deepEqual(parseSemver('v1.4.2-rc.1')?.normalized, '1.4.2-rc.1');
});

test('getStatus returns clean defensive snapshot and setAutoUpdate emits status on change', () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'antigravity-enhanced', version: '1.0.0' }),
      'utf8'
    );
    const dataDir = path.join(dir, '.atelier-data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'installed-commit.txt'), 'abcdef1234567890abcdef1234567890abcdef12\n');

    const updater = new AutoUpdater({ repoRoot: dir, dataDir, autoUpdate: true });
    assert.equal(updater.compareSemver('v1.1.0', '1.0.0'), 1);

    const snap = updater.getStatus();
    const expectedKeys = [
      'currentVersion',
      'currentSha',
      'latestVersion',
      'latestSha',
      'latestTag',
      'releaseUrl',
      'releaseNotes',
      'publishedAt',
      'updateAvailable',
      'restartRequired',
      'state',
      'progress',
      'error',
      'lastCheckedAt',
      'autoUpdate',
      'installMode',
      'stage',
      'downloadedBytes',
      'totalBytes',
      'channel',
      'canRollback',
      'rollbackInfo',
      'skippedVersion',
      'isSkipped',
      'justUpdated',
      'rateLimitResetAt',
      'dirtyFiles',
    ];
    assert.deepEqual(Object.keys(snap).sort(), expectedKeys.sort());
    assert.equal(snap.currentVersion, '1.0.0');
    assert.equal(snap.currentSha, 'abcdef1234567890abcdef1234567890abcdef12');
    assert.equal(snap.installMode, 'zip');
    assert.equal(snap.state, 'idle');
    assert.equal(snap.autoUpdate, true);

    // Mutating returned snapshot must not affect internal state
    snap.state = 'error';
    assert.equal(updater.getStatus().state, 'idle');

    const events = [];
    updater.on('status', (st) => events.push(st));
    updater.setAutoUpdate(false);
    assert.equal(updater.getStatus().autoUpdate, false);
    assert.equal(events.length, 1);
    assert.equal(events[0].autoUpdate, false);

    // No duplicate emit when value is unchanged
    updater.setAutoUpdate(false);
    assert.equal(events.length, 1);

    updater.setAutoUpdate(true);
    assert.equal(events.length, 2);
    assert.equal(events[1].autoUpdate, true);
    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('checkForUpdates detects semver-ahead updates, sends User-Agent, and enforces 15-min TTL cache', async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    const dataDir = path.join(dir, '.atelier-data');
    fs.mkdirSync(dataDir, { recursive: true });

    let fakeNow = 1_700_000_000_000;
    const fetchImpl = createMockFetch({
      release: {
        tag_name: 'v1.2.0',
        html_url: `https://github.com/${REPO_SLUG}/releases/tag/v1.2.0`,
        body: 'Added auto-updater and performance upgrades.',
        published_at: '2026-11-28T10:00:00Z',
      },
      commit: {
        sha: '1111111111111111111111111111111111111111',
        html_url: `https://github.com/${REPO_SLUG}/commit/1111111`,
        commit: { message: 'release v1.2.0', committer: { date: '2026-11-28T10:00:00Z' } },
      },
      pkg: { name: 'antigravity-enhanced', version: '1.2.0' },
    });

    const updater = new AutoUpdater({
      repoRoot: dir,
      dataDir,
      autoUpdate: false,
      fetchImpl,
      nowImpl: () => fakeNow,
    });

    const statusEvents = [];
    updater.on('status', (s) => statusEvents.push(s.state));

    const first = await updater.checkForUpdates();
    assert.equal(first.updateAvailable, true);
    assert.equal(first.state, 'available');
    assert.equal(first.currentVersion, '1.0.0');
    assert.equal(first.latestVersion, '1.2.0');
    assert.equal(first.latestTag, 'v1.2.0');
    assert.equal(first.latestSha, '1111111111111111111111111111111111111111');
    assert.equal(first.releaseUrl, `https://github.com/${REPO_SLUG}/releases/tag/v1.2.0`);
    assert.match(first.releaseNotes, /auto-updater/i);
    assert.equal(first.publishedAt, '2026-11-28T10:00:00Z');
    assert.deepEqual(statusEvents, ['checking', 'available']);

    assert.equal(fetchImpl.calls.length, 3);
    for (const call of fetchImpl.calls) {
      assert.equal(call.init.headers['User-Agent'], USER_AGENT);
      assert.ok(call.init.signal, 'AbortSignal timeout must be attached');
    }

    // Non-forced check within 15 min TTL returns cached snapshot with zero network calls
    fakeNow += 5 * 60 * 1000;
    const cached = await updater.checkForUpdates({ force: false });
    assert.equal(cached.latestVersion, '1.2.0');
    assert.equal(fetchImpl.calls.length, 3);

    // Forced check bypasses TTL immediately
    await updater.checkForUpdates({ force: true });
    assert.equal(fetchImpl.calls.length, 6);

    // Advancing past 15 min TTL allows non-forced check again
    fakeNow += 16 * 60 * 1000;
    await updater.checkForUpdates({ force: false });
    assert.equal(fetchImpl.calls.length, 9);

    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('checkForUpdates detects commit-SHA-ahead updates when semver is unchanged and release returns 404', async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    const dataDir = path.join(dir, '.atelier-data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'installed-commit.txt'),
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n'
    );

    const fetchImpl = createMockFetch({
      release: null,
      releaseStatus: 404,
      commit: {
        sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        html_url: `https://github.com/${REPO_SLUG}/commit/bbbbbbb`,
        commit: { message: 'fix: blur smoothness', committer: { date: '2026-11-28T11:00:00Z' } },
      },
      pkg: { name: 'antigravity-enhanced', version: '1.0.0' },
    });

    const updater = new AutoUpdater({
      repoRoot: dir,
      dataDir,
      autoUpdate: false,
      fetchImpl,
    });

    const st = await updater.checkForUpdates({ force: true });
    assert.equal(st.updateAvailable, true);
    assert.equal(st.state, 'available');
    assert.equal(st.latestTag, null);
    assert.equal(st.latestSha, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    assert.equal(st.releaseNotes, 'fix: blur smoothness');
    assert.equal(st.error, null);
    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('CRITICAL no-false-positive rule: local git repo ahead of remote main suppresses updateAvailable via merge-base --is-ancestor', async () => {
  const dir = makeTempDir();
  try {
    const baseSha = createTempGitRepo(dir, { version: '1.0.0', extraFiles: { 'src/a.txt': 'v1\n' } });

    // Local author commits unpushed work on top of baseSha
    fs.writeFileSync(path.join(dir, 'src/a.txt'), 'v1 + local unpushed work\n', 'utf8');
    gitSync(dir, ['add', 'src/a.txt']);
    gitSync(dir, ['commit', '-m', 'local wip commit']);
    const localHeadSha = gitSync(dir, ['rev-parse', 'HEAD']);
    assert.notEqual(localHeadSha, baseSha);

    // GitHub remote main is still at baseSha (an ancestor of local HEAD)
    const fetchAhead = createMockFetch({
      release: null,
      releaseStatus: 404,
      commit: {
        sha: baseSha,
        html_url: `https://github.com/${REPO_SLUG}/commit/${baseSha.slice(0, 7)}`,
        commit: { message: 'Initial v1.0.0' },
      },
      pkg: { version: '1.0.0' },
    });

    const updater = new AutoUpdater({
      repoRoot: dir,
      autoUpdate: false,
      fetchImpl: fetchAhead,
    });

    const statusLocalAhead = await updater.checkForUpdates({ force: true });
    assert.equal(statusLocalAhead.installMode, 'git');
    assert.equal(statusLocalAhead.currentSha, localHeadSha);
    assert.equal(statusLocalAhead.latestSha, baseSha);
    assert.equal(statusLocalAhead.updateAvailable, false, 'Must NOT report false positive when remote SHA is ancestor of HEAD');
    assert.equal(statusLocalAhead.state, 'up-to-date');

    // Now simulate a genuinely NEW remote commit SHA not present in local git history
    const unknownRemoteSha = '9999999999999999999999999999999999999999';
    const updaterBehind = new AutoUpdater({
      repoRoot: dir,
      autoUpdate: false,
      fetchImpl: createMockFetch({
        release: null,
        releaseStatus: 404,
        commit: {
          sha: unknownRemoteSha,
          commit: { message: 'upstream hotfix' },
        },
        pkg: { version: '1.0.0' },
      }),
    });

    const statusBehind = await updaterBehind.checkForUpdates({ force: true });
    assert.equal(statusBehind.updateAvailable, true, 'Must report update when remote SHA is NOT ancestor of HEAD');
    assert.equal(statusBehind.state, 'available');

    updater.stop();
    updaterBehind.stop();
  } finally {
    rmSafe(dir);
  }
});

test('dirty git protection blocks applyUpdate & background auto-apply without clobbering uncommitted edits', async () => {
  const dir = makeTempDir();
  try {
    // Parse helper ignores untracked files and catches tracked modifications
    assert.deepEqual(
      parseDirtyTrackedFiles('?? scratch.txt\n!! ignored.log\n M src/index.mjs\nA  src/new.mjs\n'),
      ['src/index.mjs', 'src/new.mjs']
    );

    createTempGitRepo(dir, { version: '1.0.0', extraFiles: { 'src/app.mjs': 'export const v = 1;\n' } });

    // Create an uncommitted tracked modification
    fs.writeFileSync(path.join(dir, 'src/app.mjs'), 'export const v = "my-local-wip";\n', 'utf8');

    const fetchImpl = createMockFetch({
      release: { tag_name: 'v1.5.0', body: 'New release' },
      commit: { sha: '8888888888888888888888888888888888888888', commit: { message: 'v1.5.0' } },
      pkg: { version: '1.5.0' },
    });

    // 1. Background autoUpdate=true must skip auto-apply silently when tree is dirty
    const bgUpdater = new AutoUpdater({
      repoRoot: dir,
      autoUpdate: true,
      fetchImpl,
    });
    const st = await bgUpdater.checkForUpdates({ force: true });
    assert.equal(st.updateAvailable, true);
    assert.equal(st.state, 'available');

    // Wait a tick for scheduled background auto-apply to inspect dirty worktree and skip safely
    await new Promise((r) => setTimeout(r, 40));
    if (bgUpdater._backgroundApplyPromise) {
      await bgUpdater._backgroundApplyPromise;
    }
    assert.equal(bgUpdater.getStatus().state, 'available');
    assert.equal(bgUpdater.getStatus().restartRequired, false);
    assert.equal(
      fs.readFileSync(path.join(dir, 'src/app.mjs'), 'utf8'),
      'export const v = "my-local-wip";\n'
    );

    // 2. Explicit applyUpdate() must return a clear DIRTY_WORKTREE error and preserve local edits
    const res = await bgUpdater.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'DIRTY_WORKTREE');
    assert.match(res.error, /uncommitted tracked changes/i);
    assert.deepEqual(res.dirtyFiles, ['src/app.mjs']);
    assert.equal(
      fs.readFileSync(path.join(dir, 'src/app.mjs'), 'utf8'),
      'export const v = "my-local-wip";\n'
    );
    bgUpdater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('git applyUpdate fast-forwards cleanly from origin/main and preserves .atelier-data untouched', async () => {
  const root = makeTempDir();
  try {
    const bareRemote = path.join(root, 'remote.git');
    const authorRepo = path.join(root, 'author');
    const userRepo = path.join(root, 'user-install');

    fs.mkdirSync(bareRemote, { recursive: true });
    gitSync(bareRemote, ['init', '--bare', '-b', 'main']);

    createTempGitRepo(authorRepo, { version: '1.0.0', extraFiles: { 'src/feature.mjs': 'export const x = 1;\n' } });
    gitSync(authorRepo, ['remote', 'add', 'origin', bareRemote]);
    gitSync(authorRepo, ['push', '-u', 'origin', 'main']);

    // Clone to user install and populate .atelier-data + untracked file
    gitSync(root, ['clone', bareRemote, userRepo]);
    const userDataDir = path.join(userRepo, '.atelier-data');
    fs.mkdirSync(path.join(userDataDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(userDataDir, 'config.json'), '{"theme":"sakura-user"}\n', 'utf8');
    fs.writeFileSync(path.join(userDataDir, 'wallpapers', 'keep.jpg'), 'USER_WALLPAPER_BYTES');
    fs.writeFileSync(path.join(userRepo, 'untracked-note.txt'), 'untracked should not block git pull\n');

    // Push v1.3.0 to bare remote from author repo
    fs.writeFileSync(
      path.join(authorRepo, 'package.json'),
      JSON.stringify({ name: 'antigravity-enhanced', version: '1.3.0' }, null, 2) + '\n',
      'utf8'
    );
    fs.writeFileSync(path.join(authorRepo, 'src/feature.mjs'), 'export const x = 2;\n', 'utf8');
    gitSync(authorRepo, ['add', '.']);
    gitSync(authorRepo, ['commit', '-m', 'Release v1.3.0']);
    gitSync(authorRepo, ['push', 'origin', 'main']);
    const remoteSha = gitSync(authorRepo, ['rev-parse', 'HEAD']);

    const updater = new AutoUpdater({
      repoRoot: userRepo,
      dataDir: userDataDir,
      autoUpdate: false,
      fetchImpl: createMockFetch({
        release: { tag_name: 'v1.3.0', body: 'New features' },
        commit: { sha: remoteSha, commit: { message: 'Release v1.3.0' } },
        pkg: { version: '1.3.0' },
      }),
    });

    const check = await updater.checkForUpdates({ force: true });
    assert.equal(check.updateAvailable, true);

    const applied = await updater.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(applied.ok, true);
    assert.equal(applied.updatedVersion, '1.3.0');
    assert.equal(applied.updatedSha, remoteSha);
    assert.equal(applied.restarting, false);
    assert.equal(applied.status.restartRequired, true);
    assert.equal(applied.status.updateAvailable, false);
    assert.equal(
      fs.readFileSync(path.join(userRepo, 'src/feature.mjs'), 'utf8').replace(/\r\n/g, '\n'),
      'export const x = 2;\n'
    );

    // User's .atelier-data is 100% preserved
    assert.equal(fs.readFileSync(path.join(userDataDir, 'config.json'), 'utf8'), '{"theme":"sakura-user"}\n');
    assert.equal(fs.readFileSync(path.join(userDataDir, 'wallpapers', 'keep.jpg'), 'utf8'), 'USER_WALLPAPER_BYTES');
    updater.stop();
  } finally {
    rmSafe(root);
  }
});

test('ZIP install extraction updates repo files, skips .atelier-data/.git/node_modules, writes installed-commit.txt, and cleans temp dir', async () => {
  const root = makeTempDir();
  try {
    const zipSourceOuter = path.join(root, 'zip-stage');
    const zipSourceInner = path.join(zipSourceOuter, 'Antigravity-Enhanced-main');
    const zipArchivePath = path.join(root, 'release-main.zip');
    const installDir = path.join(root, 'installed-app');
    const dataDir = path.join(installDir, '.atelier-data');

    // Build realistic GitHub archive layout (including hostile .atelier-data, .git, node_modules that MUST be skipped!)
    fs.mkdirSync(path.join(zipSourceInner, 'src'), { recursive: true });
    fs.mkdirSync(path.join(zipSourceInner, '.atelier-data'), { recursive: true });
    fs.mkdirSync(path.join(zipSourceInner, '.git'), { recursive: true });
    fs.mkdirSync(path.join(zipSourceInner, 'node_modules', 'bad'), { recursive: true });
    fs.writeFileSync(
      path.join(zipSourceInner, 'package.json'),
      JSON.stringify({ name: 'antigravity-enhanced', version: '2.1.0' }, null, 2) + '\n',
      'utf8'
    );
    fs.writeFileSync(path.join(zipSourceInner, 'src', 'hello.mjs'), 'export const greeting = "v2.1.0";\n', 'utf8');
    fs.writeFileSync(path.join(zipSourceInner, '.atelier-data', 'config.json'), '{"OVERWRITTEN":true}\n', 'utf8');
    fs.writeFileSync(path.join(zipSourceInner, '.git', 'HEAD'), 'ref: refs/heads/bad\n', 'utf8');
    fs.writeFileSync(path.join(zipSourceInner, 'node_modules', 'bad', 'index.js'), 'bad\n', 'utf8');

    // Create a REAL zip archive using PowerShell Compress-Archive on Windows (or zip on Unix)
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          'Compress-Archive -LiteralPath $env:SRC_DIR -DestinationPath $env:DST_ZIP -Force',
        ],
        {
          windowsHide: true,
          env: { ...process.env, SRC_DIR: zipSourceInner, DST_ZIP: zipArchivePath },
        }
      );
    } else {
      execFileSync('zip', ['-rq', zipArchivePath, 'Antigravity-Enhanced-main'], { cwd: zipSourceOuter });
    }
    const zipBytes = fs.readFileSync(zipArchivePath);

    // Prepare existing ZIP installation with user's .atelier-data
    fs.mkdirSync(path.join(installDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(installDir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    fs.writeFileSync(path.join(installDir, 'src', 'hello.mjs'), 'export const greeting = "v1.0.0";\n', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'config.json'), '{"theme":"midnight-user-preserved"}\n', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'wallpapers', 'my-bg.png'), 'MY_PNG_DATA');
    fs.writeFileSync(
      path.join(dataDir, 'installed-commit.txt'),
      '0000000000000000000000000000000000000001\n',
      'utf8'
    );

    const nextSha = 'fedcba9876543210fedcba9876543210fedcba98';
    const fetchImpl = createMockFetch({
      release: { tag_name: 'v2.1.0', body: 'ZIP release notes' },
      commit: { sha: nextSha, commit: { message: 'v2.1.0' } },
      pkg: { version: '2.1.0' },
      zipBuffer: zipBytes,
    });

    const spawned = [];
    const spawnImpl = (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      return { pid: 42424, unref() {} };
    };

    const updater = new AutoUpdater({
      repoRoot: installDir,
      dataDir,
      autoUpdate: true,
      fetchImpl,
      spawnImpl,
    });

    // Background auto-update triggers automatically after checkForUpdates
    const checked = await updater.checkForUpdates({ force: true });
    assert.equal(checked.installMode, 'zip');
    assert.equal(checked.updateAvailable, true);

    // Wait for background auto-apply to finish
    await new Promise((r) => setTimeout(r, 30));
    if (updater._backgroundApplyPromise) {
      await updater._backgroundApplyPromise;
    }

    const postAuto = updater.getStatus();
    assert.equal(postAuto.currentVersion, '2.1.0');
    assert.equal(postAuto.currentSha, nextSha);
    assert.equal(postAuto.updateAvailable, false);
    assert.equal(postAuto.restartRequired, true);
    assert.equal(postAuto.state, 'up-to-date');
    assert.equal(spawned.length, 0, 'Background auto-apply must NOT kill Antigravity or daemon');

    // Updated source files copied cleanly
    assert.equal(
      fs.readFileSync(path.join(installDir, 'src', 'hello.mjs'), 'utf8'),
      'export const greeting = "v2.1.0";\n'
    );

    // .atelier-data 100% preserved, .git & node_modules skipped, installed-commit.txt updated, .tmp-update cleaned
    assert.equal(
      fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'),
      '{"theme":"midnight-user-preserved"}\n'
    );
    assert.equal(fs.readFileSync(path.join(dataDir, 'wallpapers', 'my-bg.png'), 'utf8'), 'MY_PNG_DATA');
    assert.equal(fs.existsSync(path.join(installDir, '.git')), false);
    assert.equal(fs.existsSync(path.join(installDir, 'node_modules')), false);
    assert.equal(fs.readFileSync(path.join(dataDir, 'installed-commit.txt'), 'utf8').trim(), nextSha);
    assert.equal(fs.existsSync(path.join(dataDir, '.tmp-update')), false);

    // Now user clicks 1-click Restart to Update -> skips redundant ZIP download and spawns detached restart script
    const zipCallsBeforeRestart = fetchImpl.calls.filter((c) => c.url.endsWith('.zip')).length;
    const restartRes = await updater.applyUpdate({ restartAntigravity: true, restartDaemon: true });
    assert.equal(restartRes.ok, true);
    assert.equal(restartRes.alreadyApplied, true);
    assert.equal(restartRes.restarting, true);
    assert.equal(restartRes.status.state, 'restarting');
    assert.equal(
      fetchImpl.calls.filter((c) => c.url.endsWith('.zip')).length,
      zipCallsBeforeRestart,
      'Restart after background auto-apply should not re-download ZIP'
    );
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].opts.detached, true);

    // Verify generated restart script and clean up the temp script file
    const scriptPath =
      process.platform === 'win32'
        ? spawned[0].args[spawned[0].args.indexOf('-File') + 1]
        : spawned[0].args[0];
    assert.ok(scriptPath && fs.existsSync(scriptPath), 'Detached restart script file should exist');
    const scriptText = fs.readFileSync(scriptPath, 'utf8');
    if (process.platform === 'win32') {
      assert.match(scriptText, /Start-Sleep -Milliseconds 700/);
      assert.match(scriptText, /CloseMainWindow/);
      assert.match(scriptText, /launch-antigravity-with-atelier\.vbs/);
      assert.match(scriptText, /start-atelier-silent\.vbs/);
    } else {
      assert.match(scriptText, /launch-antigravity-with-atelier\.sh/);
    }
    rmSafe(scriptPath);
    updater.stop();
  } finally {
    rmSafe(root);
  }
});

test('dryRun validates plan without mutating files or spawning processes', async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    let spawnCount = 0;
    const updater = new AutoUpdater({
      repoRoot: dir,
      autoUpdate: false,
      spawnImpl: () => {
        spawnCount++;
        return { pid: 1, unref() {} };
      },
    });

    const dry = await updater.applyUpdate({ dryRun: true, restartAntigravity: true, restartDaemon: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.installMode, 'zip');
    assert.equal(dry.status.state, 'idle');
    assert.equal(spawnCount, 0);
    assert.ok(dry.preservedEntries.includes('.atelier-data'));
    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('restart script builders safely escape paths with spaces/apostrophes and include graceful close + relaunch', () => {
  const ps = buildWindowsRestartScript({
    repoRoot: "C:\\Users\\O'Connor\\Antigravity UI",
    nodeExe: 'C:\\Program Files\\nodejs\\node.exe',
    oldDaemonPid: 12345,
    restartDaemon: true,
    restartAntigravity: true,
    antigravityExe: "C:\\Users\\O'Connor\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe",
    delayMs: 700,
  });
  assert.match(ps, /Start-Sleep -Milliseconds 700/);
  assert.match(ps, /O''Connor/);
  assert.match(ps, /\$oldDaemonPid = 12345/);
  assert.match(ps, /CloseMainWindow/);
  assert.match(ps, /--remote-debugging-port=0/);
  assert.match(ps, /Remove-Item -LiteralPath \$PSCommandPath/);

  const sh = buildUnixRestartScript({
    repoRoot: "/home/o'connor/Antigravity UI",
    oldDaemonPid: 54321,
    restartDaemon: true,
    restartAntigravity: true,
    delayMs: 700,
  });
  assert.match(sh, /sleep 0\.70/);
  assert.match(sh, /OLD_PID=54321/);
  assert.match(sh, /--remote-debugging-port=0/);
  assert.match(sh, /rm -f "\$0"/);
});

test('startPeriodicChecks runs initial + recurring unref timers and stop() cleans them up completely', async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    let checkCount = 0;
    const fetchImpl = createMockFetch({
      release: null,
      releaseStatus: 404,
      commit: { sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', commit: { message: 'same' } },
      pkg: { version: '1.0.0' },
      onCall(url) {
        if (url.includes('/commits/')) checkCount++;
      },
    });

    const updater = new AutoUpdater({
      repoRoot: dir,
      autoUpdate: false,
      initialCheckDelayMs: 25,
      checkIntervalMs: 45,
      cacheTtlMs: 0, // Allow each periodic tick to hit mocked fetch in this fast timer test
      fetchImpl,
    });

    updater.startPeriodicChecks();
    // Double call is idempotent
    updater.startPeriodicChecks();
    assert.ok(updater._initialTimer);
    assert.ok(updater._intervalTimer);

    await new Promise((r) => setTimeout(r, 110));
    updater.stop();

    assert.equal(updater._initialTimer, null);
    assert.equal(updater._intervalTimer, null);
    assert.ok(checkCount >= 2, `Expected initial + interval check, got ${checkCount}`);

    const countAtStop = checkCount;
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(checkCount, countAtStop, 'No checks may fire after stop()');
  } finally {
    rmSafe(dir);
  }
});

test('network failure transitions cleanly to error state and recovers on next check; buildBinaryImpl failure is non-fatal', async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    let failNetwork = true;
    const fetchImpl = async (url, init) => {
      if (failNetwork) throw new Error('ECONNREFUSED network offline');
      return createMockFetch({
        release: { tag_name: 'v1.0.0' },
        commit: { sha: 'cccccccccccccccccccccccccccccccccccccccc', commit: { message: 'ok' } },
        pkg: { version: '1.0.0' },
      })(url, init);
    };

    let buildAttempts = 0;
    const updater = new AutoUpdater({
      repoRoot: dir,
      autoUpdate: false,
      platform: 'win32',
      fetchImpl,
      buildBinaryImpl: () => {
        buildAttempts++;
        throw new Error('csc.exe unavailable');
      },
    });

    const errStatus = await updater.checkForUpdates({ force: true });
    assert.equal(errStatus.state, 'error');
    assert.match(errStatus.error, /network offline/i);

    // Next non-forced check recovers cleanly when network returns (errors are not locked into 15m cache)
    failNetwork = false;
    const recovered = await updater.checkForUpdates({ force: false });
    assert.equal(recovered.state, 'up-to-date');
    assert.equal(recovered.error, null);

    // Best-effort native binary rebuild errors are non-fatal
    const buildRes = await updater._rebuildNativeBinaryBestEffort();
    assert.equal(buildAttempts, 1);
    assert.equal(buildRes.rebuilt, false);
    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

function buildRealZip(sourceDir, outZipPath) {
  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        'Compress-Archive -LiteralPath $env:SRC_DIR -DestinationPath $env:DST_ZIP -Force',
      ],
      {
        windowsHide: true,
        env: { ...process.env, SRC_DIR: sourceDir, DST_ZIP: outZipPath },
      }
    );
  } else {
    execFileSync('zip', ['-rq', outZipPath, path.basename(sourceDir)], { cwd: path.dirname(sourceDir) });
  }
  return fs.readFileSync(outZipPath);
}

test('readLocalVersionSync reads both package.json and plugin.json and prevents same-SHA infinite update loop', async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ name: 'antigravity-enhanced', version: '1.2.0' }), 'utf8');
    assert.equal(readLocalVersionSync(dir), '1.2.0');

    const dataDir = path.join(dir, '.atelier-data');
    fs.mkdirSync(dataDir, { recursive: true });
    const sameSha = '1234567890abcdef1234567890abcdef12345678';
    fs.writeFileSync(path.join(dataDir, 'installed-commit.txt'), `${sameSha}\n`, 'utf8');

    // Even if remote release tag is ahead (v1.5.0), matching commit SHA suppresses infinite loop
    const updater = new AutoUpdater({
      repoRoot: dir,
      dataDir,
      autoUpdate: false,
      fetchImpl: createMockFetch({
        release: { tag_name: 'v1.5.0', body: 'Mismatch release' },
        commit: { sha: sameSha, commit: { message: 'tip' } },
        pkg: { version: '1.5.0' },
      }),
    });

    const st = await updater.checkForUpdates({ force: true });
    assert.equal(st.currentVersion, '1.2.0');
    assert.equal(st.updateAvailable, false);
    assert.equal(st.state, 'up-to-date');
    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('stable vs latest channel filtering selects tag releases and tag ZIP archives cleanly', async () => {
  const dir = makeTempDir();
  try {
    assert.deepEqual(UPDATE_CHANNELS, ['latest', 'stable']);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.2.0' }), 'utf8');
    const dataDir = path.join(dir, '.atelier-data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'installed-commit.txt'), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n', 'utf8');

    const fetchMock = createMockFetch({
      release: { tag_name: 'v1.2.0', body: 'Stable 1.2.0' },
      commit: { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', commit: { message: 'unreleased commit on main' } },
      pkg: { version: '1.2.0' },
    });

    const updater = new AutoUpdater({
      repoRoot: dir,
      dataDir,
      channel: 'stable',
      autoUpdate: false,
      fetchImpl: fetchMock,
    });

    // Stable ignores unreleased commit SHA diffs on main
    const stableStatus = await updater.checkForUpdates({ force: true });
    assert.equal(stableStatus.channel, 'stable');
    assert.equal(stableStatus.updateAvailable, false);
    assert.equal(stableStatus.state, 'up-to-date');

    // Switching to latest detects the commit-ahead change
    updater.setChannel('latest');
    const latestStatus = await updater.checkForUpdates({ force: true });
    assert.equal(latestStatus.channel, 'latest');
    assert.equal(latestStatus.updateAvailable, true);
    assert.equal(latestStatus.state, 'available');
    updater.stop();
  } finally {
    rmSafe(dir);
  }
});

test('GitHub ETag 304 caching, scoped GITHUB_TOKEN, rate-limit handling, and git ls-remote zero-quota fallback', async () => {
  const root = makeTempDir();
  try {
    const bareRemote = path.join(root, 'remote.git');
    const authorRepo = path.join(root, 'author');
    const userRepo = path.join(root, 'user');
    fs.mkdirSync(bareRemote, { recursive: true });
    gitSync(bareRemote, ['init', '--bare', '-b', 'main']);
    createTempGitRepo(authorRepo, { version: '1.2.0', extraFiles: { 'src/a.txt': 'v1\n' } });
    gitSync(authorRepo, ['remote', 'add', 'origin', bareRemote]);
    gitSync(authorRepo, ['push', '-u', 'origin', 'main']);
    gitSync(root, ['clone', bareRemote, userRepo]);

    // Push a new commit to remote without changing version
    fs.writeFileSync(path.join(authorRepo, 'src/a.txt'), 'v2\n', 'utf8');
    gitSync(authorRepo, ['add', 'src/a.txt']);
    gitSync(authorRepo, ['commit', '-m', 'remote hotfix']);
    gitSync(authorRepo, ['push', 'origin', 'main']);
    const remoteSha = gitSync(authorRepo, ['rev-parse', 'HEAD']);

    // 1. ETag 304 & Scoped GITHUB_TOKEN (only sent to api.github.com, never raw.githubusercontent.com)
    let callIdx = 0;
    const seenAuth = [];
    const seenIfNoneMatch = [];
    const etagFetch = async (url, init = {}) => {
      callIdx++;
      seenAuth.push({ url, auth: init.headers?.Authorization || null });
      seenIfNoneMatch.push({ url, inm: init.headers?.['If-None-Match'] || null });
      if (url.includes('/releases/latest')) {
        if (callIdx > 3 && init.headers?.['If-None-Match'] === '"etag-rel"') {
          return { ok: false, status: 304, headers: new Headers(), async json() { throw new Error('304'); } };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"etag-rel"' }),
          async json() { return { tag_name: 'v1.2.0', body: 'notes' }; },
        };
      }
      if (url.includes('/commits/')) {
        if (callIdx > 3 && init.headers?.['If-None-Match'] === '"etag-com"') {
          return { ok: false, status: 304, headers: new Headers(), async json() { throw new Error('304'); } };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"etag-com"' }),
          async json() { return { sha: remoteSha, commit: { message: 'remote hotfix' } }; },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async json() { return { version: '1.2.0' }; },
      };
    };

    const etagUpdater = new AutoUpdater({
      repoRoot: userRepo,
      autoUpdate: false,
      env: { ...process.env, GITHUB_TOKEN: 'ghp_testtoken123' },
      fetchImpl: etagFetch,
    });
    const first = await etagUpdater.checkForUpdates({ force: true });
    assert.equal(first.updateAvailable, true);
    assert.equal(first.latestSha, remoteSha);

    const rawCall = seenAuth.find((c) => c.url.includes('raw.githubusercontent.com'));
    const apiCall = seenAuth.find((c) => c.url.includes('api.github.com'));
    assert.equal(rawCall.auth, null, 'GITHUB_TOKEN must NOT be leaked to raw.githubusercontent.com');
    assert.equal(apiCall.auth, 'Bearer ghp_testtoken123');

    // Second check sends If-None-Match and reuses 304 cached body seamlessly
    const second = await etagUpdater.checkForUpdates({ force: true });
    assert.equal(second.latestSha, remoteSha);
    assert.ok(seenIfNoneMatch.some((c) => c.inm === '"etag-com"'));

    // 2. When API is rate-limited (429), git install falls back to `git ls-remote` seamlessly
    const rateLimitedGitUpdater = new AutoUpdater({
      repoRoot: userRepo,
      dataDir: path.join(root, 'rl-git-data'),
      autoUpdate: false,
      fetchImpl: async (url) => {
        if (url.includes('api.github.com')) {
          return {
            ok: false,
            status: 429,
            headers: new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }),
            async json() { return { message: 'API rate limit exceeded' }; },
          };
        }
        return createJsonResponse({ version: '1.2.0' }, 200);
      },
    });
    const gitFallbackRes = await rateLimitedGitUpdater.checkForUpdates({ force: true });
    assert.equal(gitFallbackRes.updateAvailable, true);
    assert.equal(gitFallbackRes.latestSha, remoteSha);
    assert.equal(gitFallbackRes.state, 'available');

    // 3. On ZIP install with no git fallback, 429 surfaces rateLimitResetAt cleanly
    const zipDir = path.join(root, 'zip-only');
    fs.mkdirSync(zipDir, { recursive: true });
    fs.writeFileSync(path.join(zipDir, 'package.json'), JSON.stringify({ version: '1.2.0' }), 'utf8');
    const rateLimitedZipUpdater = new AutoUpdater({
      repoRoot: zipDir,
      autoUpdate: false,
      fetchImpl: async (url) => {
        if (url.includes('api.github.com')) {
          return {
            ok: false,
            status: 403,
            headers: new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }),
            async json() { return { message: 'rate limit' }; },
          };
        }
        return createJsonResponse({ version: '1.2.0' }, 200);
      },
    });
    const rlStatus = await rateLimitedZipUpdater.checkForUpdates({ force: true });
    assert.equal(rlStatus.state, 'error');
    assert.ok(rlStatus.rateLimitResetAt);
    assert.match(rlStatus.error, /rate limit/i);

    etagUpdater.stop();
    rateLimitedGitUpdater.stop();
    rateLimitedZipUpdater.stop();
  } finally {
    rmSafe(root);
  }
});

test('ZIP streaming progress, stale file removal, backup pruning, automatic mid-copy rollback, and 1-click manual rollback', async () => {
  const root = makeTempDir();
  try {
    const installDir = path.join(root, 'app');
    const dataDir = path.join(installDir, '.atelier-data');
    fs.mkdirSync(path.join(installDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(installDir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    fs.writeFileSync(path.join(installDir, 'src', 'keep.mjs'), 'export const v = "1.0.0";\n', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'config.json'), '{"theme":"sakura"}\n', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'installed-commit.txt'), '1111111111111111111111111111111111111111\n', 'utf8');

    // Stage v1.1.0 with an extra file src/old-only.mjs (later becomes stale in v1.2.0)
    const stage1 = path.join(root, 'stage1', 'Antigravity-Enhanced-main');
    fs.mkdirSync(path.join(stage1, 'src'), { recursive: true });
    fs.writeFileSync(path.join(stage1, 'package.json'), JSON.stringify({ version: '1.1.0' }), 'utf8');
    fs.writeFileSync(path.join(stage1, 'src', 'keep.mjs'), 'export const v = "1.1.0";\n', 'utf8');
    fs.writeFileSync(path.join(stage1, 'src', 'old-only.mjs'), 'export const oldOnly = true;\n', 'utf8');
    const zip1 = buildRealZip(stage1, path.join(root, 'v110.zip'));

    // Stage v1.2.0 without old-only.mjs and with new src/brand-new.mjs
    const stage2 = path.join(root, 'stage2', 'Antigravity-Enhanced-main');
    fs.mkdirSync(path.join(stage2, 'src'), { recursive: true });
    fs.writeFileSync(path.join(stage2, 'package.json'), JSON.stringify({ version: '1.2.0' }), 'utf8');
    fs.writeFileSync(path.join(stage2, 'src', 'keep.mjs'), 'export const v = "1.2.0";\n', 'utf8');
    fs.writeFileSync(path.join(stage2, 'src', 'brand-new.mjs'), 'export const brandNew = true;\n', 'utf8');
    const zip2 = buildRealZip(stage2, path.join(root, 'v120.zip'));

    // 1. Test streaming download + progress events for v1.1.0
    let activeZip = zip1;
    let activeSha = '2222222222222222222222222222222222222222';
    let activePkg = { version: '1.1.0' };
    const fetchStreamMock = async (url, init) => {
      if (url.endsWith('.zip')) {
        const half = Math.floor(activeZip.length / 2);
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(activeZip.subarray(0, half));
            controller.enqueue(activeZip.subarray(half));
            controller.close();
          },
        });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-length': String(activeZip.length) }),
          body: stream,
        };
      }
      return createMockFetch({
        release: { tag_name: `v${activePkg.version}` },
        commit: { sha: activeSha, commit: { message: activePkg.version } },
        pkg: activePkg,
      })(url, init);
    };

    const updater = new AutoUpdater({
      repoRoot: installDir,
      dataDir,
      autoUpdate: false,
      fetchImpl: fetchStreamMock,
    });

    const stagesSeen = [];
    let sawStreamBytes = false;
    updater.on('status', (s) => {
      if (s.stage) stagesSeen.push(s.stage);
      if (s.downloadedBytes > 0 && s.totalBytes === activeZip.length) sawStreamBytes = true;
    });

    const res1 = await updater.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(res1.ok, true);
    assert.equal(res1.updatedVersion, '1.1.0');
    assert.equal(sawStreamBytes, true);
    assert.ok(stagesSeen.includes('backing-up'));
    assert.ok(stagesSeen.includes('verifying'));
    assert.equal(res1.status.canRollback, true);
    assert.equal(res1.status.justUpdated.toVersion, '1.1.0');
    assert.equal(fs.existsSync(path.join(installDir, 'src', 'old-only.mjs')), true);

    // 2. Test automatic mid-copy rollback if copy fails halfway into v1.2.0
    activeZip = zip2;
    activeSha = '3333333333333333333333333333333333333333';
    activePkg = { version: '1.2.0' };
    let copyCount = 0;
    const failingUpdater = new AutoUpdater({
      repoRoot: installDir,
      dataDir,
      autoUpdate: false,
      fetchImpl: fetchStreamMock,
      copyFileImpl: (src, dst) => {
        copyCount++;
        if (copyCount >= 2) {
          const err = new Error('Simulated mid-copy disk failure');
          err.code = 'EIO';
          throw err;
        }
        fs.copyFileSync(src, dst);
      },
    });
    const failedMidCopy = await failingUpdater.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(failedMidCopy.ok, false);
    assert.match(failedMidCopy.error, /rolled back cleanly/i);
    // Proves original v1.1.0 files are 100% intact after mid-copy failure
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).version, '1.1.0');
    assert.equal(fs.readFileSync(path.join(installDir, 'src', 'keep.mjs'), 'utf8'), 'export const v = "1.1.0";\n');
    assert.equal(fs.existsSync(path.join(installDir, 'src', 'brand-new.mjs')), false);
    failingUpdater.stop();

    // 3. Apply v1.2.0 cleanly -> stale src/old-only.mjs is removed and src/brand-new.mjs added
    const updater2 = new AutoUpdater({
      repoRoot: installDir,
      dataDir,
      autoUpdate: false,
      fetchImpl: fetchStreamMock,
    });
    const res2 = await updater2.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(res2.ok, true);
    assert.equal(res2.updatedVersion, '1.2.0');
    assert.equal(fs.existsSync(path.join(installDir, 'src', 'old-only.mjs')), false, 'Stale managed file must be removed');
    assert.equal(fs.existsSync(path.join(installDir, 'src', 'brand-new.mjs')), true);
    assert.equal(res2.status.justUpdated.fromVersion, '1.1.0');
    assert.equal(res2.status.justUpdated.toVersion, '1.2.0');

    // Backups pruned to <= MAX_BACKUPS_KEPT
    const backupEntries = fs.readdirSync(path.join(dataDir, 'update-backups'));
    assert.equal(backupEntries.length <= MAX_BACKUPS_KEPT, true);

    // Ack persists across restart / fresh AutoUpdater instance
    updater2.acknowledgeUpdate();
    assert.equal(updater2.getStatus().justUpdated, null);
    const updaterReopened = new AutoUpdater({ repoRoot: installDir, dataDir, autoUpdate: false });
    assert.equal(updaterReopened.getStatus().justUpdated, null);
    assert.equal(updaterReopened.getStatus().canRollback, true);
    assert.equal(updaterReopened.getStatus().rollbackInfo.previousVersion, '1.1.0');

    // 4. Manual 1-click Rollback restores v1.1.0 files, deletes brand-new.mjs, restores installed-commit.txt, preserves user data
    const rbRes = await updaterReopened.rollbackUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(rbRes.ok, true);
    assert.equal(rbRes.rolledBackToVersion, '1.1.0');
    assert.equal(rbRes.rolledBackToSha, '2222222222222222222222222222222222222222');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).version, '1.1.0');
    assert.equal(fs.readFileSync(path.join(installDir, 'src', 'keep.mjs'), 'utf8'), 'export const v = "1.1.0";\n');
    assert.equal(fs.existsSync(path.join(installDir, 'src', 'brand-new.mjs')), false);
    assert.equal(fs.existsSync(path.join(installDir, 'src', 'old-only.mjs')), true);
    assert.equal(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'), '{"theme":"sakura"}\n');
    assert.equal(updaterReopened.getStatus().canRollback, false);

    // Oversized archive Content-Length rejected before buffering
    const hugeUpdater = new AutoUpdater({
      repoRoot: installDir,
      dataDir,
      autoUpdate: false,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': String(MAX_ARCHIVE_BYTES + 1024) }),
      }),
    });
    const hugeRes = await hugeUpdater.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(hugeRes.ok, false);
    assert.match(hugeRes.error, /maximum size limit/i);

    updater.stop();
    updater2.stop();
    updaterReopened.stop();
    hugeUpdater.stop();
  } finally {
    rmSafe(root);
  }
});

test('git manual rollback resets cleanly to previousSha and skipUpdate blocks background auto-apply until superseded', async () => {
  const root = makeTempDir();
  try {
    const bareRemote = path.join(root, 'remote.git');
    const authorRepo = path.join(root, 'author');
    const userRepo = path.join(root, 'user');
    fs.mkdirSync(bareRemote, { recursive: true });
    gitSync(bareRemote, ['init', '--bare', '-b', 'main']);

    const initialSha = (() => {
      const sha = createTempGitRepo(authorRepo, { version: '1.0.0', extraFiles: { 'src/f.txt': 'v1\n' } });
      gitSync(authorRepo, ['remote', 'add', 'origin', bareRemote]);
      gitSync(authorRepo, ['push', '-u', 'origin', 'main']);
      return sha;
    })();
    gitSync(root, ['clone', bareRemote, userRepo]);

    // Push v1.1.0
    fs.writeFileSync(path.join(authorRepo, 'package.json'), JSON.stringify({ version: '1.1.0' }), 'utf8');
    fs.writeFileSync(path.join(authorRepo, 'src/f.txt'), 'v2\n', 'utf8');
    gitSync(authorRepo, ['add', '.']);
    gitSync(authorRepo, ['commit', '-m', 'v1.1.0']);
    gitSync(authorRepo, ['push', 'origin', 'main']);
    const v110Sha = gitSync(authorRepo, ['rev-parse', 'HEAD']);

    const userDataDir = path.join(userRepo, '.atelier-data');
    let remoteMeta = { tag: 'v1.1.0', sha: v110Sha, ver: '1.1.0' };
    const updater = new AutoUpdater({
      repoRoot: userRepo,
      dataDir: userDataDir,
      autoUpdate: true,
      fetchImpl: (url, init) =>
        createMockFetch({
          release: { tag_name: remoteMeta.tag },
          commit: { sha: remoteMeta.sha, commit: { message: remoteMeta.tag } },
          pkg: { version: remoteMeta.ver },
        })(url, init),
    });

    // Skip v1.1.0 -> checkForUpdates sets isSkipped=true and must NOT trigger background auto-apply
    updater.skipUpdate('v1.1.0');
    const skippedCheck = await updater.checkForUpdates({ force: true });
    assert.equal(skippedCheck.updateAvailable, true);
    assert.equal(skippedCheck.isSkipped, true);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(JSON.parse(fs.readFileSync(path.join(userRepo, 'package.json'), 'utf8')).version, '1.0.0');

    // Clear skip -> explicit applyUpdate works and populates rollback record
    updater.clearSkippedUpdate();
    const applied = await updater.applyUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(applied.ok, true);
    assert.equal(applied.updatedSha, v110Sha);
    assert.equal(applied.status.canRollback, true);
    assert.equal(applied.status.rollbackInfo.previousSha, initialSha);

    // Git rollback resets cleanly back to initialSha
    const rb = await updater.rollbackUpdate({ restartAntigravity: false, restartDaemon: false });
    assert.equal(rb.ok, true);
    assert.equal(rb.mode, 'git');
    assert.equal(rb.rolledBackToSha, initialSha);
    assert.equal(gitSync(userRepo, ['rev-parse', 'HEAD']), initialSha);
    assert.equal(fs.readFileSync(path.join(userRepo, 'src/f.txt'), 'utf8').replace(/\r\n/g, '\n'), 'v1\n');
    updater.stop();
  } finally {
    rmSafe(root);
  }
});

test('upgraded restart scripts include PID exit wait, optional Windows desktop restart, and macOS open -a .app launch', () => {
  const winPs = buildWindowsRestartScript({
    repoRoot: 'C:\\Work\\Antigravity',
    oldDaemonPid: 777,
    restartDaemon: true,
    restartAntigravity: false,
    restartDesktopApp: true,
    dataDir: 'D:\\CustomData',
  });
  assert.match(winPs, /Stop-Process -Id \$oldDaemonPid -Force/);
  assert.match(winPs, /\$waitDeadline/);
  assert.match(winPs, /\$doRestartDesktop = \$true/);
  assert.match(winPs, /Antigravity Enhanced/);
  assert.match(winPs, /D:\\CustomData/);

  const macSh = buildUnixRestartScript({
    repoRoot: '/opt/Antigravity',
    oldDaemonPid: 888,
    restartDaemon: true,
    restartAntigravity: true,
    antigravityExe: '/Applications/Antigravity.app',
  });
  assert.match(macSh, /kill -0 "\$OLD_PID"/);
  assert.match(macSh, /open -a "\$AG_EXE" --args --remote-debugging-port=0/);
});

