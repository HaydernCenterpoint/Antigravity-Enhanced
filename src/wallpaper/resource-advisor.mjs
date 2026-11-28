import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveDataDir } from '../config/paths.mjs';
import { atomicWriteFile } from '../config/store.mjs';

const ONE_MIB = 1024 * 1024;
const ONE_GIB = 1024 * 1024 * 1024;
const DEFAULT_PROBE_TIMEOUT_MS = 3000;
const MAX_PROBE_CACHE_ENTRIES = 500;
const FFPROBE_LOOKUP_TTL_MS = 60000;

/**
 * Canonical Eco/Balanced/High video transcoding profiles shared with video-optimizer.mjs.
 */
export const VIDEO_PROFILES = Object.freeze({
  'eco-720p24': Object.freeze({
    id: 'eco-720p24',
    maxWidth: 1280,
    maxHeight: 720,
    fps: 24,
    crf: 25,
    labelEn: 'Eco 720p · 24 fps',
    labelVi: 'Tiết kiệm 720p · 24 fps',
  }),
  'balanced-1080p30': Object.freeze({
    id: 'balanced-1080p30',
    maxWidth: 1920,
    maxHeight: 1080,
    fps: 30,
    crf: 23,
    labelEn: 'Balanced 1080p · 30 fps',
    labelVi: 'Cân bằng 1080p · 30 fps',
  }),
  'high-1440p30': Object.freeze({
    id: 'high-1440p30',
    maxWidth: 2560,
    maxHeight: 1440,
    fps: 30,
    crf: 22,
    labelEn: 'Sharp 1440p · 30 fps',
    labelVi: 'Sắc nét 1440p · 30 fps',
  }),
});

// Empirical typical H.264 yuv420p CRF output bitrates for wallpaper motion loops
const PROFILE_TARGET_BITRATE_MBPS = Object.freeze({
  'eco-720p24': 2.2,
  'balanced-1080p30': 5.0,
  'high-1440p30': 9.0,
});

const SEVERITY_RANK = Object.freeze({
  safe: 0,
  caution: 1,
  high: 2,
  critical: 3,
});

const BASIC_DISPLAY_RE =
  /microsoft basic display|microsoft remote display|parsec virtual|indirect display|citrix|vmware|virtualbox|hyper-v|spacedesk|luminoncore/i;
const DISCRETE_GPU_RE =
  /\b(?:nvidia|geforce|rtx|gtx|quadro|tesla|titan)\b|\bradeon\s+(?:rx|pro|vii|vega\s+(?:56|64|frontier)|hd\s+[5-9]\d{3}|r[579]\s+\d{3}|firepro)\b|\bintel\b.*\barc\b.*\b[ab]\d{3}\b|\bapple\s+m[1-9]\s+(?:pro|max|ultra)\b/i;
const INTEGRATED_GPU_RE =
  /\bintel\b.*\b(?:uhd|iris|hd\s+graphics|gma|arc\(?tm\)?\s+graphics|graphics)\b|\bamd\b.*\bradeon(?:\(tm\))?\s*(?:graphics|vega\s*\d{1,2}\b|\d{3}m\b)|\bapple\s+m[1-9]\b/i;

const HW_FRIENDLY_CODECS = new Set(['h264', 'avc', 'avc1']);
const HEAVY_CODECS = new Set(['av1', 'av01', 'vp9', 'vp8', 'hevc', 'h265', 'prores', 'theora', 'mpeg4', 'wmv3']);

const WINDOWS_GPU_PROBE_SCRIPT = [
  "$reg = Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object {",
  "  [PSCustomObject]@{ Desc = $_.'DriverDesc'; QwMem = $_.'HardwareInformation.qwMemorySize'; MemSize = $_.'HardwareInformation.MemorySize' }",
  '};',
  '$vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object Name, AdapterRAM, CurrentHorizontalResolution, CurrentVerticalResolution, CurrentRefreshRate, Status, Availability;',
  '[PSCustomObject]@{ reg = @($reg); vc = @($vc) } | ConvertTo-Json -Depth 4 -Compress',
].join(' ');

let cachedHardwareProfile = null;
let cachedFfprobePath = null;
let cachedFfprobeCheckedAt = 0;

function round1(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10) / 10;
}

function round2(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatMb(mb) {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1024) return `${round1(mb / 1024)} GB`;
  return `${Math.round(mb)} MB`;
}

/**
 * Classifies a GPU adapter display name into discrete vs integrated vs basic software display.
 */
export function classifyGpuAdapter(name) {
  const clean = String(name || '').trim();
  if (!clean) {
    return { isBasicDisplay: true, isIntegrated: true };
  }
  if (BASIC_DISPLAY_RE.test(clean)) {
    return { isBasicDisplay: true, isIntegrated: true };
  }
  if (DISCRETE_GPU_RE.test(clean)) {
    return { isBasicDisplay: false, isIntegrated: false };
  }
  if (INTEGRATED_GPU_RE.test(clean)) {
    return { isBasicDisplay: false, isIntegrated: true };
  }
  // Unknown named adapter: conservatively treat as integrated unless VRAM proves otherwise
  return { isBasicDisplay: false, isIntegrated: true };
}

function parseRegistryMemoryBytes(raw) {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw < 0) return raw + 0x100000000;
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  if (Array.isArray(raw) && raw.length >= 4) {
    const bytes = Buffer.from(raw.map((b) => Number(b) & 0xff));
    if (bytes.length >= 8) {
      return Number(bytes.readBigUInt64LE(0));
    }
    return bytes.readUInt32LE(0);
  }
  return 0;
}

/**
 * Merges Windows registry 64-bit GPU memory entries with Win32_VideoController CIM records.
 */
