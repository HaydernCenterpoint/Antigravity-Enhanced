import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runAgentInstall } from '../cli/install-plugin.mjs';
import {
  buildLinuxSystemdUnit,
  buildLinuxXdgAutostartEntry,
  buildMacLaunchAgentPlist,
  buildPatchedDesktopContent,
  disableAutostart,
  enableAutostart,
  getAutostartStatus,
  getShortcutBackupPath,
  parseDesktopEntry,
  tokenizeDesktopExec,
} from '../src/autostart/windows-autostart.mjs';
import {
  ensureStudioIcnsIcon,
  ensureStudioPngIcon,
  generateStudioIcnsBuffer,
  generateStudioPngBuffer,
  ICNS_SIZES,
  inspectIcnsBuffer,
} from '../src/desktop/icon-gen.mjs';
import {
  buildLinuxStudioDesktopEntry,
  buildMacStudioInfoPlist,
  buildNativeStudioBinary,
  createDesktopShortcuts,
  detectDesktopCapabilities,
  getDesktopPaths,
  launchNativeDesktopStudio,
  MAC_APP_BUNDLE_NAME,
  MAC_EXECUTABLE_NAME,
  NATIVE_HOST_SWIFT_SOURCE,
} from '../src/desktop/native-app.mjs';
import {
  decodeFileUriToPath,
  parseFehBgScript,
  parseGsettingsWallpaperOutput,
  parseHyprpaperConfig,
  parseKdePlasmaAppletsRc,
  parseMacWallpaperIndexJson,
  parseNitrogenConfig,
  parseXfceDesktopXml,
  resolveDesktopWallpaper,
} from '../src/wallpaper/desktop-wallpaper.mjs';
import { discoverSteamRoots, scanWallpaperEngineLibrary } from '../src/wallpaper/discovery.mjs';
import {
  classifyGpuAdapter,
  detectHardwareProfile,
  parseLinuxGpuProbe,
  parseMacSystemProfilerDisplays,
  parseXrandrDisplayOutput,
} from '../src/wallpaper/resource-advisor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const TINY_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]);

function safeRm(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore transient lock
  }
}

