import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataPaths } from './paths.mjs';
import { DEFAULT_CONFIG, mergeConfigPatch, sanitizeCss, validateConfig } from './schema.mjs';

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Bounded micro-wait used only on Windows EPERM/EBUSY rename retries.
  }
}

/**
 * Atomically writes UTF-8 text to disk via temp file + rename, with Windows lock retries.
 */
export function atomicWriteFile(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });

  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
        sleepSync(15 * (attempt + 1));
        continue;
      }
      break;
    }
  }

  // Fallback for locked target handles on Windows: write directly and clean up temp.
  try {
    fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  } catch {
    throw lastErr;
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

export const STARTER_CUSTOM_CSS = `/* Antigravity Atelier - Custom CSS */
/* Example: customize chat bubble radius or sidebar border */
/*
html[data-ag-atelier="on"] pre,
html[data-ag-atelier="on"] code {
  border-radius: 10px;
}
*/
`;

export class ConfigStore {
  constructor(options = {}) {
    this.paths = ensureDataPaths(options);
    this.config = validateConfig(DEFAULT_CONFIG);
    this.customCss = '';
    this.warnings = [];
  }

  /**
   * Loads config.json and custom.css from disk, recovering safely if config.json is corrupt.
   */
  load() {
    this.warnings = [];
    const { configPath, customCssPath } = this.paths;

    if (!fs.existsSync(configPath)) {
      this.config = validateConfig(DEFAULT_CONFIG);
      atomicWriteFile(configPath, `${JSON.stringify(this.config, null, 2)}\n`);
    } else {
      const rawText = fs.readFileSync(configPath, 'utf8');
      try {
        const parsed = JSON.parse(rawText);
        this.config = validateConfig(parsed);
      } catch (err) {
        const backupPath = `${configPath}.broken.${Date.now()}`;
        try {
          fs.copyFileSync(configPath, backupPath);
        } catch {
          // Best-effort backup
        }
        this.config = validateConfig(DEFAULT_CONFIG);
        atomicWriteFile(configPath, `${JSON.stringify(this.config, null, 2)}\n`);
        this.warnings.push(`Corrupt config.json backed up to ${path.basename(backupPath)} (${err.message})`);
      }
    }

    if (!fs.existsSync(customCssPath)) {
      this.customCss = '';
      atomicWriteFile(customCssPath, STARTER_CUSTOM_CSS);
    } else {
      this.customCss = sanitizeCss(fs.readFileSync(customCssPath, 'utf8'));
    }

    return { config: this.get(), customCss: this.customCss, warnings: [...this.warnings] };
  }

  get() {
    return structuredClone(this.config);
  }

  getCustomCss() {
    return this.customCss;
  }

  update(patch) {
    this.config = mergeConfigPatch(this.config, patch);
    atomicWriteFile(this.paths.configPath, `${JSON.stringify(this.config, null, 2)}\n`);
    return this.get();
  }

  reset() {
    this.config = validateConfig(DEFAULT_CONFIG);
    atomicWriteFile(this.paths.configPath, `${JSON.stringify(this.config, null, 2)}\n`);
    return this.get();
  }

  writeCustomCss(cssText) {
    this.customCss = sanitizeCss(String(cssText ?? ''));
    atomicWriteFile(this.paths.customCssPath, this.customCss);
    return this.customCss;
  }

  exportPayload() {
    return {
      exportedAt: new Date().toISOString(),
      config: this.get(),
      customCss: this.customCss,
    };
  }

  importPayload(raw) {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object') {
      throw new Error('Invalid import payload');
    }
    const nextConfig = obj.config && typeof obj.config === 'object' ? obj.config : obj;
    this.config = validateConfig(nextConfig);
    atomicWriteFile(this.paths.configPath, `${JSON.stringify(this.config, null, 2)}\n`);
    if (typeof obj.customCss === 'string') {
      this.writeCustomCss(obj.customCss);
    }
    return { config: this.get(), customCss: this.customCss };
  }
}
