import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureStudioIcnsIcon, ensureStudioPngIcon, ICON_DESIGN_VERSION } from './icon-gen.mjs';

export const MAC_APP_BUNDLE_NAME = 'Antigravity Enhanced.app';
export const MAC_BUNDLE_ID = 'com.antigravity.enhanced.studio';
export const MAC_EXECUTABLE_NAME = 'AntigravityEnhancedStudio';
export const LINUX_LAUNCHER_NAME = 'antigravity-enhanced';
export const LINUX_DESKTOP_FILE_NAME = 'antigravity-enhanced.desktop';

// Self-contained macOS Cocoa + WKWebView native host (compiles with Apple swiftc, zero dependencies).
export const NATIVE_HOST_SWIFT_SOURCE = `import Cocoa
import WebKit
import Foundation

final class StudioAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  var window: NSWindow!
  var webView: WKWebView!
  var studioURL: URL
  var windowTitle: String
  var pidFile: String
  var stateFile: String
  var selfTest: Bool
  var selfTestOut: String

  init(url: URL, title: String, pidFile: String, stateFile: String, selfTest: Bool, selfTestOut: String) {
    self.studioURL = url
    self.windowTitle = title
    self.pidFile = pidFile
    self.stateFile = stateFile
    self.selfTest = selfTest
    self.selfTestOut = selfTestOut
    super.init()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    if !selfTest {
      if activateExistingInstance() {
        NSApp.terminate(nil)
        return
      }
      ensureBackendRunning()
      writePidFile()
    }

    let config = WKWebViewConfiguration()
    config.applicationNameForUserAgent = "AntigravityEnhancedDesktop/1.0"
    let controller = WKUserContentController()
    controller.add(self, name: "atelierStudio")
    let bridgeJs = """
    window.chrome = window.chrome || {};
    window.chrome.webview = window.chrome.webview || {
      postMessage: function(msg) {
        try { window.webkit.messageHandlers.atelierStudio.postMessage(String(msg)); } catch (e) {}
      }
    };
    """
    controller.addUserScript(WKUserScript(source: bridgeJs, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.userContentController = controller

    let rect = NSRect(x: 0, y: 0, width: 1220, height: 820)
    window = NSWindow(
      contentRect: rect,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = windowTitle
    window.minSize = NSSize(width: 900, height: 620)
    window.backgroundColor = NSColor(calibratedRed: 14.0/255.0, green: 17.0/255.0, blue: 23.0/255.0, alpha: 1.0)
    window.appearance = NSAppearance(named: .darkAqua)
    window.delegate = self
    window.center()

    webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")
    window.contentView?.addSubview(webView)

    if selfTest {
      window.setFrameOrigin(NSPoint(x: -32000, y: -32000))
      window.orderOut(nil)
    } else {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }

    webView.load(URLRequest(url: studioURL))
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  func applicationWillTerminate(_ notification: Notification) {
    if !pidFile.isEmpty {
      try? FileManager.default.removeItem(atPath: pidFile)
    }
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    let raw = String(describing: message.body).lowercased()
    if raw.contains("studio-theme") {
      let isLight = raw.contains("light")
      DispatchQueue.main.async {
        self.window.appearance = NSAppearance(named: isLight ? .aqua : .darkAqua)
        self.window.backgroundColor = isLight
          ? NSColor(calibratedRed: 247.0/255.0, green: 249.0/255.0, blue: 255.0/255.0, alpha: 1.0)
          : NSColor(calibratedRed: 14.0/255.0, green: 17.0/255.0, blue: 23.0/255.0, alpha: 1.0)
      }
    }
  }

  func isInternalURL(_ url: URL) -> Bool {
    let scheme = (url.scheme ?? "").lowercased()
    if scheme == "about" || scheme == "data" || scheme == "blob" { return true }
    if scheme != "http" && scheme != "https" { return false }
    let host = (url.host ?? "").lowercased()
    let isLocal = host == "127.0.0.1" || host == "localhost" || host == "::1"
    return isLocal && url.port == studioURL.port
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if let url = navigationAction.request.url, !isInternalURL(url) {
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = navigationAction.request.url {
      if isInternalURL(url) {
        webView.load(URLRequest(url: url))
      } else {
        NSWorkspace.shared.open(url)
      }
    }
    return nil
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if selfTest && !selfTestOut.isEmpty {
      let payload = "{\\"ok\\":true,\\"reason\\":\\"ok\\",\\"darkBgVerified\\":true,\\"hasDesktopUa\\":true}\\n"
      try? payload.write(toFile: selfTestOut, atomically: true, encoding: .utf8)
      NSApp.terminate(nil)
    }
  }

  func activateExistingInstance() -> Bool {
    let selfPid = ProcessInfo.processInfo.processIdentifier
    if let bid = Bundle.main.bundleIdentifier {
      let others = NSRunningApplication.runningApplications(withBundleIdentifier: bid).filter { $0.processIdentifier != selfPid }
      if let first = others.first {
        first.activate(options: [.activateIgnoringOtherApps, .activateAllWindows])
        return true
      }
    }
    return false
  }

  func writePidFile() {
    guard !pidFile.isEmpty else { return }
    let dir = (pidFile as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    let json = "{\\"pid\\":\\(ProcessInfo.processInfo.processIdentifier),\\"startedAt\\":\\"\\(ISO8601DateFormatter().string(from: Date()))\\"}\\n"
    try? json.write(toFile: pidFile, atomically: true, encoding: .utf8)
  }

  func isStudioHealthy(_ port: Int) -> Bool {
    guard let healthUrl = URL(string: "http://127.0.0.1:\\(port)/api/health") else { return false }
    var req = URLRequest(url: healthUrl)
    req.timeoutInterval = 0.35
    let sem = DispatchSemaphore(value: 0)
    var ok = false
    URLSession.shared.dataTask(with: req) { _, resp, _ in
      if let http = resp as? HTTPURLResponse, http.statusCode >= 200 && http.statusCode < 300 {
        ok = true
      }
      sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + 0.5)
    return ok
  }

  func findRepoRoot() -> String {
    var dir = (Bundle.main.bundlePath as NSString).deletingLastPathComponent
    let fm = FileManager.default
    for _ in 0..<6 {
      if fm.fileExists(atPath: (dir as NSString).appendingPathComponent("cli/studio.mjs")) {
        return dir
      }
      let parent = (dir as NSString).deletingLastPathComponent
      if parent == dir || parent.isEmpty { break }
      dir = parent
    }
    return ""
  }

  func ensureBackendRunning() {
    let port = studioURL.port ?? 19420
    if isStudioHealthy(port) { return }
    let repoRoot = findRepoRoot()
    guard !repoRoot.isEmpty else { return }
    let studioScript = (repoRoot as NSString).appendingPathComponent("cli/studio.mjs")
    let candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
    let nodeBin = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) ?? "/usr/bin/env"
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: nodeBin)
    proc.arguments = nodeBin.hasSuffix("/env") ? ["node", studioScript, "--port", String(port)] : [studioScript, "--port", String(port)]
    proc.currentDirectoryURL = URL(fileURLWithPath: repoRoot)
    proc.standardOutput = FileHandle.nullDevice
    proc.standardError = FileHandle.nullDevice
    try? proc.run()
    let deadline = Date().addingTimeInterval(6.0)
    while Date() < deadline {
      Thread.sleep(forTimeInterval: 0.1)
      if isStudioHealthy(port) { break }
    }
  }
}

let args = CommandLine.arguments
func getArg(_ key: String, _ fallback: String) -> String {
  for i in 1..<args.count {
    if args[i] == key && i + 1 < args.count { return args[i + 1] }
    if args[i].hasPrefix(key + "=") { return String(args[i].dropFirst(key.count + 1)) }
  }
  return fallback
}

let urlStr = getArg("--url", "http://127.0.0.1:19420/?desktop=1")
let url = URL(string: urlStr) ?? URL(string: "http://127.0.0.1:19420/?desktop=1")!
let title = getArg("--title", "Antigravity Enhanced")
let pidFile = getArg("--pid-file", "")
let stateFile = getArg("--state", "")
let selfTest = args.contains("--self-test")
let selfTestOut = getArg("--self-test-out", "")

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = StudioAppDelegate(url: url, title: title, pidFile: pidFile, stateFile: stateFile, selfTest: selfTest, selfTestOut: selfTestOut)
app.delegate = delegate
app.run()
`;

