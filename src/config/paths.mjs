import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

/**
 * Resolves the persistent data directory without touching Antigravity host files.
 * Priority: explicit option -> ATELIER_DATA_DIR -> ANTIGRAVITY_EXECUTABLE_DATA_DIR
 * -> sidecar_data (if running from ~/.gemini/config/plugins) -> <repoRoot>/.atelier-data.
 */
export function resolveDataDir(options = {}) {
  if (options.dataDir && typeof options.dataDir === 'string') {
    return path.resolve(options.dataDir);
  }
  if (process.env.ATELIER_DATA_DIR) {
    return path.resolve(process.env.ATELIER_DATA_DIR);
  }
  if (process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
    return path.resolve(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR);
  }

  const normalizedRoot = REPO_ROOT.replace(/\\/g, '/').toLowerCase();
  if (normalizedRoot.includes('/.gemini/config/plugins/')) {
    return path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-atelier', 'data');
  }

  return path.join(REPO_ROOT, '.atelier-data');
}

/**
 * Ensures data and wallpaper directories exist and returns canonical file paths.
 */
export function ensureDataPaths(options = {}) {
  const dataDir = resolveDataDir(options);
  const wallpapersDir = path.join(dataDir, 'wallpapers');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wallpapersDir, { recursive: true });

  return {
    dataDir,
    wallpapersDir,
    configPath: path.join(dataDir, 'config.json'),
    customCssPath: path.join(dataDir, 'custom.css'),
    vaultPath: path.join(wallpapersDir, 'vault.json'),
  };
}