export function parseWindowsGpuProbePayload(payload) {
  const regList = Array.isArray(payload?.reg) ? payload.reg : payload?.reg ? [payload.reg] : [];
  const vcList = Array.isArray(payload?.vc) ? payload.vc : payload?.vc ? [payload.vc] : [];

  const regByName = new Map();
  for (const entry of regList) {
    const desc = String(entry?.Desc || '').trim();
    if (!desc) continue;
    const key = desc.toLowerCase();
    const bytes = Math.max(
      parseRegistryMemoryBytes(entry?.QwMem),
      parseRegistryMemoryBytes(entry?.MemSize)
    );
    const prev = regByName.get(key) || 0;
    if (bytes > prev) regByName.set(key, bytes);
  }

  const gpus = [];
  for (const vc of vcList) {
    const name = String(vc?.Name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const cimBytes = parseRegistryMemoryBytes(vc?.AdapterRAM);
    const regBytes = regByName.get(key) || 0;
    const bestBytes = Math.max(regBytes, cimBytes);
    const vramMb = bestBytes > 0 ? Math.round(bestBytes / ONE_MIB) : 0;

    const cls = classifyGpuAdapter(name);
    const width = Math.max(0, Math.round(Number(vc?.CurrentHorizontalResolution) || 0));
    const height = Math.max(0, Math.round(Number(vc?.CurrentVerticalResolution) || 0));
    const refreshHz = Math.max(0, Math.round(Number(vc?.CurrentRefreshRate) || 0));

    gpus.push({
      name,
      isIntegrated: cls.isIntegrated,
      isBasicDisplay: cls.isBasicDisplay,
      vramMb,
      width,
      height,
      refreshHz,
    });
  }

  if (gpus.length === 0 && regList.length > 0) {
    for (const entry of regList) {
      const name = String(entry?.Desc || '').trim();
      if (!name) continue;
      const bytes = Math.max(
        parseRegistryMemoryBytes(entry?.QwMem),
        parseRegistryMemoryBytes(entry?.MemSize)
      );
      const cls = classifyGpuAdapter(name);
      gpus.push({
        name,
        isIntegrated: cls.isIntegrated,
        isBasicDisplay: cls.isBasicDisplay,
        vramMb: bytes > 0 ? Math.round(bytes / ONE_MIB) : 0,
        width: 0,
        height: 0,
        refreshHz: 0,
      });
    }
  }

  // Pick strongest GPU for compute/VRAM capability (discrete > integrated > basic, then highest VRAM)
  const sortedByPower = [...gpus].sort((a, b) => {
    const rankA = a.isBasicDisplay ? 0 : a.isIntegrated ? 1 : 2;
    const rankB = b.isBasicDisplay ? 0 : b.isIntegrated ? 1 : 2;
    if (rankA !== rankB) return rankB - rankA;
    return b.vramMb - a.vramMb;
  });

  // Pick primary active display (hybrid laptops often drive the QHD/high-Hz panel via the iGPU)
  const activeDisplays = gpus.filter((g) => g.width > 0 && g.height > 0);
  const bestDisplay = [...activeDisplays].sort((a, b) => {
    const pxDiff = b.width * b.height - a.width * a.height;
    if (pxDiff !== 0) return pxDiff;
    return b.refreshHz - a.refreshHz;
  })[0] || null;

  const primaryGpu = sortedByPower[0] || null;
  return {
    gpuName: primaryGpu ? primaryGpu.name : 'Unknown GPU',
    isIntegrated: primaryGpu ? primaryGpu.isIntegrated : true,
    isBasicDisplay: primaryGpu ? primaryGpu.isBasicDisplay : false,
    vramMb: primaryGpu ? primaryGpu.vramMb : 0,
    displayWidth: bestDisplay ? bestDisplay.width : 1920,
    displayHeight: bestDisplay ? bestDisplay.height : 1080,
    refreshHz: bestDisplay && bestDisplay.refreshHz > 0 ? bestDisplay.refreshHz : 60,
    gpus,
  };
}

/**
 * Classifies hardware into 'low' | 'mid' | 'high' | 'workstation' and selects the recommended profile.
 */
export function classifyHardwareTier(profile = {}) {
  const ramGbRaw = Number(profile.ramGb) || 0;
  // Account for Windows hardware-reserved RAM (e.g. 31.7 GiB usable on a 32 GiB system)
  const effectiveRamGb = Math.round(ramGbRaw);
  const vramMb = Math.max(0, Number(profile.vramMb) || 0);
  const vramKnown = vramMb > 0;
  const isIntegrated = Boolean(profile.isIntegrated);
  const isBasicDisplay = Boolean(profile.isBasicDisplay);
  const displayWidth = Math.max(0, Number(profile.displayWidth) || 1920);
  const displayHeight = Math.max(0, Number(profile.displayHeight) || 1080);

  let tier = 'mid';
  if (effectiveRamGb <= 8 || isBasicDisplay || (vramKnown && vramMb <= 2048)) {
    tier = 'low';
  } else if (!isIntegrated && effectiveRamGb >= 32 && vramMb >= 10000) {
    tier = 'workstation';
  } else if (!isIntegrated && effectiveRamGb > 16 && vramMb >= 5800) {
    tier = 'high';
  } else {
    tier = 'mid';
  }

  const isAbove1080p = displayWidth > 1920 || displayHeight > 1080;
  let recommendedVideoProfile = 'balanced-1080p30';
  if (tier === 'low') {
    recommendedVideoProfile = 'eco-720p24';
  } else if (tier === 'mid') {
    recommendedVideoProfile = 'balanced-1080p30';
  } else {
    recommendedVideoProfile = isAbove1080p ? 'high-1440p30' : 'balanced-1080p30';
  }

  return { tier, recommendedVideoProfile };
}

/**
 * Resolves 'auto' or an explicit profile ID to a concrete VIDEO_PROFILES entry.
 */
export function resolveVideoProfile(profileId, hardware = null) {
  if (typeof profileId === 'string' && profileId !== 'auto' && VIDEO_PROFILES[profileId]) {
    return VIDEO_PROFILES[profileId];
  }
  const recId = hardware?.recommendedVideoProfile;
  if (recId && VIDEO_PROFILES[recId]) {
    return VIDEO_PROFILES[recId];
  }
  return VIDEO_PROFILES['balanced-1080p30'];
}

function parseMemoryStringToMb(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const str = String(raw || '').trim();
  const m = /^(\d+(?:\.\d+)?)\s*(gb|gib|mb|mib)$/i.exec(str);
  if (!m) return 0;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  return m[2].toLowerCase().startsWith('g') ? Math.round(val * 1024) : Math.round(val);
}

function finalizeGpuRecords(gpus) {
  const sortedByPower = [...gpus].sort((a, b) => {
    const rankA = a.isBasicDisplay ? 0 : a.isIntegrated ? 1 : 2;
    const rankB = b.isBasicDisplay ? 0 : b.isIntegrated ? 1 : 2;
    if (rankA !== rankB) return rankB - rankA;
    return b.vramMb - a.vramMb;
  });

  const activeDisplays = gpus.filter((g) => g.width > 0 && g.height > 0);
  const bestDisplay =
    [...activeDisplays].sort((a, b) => {
      const pxDiff = b.width * b.height - a.width * a.height;
      if (pxDiff !== 0) return pxDiff;
      return b.refreshHz - a.refreshHz;
    })[0] || null;

  const primaryGpu = sortedByPower[0] || null;
  return {
    gpuName: primaryGpu ? primaryGpu.name : 'Unknown GPU',
    isIntegrated: primaryGpu ? primaryGpu.isIntegrated : true,
    isBasicDisplay: primaryGpu ? primaryGpu.isBasicDisplay : false,
    vramMb: primaryGpu ? primaryGpu.vramMb : 0,
    displayWidth: bestDisplay ? bestDisplay.width : 1920,
    displayHeight: bestDisplay ? bestDisplay.height : 1080,
    refreshHz: bestDisplay && bestDisplay.refreshHz > 0 ? bestDisplay.refreshHz : 60,
    gpus,
  };
}

/**
 * Parses `system_profiler SPDisplaysDataType -json` output on macOS (Intel & Apple Silicon).
 */
export function parseMacSystemProfilerDisplays(payload, totalRamGb = 16) {
  const list = Array.isArray(payload?.SPDisplaysDataType) ? payload.SPDisplaysDataType : [];
  const gpus = [];

  for (const item of list) {
    const name = String(item?.sppci_model || item?._name || '').trim();
    if (!name) continue;
    const cls = classifyGpuAdapter(name);
    let vramMb = Math.max(
      parseMemoryStringToMb(item?.spdisplays_vram),
      parseMemoryStringToMb(item?.spdisplays_vram_shared)
    );
    // Apple Silicon uses Unified Memory (allocate ~70% of unified RAM as effective GPU memory budget)
    if (vramMb === 0 && /\bapple\s+m[1-9]\b/i.test(name) && Number(totalRamGb) > 0) {
      vramMb = Math.round(Number(totalRamGb) * 1024 * 0.7);
    }

    let width = 0;
    let height = 0;
    let refreshHz = 0;
    const displays = Array.isArray(item?.spdisplays_ndrvs) ? item.spdisplays_ndrvs : [];
    for (const disp of displays) {
      const resStr = String(disp?._spdisplays_pixels || disp?._spdisplays_resolution || '');
      const rm = /(\d{3,5})\s*[x×]\s*(\d{3,5})/i.exec(resStr);
      const hzMatch = /@\s*(\d+(?:\.\d+)?)\s*Hz/i.exec(String(disp?._spdisplays_resolution || ''));
      const w = rm ? Number(rm[1]) : 0;
      const h = rm ? Number(rm[2]) : 0;
      const hz = hzMatch ? Math.round(Number(hzMatch[1])) : 60;
      if (w * h > width * height) {
        width = w;
        height = h;
        refreshHz = hz;
      }
    }

    gpus.push({
      name,
      isIntegrated: cls.isIntegrated,
      isBasicDisplay: cls.isBasicDisplay,
      vramMb,
      width,
      height,
      refreshHz,
    });
  }

  return finalizeGpuRecords(gpus);
}

/**
 * Parses `xrandr --current` output for primary active display resolution and refresh rate.
 */
export function parseXrandrDisplayOutput(text) {
  let width = 0;
  let height = 0;
  let refreshHz = 60;
  for (const line of String(text || '').split(/\r?\n/)) {
    // Active mode line contains `*`, e.g. "   2560x1440     144.00*+  60.00"
    if (!line.includes('*')) continue;
    const m = /^\s*(\d{3,5})x(\d{3,5})\s+.*?(\d+(?:\.\d+)?)\*/.exec(line);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      const hz = Math.round(Number(m[3])) || 60;
      if (w * h > width * height) {
        width = w;
        height = h;
        refreshHz = hz;
      }
    }
  }
  return { width, height, refreshHz };
}

/**
 * Parses Linux GPU probe outputs (`nvidia-smi`, DRM sysfs cards, `lspci -mm`, and `xrandr`).
 */
export function parseLinuxGpuProbe(payload = {}) {
  const gpus = [];
  const seen = new Set();
  const display = parseXrandrDisplayOutput(payload.xrandrText || '');

  const addGpu = (name, vramMb) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const cls = classifyGpuAdapter(clean);
    gpus.push({
      name: clean,
      isIntegrated: cls.isIntegrated,
      isBasicDisplay: cls.isBasicDisplay,
      vramMb: Math.max(0, Math.round(Number(vramMb) || 0)),
      width: display.width,
      height: display.height,
      refreshHz: display.refreshHz,
    });
  };

  // 1. nvidia-smi CSV lines: "NVIDIA GeForce RTX 4070, 12282"
  for (const line of String(payload.nvidiaSmiText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(',');
    if (parts.length >= 2) {
      const name = parts[0].trim();
      const mb = Math.round(Number(parts[1].trim()) || 0);
      addGpu(name, mb);
    }
  }

  // 2. DRM sysfs cards [{ name, vramBytes }]
  for (const card of Array.isArray(payload.sysfsCards) ? payload.sysfsCards : []) {
    if (!card || !card.name) continue;
    const mb = Number(card.vramBytes) > 0 ? Math.round(Number(card.vramBytes) / ONE_MIB) : 0;
    addGpu(card.name, mb);
  }

  // 3. lspci -mm VGA/3D controller lines
  for (const line of String(payload.lspciText || '').split(/\r?\n/)) {
    if (!/(?:VGA compatible controller|3D controller|Display controller)/i.test(line)) continue;
    const quoted = [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    if (quoted.length >= 3) {
      const vendor = quoted[1].replace(/\s+Corporation$|\s+Inc\.?$/i, '').trim();
      const device = quoted[2].trim();
      addGpu(device.toLowerCase().includes(vendor.toLowerCase()) ? device : `${vendor} ${device}`, 0);
    }
  }

  return finalizeGpuRecords(gpus);
}

function queryMacGpuDefault(timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  const safeTimeout = clamp(Math.round(Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS), 500, 3000);
  const stdout = execFileSync('system_profiler', ['SPDisplaysDataType', '-json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: safeTimeout,
  }).trim();
  if (!stdout) return null;
  return JSON.parse(stdout);
}

function queryLinuxGpuDefault(timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  const safeTimeout = clamp(Math.round(Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS), 500, 2500);
  const runSafe = (cmd, args) => {
    try {
      return String(
        execFileSync(cmd, args, {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: safeTimeout,
        }) || ''
      ).trim();
    } catch {
      return '';
    }
  };

  const nvidiaSmiText = runSafe('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  const lspciText = runSafe('lspci', ['-mm']);
  const xrandrText = process.env.DISPLAY ? runSafe('xrandr', ['--current']) : '';

  const sysfsCards = [];
  try {
    const drmRoot = '/sys/class/drm';
    if (fs.existsSync(drmRoot)) {
      for (const entry of fs.readdirSync(drmRoot)) {
        if (!/^card\d+$/.test(entry)) continue;
        const devDir = path.join(drmRoot, entry, 'device');
        const vramPath = path.join(devDir, 'mem_info_vram_total');
        if (!fs.existsSync(vramPath)) continue;
        const vramBytes = Number(fs.readFileSync(vramPath, 'utf8').trim()) || 0;
        let vendorId = '';
        try {
          vendorId = fs.readFileSync(path.join(devDir, 'vendor'), 'utf8').trim().toLowerCase();
        } catch {
          vendorId = '';
        }
        const vendorLabel =
          vendorId === '0x1002' ? 'AMD Radeon GPU' : vendorId === '0x10de' ? 'NVIDIA GPU' : vendorId === '0x8086' ? 'Intel Graphics' : `Linux DRM ${entry}`;
        sysfsCards.push({ name: vendorLabel, vramBytes });
      }
    }
  } catch {
    // Non-fatal
  }

  return { nvidiaSmiText, sysfsCards, lspciText, xrandrText };
}

function queryWindowsGpuDefault(timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  const safeTimeout = clamp(Math.round(Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS), 500, 3000);
  const encoded = Buffer.from(WINDOWS_GPU_PROBE_SCRIPT, 'utf16le').toString('base64');
  const stdout = execFileSync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: safeTimeout,
      windowsHide: true,
    }
  ).trim();
  if (!stdout) return null;
  return JSON.parse(stdout);
}

