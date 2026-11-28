import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AUDIO_BAND_COUNT,
  AUDIO_BANDS128_COUNT,
  AUDIO_HELPER_FILENAME,
  AUDIO_HELPER_SOURCE_HASH,
  AudioSyncService,
  compileAudioHelper,
  createEmptyAudioFrame,
  detectAudioSyncCapability,
  runAudioHelperSelfTest,
  transformAudioFrame,
} from '../src/wallpaper/audio-sync.mjs';

function createMockChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdinEnded = false;
  child.killed = false;
  child.stdin = Object.assign(new EventEmitter(), {
    end() {
      child.stdinEnded = true;
    },
  });
  child.kill = () => {
    if (!child.killed) {
      child.killed = true;
      child.emit('exit', 0, 'SIGTERM');
    }
  };
  return child;
}

function makeRawFrame(overrides = {}) {
  return {
    ts: 1700000000000,
    active: true,
    rms: 0.3,
    bass: 0.4,
    mid: 0.25,
    treble: 0.1,
    beat: 0.5,
    bands: new Array(AUDIO_BAND_COUNT).fill(0.2),
    bands128: new Array(AUDIO_BANDS128_COUNT).fill(0.2),
    ...overrides,
  };
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('detectAudioSyncCapability handles non-Windows and missing csc gracefully', () => {
  const tmpBin = path.join(os.tmpdir(), 'atelier-audio-cap-test');

  const mac = detectAudioSyncCapability(tmpBin, { platform: 'darwin' });
  assert.equal(mac.supported, false);
  assert.equal(mac.cscPath, '');
  assert.equal(path.basename(mac.binaryPath), AUDIO_HELPER_FILENAME);
  assert.match(mac.reason, /darwin/i);

  const linux = detectAudioSyncCapability(tmpBin, { platform: 'linux' });
  assert.equal(linux.supported, false);
  assert.equal(linux.cscPath, '');

  const missingCsc = detectAudioSyncCapability(tmpBin, {
    platform: 'win32',
    cscPath: path.join(tmpBin, 'does-not-exist-csc.exe'),
  });
  assert.equal(missingCsc.supported, false);
  assert.equal(missingCsc.cscPath, '');
  assert.match(missingCsc.reason, /csc\.exe/i);

  const compileNonWin = compileAudioHelper(tmpBin, { platform: 'linux' });
  assert.equal(compileNonWin.ok, false);
  assert.equal(compileNonWin.cached, false);

  const selfTestNonWin = runAudioHelperSelfTest(tmpBin, { platform: 'darwin' });
  assert.equal(selfTestNonWin.ok, false);
  assert.deepEqual(selfTestNonWin.frames, []);
  assert.equal(selfTestNonWin.sampleFrame, null);
});

test('transformAudioFrame applies sensitivity scaling, clamping, and EMA smoothing accurately', () => {
  const empty = createEmptyAudioFrame(12345);
  assert.equal(empty.ts, 12345);
  assert.equal(empty.active, false);
  assert.equal(empty.bands.length, 64);
  assert.equal(empty.bands128.length, 128);

  const raw = makeRawFrame({
    rms: 0.25,
    bass: 0.4,
    mid: 0.3,
    treble: 0.1,
    beat: 0.5,
    bands: new Array(64).fill(0.25),
    bands128: new Array(128).fill(0.25),
  });

  // High sensitivity (2.0) with no smoothing
  const high = transformAudioFrame(raw, { sensitivity: 2.0, smoothing: 0 });
  assert.equal(high.rms, 0.5);
  assert.equal(high.bass, 0.8);
  assert.equal(high.beat, 1);
  assert.equal(high.bands[0], 0.5);
  assert.equal(high.bands128[127], 0.5);

  // Low sensitivity (0.5) with no smoothing
  const low = transformAudioFrame(raw, { sensitivity: 0.5, smoothing: 0 });
  assert.equal(low.rms, 0.125);
  assert.equal(low.bass, 0.2);
  assert.equal(low.bands[0], 0.125);

  // Clamping at sensitivity = 3.0 never exceeds 1.0
  const maxSens = transformAudioFrame(makeRawFrame({ bass: 0.9, beat: 0.9 }), { sensitivity: 10.0, smoothing: 0 });
  assert.equal(maxSens.bass, 1);
  assert.equal(maxSens.beat, 1);

  // Temporal EMA smoothing blends smoothly from prevFrame -> target
  const prev = transformAudioFrame(makeRawFrame({ rms: 0.8, bass: 0.8, beat: 0.1, bands: new Array(64).fill(0.8), bands128: new Array(128).fill(0.8) }), {
    sensitivity: 1.0,
    smoothing: 0,
  });
  const nextRaw = makeRawFrame({ rms: 0.0, bass: 0.0, beat: 0.9, bands: new Array(64).fill(0.0), bands128: new Array(128).fill(0.0) });
  const smoothed = transformAudioFrame(nextRaw, { sensitivity: 1.0, smoothing: 0.5, prevFrame: prev });
  assert.equal(smoothed.rms, 0.4);
  assert.equal(smoothed.bass, 0.4);
  assert.equal(smoothed.bands[10], 0.4);
  // Beat has faster attack (alpha = 0.5 * 0.35 = 0.175 -> 0.1 * 0.175 + 0.9 * 0.825 = 0.76)
  assert.ok(smoothed.beat > 0.7 && smoothed.beat < 0.85, `Expected fast beat attack, got ${smoothed.beat}`);

  // Inactive frame zeroes cleanly immediately even when prevFrame was hot and smoothing > 0
  const silent = transformAudioFrame(makeRawFrame({ active: false, rms: 0.5, bass: 0.5 }), {
    sensitivity: 1.5,
    smoothing: 0.8,
    prevFrame: prev,
  });
  assert.equal(silent.active, false);
  assert.equal(silent.rms, 0);
  assert.equal(silent.bass, 0);
  assert.equal(silent.beat, 0);
  assert.equal(silent.bands[0], 0);
  assert.equal(silent.bands128[64], 0);
});

test('AudioSyncService manages consumer refcount, idle grace stop, config updates, and stdout framing', async () => {
  const spawnedChildren = [];
  let compileCount = 0;

  const service = new AudioSyncService({
    binDir: path.join(os.tmpdir(), 'atelier-audio-service-mock'),
    sensitivity: 1.0,
    smoothing: 0.0,
    idleStopMs: 80,
    restartBackoffMs: 50,
    _detectCapability: (dir) => ({
      supported: true,
      cscPath: 'mock-csc.exe',
      binaryPath: path.join(dir, AUDIO_HELPER_FILENAME),
      reason: 'ready',
    }),
    _compileHelper: (dir) => {
      compileCount += 1;
      return {
        ok: true,
        binaryPath: path.join(dir, AUDIO_HELPER_FILENAME),
        cached: compileCount > 1,
        reason: 'ok',
      };
    },
    _spawn: () => {
      const child = createMockChild();
      spawnedChildren.push(child);
      return child;
    },
  });

  // Starts completely idle until first consumer attaches
  assert.equal(service.getStatus().running, false);
  assert.equal(service.getStatus().consumers, 0);
  assert.equal(service.getLatestFrame(), null);

  // First consumer auto-starts helper
  assert.equal(service.addConsumer(), 1);
  assert.equal(service.getStatus().running, true);
  assert.equal(spawnedChildren.length, 1);

  // Second consumer shares existing helper process
  assert.equal(service.addConsumer(), 2);
  assert.equal(spawnedChildren.length, 1);

  // Stream chunked NDJSON + malformed noise line into stdout
  const frames = [];
  service.on('frame', (frame) => frames.push(frame));

  const payload1 = JSON.stringify(makeRawFrame({ ts: 1001, rms: 0.2, bass: 0.3, beat: 0.4 }));
  const half = Math.floor(payload1.length / 2);
  spawnedChildren[0].stdout.emit('data', Buffer.from(`not-json\n${payload1.slice(0, half)}`));
  assert.equal(frames.length, 0);
  spawnedChildren[0].stdout.emit('data', Buffer.from(`${payload1.slice(half)}\n`));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].ts, 1001);
  assert.equal(frames[0].bass, 0.3);
  assert.equal(service.getStatus().active, true);
  assert.equal(service.getLatestFrame().ts, 1001);

  // Updating sensitivity live affects subsequent frames
  service.setConfig({ sensitivity: 2.0, smoothing: 0 });
  assert.equal(service.getStatus().sensitivity, 2.0);
  spawnedChildren[0].stdout.emit('data', Buffer.from(`${JSON.stringify(makeRawFrame({ ts: 1002, bass: 0.3 }))}\n`));
  assert.equal(frames.length, 2);
  assert.equal(frames[1].bass, 0.6);

  // Removing 1 of 2 consumers keeps helper running
  assert.equal(service.removeConsumer(), 1);
  await waitMs(110);
  assert.equal(service.getStatus().running, true);

  // Removing last consumer starts idle grace; re-attaching cancels stop!
  assert.equal(service.removeConsumer(), 0);
  assert.equal(service.getStatus().running, true);
  await waitMs(30);
  assert.equal(service.addConsumer(), 1);
  await waitMs(90);
  assert.equal(service.getStatus().running, true);
  assert.equal(spawnedChildren.length, 1);

  // Detaching last consumer and letting grace elapse stops helper cleanly
  assert.equal(service.removeConsumer(), 0);
  await waitMs(120);
  assert.equal(service.getStatus().running, false);
  assert.equal(spawnedChildren[0].stdinEnded, true);
  assert.equal(spawnedChildren[0].killed, true);
  // Latest frame transitioned cleanly to inactive zero frame on stop
  assert.equal(service.getLatestFrame().active, false);
  assert.equal(service.getLatestFrame().bass, 0);

  // Re-attaching spawns fresh helper; disabling via setConfig stops immediately
  assert.equal(service.addConsumer(), 1);
  assert.equal(spawnedChildren.length, 2);
  assert.equal(service.getStatus().running, true);

  service.setConfig({ enabled: false });
  assert.equal(service.getStatus().enabled, false);
  assert.equal(service.getStatus().running, false);
  assert.equal(spawnedChildren[1].killed, true);

  // Re-enabling while consumer is still attached auto-restarts!
  service.setConfig({ enabled: true });
  assert.equal(service.getStatus().running, true);
  assert.equal(spawnedChildren.length, 3);

  // Unexpected exit while consumer attached triggers backoff restart
  spawnedChildren[2].emit('exit', 1, null);
  assert.equal(service.getStatus().running, false);
  await waitMs(90);
  assert.equal(service.getStatus().running, true);
  assert.equal(spawnedChildren.length, 4);

  service.stop();
  assert.equal(service.getStatus().running, false);
});

