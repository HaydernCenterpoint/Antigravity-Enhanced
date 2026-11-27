import fs from 'node:fs';
import { parseCliArgs } from '../sidecars/daemon/main.mjs';
import { AtelierInjector } from '../src/cdp/injector.mjs';
import { discoverCdpPort } from '../src/cdp/transport.mjs';
import { ConfigStore } from '../src/config/store.mjs';
import { compileThemeCss } from '../src/themes/compiler.mjs';
import { listPresets } from '../src/themes/presets.mjs';
import { WallpaperVault } from '../src/wallpaper/vault.mjs';

function buildPayload(store, vault) {
  const config = store.get();
  const customCss = store.getCustomCss();
  return {
    config,
    customCss,
    compiledCss: compileThemeCss(config, customCss),
    vault: vault.list(),
    presets: listPresets(),
    studioUrl: `http://127.0.0.1:${config.ui.studioPort}`,
  };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const port = discoverCdpPort({ port: args.port || args.cdpPort });
  if (!port) {
    console.error('[Antigravity Atelier] No CDP port found. Start Antigravity with --remote-debugging-port=9222 or pass --port <port>.');
    process.exit(1);
  }

  const store = new ConfigStore({ dataDir: args.dataDir });
  store.load();
  const vault = new WallpaperVault(store.paths.wallpapersDir);
  vault.load();

  const injector = new AtelierInjector({ wallpapersDir: vault.wallpapersDir });
  const status = await injector.injectIntoPort(port, buildPayload(store, vault));
  console.log(`[Antigravity Atelier] Injected into ${status.targetCount} target(s) on CDP port ${port}.`);

  if (!args.watch) return;

  console.log('[Antigravity Atelier] Watching config.json & custom.css for live reload...');
  let timer = null;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      store.load();
      const updated = await injector.pushUpdate(port, buildPayload(store, vault));
      console.log(`[Antigravity Atelier] Hot-reloaded ${updated.targetCount} target(s).`);
    }, 180);
  };

  for (const filePath of [store.paths.configPath, store.paths.customCssPath]) {
    fs.watch(filePath, { persistent: true }, trigger);
  }
}

main().catch((err) => {
  console.error(`[Antigravity Atelier] Inject failed: ${err.message}`);
  process.exit(1);
});