/**
 * Clears the in-memory hardware profile cache (primarily for tests or manual refresh).
 */
export function clearHardwareProfileCache() {
  cachedHardwareProfile = null;
}

/**
 * Detects host CPU, RAM, GPU(s), accurate 64-bit VRAM, and active display dimensions.
 * Cached in memory with a safe, fast fallback on non-Windows or probe error.
 */
export function detectHardwareProfile(options = {}) {
  const {
    forceRefresh = false,
    timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
    platform = process.platform,
    probeWindowsGpu,
    probeMacGpu,
    probeLinuxGpu,
    totalRamGbOverride,
  } = options || {};
  const isCustomProbe =
    typeof probeWindowsGpu === 'function' ||
    typeof probeMacGpu === 'function' ||
    typeof probeLinuxGpu === 'function' ||
    options?.platform !== undefined;

  if (!forceRefresh && !isCustomProbe && cachedHardwareProfile) {
    return structuredClone(cachedHardwareProfile);
  }

  const cpus = os.cpus() || [];
  const cpuCores = cpus.length || 1;
  const cpuModel = String(cpus[0]?.model || 'Unknown CPU').replace(/\s+/g, ' ').trim();
  const ramGb = Number.isFinite(Number(totalRamGbOverride))
    ? round1(Number(totalRamGbOverride))
    : round1(os.totalmem() / ONE_GIB);

  let gpuInfo = {
    gpuName: 'Unknown GPU',
    isIntegrated: true,
    isBasicDisplay: false,
    vramMb: 0,
    displayWidth: 1920,
    displayHeight: 1080,
    refreshHz: 60,
    gpus: [],
  };
  let probeSource = 'fallback';

  if (typeof probeWindowsGpu === 'function' || (platform === 'win32' && !probeMacGpu && !probeLinuxGpu)) {
    try {
      const raw = typeof probeWindowsGpu === 'function' ? probeWindowsGpu() : queryWindowsGpuDefault(timeoutMs);
      if (raw && typeof raw === 'object') {
        gpuInfo = parseWindowsGpuProbePayload(raw);
        probeSource = 'windows-cim-registry';
      }
    } catch {
      // Safe fast fallback using os.totalmem/os.cpus
    }
  } else if (typeof probeMacGpu === 'function' || platform === 'darwin') {
    try {
      const raw = typeof probeMacGpu === 'function' ? probeMacGpu() : queryMacGpuDefault(timeoutMs);
      if (raw && typeof raw === 'object') {
        gpuInfo = parseMacSystemProfilerDisplays(raw, ramGb);
        probeSource = 'macos-system-profiler';
      }
    } catch {
      // Safe fallback
    }
  } else if (typeof probeLinuxGpu === 'function' || platform === 'linux') {
    try {
      const raw = typeof probeLinuxGpu === 'function' ? probeLinuxGpu() : queryLinuxGpuDefault(timeoutMs);
      if (raw && typeof raw === 'object') {
        gpuInfo = parseLinuxGpuProbe(raw);
        probeSource = 'linux-gpu-probe';
      }
    } catch {
      // Safe fallback
    }
  }

  const { tier, recommendedVideoProfile } = classifyHardwareTier({
    ramGb,
    vramMb: gpuInfo.vramMb,
    isIntegrated: gpuInfo.isIntegrated,
    isBasicDisplay: gpuInfo.isBasicDisplay,
    displayWidth: gpuInfo.displayWidth,
    displayHeight: gpuInfo.displayHeight,
  });

  const profile = {
    platform,
    cpuModel,
    cpuCores,
    ramGb,
    gpuName: gpuInfo.gpuName,
    isIntegrated: gpuInfo.isIntegrated,
    vramMb: gpuInfo.vramMb,
    gpus: gpuInfo.gpus,
    displayWidth: gpuInfo.displayWidth,
    displayHeight: gpuInfo.displayHeight,
    refreshHz: gpuInfo.refreshHz,
    tier,
    recommendedVideoProfile,
    probeSource,
    detectedAt: new Date().toISOString(),
  };

  if (!isCustomProbe) {
    cachedHardwareProfile = profile;
  }
  return structuredClone(profile);
}

/**
 * Discovers system `ffprobe` binary without external dependencies or hardcoded personal paths.
 */
export function findFfprobePath(options = {}) {
  const env = options.env || process.env;
  const force = options.force === true;
  if (typeof options.ffprobePath === 'string') {
    return options.ffprobePath && fs.existsSync(options.ffprobePath) ? options.ffprobePath : '';
  }

  const now = Date.now();
  if (!force && !options.env && cachedFfprobePath !== null && now - cachedFfprobeCheckedAt < FFPROBE_LOOKUP_TTL_MS) {
    if (!cachedFfprobePath || fs.existsSync(cachedFfprobePath)) {
      return cachedFfprobePath;
    }
  }

  let found = '';
  if (process.platform === 'win32') {
    const localApp = env.LOCALAPPDATA || '';
    const wingetCandidate = localApp ? path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'ffprobe.exe') : '';
    if (wingetCandidate && fs.existsSync(wingetCandidate)) {
      found = wingetCandidate;
    } else {
      try {
        const out = execFileSync('where.exe', ['ffprobe'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
          windowsHide: true,
        });
        found =
          out
            .split(/\r?\n/)
            .map((s) => s.trim())
            .find((s) => s && fs.existsSync(s)) || '';
      } catch {
        found = '';
      }
    }
  } else {
    for (const candidate of ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe', '/usr/bin/ffprobe']) {
      if (fs.existsSync(candidate)) {
        found = candidate;
        break;
      }
    }
    if (!found) {
      try {
        const out = execFileSync('which', ['ffprobe'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
        }).trim();
        if (out && fs.existsSync(out)) found = out;
      } catch {
        found = '';
      }
    }
  }

  if (!options.env) {
    cachedFfprobePath = found;
    cachedFfprobeCheckedAt = now;
  }
  return found;
}

// ---------------------------------------------------------------------------
// Pure-JS Image Header Parser (PNG/APNG, JPEG, GIF, WebP) — zero subprocesses
// ---------------------------------------------------------------------------

function parsePngBuffer(buf) {
  if (buf.length < 24) return null;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);

  // Detect APNG acTL chunk before first IDAT
  let isAnimatedImage = false;
  let frameCount = 1;
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataPos = offset + 8;
    if (chunkType === 'acTL' && dataPos + 4 <= buf.length) {
      const numFrames = buf.readUInt32BE(dataPos);
      if (numFrames > 1) {
        isAnimatedImage = true;
        frameCount = numFrames;
      }
      break;
    }
    if (chunkType === 'IDAT' || chunkType === 'IEND') break;
    const next = dataPos + chunkLen + 4;
    if (next <= offset) break;
    offset = next;
  }

  return { format: 'png', width, height, isAnimatedImage, frameCount, fps: 0, durationSec: 0 };
}

function parseJpegBuffer(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 1 < buf.length) {
    // Advance to next 0xFF marker prefix
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;

    const marker = buf[offset++];
    // Standalone markers without length
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) break; // EOI
      continue;
    }
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && offset + 7 <= buf.length) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      return { format: 'jpeg', width, height, isAnimatedImage: false, frameCount: 1, fps: 0, durationSec: 0 };
    }

    offset += segLen;
  }
  return null;
}

function parseGifBuffer(buf) {
  if (buf.length < 13) return null;
  const sig = buf.subarray(0, 6).toString('ascii');
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;

  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  const packed = buf[10];
  let offset = 13;
  if ((packed & 0x80) !== 0) {
    offset += 3 * (1 << ((packed & 0x07) + 1));
  }

  let frameCount = 0;
  let pendingDelayCs = 0;
  let totalDelaySec = 0;

  while (offset < buf.length) {
    const introducer = buf[offset++];
    if (introducer === 0x3b) {
      // GIF Trailer
      break;
    }
    if (introducer === 0x2c) {
      // Image Descriptor
      if (offset + 9 > buf.length) break;
      frameCount++;
      const frameDelay = pendingDelayCs > 0 ? Math.max(0.02, pendingDelayCs / 100) : 0.1;
      totalDelaySec += frameDelay;
      pendingDelayCs = 0;

      const imgPacked = buf[offset + 8];
      offset += 9;
      if ((imgPacked & 0x80) !== 0) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (offset >= buf.length) break;
      offset++; // LZW Minimum Code Size
      while (offset < buf.length) {
        const subLen = buf[offset++];
        if (subLen === 0) break;
        offset += subLen;
      }
      continue;
    }
    if (introducer === 0x21) {
      // Extension block
      if (offset >= buf.length) break;
      const label = buf[offset++];
      if (label === 0xf9 && offset + 5 <= buf.length && buf[offset] === 4) {
        pendingDelayCs = buf.readUInt16LE(offset + 2);
      }
      while (offset < buf.length) {
        const subLen = buf[offset++];
        if (subLen === 0) break;
        offset += subLen;
      }
      continue;
    }
    // Unexpected byte / truncated stream
    break;
  }

  const isAnimatedImage = frameCount > 1;
  const durationSec = isAnimatedImage && totalDelaySec > 0 ? round2(totalDelaySec) : 0;
  const fps = isAnimatedImage && totalDelaySec > 0 ? clamp(round1(frameCount / totalDelaySec), 1, 60) : 0;

  return {
    format: 'gif',
    width,
    height,
    isAnimatedImage,
    frameCount: Math.max(1, frameCount),
    fps,
    durationSec,
  };
}