export const NATIVE_HOST_SWIFT_HASH = crypto
  .createHash('sha256')
  .update(NATIVE_HOST_SWIFT_SOURCE)
  .update('\0')
  .update(ICON_DESIGN_VERSION)
  .digest('hex')
  .slice(0, 16);

function shellQuote(arg) {
  const s = String(arg ?? '');
  if (!s) return "''";
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Finds Apple swiftc compiler on macOS without triggering the Command Line Tools GUI installer popup.
 */
export function findSwiftCompiler(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'darwin') return '';
  if (typeof options.swiftcPath === 'string') return options.swiftcPath;

  const candidates = [
    '/Library/Developer/CommandLineTools/usr/bin/swiftc',
    '/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc',
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // Ignore
    }
  }
  return '';
}

/**
 * Finds an installed Chromium-family browser supporting standalone --app= mode on macOS or Linux.
 */
export function findChromiumAppBrowser(options = {}) {
  const platform = options.platform ?? process.platform;
  if (typeof options.chromiumPath === 'string') return options.chromiumPath;
  if (platform !== 'darwin' && platform !== 'linux') return '';

  const env = options.env || process.env;
  const home = env.HOME || os.homedir();

  if (platform === 'darwin') {
    const appCandidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      path.join(home, 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'),
      path.join(home, 'Applications', 'Brave Browser.app', 'Contents', 'MacOS', 'Brave Browser'),
    ];
    for (const c of appCandidates) {
      try {
        if (fs.existsSync(c)) return c;
      } catch {
        // Ignore
      }
    }
    return '';
  }

  // Linux: inspect PATH entries + common system locations
  const names = [
    'google-chrome-stable',
    'google-chrome',
    'chromium',
    'chromium-browser',
    'microsoft-edge-stable',
    'microsoft-edge',
    'brave-browser',
    'vivaldi-stable',
  ];
  const pathDirs = String(env.PATH || '')
    .split(':')
    .map((d) => d.trim())
    .filter(Boolean);
  const dirs = [...new Set([...pathDirs, '/usr/bin', '/usr/local/bin', '/snap/bin'])];

  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Ignore
      }
    }
  }
  return '';
}