test('macOS auto-start creates LaunchAgent plist and Apple-safe wrapper .app, and cleanly rolls back on disable', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-mac-autostart-'));
  try {
    const dataDir = path.join(tempDir, 'data');
    const launchAgentsDir = path.join(tempDir, 'LaunchAgents');
    const systemApps = path.join(tempDir, 'SystemApps');
    const userApps = path.join(tempDir, 'UserApps');
    const fakeAntigravityApp = path.join(systemApps, 'Antigravity.app');
    fs.mkdirSync(path.join(fakeAntigravityApp, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(fakeAntigravityApp, 'Contents', 'Resources', 'Antigravity.icns'), Buffer.from('icns'));

    const plistXml = buildMacLaunchAgentPlist({
      nodePath: '/opt/homebrew/bin/node',
      repoRoot: REPO_ROOT,
      dataDir,
      port: 19420,
    });
    assert.ok(plistXml.includes('com.antigravity.enhanced.daemon'));
    assert.ok(plistXml.includes('<key>RunAtLoad</key>'));
    assert.ok(plistXml.includes('/opt/homebrew/bin/node'));
    assert.ok(plistXml.includes('/opt/homebrew/bin:/usr/local/bin'));

    const launchctlCalls = [];
    const mockExecFile = async (cmd, args) => {
      launchctlCalls.push([cmd, ...args]);
      return { stdout: '', stderr: '' };
    };

    const opts = {
      platform: 'darwin',
      repoRoot: REPO_ROOT,
      dataDir,
      port: 19420,
      launchAgentsDir,
      userApplicationsDir: userApps,
      appSearchDirs: [systemApps],
      execFileImpl: mockExecFile,
    };

    const before = await getAutostartStatus(opts);
    assert.equal(before.ok, true);
    assert.equal(before.supported, true);
    assert.equal(before.platform, 'darwin');
    assert.equal(before.enabled, false);
    assert.equal(before.startupMethod, 'launchd-agent');
    assert.equal(before.antigravityExe, fakeAntigravityApp);

    const enabled = await enableAutostart(opts);
    assert.equal(enabled.ok, true);
    assert.equal(enabled.supported, true);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.startupRegistered, true);
    assert.equal(enabled.patchedShortcuts, 1);
    assert.equal(fs.existsSync(path.join(launchAgentsDir, 'com.antigravity.enhanced.daemon.plist')), true);

    const wrapperApp = path.join(userApps, 'Antigravity (Enhanced).app');
    const wrapperExec = path.join(wrapperApp, 'Contents', 'MacOS', 'AntigravityEnhancedLauncher');
    assert.equal(fs.existsSync(wrapperExec), true);
    assert.ok(fs.readFileSync(wrapperExec, 'utf8').includes('launch-antigravity-with-atelier.sh'));
    assert.equal(fs.existsSync(path.join(wrapperApp, 'Contents', 'Resources', 'Antigravity.icns')), true);
    assert.ok(launchctlCalls.some((c) => c[0] === 'launchctl' && c[1] === 'bootstrap'));

    // Original /Applications/Antigravity.app remains completely untouched
    assert.equal(fs.existsSync(path.join(fakeAntigravityApp, 'Contents', 'Resources', 'Antigravity.icns')), true);

    const disabled = await disableAutostart(opts);
    assert.equal(disabled.ok, true);
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.startupRegistered, false);
    assert.equal(fs.existsSync(path.join(launchAgentsDir, 'com.antigravity.enhanced.daemon.plist')), false);
    assert.equal(fs.existsSync(wrapperApp), false);
    assert.equal(fs.existsSync(getShortcutBackupPath(dataDir)), false);
    assert.ok(launchctlCalls.some((c) => c[0] === 'launchctl' && c[1] === 'bootout'));
  } finally {
    safeRm(tempDir);
  }
});