function parseWebpBuffer(buf) {
  if (buf.length < 16) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return null;
  }

  let width = 0;
  let height = 0;
  let isAnimatedImage = false;
  let anmfCount = 0;
  let totalMs = 0;
  let offset = 12;

  while (offset + 8 <= buf.length) {
    const fourCC = buf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataPos = offset + 8;

    if (fourCC === 'VP8X' && dataPos + 10 <= buf.length) {
      const flags = buf[dataPos];
      if ((flags & 0x02) !== 0) isAnimatedImage = true;
      width = (buf[dataPos + 4] | (buf[dataPos + 5] << 8) | (buf[dataPos + 6] << 16)) + 1;
      height = (buf[dataPos + 7] | (buf[dataPos + 8] << 8) | (buf[dataPos + 9] << 16)) + 1;
    } else if (fourCC === 'VP8 ' && dataPos + 10 <= buf.length) {
      // Lossy keyframe start code: 0x9D 0x01 0x2A
      if (buf[dataPos + 3] === 0x9d && buf[dataPos + 4] === 0x01 && buf[dataPos + 5] === 0x2a) {
        if (!width) width = buf.readUInt16LE(dataPos + 6) & 0x3fff;
        if (!height) height = buf.readUInt16LE(dataPos + 8) & 0x3fff;
      }
    } else if (fourCC === 'VP8L' && dataPos + 5 <= buf.length && buf[dataPos] === 0x2f) {
      const bits = buf.readUInt32LE(dataPos + 1);
      if (!width) width = (bits & 0x3fff) + 1;
      if (!height) height = ((bits >> 14) & 0x3fff) + 1;
    } else if (fourCC === 'ANIM') {
      isAnimatedImage = true;
    } else if (fourCC === 'ANMF') {
      anmfCount++;
      if (anmfCount > 1) isAnimatedImage = true;
      if (dataPos + 15 <= buf.length) {
        const durMs = buf[dataPos + 12] | (buf[dataPos + 13] << 8) | (buf[dataPos + 14] << 16);
        totalMs += Math.max(20, durMs || 100);
      }
    }

    const padded = chunkSize + (chunkSize & 1);
    const next = dataPos + padded;
    if (next <= offset) break;
    offset = next;
  }

  if (!width || !height) return null;
  const durationSec = isAnimatedImage && totalMs > 0 ? round2(totalMs / 1000) : 0;
  const fps = isAnimatedImage && anmfCount > 1 && totalMs > 0 ? clamp(round1((anmfCount * 1000) / totalMs), 1, 60) : 0;

  return {
    format: 'webp',
    width,
    height,
    isAnimatedImage,
    frameCount: Math.max(1, anmfCount || (isAnimatedImage ? 2 : 1)),
    fps,
    durationSec,
  };
}

function parseBmpBuffer(buf) {
  if (buf.length < 26 || buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  const dibSize = buf.readUInt32LE(14);
  let width = 0;
  let height = 0;
  if (dibSize === 12) {
    width = buf.readUInt16LE(18);
    height = buf.readUInt16LE(20);
  } else if (dibSize >= 40) {
    width = buf.readInt32LE(18);
    height = Math.abs(buf.readInt32LE(22));
  }
  if (!width || !height || width <= 0 || height <= 0 || width > 65535 || height > 65535) return null;
  return {
    format: 'bmp',
    width,
    height,
    isAnimatedImage: false,
    frameCount: 1,
    fps: 0,
    durationSec: 0,
  };
}

function parseAvifBuffer(buf) {
  if (buf.length < 16) return null;
  if (buf.subarray(4, 8).toString('ascii') !== 'ftyp') return null;
  const ftypSize = buf.readUInt32BE(0);
  const ftypEnd = Math.min(buf.length, ftypSize >= 16 ? ftypSize : 32);
  let isAvif = false;
  let isAnimatedImage = false;
  for (let pos = 8; pos + 4 <= ftypEnd; pos += 4) {
    if (pos === 12) continue; // minor_version
    const brand = buf.subarray(pos, pos + 4).toString('ascii');
    if (brand === 'avif') isAvif = true;
    if (brand === 'avis') {
      isAvif = true;
      isAnimatedImage = true;
    }
  }
  if (!isAvif) return null;

  let width = 0;
  let height = 0;
  const ispeIdx = buf.indexOf('ispe', ftypEnd, 'ascii');
  if (ispeIdx >= 4 && ispeIdx + 16 <= buf.length) {
    const w = buf.readUInt32BE(ispeIdx + 8);
    const h = buf.readUInt32BE(ispeIdx + 12);
    if (w > 0 && h > 0 && w <= 65535 && h <= 65535) {
      width = w;
      height = h;
    }
  }
  if (!isAnimatedImage && buf.indexOf('moov', ftypEnd, 'ascii') >= 4) {
    isAnimatedImage = true;
  }

  return {
    format: 'avif',
    width,
    height,
    isAnimatedImage,
    frameCount: isAnimatedImage ? 2 : 1,
    fps: 0,
    durationSec: 0,
  };
}

/**
 * Pure-JS image header parser for PNG (incl. APNG), JPEG, GIF (incl. animated frame count),
 * WebP (incl. VP8/VP8L/VP8X + ANIM/ANMF detection), BMP, and AVIF.
 */
export function parseImageHeaderBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  return (
    parsePngBuffer(buf) ||
    parseJpegBuffer(buf) ||
    parseGifBuffer(buf) ||
    parseWebpBuffer(buf) ||
    parseBmpBuffer(buf) ||
    parseAvifBuffer(buf)
  );
}

/**
 * Reads only the required header bytes of an image file on disk (zero subprocesses).
 */
export function parseImageHeader(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 8) return null;
  } catch {
    return null;
  }

  const ext = path.extname(filePath).toLowerCase();
  // shortcut: caps in-memory GIF/WebP scan at 4 MiB prefix; switch to streaming block-skip if >4 MiB animated GIFs have frame 2 past 4 MiB
  const maxBytes =
    ext === '.gif' || ext === '.webp'
      ? Math.min(stat.size, 4 * ONE_MIB)
      : ext === '.jpg' || ext === '.jpeg'
        ? Math.min(stat.size, 256 * 1024)
        : Math.min(stat.size, 64 * 1024);

  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return parseImageHeaderBuffer(buf.subarray(0, bytesRead));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Video ffprobe + On-Disk Probe Cache (.atelier-data/media-probe-cache.json)
// ---------------------------------------------------------------------------

const memoryProbeCaches = new Map(); // cachePath -> { loaded: boolean, entries: Record<string, object> }

function loadProbeCache(cachePath) {
  if (!cachePath) return { loaded: true, entries: {} };
  const resolved = path.resolve(cachePath);
  const existing = memoryProbeCaches.get(resolved);
  if (existing && existing.loaded) return existing;

  let entries = {};
  try {
    if (fs.existsSync(resolved)) {
      const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      if (parsed && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)) {
        entries = parsed.entries;
      }
    }
  } catch {
    entries = {};
  }

  const state = { loaded: true, entries };
  memoryProbeCaches.set(resolved, state);
  return state;
}

function saveProbeCache(cachePath, state) {
  if (!cachePath || !state) return;
  const resolved = path.resolve(cachePath);
  const keys = Object.keys(state.entries);
  if (keys.length > MAX_PROBE_CACHE_ENTRIES) {
    const excess = keys.length - MAX_PROBE_CACHE_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete state.entries[keys[i]];
    }
  }
  try {
    atomicWriteFile(resolved, `${JSON.stringify({ version: 1, entries: state.entries }, null, 2)}\n`);
  } catch {
    // Non-fatal: cache remains in memory
  }
}

/**
 * Invalidates cached ffprobe entries for a file or vault item directory so re-probing picks up fresh media.
 */
export function invalidateProbeCacheForPath(targetPath, cachePath = '') {
  if (!targetPath || typeof targetPath !== 'string') return 0;
  const resolvedTarget = path.resolve(targetPath);
  const norm = (p) => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));
  const targetNorm = norm(resolvedTarget);
  const targetPrefix = targetNorm.endsWith(path.sep) ? targetNorm : `${targetNorm}${path.sep}`;

  const cachePaths = new Set();
  if (cachePath && typeof cachePath === 'string') {
    cachePaths.add(path.resolve(cachePath));
  } else {
    for (const k of memoryProbeCaches.keys()) cachePaths.add(k);
  }

  let removed = 0;
  for (const cp of cachePaths) {
    const state = loadProbeCache(cp);
    let dirty = false;
    for (const key of Object.keys(state.entries)) {
      const entryFile = key.split('|')[0] || '';
      const entryNorm = norm(entryFile);
      if (entryNorm === targetNorm || entryNorm.startsWith(targetPrefix)) {
        delete state.entries[key];
        removed++;
        dirty = true;
      }
    }
    if (dirty) {
      saveProbeCache(cp, state);
    }
  }
  return removed;
}