test('AudioSyncService degrades cleanly when host is unsupported or csc is missing', () => {
  const service = new AudioSyncService({
    binDir: path.join(os.tmpdir(), 'atelier-audio-unsupported'),
    platform: 'linux',
  });

  const status0 = service.getStatus();
  assert.equal(status0.supported, false);
  assert.equal(status0.running, false);

  assert.equal(service.addConsumer(), 1);
  const status1 = service.getStatus();
  assert.equal(status1.running, false);
  assert.match(status1.lastError, /not supported/i);

  assert.equal(service.removeConsumer(), 0);
  service.stop();
});

test('Windows native C# helper compiles with SHA-256 cache, passes --self-test FFT accuracy, and exits cleanly on stdin EOF', async (t) => {
  const tempBinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-audio-native-'));
  t.after(() => {
    try {
      fs.rmSync(tempBinDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows file-handle teardown delay
    }
  });

  const cap = detectAudioSyncCapability(tempBinDir);
  if (!cap.supported) {
    t.skip(`Skipping native Windows C# compilation test: ${cap.reason}`);
    return;
  }

  // 1. Fresh compile via built-in .NET csc.exe
  const firstCompile = compileAudioHelper(tempBinDir);
  assert.equal(firstCompile.ok, true, firstCompile.reason);
  assert.equal(firstCompile.cached, false);
  assert.equal(path.basename(firstCompile.binaryPath), AUDIO_HELPER_FILENAME);
  assert.equal(fs.existsSync(firstCompile.binaryPath), true);
  assert.ok(fs.statSync(firstCompile.binaryPath).size > 4096);

  const hashFile = path.join(tempBinDir, 'atelier-audio-tap.sha256');
  assert.equal(fs.readFileSync(hashFile, 'utf8').trim(), AUDIO_HELPER_SOURCE_HASH);
  const leftoverCs = fs.readdirSync(tempBinDir).filter((f) => f.endsWith('.cs'));
  assert.deepEqual(leftoverCs, []);

  // 2. Second compile hits SHA-256 cache
  const cachedCompile = compileAudioHelper(tempBinDir);
  assert.equal(cachedCompile.ok, true);
  assert.equal(cachedCompile.cached, true);
  assert.equal(cachedCompile.binaryPath, firstCompile.binaryPath);

  // 3. Real C# FFT + band mapping + AGC + beat transient detection via --self-test
  const selfTest = runAudioHelperSelfTest(tempBinDir);
  assert.equal(selfTest.ok, true, selfTest.reason);
  assert.equal(selfTest.frames.length, 3);
  assert.ok(selfTest.sampleFrame);

  for (const frame of selfTest.frames) {
    assert.equal(typeof frame.ts, 'number');
    assert.equal(frame.active, true);
    assert.equal(frame.bands.length, 64);
    assert.equal(frame.bands128.length, 128);
    for (const key of ['rms', 'bass', 'mid', 'treble', 'beat']) {
      assert.ok(Number.isFinite(frame[key]) && frame[key] >= 0 && frame[key] <= 1, `${key} out of 0..1: ${frame[key]}`);
    }
    for (let i = 0; i < 64; i++) {
      assert.ok(frame.bands[i] >= 0 && frame.bands[i] <= 1);
      const expectedMono = 0.5 * (frame.bands128[i] + frame.bands128[64 + i]);
      assert.ok(
        Math.abs(frame.bands[i] - expectedMono) <= 0.002,
        `bands[${i}] (${frame.bands[i]}) != avg(L,R) (${expectedMono})`
      );
    }
    for (let i = 0; i < 128; i++) {
      assert.ok(frame.bands128[i] >= 0 && frame.bands128[i] <= 1);
    }
  }

  const peakFrame = selfTest.sampleFrame;

  // Beat transient detection must trigger clearly on the synthetic kick jump
  assert.ok(peakFrame.beat > 0.2, `Expected beat > 0.2 on synthetic beat pulse, got ${peakFrame.beat}`);

  // Verify 80 Hz tone peaks in low bands (0..15)
  const lowBandSlice = peakFrame.bands.slice(0, 16);
  const lowPeak = Math.max(...lowBandSlice);
  const lowPeakIdx = lowBandSlice.indexOf(lowPeak);
  assert.ok(lowPeak > 0.45, `Expected strong 80Hz peak in low bands 0..15, got ${lowPeak} at band ${lowPeakIdx}`);
  assert.ok(lowPeakIdx >= 4 && lowPeakIdx <= 14, `Expected 80Hz peak near low bands 4..14, got band ${lowPeakIdx}`);

  // Verify 440 Hz tone peaks in mid bands (22..32)
  const midBandSlice = peakFrame.bands.slice(22, 33);
  const midPeak = Math.max(...midBandSlice);
  const midPeakIdx = 22 + midBandSlice.indexOf(midPeak);
  assert.ok(midPeak > 0.4, `Expected strong 440Hz peak in mid bands 22..32, got ${midPeak} at band ${midPeakIdx}`);
  assert.ok(midPeakIdx >= 24 && midPeakIdx <= 30, `Expected 440Hz peak near mid bands 24..30, got band ${midPeakIdx}`);

  // Verify spectral separation: valley between 80Hz and 440Hz and treble (>2.2kHz) stay low
  const valleyAvg = peakFrame.bands.slice(17, 22).reduce((a, b) => a + b, 0) / 5;
  const trebleAvg = peakFrame.bands.slice(44, 64).reduce((a, b) => a + b, 0) / 20;
  assert.ok(lowPeak > valleyAvg * 2.5, `Expected 80Hz peak (${lowPeak}) >> valley (${valleyAvg})`);
  assert.ok(midPeak > valleyAvg * 2.0, `Expected 440Hz peak (${midPeak}) >> valley (${valleyAvg})`);
  assert.ok(trebleAvg < 0.12, `Expected low treble energy without high-freq input, got ${trebleAvg}`);
  assert.ok(peakFrame.bass > peakFrame.treble, `Expected bass (${peakFrame.bass}) > treble (${peakFrame.treble})`);
  assert.ok(peakFrame.mid > peakFrame.treble, `Expected mid (${peakFrame.mid}) > treble (${peakFrame.treble})`);

  // Verify stereo L/R separation in bands128 (left has higher 80Hz, right has higher 440Hz)
  const diffLR = peakFrame.bands128
    .slice(0, 64)
    .reduce((acc, v, i) => acc + Math.abs(v - peakFrame.bands128[64 + i]), 0);
  assert.ok(diffLR > 0.05, `Expected distinct L/R channels in bands128, total L-R diff=${diffLR}`);

  // 4. Live WASAPI loopback process emits valid JSON frame and exits cleanly with code 0 on stdin EOF
  const liveProc = spawn(firstCompile.binaryPath, [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const liveResult = await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let gotFrame = null;
    let closedStdin = false;

    const timer = setTimeout(() => {
      try {
        liveProc.kill();
      } catch {
        // Ignore
      }
      reject(new Error(`Live helper timed out. stderr=${stderr}`));
    }, 6000);

    liveProc.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });

    liveProc.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
      const lines = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (!gotFrame && lines.length > 0) {
        try {
          gotFrame = JSON.parse(lines[0]);
          if (!closedStdin) {
            closedStdin = true;
            liveProc.stdin.end();
          }
        } catch {
          // Wait for complete line
        }
      }
    });

    liveProc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    liveProc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, gotFrame, stderr });
    });
  });

  assert.equal(liveResult.code, 0, `Expected clean exit code 0 on stdin EOF, stderr=${liveResult.stderr}`);
  assert.ok(liveResult.gotFrame, 'Expected at least 1 live WASAPI/heartbeat JSON frame');
  assert.equal(liveResult.gotFrame.bands.length, 64);
  assert.equal(liveResult.gotFrame.bands128.length, 128);
  assert.equal(typeof liveResult.gotFrame.active, 'boolean');
});