test('Linux auto-start supports systemd --user, XDG autostart, .desktop wrapping, backup, and exact restore', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-linux-autostart-'));
  try {
    const dataDir = path.join(tempDir, 'data');
    const systemdUserDir = path.join(tempDir, 'systemd-user');
    const xdgAutostartDir = path.join(tempDir, 'xdg-autostart');
    const userAppsDir = path.join(tempDir, 'user-apps');
    const desktopDir = path.join(tempDir, 'Desktop');
    fs.mkdirSync(userAppsDir, { recursive: true });
    fs.mkdirSync(desktopDir, { recursive: true });

    // Unit & XDG builders + desktop parser helpers
    const unit = buildLinuxSystemdUnit({ nodePath: '/usr/bin/node', repoRoot: REPO_ROOT, dataDir, port: 19420 });
    assert.ok(unit.includes('[Unit]') && unit.includes('ExecStart=') && unit.includes('--port 19420'));
    const xdg = buildLinuxXdgAutostartEntry({ repoRoot: REPO_ROOT, dataDir, port: 19420 });
    assert.ok(xdg.includes('[Desktop Entry]') && xdg.includes('X-GNOME-Autostart-enabled=true'));
    assert.deepEqual(tokenizeDesktopExec('"/opt/Antigravity/antigravity" --flag "a b" %F'), [
      '/opt/Antigravity/antigravity',
      '--flag',
      'a b',
      '%F',
    ]);

    const origDesktop = [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Antigravity',
      'Exec=/usr/bin/antigravity --ozone-platform-hint=auto %F',
      'Icon=antigravity',
      '',
    ].join('\n');
    const customCdpDesktop = [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Antigravity Custom',
      'Exec=/usr/bin/antigravity --remote-debugging-port=9222 %U',
      '',
    ].join('\n');

    const userLauncherPath = path.join(userAppsDir, 'antigravity.desktop');
    const customLauncherPath = path.join(desktopDir, 'antigravity-custom.desktop');
    fs.writeFileSync(userLauncherPath, origDesktop, 'utf8');
    fs.writeFileSync(customLauncherPath, customCdpDesktop, 'utf8');

    const parsed = parseDesktopEntry(origDesktop);
    assert.equal(parsed.name, 'Antigravity');
    assert.equal(parsed.exec, '/usr/bin/antigravity --ozone-platform-hint=auto %F');

    const patchedPreview = buildPatchedDesktopContent(origDesktop, '/opt/enhanced/launch-antigravity-with-atelier.sh');
    assert.ok(patchedPreview.content.includes('launch-antigravity-with-atelier.sh'));
    assert.ok(patchedPreview.content.includes('--exe /usr/bin/antigravity'));
    assert.ok(patchedPreview.content.includes('--ozone-platform-hint=auto'));
    assert.ok(patchedPreview.content.includes('--remote-debugging-port=0'));
    assert.ok(patchedPreview.content.includes('%F'));

    const sysCalls = [];
    const mockExecFile = async (cmd, args) => {
      sysCalls.push([cmd, ...args]);
      return { stdout: '', stderr: '' };
    };

    const opts = {
      platform: 'linux',
      repoRoot: REPO_ROOT,
      dataDir,
      port: 19420,
      systemdUserDir,
      xdgAutostartDir,
      userApplicationsDir: userAppsDir,
      shortcutDirs: [userAppsDir, desktopDir],
      systemdAvailable: true,
      execFileImpl: mockExecFile,
    };

    const enabled = await enableAutostart(opts);
    assert.equal(enabled.ok, true);
    assert.equal(enabled.supported, true);
    assert.equal(enabled.platform, 'linux');
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.startupMethod, 'systemd-user');
    assert.equal(enabled.shortcutCount, 2);
    assert.equal(enabled.patchedShortcuts, 2);
    assert.equal(fs.existsSync(path.join(systemdUserDir, 'antigravity-enhanced.service')), true);
    assert.ok(sysCalls.some((c) => c[0] === 'systemctl' && c.includes('enable')));

    // Verify user launcher wrapped, while pre-existing custom 9222 port stayed untouched
    const wrappedContent = fs.readFileSync(userLauncherPath, 'utf8');
    assert.ok(wrappedContent.includes('launch-antigravity-with-atelier.sh'));
    assert.ok(wrappedContent.includes('--remote-debugging-port=0'));
    assert.equal(fs.readFileSync(customLauncherPath, 'utf8'), customCdpDesktop);

    // Disable restores exact original .desktop file and cleans systemd unit + backup
    const disabled = await disableAutostart(opts);
    assert.equal(disabled.ok, true);
    assert.equal(disabled.enabled, false);
    assert.equal(fs.existsSync(path.join(systemdUserDir, 'antigravity-enhanced.service')), false);
    assert.equal(fs.readFileSync(userLauncherPath, 'utf8'), origDesktop);
    assert.equal(fs.existsSync(getShortcutBackupPath(dataDir)), false);

    // Verify XDG Autostart fallback when systemd --user is unavailable
    const xdgEnabled = await enableAutostart({ ...opts, systemdAvailable: false });
    assert.equal(xdgEnabled.enabled, true);
    assert.equal(xdgEnabled.startupMethod, 'xdg-autostart');
    assert.equal(fs.existsSync(path.join(xdgAutostartDir, 'antigravity-enhanced.desktop')), true);
    await disableAutostart({ ...opts, systemdAvailable: false });
    assert.equal(fs.existsSync(path.join(xdgAutostartDir, 'antigravity-enhanced.desktop')), false);
  } finally {
    safeRm(tempDir);
  }
});

