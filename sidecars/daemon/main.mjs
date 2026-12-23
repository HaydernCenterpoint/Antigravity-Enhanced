import fs from 'node:fs';
import {
  acquireDaemonLock,
  checkDaemonHealth,
  checkExistingInstance,
  repairAutostartShortcutsIfNeeded,
  triggerDaemonBurst,
} from '../../src/autostart/windows-autostart.mjs';
import { AtelierInjector } from '../../src/cdp/injector.mjs';
import {
  discoverCdpPort,
  readDevToolsActivePortFile,
  watchCdpTargets,
  watchDevToolsActivePort,
} from '../../src/cdp/transport.mjs';
import { ConfigStore } from '../../src/config/store.mjs';
import { AtelierServer } from '../../src/server/http-server.mjs';
import { createWorkshopWatcher, WallpaperVault } from '../../src/wallpaper/vault.mjs';

const BURST_INTERVAL_MS = 60;
const BURST_WATCH_DURATION_MS = 4500;
const BURST_CDP_TIMEOUT_MS = 450;
const RECONCILE_DISCONNECTED_MS = 2500;
const RECONCILE_DISCONNECTED_IDLE_MS = 6000;
const RECONCILE_CONNECTED_MS = 6000;
const RECONCILE_STEADY_MS = 15000;
const STEADY_CLEAN_TICKS = 2;
const DISCONNECTED_IDLE_TICKS = 4;

export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = { port: null, cdpPort: null, dataDir: null, open: false, watch: false };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (cur.startsWith('--port=')) args.port = Number(cur.slice(7));
    else if (cur === '--cdp-port' && argv[i + 1]) args.cdpPort = Number(argv[++i]);
    else if (cur.startsWith('--cdp-port=')) args.cdpPort = Number(cur.slice(11));
    else if (cur === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (cur.startsWith('--data-dir=')) args.dataDir = cur.slice(11);
    else if (cur === '--open') args.open = true;
    else if (cur === '--watch') args.watch = true;
  }
  return args;
}

