import { spawn } from 'node:child_process';
import { launchNativeDesktopStudio } from '../src/desktop/native-app.mjs';
import { parseCliArgs, startAtelierDaemon } from '../sidecars/daemon/main.mjs';

function openBrowserUrl(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Non-fatal
  }
}

const rawArgv = process.argv.slice(2);
const forceBrowser = rawArgv.includes('--browser');
const args = parseCliArgs(rawArgv);

startAtelierDaemon(args)
  .then(async ({ alreadyRunning, listenInfo, stop }) => {
    if (!alreadyRunning) {
      console.log(`[Antigravity Enhanced] Config Studio daemon ready at: ${listenInfo.url}`);
    }

    if (args.open) {
      if (forceBrowser) {
        openBrowserUrl(listenInfo.url);
      } else {
        const launch = await launchNativeDesktopStudio({
          studioUrl: listenInfo.url,
          dataDir: args.dataDir,
        });
        if (launch.ok) {
          console.log(
            `[Antigravity Enhanced] Desktop App (${launch.mode}) ${launch.focused ? 'focused' : 'launched'}: ${launch.binaryPath || launch.url}`
          );
        } else if (launch.code === 'NON_INTERACTIVE_DESKTOP') {
          console.warn(
            `[Antigravity Enhanced] Cannot open GUI from non-interactive desktop (${launch.desktopName || 'hidden'}). ${launch.fallbackHint}`
          );
        } else {
          openBrowserUrl(listenInfo.url);
        }
      }
    }

    if (alreadyRunning) {
      process.exit(0);
      return;
    }

    const shutdown = async () => {
      await stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  })
  .catch((err) => {
    console.error(`[Antigravity Enhanced] Failed to start studio: ${err.message}`);
    process.exit(1);
  });