test('pure-JS .icns and .png icon generators, macOS .app bundle, Linux launcher, and cross-platform shortcuts work cleanly', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-unix-desktop-'));
  try {
    // 1. Pure-JS PNG & Apple ICNS generation
    const pngBuf = generateStudioPngBuffer(128);
    assert.equal(pngBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(pngBuf.readUInt32BE(16), 128);
    assert.equal(pngBuf.readUInt32BE(20), 128);

    const icnsBuf = generateStudioIcnsBuffer();
    const icnsInfo = inspectIcnsBuffer(icnsBuf);
    assert.equal(icnsInfo.valid, true);
    assert.equal(icnsInfo.count, ICNS_SIZES.length);
    assert.deepEqual(
      icnsInfo.entries.map((e) => e.pngWidth),
      [...ICNS_SIZES]
    );
    for (const entry of icnsInfo.entries) {
      assert.equal(entry.isPng, true);
    }

    const cachedPng = ensureStudioPngIcon(path.join(tempDir, 'icon.png'), { size: 64 });
    assert.equal(cachedPng.created, true);
    assert.equal(ensureStudioPngIcon(path.join(tempDir, 'icon.png'), { size: 64 }).created, false);

    const cachedIcns = ensureStudioIcnsIcon(path.join(tempDir, 'icon.icns'));
    assert.equal(cachedIcns.created, true);
    assert.equal(ensureStudioIcnsIcon(path.join(tempDir, 'icon.icns')).created, false);

    // 2. macOS Swift WKWebView host source invariants & capability detection
    assert.ok(NATIVE_HOST_SWIFT_SOURCE.includes('import WebKit'));
    assert.ok(NATIVE_HOST_SWIFT_SOURCE.includes('AntigravityEnhancedDesktop/1.0'));
    assert.ok(NATIVE_HOST_SWIFT_SOURCE.includes('studio-theme'));
    assert.ok(NATIVE_HOST_SWIFT_SOURCE.includes('ensureBackendRunning'));

    const macNativeCap = detectDesktopCapabilities({
      platform: 'darwin',
      dataDir: path.join(tempDir, 'mac-data'),
      swiftcPath: '/Library/Developer/CommandLineTools/usr/bin/swiftc',
      chromiumPath: '',
    });
    assert.equal(macNativeCap.supported, true);
    assert.equal(macNativeCap.mode, 'native-wkwebview');
    assert.equal(macNativeCap.swiftcAvailable, true);

    const macChromeCap = detectDesktopCapabilities({
      platform: 'darwin',
      dataDir: path.join(tempDir, 'mac-data'),
      swiftcPath: '',
      chromiumPath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    });
    assert.equal(macChromeCap.supported, true);
    assert.equal(macChromeCap.mode, 'chromium-app');

    // 3. Build macOS .app bundle (mocked swiftc + non-swiftc fallback) & create macOS ~/Applications shortcut
    const macDataDir = path.join(tempDir, 'mac-build');
    const macAppsDir = path.join(tempDir, 'MacApplications');
    let swiftInvoked = false;
    const macBuilt = buildNativeStudioBinary({
      platform: 'darwin',
      dataDir: macDataDir,
      publishDist: false,
      swiftcPath: '/usr/bin/swiftc',
      execFileSyncImpl: (_cmd, args) => {
        swiftInvoked = true;
        const outIdx = args.indexOf('-o');
        fs.writeFileSync(args[outIdx + 1], Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]));
      },
    });
    assert.equal(swiftInvoked, true);
    assert.equal(macBuilt.hostType, 'native-wkwebview');
    assert.equal(fs.existsSync(path.join(macBuilt.appBundlePath, 'Contents', 'Info.plist')), true);
    assert.equal(fs.existsSync(path.join(macBuilt.appBundlePath, 'Contents', 'Resources', 'AppIcon.icns')), true);
    assert.equal(fs.existsSync(macBuilt.binaryPath), true);
    assert.ok(buildMacStudioInfoPlist().includes(MAC_EXECUTABLE_NAME));

    const macShortcuts = await createDesktopShortcuts({
      platform: 'darwin',
      dataDir: macDataDir,
      publishDist: false,
      swiftcPath: '',
      applicationsDir: macAppsDir,
    });
    assert.equal(macShortcuts.ok, true);
    assert.equal(macShortcuts.supported, true);
    assert.equal(macShortcuts.shortcuts.length, 1);
    assert.equal(fs.existsSync(path.join(macAppsDir, MAC_APP_BUNDLE_NAME, 'Contents', 'Info.plist')), true);

    // 4. Linux capability detection, launcher build, shortcuts, and Chromium --app= launch
    const linuxDataDir = path.join(tempDir, 'linux-build');
    const linuxCap = detectDesktopCapabilities({
      platform: 'linux',
      dataDir: linuxDataDir,
      chromiumPath: '/usr/bin/google-chrome',
    });
    assert.equal(linuxCap.supported, true);
    assert.equal(linuxCap.mode, 'chromium-app');
    assert.equal(getDesktopPaths({ platform: 'linux', dataDir: linuxDataDir }).iconPath.endsWith('.png'), true);

    const linuxBuilt = buildNativeStudioBinary({
      platform: 'linux',
      dataDir: linuxDataDir,
      publishDist: false,
    });
    assert.equal(linuxBuilt.hostType, 'linux-launcher');
    assert.equal(fs.existsSync(linuxBuilt.binaryPath), true);
    assert.equal(fs.existsSync(linuxBuilt.pngIconPath), true);
    assert.ok(fs.readFileSync(linuxBuilt.binaryPath, 'utf8').includes('cli/desktop-app.mjs'));

    const linuxAppsDir = path.join(tempDir, 'linux-apps');
    const linuxDesktopDir = path.join(tempDir, 'linux-desktop');
    const linuxIconsDir = path.join(tempDir, 'linux-icons');
    fs.mkdirSync(linuxDesktopDir, { recursive: true });
    const linuxShortcuts = await createDesktopShortcuts({
      platform: 'linux',
      dataDir: linuxDataDir,
      publishDist: false,
      applicationsDir: linuxAppsDir,
      desktopDir: linuxDesktopDir,
      iconInstallDir: linuxIconsDir,
    });
    assert.equal(linuxShortcuts.ok, true);
    assert.equal(linuxShortcuts.shortcuts.length, 2);
    assert.equal(fs.existsSync(path.join(linuxIconsDir, 'antigravity-enhanced.png')), true);
    const desktopText = fs.readFileSync(path.join(linuxAppsDir, 'antigravity-enhanced.desktop'), 'utf8');
    assert.ok(desktopText.includes('StartupWMClass=AntigravityEnhancedStudio'));
    assert.ok(buildLinuxStudioDesktopEntry({ execPath: '/opt/ag', iconRef: 'ag', repoRoot: REPO_ROOT }).includes('Name=Antigravity Enhanced'));

    // Mocked launch on Linux Chromium --app= & macOS WKWebView
    const spawned = [];
    const mockSpawn = (cmd, args) => {
      spawned.push({ cmd, args });
      return { pid: 55111, unref() {} };
    };
    const linuxLaunch = await launchNativeDesktopStudio({
      platform: 'linux',
      dataDir: linuxDataDir,
      studioUrl: 'http://127.0.0.1:19420',
      chromiumPath: '/usr/bin/google-chrome',
      spawnImpl: mockSpawn,
    });
    assert.equal(linuxLaunch.ok, true);
    assert.equal(linuxLaunch.mode, 'chromium-app');
    assert.equal(spawned[0].cmd, '/usr/bin/google-chrome');
    assert.ok(spawned[0].args.includes('--app=http://127.0.0.1:19420/?desktop=1'));

    const macLaunch = await launchNativeDesktopStudio({
      platform: 'darwin',
      dataDir: macDataDir,
      studioUrl: 'http://127.0.0.1:19420',
      swiftcPath: '',
      chromiumPath: '',
      spawnImpl: mockSpawn,
    });
    assert.equal(macLaunch.ok, true);
    assert.equal(macLaunch.mode, 'native-wkwebview'); // up-to-date compiled hash cached from earlier build
  } finally {
    safeRm(tempDir);
  }
});

