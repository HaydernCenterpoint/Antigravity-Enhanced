import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverSteamRoots } from './discovery.mjs';

const HELPER_SOURCE = `using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AtelierWeCapture {
  internal static class Program {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);

    private const uint PW_RENDERFULLCONTENT = 0x00000002;
    private const uint WM_CLOSE = 0x0010;
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOACTIVATE = 0x0010;
    private static readonly IntPtr HWND_BOTTOM = new IntPtr(1);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT {
      public int Left, Top, Right, Bottom;
    }

    private static string GetArg(string[] args, string key, string fallback) {
      for (int i = 0; i < args.Length - 1; i++) {
        if (string.Equals(args[i], key, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
      }
      return fallback;
    }

    private static bool HasFlag(string[] args, string key) {
      foreach (string a in args) {
        if (string.Equals(a, key, StringComparison.OrdinalIgnoreCase)) return true;
      }
      return false;
    }

    private static int CheckDesktop() {
      int count = 0;
      EnumWindows((h, l) => { count++; return true; }, IntPtr.Zero);
      IntPtr progman = FindWindow("Progman", null);
      bool interactive = count > 0 || progman != IntPtr.Zero;
      Console.WriteLine(string.Format(
        "{{\\"interactive\\":{0},\\"windowCount\\":{1},\\"progman\\":{2},\\"reason\\":\\"{3}\\"}}",
        interactive ? "true" : "false",
        count,
        progman != IntPtr.Zero ? "true" : "false",
        interactive ? "ok" : "Non-interactive Windows desktop session (EnumWindows returned 0)"
      ));
      return interactive ? 0 : 2;
    }

    private static int RunSyntheticTest(int width, int height, int fps, int frames) {
      byte[] buf = new byte[width * height * 4];
      using (Stream stdout = Console.OpenStandardOutput()) {
        for (int f = 0; f < frames; f++) {
          byte shift = (byte)((f * 11) & 0xFF);
          int idx = 0;
          for (int y = 0; y < height; y++) {
            byte g = (byte)((y * 255) / Math.Max(1, height - 1));
            for (int x = 0; x < width; x++) {
              byte r = (byte)(((x * 255) / Math.Max(1, width - 1) + shift) & 0xFF);
              byte b = (byte)(255 - shift);
              buf[idx++] = b;
              buf[idx++] = g;
              buf[idx++] = r;
              buf[idx++] = 255;
            }
          }
          stdout.Write(buf, 0, buf.Length);
        }
        stdout.Flush();
      }
      Console.Error.WriteLine(string.Format("synthetic-ok frames={0} size={1}x{2} fps={3}", frames, width, height, fps));
      return 0;
    }

    private static bool IsWallpaperEngineProcess(IntPtr hWnd) {
      try {
        uint pid = 0;
        GetWindowThreadProcessId(hWnd, out pid);
        if (pid == 0) return false;
        using (var proc = Process.GetProcessById((int)pid)) {
          string name = proc.ProcessName ?? "";
          return name.IndexOf("wallpaper", StringComparison.OrdinalIgnoreCase) >= 0;
        }
      } catch {
        return false;
      }
    }

    private static IntPtr FindWindowByTitle(string title) {
      IntPtr exactWe = IntPtr.Zero;
      IntPtr exactAny = IntPtr.Zero;
      IntPtr subWe = IntPtr.Zero;
      IntPtr subAny = IntPtr.Zero;
      EnumWindows((h, l) => {
        if (!IsWindowVisible(h)) return true;
        int len = GetWindowTextLength(h);
        if (len <= 0) return true;
        var sb = new StringBuilder(len + 2);
        GetWindowText(h, sb, sb.Capacity);
        string text = sb.ToString();
        bool isExact = string.Equals(text, title, StringComparison.OrdinalIgnoreCase);
        bool isSub = !isExact && text.IndexOf(title, StringComparison.OrdinalIgnoreCase) >= 0;
        if (!isExact && !isSub) return true;
        RECT r;
        if (!GetWindowRect(h, out r) || (r.Right - r.Left) < 64 || (r.Bottom - r.Top) < 64) return true;
        bool isWe = IsWallpaperEngineProcess(h);
        if (isExact && isWe) { exactWe = h; return false; }
        if (isExact && exactAny == IntPtr.Zero) exactAny = h;
        else if (isSub && isWe && subWe == IntPtr.Zero) subWe = h;
        else if (isSub && subAny == IntPtr.Zero) subAny = h;
        return true;
      }, IntPtr.Zero);
      if (exactWe != IntPtr.Zero) return exactWe;
      if (exactAny != IntPtr.Zero) return exactAny;
      if (subWe != IntPtr.Zero) return subWe;
      return subAny;
    }

    private static int CaptureWindow(string title, int outW, int outH, int fps, double durationSec, int warmupMs, int timeoutMs, bool closeOnExit) {
      try {
        if (!SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) {
          SetProcessDPIAware();
        }
      } catch {
        try { SetProcessDPIAware(); } catch { }
      }

      IntPtr target = IntPtr.Zero;
      var findSw = Stopwatch.StartNew();
      while (findSw.ElapsedMilliseconds < timeoutMs) {
        target = FindWindowByTitle(title);
        if (target != IntPtr.Zero) break;
        Thread.Sleep(100);
      }

      if (target == IntPtr.Zero) {
        Console.Error.WriteLine("ERROR: Timed out waiting for Wallpaper Engine window: " + title);
        return 3;
      }

      try {
        // Place behind active windows without stealing focus
        SetWindowPos(target, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        if (warmupMs > 0) Thread.Sleep(warmupMs);

        int totalFrames = Math.Max(1, (int)Math.Round(fps * durationSec));
        double frameIntervalMs = 1000.0 / Math.Max(1, fps);
        int byteCount = outW * outH * 4;
        byte[] rawBuf = new byte[byteCount];
        bool hasLastGoodFrame = false;
        int captured = 0;

        using (Stream stdout = Console.OpenStandardOutput())
        using (var outBmp = new Bitmap(outW, outH, PixelFormat.Format32bppArgb)) {
          var paceSw = Stopwatch.StartNew();
          Bitmap srcBmp = null;
          try {
            for (int f = 0; f < totalFrames; f++) {
              if (!IsWindow(target)) break;
              double dueMs = f * frameIntervalMs;
              double waitMs = dueMs - paceSw.Elapsed.TotalMilliseconds;
              if (waitMs > 1.5) Thread.Sleep((int)waitMs);

              RECT wr;
              if (!GetWindowRect(target, out wr)) break;
              int srcW = Math.Max(1, wr.Right - wr.Left);
              int srcH = Math.Max(1, wr.Bottom - wr.Top);

              Bitmap captureTarget = outBmp;
              if (srcW != outW || srcH != outH) {
                if (srcBmp == null || srcBmp.Width != srcW || srcBmp.Height != srcH) {
                  if (srcBmp != null) srcBmp.Dispose();
                  srcBmp = new Bitmap(srcW, srcH, PixelFormat.Format32bppArgb);
                }
                captureTarget = srcBmp;
              }

              bool ok;
              using (var g = Graphics.FromImage(captureTarget)) {
                IntPtr hdc = g.GetHdc();
                try {
                  ok = PrintWindow(target, hdc, PW_RENDERFULLCONTENT);
                  if (!ok) ok = PrintWindow(target, hdc, 0);
                } finally {
                  g.ReleaseHdc(hdc);
                }
              }

              if (!ok) {
                Console.Error.WriteLine("WARN: PrintWindow returned false on frame " + f);
                if (hasLastGoodFrame) {
                  stdout.Write(rawBuf, 0, byteCount);
                  captured++;
                }
                continue;
              }

              if (captureTarget != outBmp) {
                using (var gOut = Graphics.FromImage(outBmp)) {
                  gOut.InterpolationMode = InterpolationMode.HighQualityBilinear;
                  gOut.DrawImage(captureTarget, 0, 0, outW, outH);
                }
              }

              var bits = outBmp.LockBits(new Rectangle(0, 0, outW, outH), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
              try {
                if (bits.Stride == outW * 4) {
                  Marshal.Copy(bits.Scan0, rawBuf, 0, byteCount);
                } else {
                  int rowBytes = outW * 4;
                  for (int y = 0; y < outH; y++) {
                    Marshal.Copy(IntPtr.Add(bits.Scan0, y * bits.Stride), rawBuf, y * rowBytes, rowBytes);
                  }
                }
              } finally {
                outBmp.UnlockBits(bits);
              }

              stdout.Write(rawBuf, 0, byteCount);
              hasLastGoodFrame = true;
              captured++;
            }
            stdout.Flush();
          } finally {
            if (srcBmp != null) srcBmp.Dispose();
          }
        }

        if (captured == 0) {
          Console.Error.WriteLine("ERROR: Captured 0 frames from window: " + title);
          return 4;
        }
        Console.Error.WriteLine(string.Format("capture-ok frames={0} size={1}x{2} fps={3}", captured, outW, outH, fps));
        return 0;
      } finally {
        if (closeOnExit && target != IntPtr.Zero && IsWindow(target)) {
          PostMessage(target, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        }
      }
    }

    public static int Main(string[] args) {
      if (HasFlag(args, "--check-desktop")) {
        return CheckDesktop();
      }
      int width = Math.Max(64, Math.Min(3840, int.Parse(GetArg(args, "--width", "1920"))));
      int height = Math.Max(64, Math.Min(2160, int.Parse(GetArg(args, "--height", "1080"))));
      int fps = Math.Max(5, Math.Min(60, int.Parse(GetArg(args, "--fps", "30"))));
      if (HasFlag(args, "--synthetic-test")) {
        int frames = Math.Max(1, Math.Min(600, int.Parse(GetArg(args, "--frames", "15"))));
        return RunSyntheticTest(width, height, fps, frames);
      }
      string title = GetArg(args, "--title", "");
      if (string.IsNullOrEmpty(title)) {
        Console.Error.WriteLine("ERROR: Missing --title argument");
        return 1;
      }
      double duration = Math.Max(1.0, Math.Min(30.0, double.Parse(GetArg(args, "--duration", "10"), System.Globalization.CultureInfo.InvariantCulture)));
      int warmupMs = Math.Max(0, Math.Min(10000, int.Parse(GetArg(args, "--warmup", "1500"))));
      int timeoutMs = Math.Max(1000, Math.Min(30000, int.Parse(GetArg(args, "--timeout", "12000"))));
      bool closeOnExit = !HasFlag(args, "--keep-open");
      return CaptureWindow(title, width, height, fps, duration, warmupMs, timeoutMs, closeOnExit);
    }
  }
}
`;