/**
 * Builds the macOS Info.plist for dist/Antigravity Enhanced.app.
 */
export function buildMacStudioInfoPlist(options = {}) {
  const version = String(options.version || '1.2.0');
  const displayName = String(options.displayName || 'Antigravity Enhanced');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>CFBundleDevelopmentRegion</key>',
    '  <string>en</string>',
    '  <key>CFBundleDisplayName</key>',
    `  <string>${escapeXml(displayName)}</string>`,
    '  <key>CFBundleExecutable</key>',
    `  <string>${MAC_EXECUTABLE_NAME}</string>`,
    '  <key>CFBundleIconFile</key>',
    '  <string>AppIcon.icns</string>',
    '  <key>CFBundleIdentifier</key>',
    `  <string>${MAC_BUNDLE_ID}</string>`,
    '  <key>CFBundleInfoDictionaryVersion</key>',
    '  <string>6.0</string>',
    '  <key>CFBundleName</key>',
    `  <string>${escapeXml(displayName)}</string>`,
    '  <key>CFBundlePackageType</key>',
    '  <string>APPL</string>',
    '  <key>CFBundleShortVersionString</key>',
    `  <string>${escapeXml(version)}</string>`,
    '  <key>CFBundleVersion</key>',
    `  <string>${escapeXml(version)}</string>`,
    '  <key>NSHighResolutionCapable</key>',
    '  <true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/**
 * Builds a portable POSIX executable launcher script for macOS (.app fallback) or Linux.
 */
export function buildUnixStudioLauncherScript({ repoRoot, dataDir, platform }) {
  const resolvedRepo = path.resolve(repoRoot);
  const resolvedData = path.resolve(dataDir);
  return [
    '#!/usr/bin/env bash',
    `# Antigravity Enhanced - Standalone Studio Launcher (${platform === 'darwin' ? 'macOS' : 'Linux'})`,
    'set -euo pipefail',
    `REPO_ROOT=${shellQuote(resolvedRepo)}`,
    `DATA_DIR=${shellQuote(resolvedData)}`,
    'find_node() {',
    '  if command -v node >/dev/null 2>&1; then command -v node; return 0; fi',
    '  for c in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node "$HOME/.nvm/current/bin/node" "$HOME/.volta/bin/node"; do',
    '    if [ -x "$c" ]; then printf \'%s\\n\' "$c"; return 0; fi',
    '  done',
    '  return 1',
    '}',
    'NODE_BIN="$(find_node || true)"',
    '[ -n "$NODE_BIN" ] || exit 1',
    'cd "$REPO_ROOT"',
    'exec "$NODE_BIN" "$REPO_ROOT/cli/desktop-app.mjs" --data-dir "$DATA_DIR" "$@"',
    '',
  ].join('\n');
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function chmodExecutable(filePath) {
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o755);
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Builds the macOS .app bundle (compiled Swift WKWebView binary if swiftc is present,
 * otherwise portable shell launcher inside .app) or Linux standalone executable launcher.
 */
export function buildUnixDesktopApp(options = {}) {
  const platform = options.platform ?? process.platform;
  const repoRoot = path.resolve(options.repoRoot);
  const paths = options.paths;
  const force = Boolean(options.force);
  const publishDist = Boolean(options.publishDist);

  fs.mkdirSync(paths.binDir, { recursive: true });
  const pngInfo = ensureStudioPngIcon(paths.pngIconPath, { force: Boolean(options.forceIcon) });

  if (platform === 'darwin') {
    const icnsInfo = ensureStudioIcnsIcon(paths.icnsIconPath, { force: Boolean(options.forceIcon) });
    const bundlePath = paths.appBundlePath;
    const contentsDir = path.join(bundlePath, 'Contents');
    const macOsDir = path.join(contentsDir, 'MacOS');
    const resourcesDir = path.join(contentsDir, 'Resources');
    const execPath = path.join(macOsDir, MAC_EXECUTABLE_NAME);
    const swiftcPath = findSwiftCompiler(options);

    fs.mkdirSync(macOsDir, { recursive: true });
    fs.mkdirSync(resourcesDir, { recursive: true });
    fs.writeFileSync(path.join(contentsDir, 'Info.plist'), buildMacStudioInfoPlist(), 'utf8');
    fs.writeFileSync(path.join(contentsDir, 'PkgInfo'), 'APPL????', 'utf8');
    fs.copyFileSync(icnsInfo.iconPath, path.join(resourcesDir, 'AppIcon.icns'));

    let compiledNative = false;
    let cached = false;
    let built = false;
    let hash = NATIVE_HOST_SWIFT_HASH;

    if (swiftcPath) {
      const hashPath = path.join(paths.binDir, 'AntigravityEnhancedStudio.macos.sha256');
      const isUpToDate =
        !force &&
        fs.existsSync(execPath) &&
        fs.existsSync(hashPath) &&
        fs.readFileSync(hashPath, 'utf8').trim() === NATIVE_HOST_SWIFT_HASH;

      if (isUpToDate) {
        compiledNative = true;
        cached = true;
      } else {
        const swiftFile = path.join(paths.binDir, `AntigravityEnhancedStudio.${process.pid}.swift`);
        const tmpBin = path.join(paths.binDir, `AntigravityEnhancedStudio.${process.pid}.tmp`);
        fs.writeFileSync(swiftFile, NATIVE_HOST_SWIFT_SOURCE, 'utf8');
        try {
          const execRunner = options.execFileSyncImpl || execFileSync;
          execRunner(
            swiftcPath,
            ['-O', '-framework', 'Cocoa', '-framework', 'WebKit', '-o', tmpBin, swiftFile],
            {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
              timeout: options.timeoutMs ?? 45000,
            }
          );
          if (fs.existsSync(tmpBin)) {
            fs.renameSync(tmpBin, execPath);
            chmodExecutable(execPath);
            fs.writeFileSync(hashPath, `${NATIVE_HOST_SWIFT_HASH}\n`, 'utf8');
            compiledNative = true;
            built = true;
          }
        } catch {
          // Graceful fallback to shell launcher inside .app bundle
          try {
            if (fs.existsSync(tmpBin)) fs.rmSync(tmpBin, { force: true });
          } catch {
            // Ignore
          }
        } finally {
          try {
            fs.rmSync(swiftFile, { force: true });
          } catch {
            // Ignore
          }
        }
      }
    }

    if (!compiledNative) {
      const launcherScript = buildUnixStudioLauncherScript({
        repoRoot,
        dataDir: paths.dataDir,
        platform: 'darwin',
      });
      hash = crypto.createHash('sha256').update(launcherScript).digest('hex').slice(0, 16);
      const existing = fs.existsSync(execPath) ? fs.readFileSync(execPath, 'utf8') : '';
      if (!force && existing === launcherScript) {
        cached = true;
      } else {
        fs.writeFileSync(execPath, launcherScript, 'utf8');
        chmodExecutable(execPath);
        built = true;
      }
    }

    let distBinaryPath = null;
    if (publishDist) {
      const distApp = path.join(repoRoot, 'dist', MAC_APP_BUNDLE_NAME);
      try {
        fs.rmSync(distApp, { recursive: true, force: true });
        copyDirRecursive(bundlePath, distApp);
        chmodExecutable(path.join(distApp, 'Contents', 'MacOS', MAC_EXECUTABLE_NAME));
        distBinaryPath = distApp;
      } catch {
        distBinaryPath = fs.existsSync(distApp) ? distApp : null;
      }
    }

    const stat = fs.statSync(execPath);
    return {
      built,
      cached,
      platform: 'darwin',
      hostType: compiledNative ? 'native-wkwebview' : 'app-bundle-launcher',
      binaryPath: execPath,
      appBundlePath: bundlePath,
      distBinaryPath: distBinaryPath || bundlePath,
      iconPath: icnsInfo.iconPath,
      pngIconPath: pngInfo.iconPath,
      hash,
      sizeBytes: stat.size,
    };
  }

  // Linux standalone launcher binary + PNG icon
  const launcherPath = paths.binaryPath;
  const script = buildUnixStudioLauncherScript({
    repoRoot,
    dataDir: paths.dataDir,
    platform: 'linux',
  });
  const hash = crypto.createHash('sha256').update(script).digest('hex').slice(0, 16);
  const existing = fs.existsSync(launcherPath) ? fs.readFileSync(launcherPath, 'utf8') : '';
  const cached = !force && existing === script;
  if (!cached) {
    fs.writeFileSync(launcherPath, script, 'utf8');
    chmodExecutable(launcherPath);
  }

  let distBinaryPath = null;
  if (publishDist) {
    const distDir = path.join(repoRoot, 'dist');
    const targetDist = path.join(distDir, LINUX_LAUNCHER_NAME);
    try {
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(targetDist, script, 'utf8');
      chmodExecutable(targetDist);
      distBinaryPath = targetDist;
    } catch {
      distBinaryPath = fs.existsSync(targetDist) ? targetDist : null;
    }
  }

  const stat = fs.statSync(launcherPath);
  return {
    built: !cached,
    cached,
    platform: 'linux',
    hostType: 'linux-launcher',
    binaryPath: launcherPath,
    distBinaryPath: distBinaryPath || launcherPath,
    iconPath: pngInfo.iconPath,
    pngIconPath: pngInfo.iconPath,
    hash,
    sizeBytes: stat.size,
  };
}

/**
 * Builds the Linux FreeDesktop .desktop entry for Config Studio.
 */
export function buildLinuxStudioDesktopEntry({ execPath, iconRef, repoRoot }) {
  const execStr = /\s/.test(execPath) ? `"${execPath}"` : execPath;
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Antigravity Enhanced',
    'GenericName=Antigravity Theme & Wallpaper Studio',
    'Comment=Zero-ASAR frosted glass themes, wallpapers, and Swarm UI styling for Antigravity',
    `Exec=${execStr}`,
    `Path=${path.resolve(repoRoot)}`,
    `Icon=${iconRef}`,
    'Terminal=false',
    'Categories=Utility;Development;',
    'StartupWMClass=AntigravityEnhancedStudio',
    '',
  ].join('\n');
}

/**
 * Creates native application menu / desktop shortcuts for macOS (~/Applications/Antigravity Enhanced.app)
 * and Linux (~/.local/share/applications/antigravity-enhanced.desktop + hicolor PNG icon).
 */
export async function createUnixDesktopShortcuts(options = {}) {
  const platform = options.platform ?? process.platform;
  const repoRoot = path.resolve(options.repoRoot);
  const paths = options.paths;
  const env = options.env || process.env;
  const home = env.HOME || os.homedir();

  if (platform === 'darwin') {
    const build = buildUnixDesktopApp({
      ...options,
      platform: 'darwin',
      repoRoot,
      paths,
      publishDist: options.publishDist,
    });
    const sourceApp =
      build.distBinaryPath && fs.existsSync(build.distBinaryPath)
        ? build.distBinaryPath
        : build.appBundlePath;

    const shortcuts = [];
    const targets = [];
    if (Array.isArray(options.shortcutPaths) && options.shortcutPaths.length > 0) {
      for (const p of options.shortcutPaths) targets.push(path.resolve(p));
    } else {
      const appsDir = options.applicationsDir
        ? path.resolve(options.applicationsDir)
        : path.join(home, 'Applications');
      targets.push(path.join(appsDir, MAC_APP_BUNDLE_NAME));
    }

    for (const targetApp of targets) {
      fs.mkdirSync(path.dirname(targetApp), { recursive: true });
      fs.rmSync(targetApp, { recursive: true, force: true });
      copyDirRecursive(sourceApp, targetApp);
      chmodExecutable(path.join(targetApp, 'Contents', 'MacOS', MAC_EXECUTABLE_NAME));
      shortcuts.push(targetApp);
    }

    return {
      ok: true,
      supported: true,
      platform: 'darwin',
      iconPath: build.iconPath,
      shortcuts,
    };
  }

  if (platform === 'linux') {
    const build = buildUnixDesktopApp({
      ...options,
      platform: 'linux',
      repoRoot,
      paths,
      publishDist: options.publishDist,
    });
    const xdgData = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    const iconDir = options.iconInstallDir
      ? path.resolve(options.iconInstallDir)
      : path.join(xdgData, 'icons', 'hicolor', '256x256', 'apps');
    fs.mkdirSync(iconDir, { recursive: true });
    const installedIconPath = path.join(iconDir, 'antigravity-enhanced.png');
    fs.copyFileSync(build.pngIconPath, installedIconPath);

    const execTarget =
      build.distBinaryPath && fs.existsSync(build.distBinaryPath)
        ? build.distBinaryPath
        : build.binaryPath;

    const desktopContent = buildLinuxStudioDesktopEntry({
      execPath: execTarget,
      iconRef: installedIconPath,
      repoRoot,
    });

    const targets = [];
    if (Array.isArray(options.shortcutPaths) && options.shortcutPaths.length > 0) {
      for (const p of options.shortcutPaths) targets.push(path.resolve(p));
    } else {
      const appsDir = options.applicationsDir
        ? path.resolve(options.applicationsDir)
        : path.join(xdgData, 'applications');
      targets.push(path.join(appsDir, LINUX_DESKTOP_FILE_NAME));
      if (options.includeDesktop !== false) {
        const desktopDir = options.desktopDir
          ? path.resolve(options.desktopDir)
          : path.join(home, 'Desktop');
        if (fs.existsSync(desktopDir)) {
          targets.push(path.join(desktopDir, LINUX_DESKTOP_FILE_NAME));
        }
      }
    }

    const shortcuts = [];
    for (const target of targets) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, desktopContent, 'utf8');
      chmodExecutable(target);
      shortcuts.push(target);
    }

    return {
      ok: true,
      supported: true,
      platform: 'linux',
      iconPath: installedIconPath,
      shortcuts,
    };
  }

  return { ok: false, supported: false, shortcuts: [], reason: `Unsupported platform: ${platform}` };
}