test('macOS and Linux desktop wallpaper resolvers parse Sonoma Index.plist, Finder, GNOME, KDE, XFCE, Hyprpaper, feh, and nitrogen', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-unix-wp-'));
  try {
    const pngFile = path.join(tempDir, 'my wallpaper.png');
    const jpgFile = path.join(tempDir, 'kde-bg.jpg');
    fs.writeFileSync(pngFile, TINY_PNG);
    fs.writeFileSync(jpgFile, TINY_JPEG);

    // 1. URI decoding
    assert.equal(decodeFileUriToPath("'file:///Users/demo/My%20Bg.png'"), '/Users/demo/My Bg.png');
    assert.equal(decodeFileUriToPath('~/Pictures/wall.jpg', { HOME: '/home/demo' }), path.join('/home/demo', 'Pictures/wall.jpg'));

    // 2. macOS Sonoma/Sequoia Index.plist base64 Configuration extraction
    const fileUrl = `file://${pngFile.replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1').replace(/ /g, '%20')}`;
    const b64Cfg = Buffer.from(`bplist00...${fileUrl}\x00end`, 'latin1').toString('base64');
    const macIndex = {
      AllSpacesAndDisplays: {
        Desktop: {
          Content: {
            Choices: [{ Configuration: b64Cfg }],
          },
        },
      },
    };
    const parsedMacPaths = parseMacWallpaperIndexJson(macIndex);
    assert.equal(parsedMacPaths.length, 1);

    const macResolved = resolveDesktopWallpaper({
      platform: 'darwin',
      env: { HOME: tempDir },
      execFileSyncImpl: (cmd) => {
        if (cmd === 'plutil') return JSON.stringify(macIndex);
        throw new Error('unexpected');
      },
      enableWeFallback: false,
    });
    assert.equal(macResolved.available, true);
    assert.equal(macResolved.mimeType, 'image/png');

    // macOS Finder AppleScript fallback
    const macFinder = resolveDesktopWallpaper({
      platform: 'darwin',
      env: { HOME: tempDir },
      execFileSyncImpl: (cmd) => {
        if (cmd === 'plutil') throw new Error('missing');
        if (cmd === 'osascript') return jpgFile;
        throw new Error('unexpected');
      },
      enableWeFallback: false,
    });
    assert.equal(macFinder.available, true);
    assert.equal(macFinder.mimeType, 'image/jpeg');

    // 3. Linux pure parsers
    assert.equal(parseGsettingsWallpaperOutput("'file:///home/u/bg%201.png'\n"), '/home/u/bg 1.png');
    assert.deepEqual(
      parseKdePlasmaAppletsRc('[Containments][2][Wallpaper][org.kde.image][General]\nImage=file:///home/u/kde.jpg\n'),
      ['/home/u/kde.jpg']
    );
    assert.deepEqual(
      parseXfceDesktopXml('<property name="last-image" type="string" value="/home/u/xfce.png"/>'),
      ['/home/u/xfce.png']
    );
    assert.deepEqual(
      parseHyprpaperConfig('preload = /home/u/a.png\nwallpaper = DP-1, /home/u/b.jpg\n'),
      ['/home/u/a.png', '/home/u/b.jpg']
    );
    assert.deepEqual(parseFehBgScript("#!/bin/sh\nfeh --no-fehbg --bg-fill '/home/u/feh.png'\n"), ['/home/u/feh.png']);
    assert.deepEqual(parseNitrogenConfig('[xin_0]\nfile=/home/u/nitro.jpg\n'), ['/home/u/nitro.jpg']);

    // 4. Live Linux resolution via KDE config file (zero subprocess)
    const xdgConfig = path.join(tempDir, '.config');
    fs.mkdirSync(xdgConfig, { recursive: true });
    fs.writeFileSync(
      path.join(xdgConfig, 'plasma-org.kde.plasma.desktop-appletsrc'),
      `[Containments][1][Wallpaper][org.kde.image][General]\nImage=${jpgFile}\n`,
      'utf8'
    );
    const kdeResolved = resolveDesktopWallpaper({
      platform: 'linux',
      env: { HOME: tempDir, XDG_CONFIG_HOME: xdgConfig, XDG_CURRENT_DESKTOP: 'KDE' },
      enableWeFallback: false,
    });
    assert.equal(kdeResolved.available, true);
    assert.equal(kdeResolved.mimeType, 'image/jpeg');

    // 5. Live Linux resolution via GNOME gsettings dark preference
    const gnomeResolved = resolveDesktopWallpaper({
      platform: 'linux',
      env: { HOME: path.join(tempDir, 'empty-home'), XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
      execFileSyncImpl: (cmd, args) => {
        if (cmd === 'gsettings' && args.includes('color-scheme')) return "'prefer-dark'";
        if (cmd === 'gsettings' && args.includes('picture-uri-dark')) return `'${pngFile}'`;
        return "''";
      },
      enableWeFallback: false,
    });
    assert.equal(gnomeResolved.available, true);
    assert.equal(gnomeResolved.mimeType, 'image/png');
  } finally {
    safeRm(tempDir);
  }
});