function parseFrameRate(raw) {
  if (!raw || typeof raw !== 'string') return 0;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const fps = num / den;
      return fps > 0 && fps <= 240 ? round2(fps) : 0;
    }
    return 0;
  }
  const single = Number(raw);
  return Number.isFinite(single) && single > 0 && single <= 240 ? round2(single) : 0;
}

function probeVideoWithFfprobe(filePath, stat, options = {}) {
  const cachePath =
    options.cachePath === null
      ? ''
      : typeof options.cachePath === 'string' && options.cachePath
        ? options.cachePath
        : path.join(resolveDataDir(options), 'media-probe-cache.json');

  const cacheKey = `${path.resolve(filePath)}|${stat.size}|${Math.trunc(stat.mtimeMs)}`;
  const cacheState = cachePath ? loadProbeCache(cachePath) : null;
  if (cacheState && cacheState.entries[cacheKey]) {
    return { ...cacheState.entries[cacheKey], cached: true };
  }

  const ffprobe = findFfprobePath({ ffprobePath: options.ffprobePath });
  if (!ffprobe) return null;

  try {
    const stdout = execFileSync(
      ffprobe,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', path.resolve(filePath)],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: DEFAULT_PROBE_TIMEOUT_MS,
        windowsHide: true,
      }
    );
    const data = JSON.parse(stdout);
    const streams = Array.isArray(data?.streams) ? data.streams : [];
    const format = data?.format && typeof data.format === 'object' ? data.format : {};
    const videoStream = streams.find((s) => s && s.codec_type === 'video') || null;
    const hasAudio = streams.some((s) => s && s.codec_type === 'audio');

    const width = Math.max(0, Math.round(Number(videoStream?.width) || 0));
    const height = Math.max(0, Math.round(Number(videoStream?.height) || 0));
    const fps = parseFrameRate(videoStream?.avg_frame_rate) || parseFrameRate(videoStream?.r_frame_rate) || 0;
    const durationSec = round2(Number(format.duration) || Number(videoStream?.duration) || 0);
    const codec = String(videoStream?.codec_name || '').toLowerCase();

    const rawBitrate =
      Number(format.bit_rate) ||
      Number(videoStream?.bit_rate) ||
      (durationSec > 0 ? (stat.size * 8) / durationSec : 0);
    const bitrateMbps = rawBitrate > 0 ? round2(rawBitrate / 1_000_000) : 0;

    const container = path.extname(String(filePath || '')).toLowerCase().replace(/^\./, '');
    const formatName = String(format.format_name || '').toLowerCase();

    const probed = {
      width,
      height,
      fps,
      durationSec,
      codec,
      container,
      formatName,
      bitrateMbps,
      hasAudio,
      isAnimatedImage: false,
      sizeBytes: stat.size,
      probeSource: 'ffprobe',
    };

    if (cacheState) {
      cacheState.entries[cacheKey] = probed;
      saveProbeCache(cachePath, cacheState);
    }
    return { ...probed, cached: false };
  } catch {
    return null;
  }
}

function probeSpritesheetMetadata(filePath, item, stat) {
  const ss = item?.spritesheet && typeof item.spritesheet === 'object' ? item.spritesheet : {};
  const header = filePath ? parseImageHeader(filePath) : null;

  const framesArr = Array.isArray(ss.frames) ? ss.frames : null;
  const cols = Math.max(0, Math.round(Number(ss.cols) || 0));
  const rows = Math.max(0, Math.round(Number(ss.rows) || 0));
  const frameCount = framesArr
    ? framesArr.length
    : Math.max(1, Math.round(Number(ss.frames) || (cols && rows ? cols * rows : 1)));

  const firstFrame = framesArr && framesArr.length > 0 ? framesArr[0] : null;
  const frameWidth = Math.max(
    0,
    Math.round(Number(ss.frameWidth) || Number(firstFrame?.width) || Number(item?.width) || 0)
  );
  const frameHeight = Math.max(
    0,
    Math.round(Number(ss.frameHeight) || Number(firstFrame?.height) || Number(item?.height) || 0)
  );

  const atlasWidth = Math.max(
    0,
    Math.round(
      Number(header?.width) ||
        Number(ss.atlasWidth) ||
        (cols > 0 && frameWidth > 0 ? cols * frameWidth : 0) ||
        frameWidth
    )
  );
  const atlasHeight = Math.max(
    0,
    Math.round(
      Number(header?.height) ||
        Number(ss.atlasHeight) ||
        (rows > 0 && frameHeight > 0 ? rows * frameHeight : 0) ||
        frameHeight
    )
  );

  let fps = Number(ss.fps) || 0;
  let durationSec = 0;
  if (framesArr && framesArr.length > 0) {
    let totalDur = 0;
    for (const f of framesArr) {
      const d = Number(f?.duration);
      totalDur += Number.isFinite(d) && d > 0 ? d : 1 / 15;
    }
    durationSec = round2(totalDur);
    if (!fps && totalDur > 0) {
      fps = clamp(round1(framesArr.length / totalDur), 1, 120);
    }
  } else if (fps > 0) {
    durationSec = round2(frameCount / fps);
  } else {
    fps = 15;
    durationSec = round2(frameCount / fps);
  }

  const decodedRgbaVramMb = atlasWidth > 0 && atlasHeight > 0 ? round2((atlasWidth * atlasHeight * 4) / ONE_MIB) : 0;

  return {
    width: frameWidth || atlasWidth,
    height: frameHeight || atlasHeight,
    atlasWidth,
    atlasHeight,
    frameWidth: frameWidth || atlasWidth,
    frameHeight: frameHeight || atlasHeight,
    frameCount,
    cols: cols || (frameWidth > 0 && atlasWidth > 0 ? Math.max(1, Math.round(atlasWidth / frameWidth)) : 1),
    rows: rows || (frameHeight > 0 && atlasHeight > 0 ? Math.max(1, Math.round(atlasHeight / frameHeight)) : 1),
    decodedRgbaVramMb,
    fps,
    durationSec,
    codec: header?.format || 'spritesheet',
    bitrateMbps: 0,
    hasAudio: false,
    isAnimatedImage: false,
    sizeBytes: stat ? stat.size : Math.max(0, Number(item?.sizeBytes) || 0),
    probeSource: header ? 'spritesheet+header' : 'spritesheet-meta',
  };
}

/**
 * Probes media dimensions, timing, codec, bitrate, animation flags, and RGBA VRAM metadata.
 * Pure-JS header parsing for images/spritesheets (zero subprocesses); cached `ffprobe` for videos.
 */
export function probeMediaMetadata(filePath, item = {}, options = {}) {
  const kind = String(item?.kind || '').toLowerCase();
  let stat = null;
  if (filePath && typeof filePath === 'string') {
    try {
      const s = fs.statSync(filePath);
      if (s.isFile()) stat = s;
    } catch {
      stat = null;
    }
  }

  const sizeBytes = stat ? stat.size : Math.max(0, Number(item?.sizeBytes) || 0);

  if (kind === 'scene-spritesheet') {
    return probeSpritesheetMetadata(stat ? filePath : '', item, stat);
  }

  if (kind === 'video') {
    if (stat) {
      const probed = probeVideoWithFfprobe(filePath, stat, options);
      if (probed) return probed;
    }
    const container = path.extname(String(filePath || item?.mediaRel || '')).toLowerCase().replace(/^\./, '');
    return {
      width: Math.max(0, Math.round(Number(item?.width) || 0)),
      height: Math.max(0, Math.round(Number(item?.height) || 0)),
      fps: 0,
      durationSec: 0,
      codec: '',
      container,
      bitrateMbps: 0,
      hasAudio: false,
      isAnimatedImage: false,
      sizeBytes,
      probeSource: 'fallback',
    };
  }

  if (kind === 'web') {
    return {
      width: Math.max(0, Math.round(Number(item?.width) || 0)),
      height: Math.max(0, Math.round(Number(item?.height) || 0)),
      fps: 60,
      durationSec: 0,
      codec: 'web',
      bitrateMbps: 0,
      hasAudio: false,
      isAnimatedImage: false,
      sizeBytes,
      probeSource: 'web-meta',
    };
  }

  // Image / scene-image / scene-preview — pure-JS header parser (zero subprocesses)
  const header = stat ? parseImageHeader(filePath) : null;
  return {
    width: header?.width || Math.max(0, Math.round(Number(item?.width) || 0)),
    height: header?.height || Math.max(0, Math.round(Number(item?.height) || 0)),
    fps: header?.fps || 0,
    durationSec: header?.durationSec || 0,
    codec: header?.format || '',
    bitrateMbps: 0,
    hasAudio: false,
    isAnimatedImage: Boolean(header?.isAnimatedImage),
    frameCount: header?.frameCount || 1,
    sizeBytes,
    probeSource: header ? 'image-header' : 'fallback',
  };
}

// ---------------------------------------------------------------------------
// Hardware-Aware Risk Analyzer & Conversion Planner (Pure Function)
// ---------------------------------------------------------------------------

function pushRisk(risks, risk) {
  risks.push(risk);
}

/**
 * Pure risk analyzer comparing a single wallpaper's media properties against the user's hardware profile.
 */
