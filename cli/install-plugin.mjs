import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const INSTALL_ITEMS = [
  'plugin.json',
  'hooks.json',
  'package.json',
  'README.md',
  'start-atelier.cmd',
  'start-atelier-silent.vbs',
  'launch-antigravity-with-atelier.vbs',
  'launch-studio-app.vbs',
  'assets',
  'sidecars',
  'skills',
  'src',
  'studio',
  'cli',
];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

export function installPlugin(targetBase = path.join(os.homedir(), '.gemini', 'config', 'plugins')) {
  const targetDir = path.join(path.resolve(targetBase), 'antigravity-atelier');
  fs.mkdirSync(targetDir, { recursive: true });

  for (const item of INSTALL_ITEMS) {
    const src = path.join(REPO_ROOT, item);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(targetDir, item);
    fs.rmSync(dest, { recursive: true, force: true });
    copyRecursive(src, dest);
  }

  return targetDir;
}

const isDirectEntry = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isDirectEntry) {
  const targetDir = installPlugin();
  console.log(`[Antigravity Atelier] Installed plugin bundle to: ${targetDir}`);
  console.log('[Antigravity Atelier] Next steps:');
  console.log('  1. Open Customizations in Antigravity and enable "antigravity-atelier".');
  console.log('  2. Run "npm run autostart:install" to enable silent instant dual-launcher auto-attach.');
  console.log('  3. Launch the native Windows Config Studio app anytime with: npm run app');
  console.log('     (Or create Start Menu / Desktop shortcuts with: npm run app -- --shortcut)');
}