test('Linux and macOS Steam Workshop 431960 discovery resolves Flatpak/macOS roots and VDF libraries', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-unix-steam-'));
  try {
    // Linux Flatpak Steam + secondary SteamLibrary via libraryfolders.vdf
    const linuxHome = path.join(tempDir, 'linux-home');
    const flatpakSteam = path.join(linuxHome, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam');
    const secondLib = path.join(tempDir, 'mnt-games', 'SteamLibrary');
    const wsItem = path.join(secondLib, 'steamapps', 'workshop', 'content', '431960', '987654321');
    fs.mkdirSync(path.join(flatpakSteam, 'steamapps'), { recursive: true });
    fs.mkdirSync(wsItem, { recursive: true });
    fs.writeFileSync(
      path.join(flatpakSteam, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n  "0" { "path" "${flatpakSteam.replace(/\\/g, '\\\\')}" }\n  "1" { "path" "${secondLib.replace(/\\/g, '\\\\')}" }\n}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(wsItem, 'project.json'),
      JSON.stringify({ title: 'Linux Rain Loop', type: 'video', file: 'rain.mp4' }),
      'utf8'
    );
    fs.writeFileSync(path.join(wsItem, 'rain.mp4'), Buffer.alloc(64));

    const linuxScan = scanWallpaperEngineLibrary({
      platform: 'linux',
      env: { HOME: linuxHome },
      drives: [],
    });
    assert.ok(linuxScan.steamRoots.length >= 2);
    assert.equal(linuxScan.items.length, 1);
    assert.equal(linuxScan.items[0].title, 'Linux Rain Loop');
    assert.equal(linuxScan.items[0].type, 'video');

    // macOS Steam root discovery
    const macHome = path.join(tempDir, 'mac-home');
    const macSteam = path.join(macHome, 'Library', 'Application Support', 'Steam');
    fs.mkdirSync(path.join(macSteam, 'steamapps', 'workshop', 'content', '431960'), { recursive: true });
    const macDisc = discoverSteamRoots({ platform: 'darwin', env: { HOME: macHome }, drives: [] });
    assert.equal(macDisc.steamRoots.length, 1);
    assert.equal(macDisc.workshopDirs.length, 1);
  } finally {
    safeRm(tempDir);
  }
});