export function analyzeWallpaperRisk(item = {}, mediaMeta = {}, hardware = {}, options = {}) {
  const { glassBlurPx = 22, ecoMode = true, canCaptureWe = true } = options || {};

  const kind = String(item?.kind || 'image').toLowerCase();
  const tier = ['low', 'mid', 'high', 'workstation'].includes(hardware?.tier) ? hardware.tier : 'mid';
  const recommendedProfile =
    VIDEO_PROFILES[hardware?.recommendedVideoProfile]?.id ||
    (tier === 'low' ? 'eco-720p24' : 'balanced-1080p30');
  const targetProfile = VIDEO_PROFILES[recommendedProfile];
  const targetBitrateMbps = PROFILE_TARGET_BITRATE_MBPS[recommendedProfile] || 5.0;

  const dispW = Math.max(640, Number(hardware?.displayWidth) || 1920);
  const dispH = Math.max(360, Number(hardware?.displayHeight) || 1080);
  const isIntegrated = Boolean(hardware?.isIntegrated);
  const vramBudgetMb =
    Number(hardware?.vramMb) > 0
      ? Number(hardware.vramMb)
      : tier === 'low'
        ? 1024
        : tier === 'mid'
          ? 4096
          : 8192;

  const width = Math.max(0, Math.round(Number(mediaMeta?.width) || Number(item?.width) || 0));
  const height = Math.max(0, Math.round(Number(mediaMeta?.height) || Number(item?.height) || 0));
  const fps = Math.max(0, round1(Number(mediaMeta?.fps) || 0));
  const codec = String(mediaMeta?.codec || '').toLowerCase();
  const durationSec = Math.max(0, round2(Number(mediaMeta?.durationSec) || 0));
  const sizeBytes = Math.max(0, Math.round(Number(mediaMeta?.sizeBytes) || Number(item?.sizeBytes) || 0));
  const sizeMb = sizeBytes / ONE_MIB;
  const bitrateMbps =
    Number(mediaMeta?.bitrateMbps) > 0
      ? round2(Number(mediaMeta.bitrateMbps))
      : kind === 'video' && durationSec > 0 && sizeBytes > 0
        ? round2((sizeBytes * 8) / (durationSec * 1_000_000))
        : 0;
  const hasAudio = Boolean(mediaMeta?.hasAudio);
  const isAnimatedImage = Boolean(mediaMeta?.isAnimatedImage);
  const isAnimated = kind === 'video' || kind === 'scene-spritesheet' || kind === 'web' || isAnimatedImage;

  const effW = width || dispW;
  const effH = height || dispH;
  const singleFrameRgbaMb = (effW * effH * 4) / ONE_MIB;
  const displaySurfaceMb = (dispW * dispH * 4) / ONE_MIB;

  // Spritesheet atlas geometry
  let atlasW = Math.max(0, Math.round(Number(mediaMeta?.atlasWidth) || Number(item?.spritesheet?.atlasWidth) || 0));
  let atlasH = Math.max(0, Math.round(Number(mediaMeta?.atlasHeight) || Number(item?.spritesheet?.atlasHeight) || 0));
  if (kind === 'scene-spritesheet' && (!atlasW || !atlasH)) {
    const ss = item?.spritesheet || {};
    const cols = Math.max(1, Number(ss.cols) || Number(mediaMeta?.cols) || 1);
    const rows = Math.max(1, Number(ss.rows) || Number(mediaMeta?.rows) || 1);
    atlasW = atlasW || cols * effW;
    atlasH = atlasH || rows * effH;
  }
  const decodedRgbaVramMb =
    kind === 'scene-spritesheet'
      ? Number(mediaMeta?.decodedRgbaVramMb) > 0
        ? Number(mediaMeta.decodedRgbaVramMb)
        : (atlasW * atlasH * 4) / ONE_MIB
      : 0;

  // Honest VRAM & RAM footprint model
  let baseVramMb = 0;
  let estimatedRamMb = 0;

  if (kind === 'video') {
    // Hardware video decoder DPB (~5 NV12 surfaces = 7.5 B/px) + RGBA compositor texture (4 B/px)
    const fpsQueueFactor = fps >= 50 ? 1.25 : 1.0;
    baseVramMb = ((effW * effH * 11.5) / ONE_MIB) * fpsQueueFactor;
    estimatedRamMb = Math.min(sizeMb, 32) + (sizeMb > 20 ? 22 : 12);
  } else if (kind === 'scene-spritesheet') {
    baseVramMb = decodedRgbaVramMb + singleFrameRgbaMb;
    estimatedRamMb = decodedRgbaVramMb * 0.5 + sizeMb + 8;
  } else if (kind === 'web') {
    baseVramMb = displaySurfaceMb * 4 + 45;
    estimatedRamMb = 120 + Math.min(sizeMb * 1.5, 180);
  } else if (isAnimatedImage) {
    const cachedFrames = clamp(Number(mediaMeta?.frameCount) || 4, 2, 6);
    baseVramMb = singleFrameRgbaMb * cachedFrames;
    estimatedRamMb = singleFrameRgbaMb * Math.min(cachedFrames + 2, 8) + sizeMb + 10;
  } else {
    baseVramMb = singleFrameRgbaMb;
    estimatedRamMb = sizeMb + singleFrameRgbaMb * 0.25 + 4;
  }

  const blurOverheadVramMb =
    glassBlurPx > 0 ? displaySurfaceMb * (glassBlurPx >= 16 ? (isAnimated ? 1.5 : 0.75) : 0.5) : 0;
  const estimatedVramMb = round1(baseVramMb + blurOverheadVramMb);
  estimatedRamMb = round1(estimatedRamMb);

  const risks = [];
  let rawScore = 0;

  // 1. oversized-resolution
  if (width > 0 && height > 0) {
    const pxRatio = (width * height) / Math.max(1, dispW * dispH);
    const exceedsDisplay = width > dispW * 1.25 || height > dispH * 1.25 || pxRatio >= 1.5;
    const exceedsTierCap = isAnimated && (width > targetProfile.maxWidth * 1.15 || height > targetProfile.maxHeight * 1.15);

    if (exceedsDisplay || exceedsTierCap) {
      let sev = 'caution';
      if ((pxRatio >= 3.0 && (tier === 'low' || tier === 'mid')) || (width >= 3840 && tier === 'low')) {
        sev = 'critical';
      } else if (pxRatio >= 2.0 || (width >= 3840 && isAnimated) || (tier === 'low' && exceedsTierCap)) {
        sev = 'high';
      }
      rawScore += sev === 'critical' ? 34 : sev === 'high' ? 24 : 12;
      pushRisk(risks, {
        code: 'oversized-resolution',
        severity: sev,
        titleEn: `${width}×${height} exceeds display or tier target`,
        titleVi: `Độ phân giải ${width}×${height} vượt màn hình hoặc mức máy`,
        detailEn: `Wallpaper is ${width}×${height} while your display is ${dispW}×${dispH} (recommended cap ${targetProfile.maxWidth}×${targetProfile.maxHeight}). Downscaling cuts GPU texture and decode load.`,
        detailVi: `Hình nền đạt ${width}×${height} trong khi màn hình là ${dispW}×${dispH} (khuyến nghị tối đa ${targetProfile.maxWidth}×${targetProfile.maxHeight}). Giảm độ phân giải giúp giảm tải GPU và giải mã.`,
      });
    }
  }

  // 2. high-vram-footprint
  const vramSharePct = round1((estimatedVramMb / Math.max(256, vramBudgetMb)) * 100);
  if (
    vramSharePct >= 4 ||
    estimatedVramMb >= 120 ||
    (tier === 'low' && estimatedVramMb >= 45) ||
    (isIntegrated && estimatedVramMb >= 75)
  ) {
    let sev = 'caution';
    if (vramSharePct >= 12 || estimatedVramMb >= 250 || (tier === 'low' && estimatedVramMb >= 90)) {
      sev = 'critical';
    } else if (vramSharePct >= 6 || estimatedVramMb >= 120 || (tier === 'low' && estimatedVramMb >= 60)) {
      sev = 'high';
    }
    rawScore += sev === 'critical' ? 35 : sev === 'high' ? 24 : 12;
    pushRisk(risks, {
      code: 'high-vram-footprint',
      severity: sev,
      titleEn: `Estimated ${Math.round(estimatedVramMb)} MB VRAM footprint`,
      titleVi: `Ước tính chiếm ~${Math.round(estimatedVramMb)} MB VRAM`,
      detailEn: `Uses roughly ${Math.round(estimatedVramMb)} MB of your ${formatMb(vramBudgetMb)} GPU memory (~${vramSharePct}%), which can cause compositor stutters alongside IDE views.`,
      detailVi: `Tiêu tốn khoảng ${Math.round(estimatedVramMb)} MB trên ${formatMb(vramBudgetMb)} bộ nhớ GPU (~${vramSharePct}%), dễ gây giật khung hình khi dùng chung với IDE.`,
    });
  }

  // 3. heavy-file-bitrate
  if (kind === 'video') {
    const brCaution = tier === 'low' ? 6 : tier === 'mid' ? 12 : 18;
    const brHigh = tier === 'low' ? 15 : tier === 'mid' ? 25 : 35;
    const brCrit = tier === 'low' ? 35 : tier === 'mid' ? 50 : 70;
    const sizeCautionMb = tier === 'low' ? 15 : 20;

    if (bitrateMbps >= brCaution || sizeMb >= sizeCautionMb) {
      let sev = 'caution';
      if (bitrateMbps >= brCrit || sizeMb >= 100) {
        sev = 'critical';
      } else if (bitrateMbps >= brHigh || sizeMb >= 50) {
        sev = 'high';
      }
      rawScore += sev === 'critical' ? 30 : sev === 'high' ? 20 : 10;
      const brLabel = bitrateMbps > 0 ? ` at ${bitrateMbps} Mbps` : '';
      const brLabelVi = bitrateMbps > 0 ? ` ở mức ${bitrateMbps} Mbps` : '';
      pushRisk(risks, {
        code: 'heavy-file-bitrate',
        severity: sev,
        titleEn: `Heavy video stream (${round1(sizeMb)} MB${bitrateMbps > 0 ? ` · ${bitrateMbps} Mbps` : ''})`,
        titleVi: `Video nặng (${round1(sizeMb)} MB${bitrateMbps > 0 ? ` · ${bitrateMbps} Mbps` : ''})`,
        detailEn: `File is ${round1(sizeMb)} MB${brLabel}. Transcoding to ${targetProfile.labelEn} trims disk I/O, RAM buffers, and decoder bandwidth.`,
        detailVi: `Tệp nặng ${round1(sizeMb)} MB${brLabelVi}. Chuyển sang ${targetProfile.labelVi} giúp giảm đọc đĩa, bộ đệm RAM và băng thông giải mã.`,
      });
    }
  } else {
    const nonVideoCautionMb = tier === 'low' ? 10 : 15;
    if (sizeMb >= nonVideoCautionMb) {
      const sev = sizeMb >= 80 ? 'critical' : sizeMb >= 35 ? 'high' : 'caution';
      rawScore += sev === 'critical' ? 28 : sev === 'high' ? 18 : 10;
      pushRisk(risks, {
        code: 'heavy-file-bitrate',
        severity: sev,
        titleEn: `Large media payload (${round1(sizeMb)} MB)`,
        titleVi: `Dung lượng hình nền lớn (${round1(sizeMb)} MB)`,
        detailEn: `Asset takes ${round1(sizeMb)} MB on disk and slows initial decode and memory loading.`,
        detailVi: `Tệp chiếm ${round1(sizeMb)} MB trên đĩa, làm chậm quá trình nạp và giải mã vào bộ nhớ.`,
      });
    }
  }

  // 4. high-fps-decode
  if (isAnimated && kind !== 'web' && fps > 32) {
    let sev = 'caution';
    if (fps >= 55 && tier === 'low') {
      sev = 'critical';
    } else if ((fps >= 55 && (tier === 'mid' || width >= 2560)) || (fps > 32 && tier === 'low')) {
      sev = 'high';
    }
    rawScore += sev === 'critical' ? 26 : sev === 'high' ? 18 : 8;
    pushRisk(risks, {
      code: 'high-fps-decode',
      severity: sev,
      titleEn: `High frame rate (${Math.round(fps)} fps)`,
      titleVi: `Tốc độ khung hình cao (${Math.round(fps)} fps)`,
      detailEn: `Decoding ${Math.round(fps)} frames/sec continuously increases GPU video engine and compositor load; ${targetProfile.fps} fps looks smooth for a background layer.`,
      detailVi: `Giải mã liên tục ${Math.round(fps)} khung hình/giây làm tăng tải bộ giải mã GPU; giới hạn ${targetProfile.fps} fps đã đủ mượt cho lớp nền.`,
    });
  }

  // 5. non-hw-codec-or-audio (also flags .mkv/.mov containers for reliable Chromium playback via Eco MP4)
  const videoContainer =
    kind === 'video'
      ? String(mediaMeta?.container || path.extname(String(item?.mediaRel || '')).toLowerCase().replace(/^\./, '')).toLowerCase()
      : '';
  const isNonNativeContainer =
    kind === 'video' && !item?.ecoOptimized && (videoContainer === 'mkv' || videoContainer === 'mov');

  if (kind === 'video') {
    const isHeavyCodec = Boolean(codec && (HEAVY_CODECS.has(codec) || !HW_FRIENDLY_CODECS.has(codec)));
    if (isHeavyCodec || hasAudio || isNonNativeContainer) {
      const sev =
        isNonNativeContainer || (isHeavyCodec && (tier === 'low' || tier === 'mid' || isIntegrated))
          ? 'high'
          : 'caution';
      rawScore += sev === 'high' ? 16 : 7;
      const reasonsEn = [];
      const reasonsVi = [];
      if (isNonNativeContainer) {
        reasonsEn.push(`${videoContainer.toUpperCase()} container may not play reliably in Chromium`);
        reasonsVi.push(`định dạng ${videoContainer.toUpperCase()} có thể không phát ổn định trên Chromium`);
      }
      if (isHeavyCodec) {
        reasonsEn.push(`${codec.toUpperCase()} codec can trigger heavier/software decode`);
        reasonsVi.push(`codec ${codec.toUpperCase()} có thể tốn CPU giải mã hơn H.264`);
      }
      if (hasAudio) {
        reasonsEn.push('embedded audio track wastes demuxer buffers');
        reasonsVi.push('có luồng âm thanh thừa gây tốn bộ đệm');
      }
      const titleEn = isNonNativeContainer
        ? `${videoContainer.toUpperCase()} container — Eco MP4 recommended`
        : isHeavyCodec
          ? `Non-baseline codec (${codec.toUpperCase()})`
          : 'Unused audio track in video';
      const titleVi = isNonNativeContainer
        ? `Định dạng ${videoContainer.toUpperCase()} — nên chuyển sang Eco MP4`
        : isHeavyCodec
          ? `Codec chưa tối ưu (${codec.toUpperCase()})`
          : 'Video chứa luồng âm thanh thừa';
      pushRisk(risks, {
        code: 'non-hw-codec-or-audio',
        severity: sev,
        titleEn,
        titleVi,
        detailEn: `${reasonsEn.join(' and ')}. Re-encoding to silent H.264 yuv420p MP4 guarantees hardware decode.`,
        detailVi: `${reasonsVi.join(' và ')}. Chuyển sang MP4 H.264 yuv420p không âm thanh đảm bảo phát mượt và giải mã phần cứng ổn định.`,
      });
    }
  }

  // 6. web-continuous-engine
  if (kind === 'web') {
    const sev = tier === 'low' ? 'critical' : tier === 'mid' || sizeMb > 25 ? 'high' : 'caution';
    rawScore += sev === 'critical' ? 36 : sev === 'high' ? 26 : 16;
    pushRisk(risks, {
      code: 'web-continuous-engine',
      severity: sev,
      titleEn: 'Live web wallpaper runs a continuous browser loop',
      titleVi: 'Hình nền Web chạy liên tục công cụ trình duyệt',
      detailEn: `Keeps an embedded DOM/Canvas/WebGL frame alive (~${Math.round(estimatedRamMb)} MB RAM). Capturing to an Eco H.264 video loop replaces continuous script and shader work.`,
      detailVi: `Duy trì khung DOM/Canvas/WebGL hoạt động liên tục (~${Math.round(estimatedRamMb)} MB RAM). Ghi thành vòng lặp video Eco H.264 giúp bỏ tải chạy script và shader.`,
    });
  }

  // 7. spritesheet-rgba-vram
  if (kind === 'scene-spritesheet') {
    let sev = 'caution';
    if (decodedRgbaVramMb >= 150 || (tier === 'low' && decodedRgbaVramMb >= 50)) {
      sev = 'critical';
    } else if (
      decodedRgbaVramMb >= 60 ||
      (tier === 'low' && decodedRgbaVramMb >= 20) ||
      (isIntegrated && decodedRgbaVramMb >= 40)
    ) {
      sev = 'high';
    }
    rawScore += sev === 'critical' ? 34 : sev === 'high' ? 24 : 14;
    pushRisk(risks, {
      code: 'spritesheet-rgba-vram',
      severity: sev,
      titleEn: `Spritesheet atlas holds ${round1(decodedRgbaVramMb)} MB decoded RGBA VRAM`,
      titleVi: `Spritesheet giữ ${round1(decodedRgbaVramMb)} MB RGBA giải nén trên VRAM`,
      detailEn: `Full ${atlasW}×${atlasH} atlas stays uncompressed in GPU memory while repainting frames on a 2D canvas. Converting to H.264 video moves playback to the hardware decoder.`,
      detailVi: `Toàn bộ bảng ảnh ${atlasW}×${atlasH} phải giải nén RGBA trong VRAM và vẽ lại liên tục. Chuyển sang video H.264 giúp giảm mạnh VRAM và dùng giải mã phần cứng.`,
    });
  }

  // 8. animated-image-cpu
  if (isAnimatedImage) {
    let sev = 'caution';
    if ((sizeMb >= 20 || singleFrameRgbaMb >= 8) && (tier === 'low' || tier === 'mid')) {
      sev = 'critical';
    } else if (sizeMb >= 8 || effW * effH >= 1280 * 720 || tier === 'low') {
      sev = 'high';
    }
    rawScore += sev === 'critical' ? 32 : sev === 'high' ? 24 : 14;
    const fmt = (codec || 'gif').toUpperCase();
    pushRisk(risks, {
      code: 'animated-image-cpu',
      severity: sev,
      titleEn: `Animated ${fmt} decodes frames on CPU`,
      titleVi: `Ảnh động ${fmt} giải mã từng khung hình bằng CPU`,
      detailEn: `Animated ${fmt} lacks GPU hardware video decoding and uploads full RGBA bitmaps per frame. Converting to H.264 MP4 cuts CPU usage and file size sharply.`,
      detailVi: `Ảnh động ${fmt} không dùng bộ giải mã video phần cứng và phải nạp lại ảnh RGBA liên tục. Chuyển sang MP4 H.264 giúp giảm mạnh CPU và dung lượng.`,
    });
  }

  // 9. glass-blur-compound
  if (isAnimated && glassBlurPx >= 16) {
    const sev =
      glassBlurPx >= 20 && (tier === 'low' || isIntegrated || fps >= 45 || effW >= 2560) ? 'high' : 'caution';
    rawScore += sev === 'high' ? 16 : 8;
    pushRisk(risks, {
      code: 'glass-blur-compound',
      severity: sev,
      titleEn: `Glass blur (${glassBlurPx}px) compounds animated backdrop cost`,
      titleVi: `Hiệu ứng kính mờ (${glassBlurPx}px) nhân đôi tải nền động`,
      detailEn: `Frosted glass re-blurs every animated frame across UI surfaces. Lowering wallpaper resolution/fps or reducing blur keeps scrolling responsive.`,
      detailVi: `Kính mờ phải tính lại hiệu ứng mờ trên mọi khung hình động. Giảm độ phân giải/fps video hoặc giảm độ mờ kính sẽ giữ giao diện mượt hơn.`,
    });
  }

  // 10. eco-mode-disabled
  if (isAnimated && ecoMode === false) {
    const sev = tier === 'low' || tier === 'mid' || isIntegrated ? 'high' : 'caution';
    rawScore += sev === 'high' ? 14 : 8;
    pushRisk(risks, {
      code: 'eco-mode-disabled',
      severity: sev,
      titleEn: 'Eco Mode is turned off for an animated wallpaper',
      titleVi: 'Chế độ Eco đang tắt với hình nền động',
      detailEn: 'Animated playback keeps decoding even when the window is unfocused or occluded. Enabling Eco Mode pauses background frames automatically.',
      detailVi: 'Hình nền động vẫn tiếp tục giải mã ngay cả khi cửa sổ không được chọn hoặc bị che. Bật Eco Mode để tự động tạm dừng khi nền không hiển thị.',
    });
  }

  // Sort highest severity first
  risks.sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0));

  const score = clamp(Math.round(rawScore), 0, 100);
  const maxRiskRank = risks.reduce((max, r) => Math.max(max, SEVERITY_RANK[r.severity] || 0), 0);

  let severity = 'safe';
  if (maxRiskRank >= SEVERITY_RANK.critical || score >= 70) {
    severity = 'critical';
  } else if (maxRiskRank >= SEVERITY_RANK.high || score >= 40) {
    severity = 'high';
  } else if (risks.length > 0 || score >= 15) {
    severity = 'caution';
  }

  // Conversion planner (honest formula-based estimatedSavingsPct)
  let conversion = {
    canConvertToVideo: false,
    strategy: 'none',
    recommendedProfile,
    estimatedSavingsPct: 0,
    actionLabelEn: '',
    actionLabelVi: '',
  };

  if (kind === 'video') {
    const needsResReduction = width > targetProfile.maxWidth * 1.05 || height > targetProfile.maxHeight * 1.05;
    const needsFpsReduction = fps > targetProfile.fps + 2;
    const needsCodecOrAudioFix = hasAudio || isNonNativeContainer || Boolean(codec && !HW_FRIENDLY_CODECS.has(codec));
    const needsBitrateReduction = bitrateMbps > targetBitrateMbps * 1.25 || sizeMb > 15;
    const alreadyEcoMatching =
      Boolean(item?.ecoOptimized || item?.convertedToVideo) &&
      !needsResReduction &&
      !needsFpsReduction &&
      !needsCodecOrAudioFix &&
      !needsBitrateReduction;

    if (!alreadyEcoMatching && (needsResReduction || needsFpsReduction || needsCodecOrAudioFix || needsBitrateReduction)) {
      let fileSavingsPct = 0;
      const outW = width > 0 ? Math.min(width, targetProfile.maxWidth) : targetProfile.maxWidth;
      const outH = height > 0 ? Math.min(height, targetProfile.maxHeight) : targetProfile.maxHeight;
      const pxScale = width > 0 && height > 0 ? (outW * outH) / (width * height) : 1;
      const fpsScale = fps > targetProfile.fps ? targetProfile.fps / fps : 1;
      const decodeSavingsPct = Math.round((1 - pxScale * Math.sqrt(fpsScale)) * 100);

      if (sizeBytes > 0 && durationSec > 0) {
        const resScaleVsProfile = clamp((outW * outH) / (targetProfile.maxWidth * targetProfile.maxHeight), 0.35, 1);
        const estTargetBytes = ((targetBitrateMbps * 1_000_000) / 8) * durationSec * resScaleVsProfile;
        fileSavingsPct = Math.round((1 - estTargetBytes / sizeBytes) * 100);
      } else {
        const combined = pxScale * Math.sqrt(fpsScale) * (hasAudio ? 0.92 : 1) * (needsCodecOrAudioFix ? 0.85 : 1);
        fileSavingsPct = Math.round((1 - combined) * 100);
      }
      const savingsPct = Math.max(fileSavingsPct, decodeSavingsPct);

      if (savingsPct >= 10 || needsResReduction || needsFpsReduction || needsCodecOrAudioFix) {
        conversion = {
          canConvertToVideo: true,
          strategy: 'video-eco-transcode',
          recommendedProfile,
          estimatedSavingsPct: clamp(savingsPct, 10, 92),
          actionLabelEn: 'Optimize video',
          actionLabelVi: 'Tối ưu video',
        };
      }
    }
  } else if (kind === 'scene-spritesheet') {
    const outW = Math.min(effW, targetProfile.maxWidth);
    const outH = Math.min(effH, targetProfile.maxHeight);
    // Compare decoded RGBA atlas + frame canvas vs H.264 hardware decoder YUV420p (~5 NV12 surfaces = 7.5 B/px)
    const currentFootprint = Math.max(1, decodedRgbaVramMb + singleFrameRgbaMb);
    const targetVideoVramMb = (outW * outH * 7.5) / ONE_MIB;
    const rawPct = Math.round((1 - targetVideoVramMb / currentFootprint) * 100);
    conversion = {
      canConvertToVideo: true,
      strategy: 'spritesheet-to-video',
      recommendedProfile,
      estimatedSavingsPct: clamp(rawPct, 25, 90),
      actionLabelEn: 'Convert spritesheet to video',
      actionLabelVi: 'Chuyển spritesheet sang video',
    };
  } else if (isAnimatedImage) {
    let rawPct = 60;
    if (sizeBytes > 0 && durationSec > 0) {
      const estMp4Bytes = ((Math.min(targetBitrateMbps, 3.0) * 1_000_000) / 8) * durationSec;
      rawPct = Math.round((1 - estMp4Bytes / sizeBytes) * 100);
    } else {
      const targetVideoVramMb = (Math.min(effW, targetProfile.maxWidth) * Math.min(effH, targetProfile.maxHeight) * 7.5) / ONE_MIB;
      rawPct = baseVramMb > 0 ? Math.round((1 - targetVideoVramMb / baseVramMb) * 100) : 60;
    }
    conversion = {
      canConvertToVideo: true,
      strategy: 'animated-image-to-video',
      recommendedProfile,
      estimatedSavingsPct: clamp(rawPct, 30, 88),
      actionLabelEn: 'Convert animation to video',
      actionLabelVi: 'Chuyển ảnh động sang video',
    };
  } else if (kind === 'web') {
    const targetVideoRamMb = 28;
    const rawPct = estimatedRamMb > 0 ? Math.round((1 - targetVideoRamMb / estimatedRamMb) * 100) : 65;
    conversion = {
      canConvertToVideo: Boolean(canCaptureWe),
      strategy: 'web-capture-video',
      recommendedProfile,
      estimatedSavingsPct: clamp(rawPct, 35, 80),
      actionLabelEn: 'Capture web as Eco video',
      actionLabelVi: 'Ghi web thành video Eco',
    };
  } else if (
    (kind === 'scene-image' || kind === 'scene-preview' || kind === 'scene-bundle') &&
    (item?.originalType === 'scene' || Boolean(item?.sourceDir))
  ) {
    // Honest: static scene-image is already lightweight; capturing WE scene adds motion at Eco cost (0% reduction vs static)
    conversion = {
      canConvertToVideo: Boolean(canCaptureWe),
      strategy: 'we-scene-capture-video',
      recommendedProfile,
      estimatedSavingsPct: 0,
      actionLabelEn: 'Capture scene as Eco video',
      actionLabelVi: 'Ghi scene thành video Eco',
    };
  }

  return {
    id: String(item?.id || ''),
    severity,
    score,
    estimatedVramMb,
    estimatedRamMb,
    media: {
      width,
      height,
      fps,
      codec,
      bitrateMbps,
      hasAudio,
      durationSec,
      isAnimatedImage,
      sizeBytes,
    },
    risks,
    conversion,
  };
}