const HELPER_SOURCE_HASH = crypto.createHash('sha256').update(HELPER_SOURCE).digest('hex').slice(0, 10);

function findFfmpegPath(env = process.env) {
  if (process.platform === 'win32') {
    const localApp = env.LOCALAPPDATA || '';
    const wingetCandidate = localApp ? path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe') : '';
    if (wingetCandidate && fs.existsSync(wingetCandidate)) return wingetCandidate;
    try {
      const out = execFileSync('where.exe', ['ffmpeg'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
      const first = out.split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s));
      if (first) return first;
    } catch {
      // Fall through
    }
    return '';
  }
  try {
    const out = execFileSync('which', ['ffmpeg'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
    if (out && fs.existsSync(out)) return out;
  } catch {
    // Ignore
  }
  return '';
}

function findCscPath() {
  if (process.platform !== 'win32') return '';
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

function findWallpaperEngineExe(options = {}) {
  if (options.weExe && fs.existsSync(options.weExe)) return options.weExe;
  const { steamRoots } = discoverSteamRoots({ autoDiscover: true, customPaths: options.customPaths || [] });
  for (const root of steamRoots) {
    const weDir = path.join(root, 'steamapps', 'common', 'wallpaper_engine');
    for (const exeName of ['wallpaper64.exe', 'wallpaper32.exe']) {
      const full = path.join(weDir, exeName);
      if (fs.existsSync(full)) return full;
    }
  }
  return '';
}

/**
 * Detects native Windows capture/encoding dependencies (zero external npm deps).
 */
export function detectCaptureTools(options = {}) {
  const isWindows = process.platform === 'win32';
  const weExe = options.weExe !== undefined ? options.weExe : findWallpaperEngineExe(options);
  const ffmpeg = options.ffmpeg !== undefined ? options.ffmpeg : findFfmpegPath();
  const csc = options.csc !== undefined ? options.csc : findCscPath();
  return {
    isWindows,
    weExe: weExe || '',
    ffmpeg: ffmpeg || '',
    csc: csc || '',
    available: Boolean(isWindows && weExe && ffmpeg && csc),
  };
}

/**
 * Compiles (and caches by content hash) the self-contained C# HWND capture helper via built-in .NET csc.exe.
 */
export function ensureCaptureHelper(binDir, options = {}) {
  const tools = detectCaptureTools(options);
  if (!tools.isWindows || !tools.csc) {
    throw new Error('Windows .NET csc.exe compiler not available');
  }
  const targetDir = path.resolve(binDir || path.join(os.tmpdir(), 'atelier-bin'));
  fs.mkdirSync(targetDir, { recursive: true });

  const exePath = path.join(targetDir, 'atelier-we-capture.exe');
  const hashPath = path.join(targetDir, 'atelier-we-capture.sha256');
  try {
    if (
      fs.existsSync(exePath) &&
      fs.statSync(exePath).size > 4096 &&
      fs.existsSync(hashPath) &&
      fs.readFileSync(hashPath, 'utf8').trim() === HELPER_SOURCE_HASH
    ) {
      return exePath;
    }
  } catch {
    // Recompile cleanly
  }

  const csPath = path.join(targetDir, 'atelier-we-capture.cs');
  fs.writeFileSync(csPath, HELPER_SOURCE, 'utf8');
  execFileSync(
    tools.csc,
    ['/nologo', '/optimize+', '/target:exe', `/out:${exePath}`, '/reference:System.Drawing.dll', csPath],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }
  );
  try {
    fs.rmSync(csPath, { force: true });
  } catch {
    // Non-fatal
  }
  if (!fs.existsSync(exePath)) {
    throw new Error('Failed to compile atelier-we-capture helper');
  }
  fs.writeFileSync(hashPath, `${HELPER_SOURCE_HASH}\n`, 'utf8');
  return exePath;
}

/**
 * Checks whether the current daemon process runs in an interactive Windows desktop session
 * capable of enumerating and capturing Wallpaper Engine windows.
 */
export function checkInteractiveDesktop(binDir, options = {}) {
  if (process.platform !== 'win32') {
    return { interactive: false, windowCount: 0, progman: false, reason: 'Windows only' };
  }
  try {
    const exePath = ensureCaptureHelper(binDir, options);
    try {
      const stdout = execFileSync(exePath, ['--check-desktop'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 6000,
      }).trim();
      return JSON.parse(stdout);
    } catch (err) {
      const out = String(err.stdout || '').trim();
      if (out.startsWith('{')) {
        return JSON.parse(out);
      }
      return { interactive: false, windowCount: 0, progman: false, reason: err.message };
    }
  } catch (err) {
    return { interactive: false, windowCount: 0, progman: false, reason: err.message };
  }
}

/**
 * Builds official Wallpaper Engine CLI arguments to render a scene in a standalone borderless window
 * without disturbing the user's desktop wallpaper or pausing under `playbackmaximized: "pause"`.
 */
export function buildWallpaperEngineWindowArgs(sceneFilePath, options = {}) {
  const windowTitle = String(options.windowTitle || 'AtelierCapture').trim() || 'AtelierCapture';
  const width = Math.max(320, Math.min(3840, Math.round(Number(options.width) || 1920)));
  const height = Math.max(240, Math.min(2160, Math.round(Number(options.height) || 1080)));
  return [
    '-control',
    'openWallpaper',
    '-file',
    path.resolve(sceneFilePath),
    '-playInWindow',
    windowTitle,
    '-borderless',
    '-width',
    String(width),
    '-height',
    String(height),
  ];
}

export function resolveSceneEntryFile(sceneDir) {
  if (!sceneDir || !fs.existsSync(sceneDir)) return '';
  for (const name of ['project.json', 'scene.pkg', 'gifscene.pkg', 'scene.json']) {
    const full = path.join(sceneDir, name);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return '';
}

/**
 * Pipes a raw BGRA video stream from `sourceProc.stdout` into `ffmpeg` to produce a faststart H.264 `.mp4`.
 */
export function encodeBgraProcessToMp4({ sourceProc, ffmpegPath, width, height, fps, outputPath }) {
  return new Promise((resolve, reject) => {
    const tmpOut = `${outputPath}.tmp-${process.pid}-${Date.now()}.mp4`;
    const ffArgs = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'bgra',
      '-s',
      `${width}x${height}`,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      '-y',
      tmpOut,
    ];

    const ff = spawn(ffmpegPath, ffArgs, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    let ffErr = '';
    let srcErr = '';
    let srcCode = null;
    let ffCode = null;
    let settled = false;

    const cleanupTmp = () => {
      try {
        if (fs.existsSync(tmpOut)) fs.rmSync(tmpOut, { force: true });
      } catch {
        // Ignore
      }
    };

    const fail = (msg) => {
      if (settled) return;
      settled = true;
      try {
        sourceProc.kill();
      } catch {
        // Ignore
      }
      try {
        ff.kill();
      } catch {
        // Ignore
      }
      cleanupTmp();
      reject(new Error(msg));
    };

    const maybeFinish = () => {
      if (settled || srcCode === null || ffCode === null) return;
      if (srcCode !== 0) {
        fail(`Capture helper exited with code ${srcCode}: ${srcErr.trim() || 'unknown error'}`);
        return;
      }
      if (ffCode !== 0) {
        fail(`ffmpeg exited with code ${ffCode}: ${ffErr.trim() || 'unknown error'}`);
        return;
      }
      if (!fs.existsSync(tmpOut) || fs.statSync(tmpOut).size < 1024) {
        fail('ffmpeg produced an empty MP4 output');
        return;
      }
      try {
        try {
          fs.renameSync(tmpOut, outputPath);
        } catch {
          fs.copyFileSync(tmpOut, outputPath);
          cleanupTmp();
        }
        const stat = fs.statSync(outputPath);
        settled = true;
        resolve({ outputPath, sizeBytes: stat.size, width, height, fps });
      } catch (err) {
        fail(`Failed to finalize MP4: ${err.message}`);
      }
    };

    ff.stderr.on('data', (d) => {
      ffErr += d.toString('utf8');
    });
    sourceProc.stderr?.on('data', (d) => {
      srcErr += d.toString('utf8');
    });
    ff.stdin.on('error', () => {
      // Ignore EPIPE when ffmpeg exits early; exit handler reports exact error
    });

    sourceProc.stdout.pipe(ff.stdin);

    sourceProc.on('error', (err) => fail(`Capture helper spawn error: ${err.message}`));
    ff.on('error', (err) => fail(`ffmpeg spawn error: ${err.message}`));
    sourceProc.on('close', (code) => {
      srcCode = code ?? 1;
      try {
        ff.stdin.end();
      } catch {
        // Ignore
      }
      maybeFinish();
    });
    ff.on('close', (code) => {
      ffCode = code ?? 1;
      maybeFinish();
    });
  });
}

/**
 * Captures a pixel-exact seamless loop directly from Wallpaper Engine (`-playInWindow`)
 * via PrintWindow(PW_RENDERFULLCONTENT) -> ffmpeg H.264 MP4.
 */
export async function captureWallpaperScene(options = {}) {
  const {
    sceneDir,
    outputPath,
    binDir,
    durationSec = 10,
    fps = 30,
    width = 1920,
    height = 1080,
    warmupMs = 1500,
    timeoutMs = 12000,
  } = options;

  const tools = detectCaptureTools(options);
  if (!tools.isWindows) {
    const err = new Error('Native Wallpaper Engine capture is only supported on Windows.');
    err.code = 'UNSUPPORTED_PLATFORM';
    throw err;
  }
  if (!tools.weExe) {
    const err = new Error('Wallpaper Engine (wallpaper64.exe / wallpaper32.exe) not found.');
    err.code = 'MISSING_WE_EXE';
    throw err;
  }
  if (!tools.ffmpeg) {
    const err = new Error('ffmpeg not found on PATH.');
    err.code = 'MISSING_FFMPEG';
    throw err;
  }
  if (!tools.csc) {
    const err = new Error('.NET csc.exe compiler not found.');
    err.code = 'MISSING_CSC';
    throw err;
  }

  const sceneFile = resolveSceneEntryFile(sceneDir);
  if (!sceneFile) {
    const err = new Error('Scene source directory does not contain project.json or scene.pkg.');
    err.code = 'MISSING_SCENE_SOURCE';
    throw err;
  }

  const exePath = ensureCaptureHelper(binDir, tools);
  const desktop = checkInteractiveDesktop(binDir, tools);
  if (!desktop.interactive) {
    const err = new Error(
      'Daemon is not running in an interactive Windows desktop session. Close the background daemon and launch start-atelier.cmd from your Windows desktop to capture exact Wallpaper Engine scenes.'
    );
    err.code = 'NON_INTERACTIVE_DESKTOP';
    throw err;
  }

  const cleanW = Math.max(640, Math.min(2560, Math.round(Number(width) || 1920))) & ~1;
  const cleanH = Math.max(360, Math.min(1440, Math.round(Number(height) || 1080))) & ~1;
  const cleanFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 30)));
  const cleanDur = Math.max(4, Math.min(20, Number(durationSec) || 10));

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const windowTitle = `AtelierCapture_${crypto.randomBytes(4).toString('hex')}`;
  const weArgs = buildWallpaperEngineWindowArgs(sceneFile, {
    windowTitle,
    width: cleanW,
    height: cleanH,
  });

  // Launch Wallpaper Engine pop-out window (non-blocking; WE delegates to running wallpaper64.exe)
  const weChild = spawn(tools.weExe, weArgs, { detached: true, stdio: 'ignore', windowsHide: false });
  weChild.unref();

  const helperProc = spawn(
    exePath,
    [
      '--title',
      windowTitle,
      '--width',
      String(cleanW),
      '--height',
      String(cleanH),
      '--fps',
      String(cleanFps),
      '--duration',
      String(cleanDur),
      '--warmup',
      String(warmupMs),
      '--timeout',
      String(timeoutMs),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );

  const encoded = await encodeBgraProcessToMp4({
    sourceProc: helperProc,
    ffmpegPath: tools.ffmpeg,
    width: cleanW,
    height: cleanH,
    fps: cleanFps,
    outputPath,
  });

  return {
    ...encoded,
    durationSec: cleanDur,
  };
}

/**
 * Returns full capture availability & interactive-desktop readiness status for Config Studio.
 */
export function getCaptureStatus(options = {}) {
  const tools = detectCaptureTools(options);
  let desktop = { interactive: false, windowCount: 0, progman: false, reason: 'Capture tools unavailable' };
  if (tools.isWindows && tools.csc) {
    desktop = checkInteractiveDesktop(options.binDir, tools);
  }
  return {
    available: Boolean(tools.available && desktop.interactive),
    toolsReady: tools.available,
    weExe: tools.weExe,
    ffmpeg: tools.ffmpeg,
    csc: tools.csc,
    interactiveDesktop: Boolean(desktop.interactive),
    desktopReason: desktop.reason || '',
    activeJob: options.activeJob || null,
  };
}
