import { spawn } from 'node:child_process';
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

const args = parseCliArgs(process.argv.slice(2));
startAtelierDaemon(args)
  .then(({ listenInfo, stop }) => {
    console.log(`[Antigravity Atelier] Config Studio ready at: ${listenInfo.url}`);
    if (args.open) {
      openBrowserUrl(listenInfo.url);
    }
    const shutdown = async () => {
      await stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  })
  .catch((err) => {
    console.error(`[Antigravity Atelier] Failed to start studio: ${err.message}`);
    process.exit(1);
  });