function resolveVaultItemFilePath(item, wallpapersDir) {
  if (item?.filePath && typeof item.filePath === 'string' && fs.existsSync(item.filePath)) {
    return item.filePath;
  }
  if (wallpapersDir && item?.id && item?.mediaRel) {
    const candidate = path.join(wallpapersDir, item.id, item.mediaRel);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

/**
 * Analyzes every wallpaper in a vault against host hardware and current Atelier config.
 */
export function analyzeVaultWallpapers(vaultItems = [], hardware = null, config = null, options = {}) {
  const hw = hardware || detectHardwareProfile({ forceRefresh: Boolean(options?.forceRefresh) });
  const list = Array.isArray(vaultItems) ? vaultItems : [];

  const glassEnabled = config?.theme?.glassEnabled !== false;
  const glassBlurPx = glassEnabled ? Math.max(0, Number(config?.theme?.glassBlur ?? 22)) : 0;
  const ecoMode = config?.wallpaper?.ecoMode !== false;
  const wallpapersDir = options?.wallpapersDir || '';

  const itemsById = {};
  let safeCount = 0;
  let cautionCount = 0;
  let highCount = 0;
  let criticalCount = 0;
  let convertibleCount = 0;
  let totalVaultBytes = 0;

  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id) continue;
    const filePath = resolveVaultItemFilePath(item, wallpapersDir);
    const mediaMeta = probeMediaMetadata(filePath, item, {
      ffprobePath: options?.ffprobePath,
      cachePath: options?.cachePath,
      dataDir: options?.dataDir,
    });
    const analysis = analyzeWallpaperRisk(item, mediaMeta, hw, {
      glassBlurPx,
      ecoMode,
      canCaptureWe: options?.canCaptureWe !== undefined ? options.canCaptureWe : true,
    });

    itemsById[item.id] = analysis;
    totalVaultBytes += analysis.media.sizeBytes || 0;

    if (analysis.severity === 'safe') safeCount++;
    else if (analysis.severity === 'caution') cautionCount++;
    else if (analysis.severity === 'high') highCount++;
    else if (analysis.severity === 'critical') criticalCount++;

    if (analysis.conversion.canConvertToVideo) convertibleCount++;
  }

  return {
    hardware: hw,
    itemsById,
    summary: {
      total: Object.keys(itemsById).length,
      safeCount,
      cautionCount,
      highCount,
      criticalCount,
      convertibleCount,
      totalVaultBytes,
    },
  };
}