test('macOS and Linux GPU probes classify Apple Silicon Unified Memory, NVIDIA, AMD sysfs, and xrandr displays', () => {
  // Apple Silicon M3 Max
  assert.equal(classifyGpuAdapter('Apple M3 Max').isIntegrated, false);
  assert.equal(classifyGpuAdapter('Apple M2').isIntegrated, true);

  const macPayload = {
    SPDisplaysDataType: [
      {
        sppci_model: 'Apple M3 Max',
        spdisplays_ndrvs: [
          {
            _spdisplays_pixels: '3456 x 2234',
            _spdisplays_resolution: '3456 x 2234 @ 120.00Hz',
          },
        ],
      },
    ],
  };
  const macParsed = parseMacSystemProfilerDisplays(macPayload, 64);
  assert.equal(macParsed.gpuName, 'Apple M3 Max');
  assert.equal(macParsed.isIntegrated, false);
  assert.ok(macParsed.vramMb > 40000);
  assert.equal(macParsed.displayWidth, 3456);
  assert.equal(macParsed.displayHeight, 2234);
  assert.equal(macParsed.refreshHz, 120);

  const macProfile = detectHardwareProfile({
    platform: 'darwin',
    totalRamGbOverride: 64,
    probeMacGpu: () => macPayload,
  });
  assert.equal(macProfile.probeSource, 'macos-system-profiler');
  assert.equal(macProfile.tier, 'workstation');
  assert.equal(macProfile.recommendedVideoProfile, 'high-1440p30');

  // Linux NVIDIA + xrandr 144Hz QHD
  const xrandrOut = 'DP-1 connected primary 2560x1440+0+0\n   2560x1440     144.00*+  60.00\n   1920x1080     60.00\n';
  assert.deepEqual(parseXrandrDisplayOutput(xrandrOut), { width: 2560, height: 1440, refreshHz: 144 });

  const linuxGpu = parseLinuxGpuProbe({
    nvidiaSmiText: 'NVIDIA GeForce RTX 4070, 12282\n',
    sysfsCards: [{ name: 'AMD Radeon Graphics', vramBytes: 512 * 1024 * 1024 }],
    lspciText: '00:02.0 "VGA compatible controller" "Intel Corporation" "UHD Graphics 770"\n',
    xrandrText: xrandrOut,
  });
  assert.equal(linuxGpu.gpuName, 'NVIDIA GeForce RTX 4070');
  assert.equal(linuxGpu.vramMb, 12282);
  assert.equal(linuxGpu.displayWidth, 2560);
  assert.equal(linuxGpu.refreshHz, 144);

  const linuxProfile = detectHardwareProfile({
    platform: 'linux',
    totalRamGbOverride: 32,
    probeLinuxGpu: () => ({
      nvidiaSmiText: 'NVIDIA GeForce RTX 4070, 12282\n',
      sysfsCards: [],
      lspciText: '',
      xrandrText: xrandrOut,
    }),
  });
  assert.equal(linuxProfile.probeSource, 'linux-gpu-probe');
  assert.equal(linuxProfile.tier, 'workstation');
});

test('runAgentInstall dry-run succeeds cleanly with zero side effects for both darwin and linux', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-unix-agent-dryrun-'));
  try {
    for (const plat of ['darwin', 'linux']) {
      const dataDir = path.join(tempDir, `${plat}-data`);
      const installDir = path.join(tempDir, `${plat}-plugin`);
      const res = await runAgentInstall({
        agent: true,
        dryRun: true,
        platform: plat,
        dataDir,
        installDir,
        port: 19429,
      });
      assert.equal(res.ok, true);
      assert.equal(res.dryRun, true);
      assert.equal(res.steps.desktopApp.platform, plat);
      assert.equal(res.steps.desktopApp.shortcutsPlanned, true);
      assert.equal(res.steps.autostart.supported, true);
      assert.equal(fs.existsSync(dataDir), false, `${plat} dry-run must not create dataDir`);
      assert.equal(fs.existsSync(installDir), false, `${plat} dry-run must not create installDir`);
    }
  } finally {
    safeRm(tempDir);
  }
});
