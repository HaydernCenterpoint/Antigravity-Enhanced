import { parseCliArgs } from '../sidecars/daemon/main.mjs';
import { AtelierInjector } from '../src/cdp/injector.mjs';
import { discoverCdpPort } from '../src/cdp/transport.mjs';

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const port = discoverCdpPort({ port: args.port || args.cdpPort });
  if (!port) {
    console.error('[Antigravity Atelier] No CDP port found. Pass --port <port> or set ANTIGRAVITY_CDP_PORT.');
    process.exit(1);
  }

  const injector = new AtelierInjector();
  const res = await injector.removeFromPort(port);
  console.log(`[Antigravity Atelier] Cleanly removed from ${res.removedCount} target(s) on CDP port ${port}.`);
}

main().catch((err) => {
  console.error(`[Antigravity Atelier] Remove failed: ${err.message}`);
  process.exit(1);
});