export async function startAtelierDaemon(options = {}) {
  const store = new ConfigStore({ dataDir: options.dataDir });
  const loaded = store.load();
  if (loaded.warnings.length > 0) {
    for (const w of loaded.warnings) console.warn(`[Atelier] ${w}`);
  }

  const targetPort = options.port ?? store.get().ui.studioPort;
  const singleInstance = options.singleInstance !== false;

  // Single-instance check BEFORE binding port so duplicate launches exit cleanly
  if (singleInstance && Number(targetPort) > 0) {
    const existing = await checkExistingInstance({
      dataDir: store.paths.dataDir,
      port: targetPort,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.instanceCheckTimeoutMs ?? 450,
    });
    if (existing.running) {
      const studioUrl = existing.studioUrl || `http://127.0.0.1:${existing.port || targetPort}`;
      if (options.triggerBurstOnExisting !== false) {
        await triggerDaemonBurst(studioUrl, {
          fetchImpl: options.fetchImpl,
          timeoutMs: options.burstWakeTimeoutMs ?? 350,
          durationMs: 5000,
          reason: 'single-instance-wake',
        });
      }
      console.log(
        `[Antigravity Atelier] Already running at ${studioUrl}${existing.pid ? ` (PID ${existing.pid})` : ''}; exiting cleanly.`
      );
      return {
        alreadyRunning: true,
        existing,
        store,
        vault: null,
        injector: null,
        server: null,
        listenInfo: { port: existing.port || targetPort, url: studioUrl },
        backgroundReady: Promise.resolve(),
        stop: async () => {},
      };
    }
  }

  const vault = new WallpaperVault(store.paths.wallpapersDir);
  vault.load();

  let burstTriggerRef = () => {};
  let resetSteadyBackoffRef = () => {};
  let getDaemonPerfRef = () => ({ cdpPollIntervalMs: RECONCILE_CONNECTED_MS });
  const injector =
    options.injector ||
    new AtelierInjector({
      wallpapersDir: vault.wallpapersDir,
      persistSwarmGuards: true,
    });
  const server = new AtelierServer({
    store,
    vault,
    injector,
    cdpPort: options.cdpPort || null,
    defaultSteamRoots: options.defaultSteamRoots || null,
    autostartOptions: options.autostartOptions || {},
    onTriggerCdpBurst: (burstOpts) => burstTriggerRef(burstOpts),
    onBroadcast: (eventName) => {
      if (eventName === 'config-updated' || eventName === 'vault-updated') {
        resetSteadyBackoffRef();
      }
    },
    getDaemonPerf: () => getDaemonPerfRef(),
  });

  // Listen FIRST for sub-100ms HTTP readiness!
  let listenInfo;
  try {
    listenInfo = await server.listen(targetPort);
  } catch (err) {
    if (singleInstance && err && err.code === 'EADDRINUSE' && Number(targetPort) > 0) {
      const health = await checkDaemonHealth(targetPort, { fetchImpl: options.fetchImpl, timeoutMs: 500 });
      if (health.healthy) {
        if (options.triggerBurstOnExisting !== false) {
          await triggerDaemonBurst(health.studioUrl, {
            fetchImpl: options.fetchImpl,
            timeoutMs: options.burstWakeTimeoutMs ?? 350,
            durationMs: 5000,
            reason: 'eaddrinuse-wake',
          });
        }
        console.log(`[Antigravity Atelier] Already running at ${health.studioUrl}; exiting cleanly.`);
        return {
          alreadyRunning: true,
          existing: { running: true, reason: 'eaddrinuse-healthy', pid: null, port: health.port, studioUrl: health.studioUrl },
          store,
          vault,
          injector,
          server: null,
          listenInfo: { port: health.port, url: health.studioUrl },
          backgroundReady: Promise.resolve(),
          stop: async () => {},
        };
      }
    }
    throw err;
  }

  const releaseLock = acquireDaemonLock({
    dataDir: store.paths.dataDir,
    port: listenInfo.port,
    studioUrl: listenInfo.url,
  });
  const onProcessExit = () => releaseLock();
  process.once('exit', onProcessExit);

  let stopped = false;
  let fsReloadTimer = null;
  let cdpTimer = null;
  let reconcileInFlight = false;
  let workshopWatcher = null;
  const fileWatchers = [];

  // Watch config.json & custom.css for external edits
  const onDiskChange = () => {
    if (stopped) return;
    clearTimeout(fsReloadTimer);
    fsReloadTimer = setTimeout(async () => {
      if (stopped) return;
      try {
        store.load();
        server.warmActiveMediaCache();
        await server.syncCdpIfConfigured();
        server.broadcast('config-updated');
      } catch {
        // Ignore transient write lock while editing
      }
    }, 200);
    fsReloadTimer.unref?.();
  };

  for (const filePath of [store.paths.configPath, store.paths.customCssPath]) {
    try {
      const w = fs.watch(filePath, { persistent: false }, onDiskChange);
      w.on('error', () => {});
      fileWatchers.push(w);
    } catch {
      // Ignore
    }
  }

  // Defer Wallpaper Engine scan + scene upgrades off the startup critical path
  let bgWarmupImmediate = null;
  const backgroundReady = new Promise((resolve) => {
    bgWarmupImmediate = setImmediate(() => {
      bgWarmupImmediate = null;
      if (stopped) {
        resolve();
        return;
      }
      try {
        const scan = server.scanWeLibrary({ force: true });
        try {
          const upgradedCount = vault.upgradeScenePreviews(scan.items);
          if (upgradedCount > 0) {
            console.log(`[Antigravity Atelier] Upgraded ${upgradedCount} scene wallpaper(s) in vault`);
            if (!stopped) {
              server.warmActiveMediaCache();
              server.syncCdpIfConfigured().catch(() => {});
              server.broadcast('vault-updated');
            }
          }
        } catch {
          // Non-fatal upgrade error
        }

        if (!stopped && store.get().wallpaperEngine.watchWorkshop && scan.workshopDirs.length > 0) {
          workshopWatcher = createWorkshopWatcher(scan.workshopDirs, () => {
            if (stopped) return;
            const refreshed = server.scanWeLibrary({ force: true });
            try {
              if (vault.upgradeScenePreviews(refreshed.items) > 0) {
                server.syncCdpIfConfigured().catch(() => {});
              }
            } catch {
              // Non-fatal
            }
            server.broadcast('we-updated');
          });
        }

        if (!stopped && options.autoRepairShortcuts !== false && process.platform === 'win32') {
          repairAutostartShortcutsIfNeeded({
            dataDir: store.paths.dataDir,
            ...(options.autostartOptions || {}),
          })
            .then((repair) => {
              if (repair?.repaired) {
                console.log(
                  `[Antigravity Atelier] Auto-repaired ${repair.afterPatched - repair.beforePatched} Antigravity shortcut(s) after host update`
                );
              }
            })
            .catch(() => {
              // Non-fatal shortcut self-heal error
            });
        }
      } catch {
        // Non-fatal background scan failure
      } finally {
        resolve();
      }
    });
    bgWarmupImmediate.unref?.();
  });

  // Event-driven instant CDP attach: fs.watch on DevToolsActivePort + 60ms fast-attach burst,
  // stepping down gracefully to 6s connected and then a calm 15s steady-state cadence once clean.
  const burstIntervalMs = options.burstIntervalMs ?? BURST_INTERVAL_MS;
  const burstWatchDurationMs = options.burstDurationMs ?? BURST_WATCH_DURATION_MS;
  const burstCdpTimeoutMs = options.burstCdpTimeoutMs ?? BURST_CDP_TIMEOUT_MS;
  const disconnectedMs = options.reconcileDisconnectedMs ?? RECONCILE_DISCONNECTED_MS;
  const disconnectedIdleMs = options.reconcileDisconnectedIdleMs ?? Math.max(disconnectedMs, RECONCILE_DISCONNECTED_IDLE_MS);
  const connectedMs = options.reconcileConnectedMs ?? RECONCILE_CONNECTED_MS;
  const steadyMs = options.reconcileSteadyMs ?? Math.max(connectedMs, RECONCILE_STEADY_MS);
  const cdpDiscoveryOpts = {
    activePortPaths: options.activePortPaths,
    env: options.cdpEnv,
  };

  let burstUntilMs = 0;
  let burstExpectedPort = null;
  let lastWatchedPort = null;
  let lastWatchedFilePath = null;
  let pendingImmediateTick = false;
  let cdpInitImmediate = null;
  let portWatcher = null;
  let targetWatcher = null;
  let targetWatcherPort = null;
  let targetWatcherConnectingPort = null;
  let cleanSteadyStreak = 0;
  let disconnectedStreak = 0;
  let lastTargetCount = 0;
  let currentPollIntervalMs = burstIntervalMs;

  const swarmEventRetryTimers = new Map();

  const clearSwarmRetryTimer = (targetId) => {
    const t = swarmEventRetryTimers.get(targetId);
    if (t) {
      clearTimeout(t);
      swarmEventRetryTimers.delete(targetId);
    }
  };

  const clearAllSwarmRetryTimers = () => {
    for (const t of swarmEventRetryTimers.values()) {
      clearTimeout(t);
    }
    swarmEventRetryTimers.clear();
  };

  const closeTargetWatcher = () => {
    targetWatcherConnectingPort = null;
    targetWatcherPort = null;
    clearAllSwarmRetryTimers();
    if (targetWatcher) {
      try {
        targetWatcher.close();
      } catch {
        // Ignore
      }
      targetWatcher = null;
    }
  };

  const onCdpTargetEvent = (ev) => {
    if (stopped || !ev) return;
    if (ev.kind === 'swarm-destroyed') {
      clearSwarmRetryTimer(ev.targetId);
      injector.dropSwarmTarget?.(ev.targetId);
      return;
    }
    if (ev.kind === 'swarm' && ev.target) {
      if (ev.initial && injector.persistentSwarmSessions?.has(ev.target.id)) {
        return;
      }
      if (!ev.initial) {
        cleanSteadyStreak = 0;
      }
      clearSwarmRetryTimer(ev.target.id);
      const syncOpts = {
        persistGuard: Boolean(injector.persistSwarmGuards),
        reconcileOnly: Boolean(ev.initial),
        fromEvent: true,
      };
      injector
        .syncSingleSwarmTarget?.(ev.target, server.buildRuntimePayload(), syncOpts)
        .then((res) => {
          if (stopped || ev.initial || res?.synced) return;
          // One bounded retry in case the newly spawned OOPIF WebSocket was still initializing
          clearSwarmRetryTimer(ev.target.id);
          const retryTimer = setTimeout(() => {
            swarmEventRetryTimers.delete(ev.target.id);
            if (stopped) return;
            injector
              .syncSingleSwarmTarget?.(ev.target, server.buildRuntimePayload(), syncOpts)
              .catch(() => {});
          }, 120);
          retryTimer.unref?.();
          swarmEventRetryTimers.set(ev.target.id, retryTimer);
        })
        .catch(() => {});
      return;
    }
    if (ev.kind === 'page' && !ev.initial) {
      startFastAttachBurst({
        durationMs: 2500,
        preferredPort: targetWatcherPort,
        reason: 'target-page-created',
      });
    }
  };

  const ensureTargetWatcher = (port) => {
    if (stopped || options.watchCdpTargets === false || !port) return;
    if (targetWatcher && targetWatcherPort === port) return;
    if (targetWatcherConnectingPort === port) return;
    closeTargetWatcher();
    targetWatcherConnectingPort = port;
    watchCdpTargets(port, onCdpTargetEvent, {
      ...(options.cdpFetchImpl ? { fetchImpl: options.cdpFetchImpl } : {}),
      onDisconnect: () => {
        if (targetWatcherPort === port) {
          targetWatcher = null;
          targetWatcherPort = null;
        }
      },
    })
      .then((watcher) => {
        if (stopped || targetWatcherConnectingPort !== port) {
          watcher.close();
          return;
        }
        targetWatcherConnectingPort = null;
        if (watcher.connected) {
          targetWatcher = watcher;
          targetWatcherPort = port;
        }
      })
      .catch(() => {
        if (targetWatcherConnectingPort === port) {
          targetWatcherConnectingPort = null;
        }
      });
  };

  getDaemonPerfRef = () => ({
    cdpPollIntervalMs: currentPollIntervalMs,
    cleanSteadyStreak,
  });

  const resolveCandidatePort = () => {
    if (options.cdpPort) return options.cdpPort;
    if (lastWatchedPort && lastWatchedFilePath) {
      const current = readDevToolsActivePortFile(lastWatchedFilePath);
      if (current && current.port === lastWatchedPort) {
        return lastWatchedPort;
      }
      lastWatchedPort = null;
      lastWatchedFilePath = null;
    }
    return discoverCdpPort(cdpDiscoveryOpts);
  };

  const scheduleNextReconcile = (immediate = false) => {
    if (stopped) return;
    clearTimeout(cdpTimer);
    cdpTimer = null;
    if (immediate) {
      if (cdpInitImmediate) clearImmediate(cdpInitImmediate);
      cdpInitImmediate = setImmediate(() => {
        cdpInitImmediate = null;
        if (!stopped) runReconcileTick().catch(() => {});
      });
      cdpInitImmediate.unref?.();
      return;
    }

    const now = Date.now();
    const inBurst = now < burstUntilMs;
    if (!inBurst) {
      burstExpectedPort = null;
    }
    const st = injector.getStatus();
    const isCalmConnected = Boolean(st.connected && st.targetCount > 0 && !st.lastError);
    const delayMs = inBurst
      ? burstIntervalMs
      : isCalmConnected
        ? cleanSteadyStreak >= STEADY_CLEAN_TICKS
          ? steadyMs
          : connectedMs
        : disconnectedStreak >= DISCONNECTED_IDLE_TICKS
          ? disconnectedIdleMs
          : disconnectedMs;
    currentPollIntervalMs = delayMs;
    cdpTimer = setTimeout(() => {
      cdpTimer = null;
      runReconcileTick().catch(() => {});
    }, delayMs);
    cdpTimer.unref?.();
  };

  resetSteadyBackoffRef = () => {
    cleanSteadyStreak = 0;
    disconnectedStreak = 0;
    if (!stopped && !reconcileInFlight && cdpTimer) {
      scheduleNextReconcile(false);
    }
  };

  const runReconcileTick = async () => {
    if (stopped) return;
    if (reconcileInFlight) {
      pendingImmediateTick = true;
      return;
    }
    reconcileInFlight = true;
    try {
      const now = Date.now();
      const inBurst = now < burstUntilMs;
      const port = resolveCandidatePort();
      if (port && !stopped) {
        const beforeInjects =
          injector.stats.injectCount +
          injector.stats.updateCount +
          (injector.stats.swarmInjectCount || 0);
        const status = await server.syncCdpIfConfigured({
          reconcileOnly: true,
          port,
          ...(inBurst ? { timeoutMs: burstCdpTimeoutMs } : {}),
          ...(options.cdpFetchImpl ? { fetchImpl: options.cdpFetchImpl } : {}),
          ...cdpDiscoveryOpts,
        });
        const afterInjects =
          injector.stats.injectCount +
          injector.stats.updateCount +
          (injector.stats.swarmInjectCount || 0);
        if (
          status &&
          status.connected &&
          status.targetCount >= 1 &&
          !status.lastError
        ) {
          disconnectedStreak = 0;
          ensureTargetWatcher(status.port);
          if (afterInjects === beforeInjects && status.targetCount === lastTargetCount) {
            cleanSteadyStreak++;
          } else {
            cleanSteadyStreak = 0;
          }
          lastTargetCount = status.targetCount;
          if (!burstExpectedPort || status.port === burstExpectedPort) {
            // Immediately stop fast-attach burst once >= 1 Antigravity target is attached & injected!
            burstUntilMs = 0;
            burstExpectedPort = null;
          }
        } else {
          closeTargetWatcher();
          injector.closeAllPersistentSwarmSessions?.();
          cleanSteadyStreak = 0;
          lastTargetCount = 0;
          disconnectedStreak++;
        }
      } else {
        closeTargetWatcher();
        injector.closeAllPersistentSwarmSessions?.();
        cleanSteadyStreak = 0;
        lastTargetCount = 0;
        disconnectedStreak++;
      }
    } catch {
      cleanSteadyStreak = 0;
      lastTargetCount = 0;
      disconnectedStreak++;
      // Non-fatal CDP reconcile error (e.g. stale DevToolsActivePort after Antigravity closes)
    } finally {
      reconcileInFlight = false;
      if (!stopped) {
        const runNow = pendingImmediateTick;
        pendingImmediateTick = false;
        scheduleNextReconcile(runNow);
      }
    }
  };

  const startFastAttachBurst = ({ durationMs = burstWatchDurationMs, preferredPort = null, preferredFilePath = null } = {}) => {
    if (stopped) return;
    cleanSteadyStreak = 0;
    disconnectedStreak = 0;
    const boundedMs = Math.min(15000, Math.max(200, Number(durationMs) || burstWatchDurationMs));
    burstUntilMs = Math.max(burstUntilMs, Date.now() + boundedMs);
    if (Number.isInteger(preferredPort) && preferredPort >= 1024 && preferredPort <= 65535) {
      lastWatchedPort = preferredPort;
      lastWatchedFilePath = preferredFilePath || null;
      burstExpectedPort = preferredPort;
    }
    if (reconcileInFlight) {
      pendingImmediateTick = true;
      return;
    }
    scheduleNextReconcile(true);
  };
  burstTriggerRef = startFastAttachBurst;

  if (options.watchActivePort !== false) {
    portWatcher = watchDevToolsActivePort(
      (info) => {
        if (stopped) return;
        startFastAttachBurst({
          durationMs: burstWatchDurationMs,
          preferredPort: info.port,
          preferredFilePath: info.filePath,
          reason: 'port-file-change',
        });
      },
      {
        ...cdpDiscoveryOpts,
        retryDelayMs: options.portWatchRetryMs,
      }
    );
  }

  // Start initial fast-attach burst immediately on daemon boot so dual-launched Antigravity attaches in <200ms
  startFastAttachBurst({ durationMs: burstWatchDurationMs, reason: 'daemon-start' });

  async function stop() {
    if (stopped) return;
    stopped = true;
    burstUntilMs = 0;
    burstExpectedPort = null;
    pendingImmediateTick = false;
    if (bgWarmupImmediate) {
      clearImmediate(bgWarmupImmediate);
      bgWarmupImmediate = null;
    }
    if (cdpInitImmediate) {
      clearImmediate(cdpInitImmediate);
      cdpInitImmediate = null;
    }
    clearTimeout(fsReloadTimer);
    clearTimeout(cdpTimer);
    cdpTimer = null;
    if (portWatcher) {
      portWatcher.close();
      portWatcher = null;
    }
    closeTargetWatcher();
    for (const w of fileWatchers) {
      try {
        w.close();
      } catch {
        // Ignore
      }
    }
    if (workshopWatcher) {
      workshopWatcher.close();
      workshopWatcher = null;
    }
    injector.closeAllSessions();
    await server.close();
    process.removeListener('exit', onProcessExit);
    releaseLock();
  }

  return {
    alreadyRunning: false,
    store,
    vault,
    injector,
    server,
    listenInfo,
    backgroundReady,
    triggerCdpBurst: startFastAttachBurst,
    stop,
  };
}

const isDirectEntry = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isDirectEntry) {
  const args = parseCliArgs();
  startAtelierDaemon(args)
    .then(({ alreadyRunning, listenInfo, stop }) => {
      if (alreadyRunning) {
        process.exit(0);
        return;
      }
      console.log(`[Antigravity Atelier] Daemon & Config Studio listening on ${listenInfo.url}`);
      const shutdown = async () => {
        await stop();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error(`[Antigravity Atelier] Startup error: ${err.message}`);
      process.exit(1);
    });
}
