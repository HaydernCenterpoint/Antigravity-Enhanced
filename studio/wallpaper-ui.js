function encodeRelPath(rel) {
  return String(rel || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function resolveWallpaperAudioStyle(item) {
  if (!item || item.supportsAudioSync !== true) return 'none';
  const raw = typeof item.audioMeta?.style === 'string' ? item.audioMeta.style.trim().toLowerCase() : '';
  if (
    raw === 'bars' ||
    raw === 'ring' ||
    raw === 'wave' ||
    raw === 'scripted-bars' ||
    raw === 'effects-only' ||
    raw === 'web-audio'
  ) {
    return raw;
  }
  if (item.kind === 'web' || item.type === 'web') return 'web-audio';
  const vt = typeof item.audioMeta?.visualizerType === 'string' ? item.audioMeta.visualizerType.trim().toLowerCase() : '';
  if (vt === 'ring') return 'ring';
  if (vt === 'wave') return 'wave';
  if (vt === 'pulse' || vt === 'glow') return 'effects-only';
  if (vt === 'bars') return 'bars';
  return 'bars';
}

function getAudioStyleLabel(styleKey, tr) {
  const wp = tr?.wp || {};
  if (styleKey === 'ring') return wp.audioStyleRing || 'Audio Ring';
  if (styleKey === 'wave') return wp.audioStyleWave || 'Audio Wave';
  if (styleKey === 'scripted-bars') return wp.audioStyleScriptedBars || 'Custom EQ';
  if (styleKey === 'effects-only') return wp.audioStyleEffectsOnly || 'Audio FX';
  if (styleKey === 'web-audio') return wp.audioStyleWebAudio || 'Web Audio';
  if (styleKey === 'bars') return wp.audioStyleBars || 'Audio Bars';
  return wp.badgeAudioSync || 'Music Sync';
}

function buildVaultThumbUrl(vItem) {
  const verParam = vItem.sizeBytes ? `&v=${encodeURIComponent(String(vItem.sizeBytes))}` : '';
  if (vItem.previewRel) {
    return `/api/media/${encodeURIComponent(vItem.id)}/${encodeRelPath(vItem.previewRel)}?thumb=1${verParam}`;
  }
  if (
    vItem.mediaRel &&
    (vItem.kind === 'video' ||
      vItem.kind === 'image' ||
      vItem.kind === 'scene-live' ||
      vItem.kind === 'scene-bundle' ||
      vItem.kind === 'scene-image')
  ) {
    return `/api/media/${encodeURIComponent(vItem.id)}/${encodeRelPath(vItem.mediaRel)}?thumb=1${verParam}`;
  }
  return '';
}

let studioAudioEs = null;
let studioAudioCapability = null;
let studioAudioStatusFetchedAt = 0;
let studioMeterBinding = null;
let studioAudioVisHooked = false;

function closeStudioAudioStream() {
  if (studioAudioEs) {
    try {
      studioAudioEs.close();
    } catch {
      // Ignore close failures
    }
    studioAudioEs = null;
  }
}

function updateStudioMeterVisual(active, bands, enabled) {
  if (!studioMeterBinding || !studioMeterBinding.pill?.isConnected) {
    studioMeterBinding = null;
    closeStudioAudioStream();
    return;
  }
  const { pill, labelEl, bars, labels } = studioMeterBinding;
  const unsupported = studioAudioCapability && studioAudioCapability.supported === false;
  if (unsupported) {
    pill.className = 'wp-audio-meter-pill is-warn';
    labelEl.textContent = labels.unsupported;
  } else if (!enabled) {
    pill.className = 'wp-audio-meter-pill';
    labelEl.textContent = labels.off;
  } else if (active) {
    pill.className = 'wp-audio-meter-pill is-active';
    labelEl.textContent = labels.active;
  } else {
    pill.className = 'wp-audio-meter-pill';
    labelEl.textContent = labels.listening;
  }

  const binIndices = [1, 4, 9, 16, 26, 39, 54];
  for (let i = 0; i < bars.length; i++) {
    let level = 0.16;
    if (enabled && active && Array.isArray(bands) && bands.length > 0) {
      const idx = Math.min(bands.length - 1, binIndices[i] ?? i);
      const v = Number(bands[idx]) || 0;
      level = Math.max(0.16, Math.min(1, 0.16 + v * 0.92));
    }
    bars[i].style.transform = `scaleY(${level.toFixed(3)})`;
  }
}

function syncStudioAudioMeter(enabled, labels, apiJson) {
  if (!studioAudioVisHooked && typeof document !== 'undefined') {
    studioAudioVisHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        closeStudioAudioStream();
      }
    });
  }

  const now = Date.now();
  if (!studioAudioCapability || now - studioAudioStatusFetchedAt > 12000) {
    studioAudioStatusFetchedAt = now;
    if (typeof apiJson === 'function') {
      apiJson('/api/audio/status')
        .then((res) => {
          if (res && res.capability) {
            studioAudioCapability = res.capability;
            if (res.capability.supported === false) {
              closeStudioAudioStream();
            }
          }
          updateStudioMeterVisual(Boolean(res?.latestFrame?.active), res?.latestFrame?.bands, enabled);
        })
        .catch(() => {
          // Non-fatal status probe failure
        });
    }
  }

  const unsupported = studioAudioCapability && studioAudioCapability.supported === false;
  if (!enabled || unsupported || (typeof document !== 'undefined' && document.hidden)) {
    closeStudioAudioStream();
    updateStudioMeterVisual(false, null, enabled);
    return;
  }

  updateStudioMeterVisual(false, null, enabled);
  if (typeof EventSource !== 'function') return;
  if (!studioAudioEs || studioAudioEs.readyState === EventSource.CLOSED) {
    closeStudioAudioStream();
    try {
      const es = new EventSource('/api/audio/stream');
      es.onmessage = (ev) => {
        if (!studioMeterBinding || !studioMeterBinding.pill?.isConnected || document.hidden) {
          closeStudioAudioStream();
          return;
        }
        try {
          const frame = JSON.parse(ev.data);
          updateStudioMeterVisual(Boolean(frame?.active), frame?.bands, true);
        } catch {
          // Ignore malformed audio frame
        }
      };
      es.onerror = () => {
        if (!studioMeterBinding || !studioMeterBinding.pill?.isConnected || document.hidden) {
          closeStudioAudioStream();
        }
      };
      studioAudioEs = es;
    } catch {
      // Ignore EventSource init error
    }
  }
}

function severityMeta(severity, tr) {
  if (severity === 'critical') return { label: tr.wp.advisorSeverityCritical, cls: 'danger' };
  if (severity === 'high') return { label: tr.wp.advisorSeverityHigh, cls: 'danger' };
  if (severity === 'caution') return { label: tr.wp.advisorSeverityCaution, cls: 'warn' };
  return { label: tr.wp.advisorSeveritySafe, cls: 'ok' };
}

function tierLabel(tier, tr) {
  if (tier === 'low') return tr.wp.advisorTierLow;
  if (tier === 'high') return tr.wp.advisorTierHigh;
  if (tier === 'workstation') return tr.wp.advisorTierWorkstation;
  return tr.wp.advisorTierMid;
}

function formatHardwareLine(hw) {
  if (!hw) return '';
  const parts = [];
  if (hw.cpuCores) parts.push(`${hw.cpuCores}C CPU`);
  if (hw.ramGb) parts.push(`${hw.ramGb} GB RAM`);
  if (hw.gpuName) {
    const vramText = hw.vramMb
      ? hw.vramMb >= 1024
        ? ` (${(hw.vramMb / 1024).toFixed(hw.vramMb % 1024 === 0 ? 0 : 1)} GB VRAM)`
        : ` (${hw.vramMb} MB VRAM)`
      : '';
    parts.push(`${hw.gpuName}${vramText}`);
  }
  if (hw.displayWidth && hw.displayHeight) {
    const hz = hw.refreshHz ? ` @ ${hw.refreshHz}Hz` : '';
    parts.push(`${hw.displayWidth}×${hw.displayHeight}${hz}`);
  }
  return parts.join(' · ');
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function makeWpSvgIcon(className, paths, strokeWidth = '1.8') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', strokeWidth);
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const node = document.createElementNS(SVG_NS, spec.tag || 'path');
    for (const [attr, val] of Object.entries(spec)) {
      if (attr === 'tag') continue;
      node.setAttribute(attr, String(val));
    }
    svg.appendChild(node);
  }
  return svg;
}

function makeUploadIconSvg(className = 'btn-icon') {
  return makeWpSvgIcon(className, [
    { d: 'M12 16V4' },
    { d: 'M7.5 8.5L12 4l4.5 4.5' },
    { d: 'M4 15.5v2.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2.5' },
  ]);
}

function makeImageIconSvg(className = 'btn-icon') {
  return makeWpSvgIcon(className, [
    { tag: 'rect', x: '3', y: '4', width: '18', height: '16', rx: '2.5' },
    { tag: 'circle', cx: '8.5', cy: '9.5', r: '1.5' },
    { d: 'M21 15l-4.5-4.5L7 20' },
  ]);
}

function makeVideoIconSvg(className = 'btn-icon') {
  return makeWpSvgIcon(className, [
    { tag: 'rect', x: '2.5', y: '5', width: '19', height: '14', rx: '2.5' },
    { d: 'M10 9.5l5 2.5-5 2.5v-5z' },
  ]);
}

function makeAudioWaveIconSvg(className = 'meta-tag-icon') {
  return makeWpSvgIcon(
    className,
    [
      { d: 'M4 10v4' },
      { d: 'M8 6v12' },
      { d: 'M12 4v16' },
      { d: 'M16 7v10' },
      { d: 'M20 10v4' },
    ],
    '2.1'
  );
}

function makeLiveSparkIconSvg(className = 'meta-tag-icon') {
  return makeWpSvgIcon(
    className,
    [
      { d: 'M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3z' },
    ],
    '1.9'
  );
}

function makeThumbNode(el, src, alt, fallbackText, activeLabel) {
  const wrap = el('div', { className: 'we-thumb' });
  if (src) {
    const img = el('img', {
      src,
      alt: alt || '',
      loading: 'lazy',
      decoding: 'async',
    });
    img.addEventListener('error', () => {
      if (img.parentNode === wrap) {
        wrap.replaceChild(el('div', { className: 'we-thumb-fallback', textContent: fallbackText }), img);
      }
    });
    wrap.appendChild(img);
  } else {
    wrap.appendChild(el('div', { className: 'we-thumb-fallback', textContent: fallbackText }));
  }
  if (activeLabel) {
    wrap.appendChild(el('span', { className: 'we-thumb-badge', textContent: activeLabel }));
  }
  return wrap;
}

export function renderWallpaperTab(container, state, ctx) {
  const {
    el,
    t,
    apiJson,
    patchConfig,
    applyPayload,
    showToast,
    refreshWeScan,
    refreshAdvisor,
    refreshPerf,
    uploadLocalWallpapers,
    openLocalMediaPicker,
    makeToggleRow,
    makeRangeField,
    makeCustomSelect,
    makeConnectedGroup,
    makeCheckSvg,
    formatWallpaperKind,
    formatBytes,
    formatTemplate,
  } = ctx;

  const tr = t();
  const formatKind = (k, item) => {
    if (k === 'scene-live') return tr.wp.badgeLiveScene;
    return typeof formatWallpaperKind === 'function' ? formatWallpaperKind(k, item) : String(k || '');
  };
  const cfg = state.payload.config;
  const isEn = cfg.ui?.language !== 'vi';
  const vault = state.payload.vault || [];
  const scan = state.weScan;
  const advisor = state.advisor;
  const itemsById = advisor?.itemsById || {};
  const activeVaultItem = cfg.wallpaper.enabled && cfg.wallpaper.activeId
    ? vault.find((item) => item.id === cfg.wallpaper.activeId) || null
    : null;
  const isDesktopWpActive = Boolean(
    cfg.wallpaper.enabled && (!cfg.wallpaper.activeId || cfg.wallpaper.activeId === '__desktop__')
  );

  async function runConvertOrOptimize(vItem, { revert = false } = {}) {
    if (state.optimizingId) return;
    state.optimizingId = vItem.id;
    applyPayload(state.payload);
    const body = revert
      ? { revert: true }
      : { profile: state.advisorProfile || 'auto' };
    try {
      let data;
      try {
        data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}/convert-video`, {
          method: 'POST',
          body: JSON.stringify(body),
        });
      } catch (primaryErr) {
        if (/HTTP 404|Not found/i.test(String(primaryErr?.message || '')) && vItem.kind === 'video') {
          data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}/optimize-eco`, {
            method: 'POST',
            body: JSON.stringify(body),
          });
        } else {
          throw primaryErr;
        }
      }
      state.optimizingId = '';
      applyPayload(data);
      refreshAdvisor(true);
      refreshPerf();
      if (revert || data.reverted) {
        showToast(tr.toast.wpEcoReverted);
      } else {
        const savedLabel =
          Number(data.savedBytes) > 0
            ? formatTemplate(tr.wp.ecoSaved, { saved: formatBytes(data.savedBytes) })
            : data.profile || data.item?.videoProfile || tr.wp.ecoBadge;
        showToast(formatTemplate(tr.toast.wpEcoDone, { saved: savedLabel }));
      }
    } catch (err) {
      state.optimizingId = '';
      applyPayload(state.payload);
      showToast(err.message || tr.wp.captureFailed);
    }
  }

  // 1. Compact Backdrop & Eco Control Strip
  const fitSelect =
    typeof makeConnectedGroup === 'function'
      ? makeConnectedGroup({
          value: cfg.wallpaper.fit,
          ariaLabel: tr.wp.fit,
          options: [
            { value: 'cover', label: tr.wp.fitCover },
            { value: 'contain', label: tr.wp.fitContain },
          ],
          onChange: (v) => patchConfig({ wallpaper: { fit: v } }, tr.toast.saved),
        })
      : makeCustomSelect({
          value: cfg.wallpaper.fit,
          options: [
            { value: 'cover', label: tr.wp.fitCover },
            { value: 'contain', label: tr.wp.fitContain },
          ],
          onChange: (v) => patchConfig({ wallpaper: { fit: v } }, tr.toast.saved),
        });

  container.appendChild(
    el('section', { className: 'panel panel-compact' }, [
      el('div', { className: 'toggle-grid-3' }, [
        makeToggleRow(tr.wp.enable, tr.wp.enableDesc, cfg.wallpaper.enabled, (v) =>
          patchConfig({ wallpaper: { enabled: v } }, tr.toast.saved)
        ),
        makeToggleRow(tr.wp.pauseOnBlur, tr.wp.pauseOnBlurDesc, cfg.wallpaper.pauseOnBlur, (v) =>
          patchConfig({ wallpaper: { pauseOnBlur: v } }, tr.toast.saved)
        ),
        makeToggleRow(tr.wp.ecoMode, tr.wp.ecoModeDesc, cfg.wallpaper.ecoMode !== false, (v) =>
          patchConfig({ wallpaper: { ecoMode: v } }, tr.toast.saved)
        ),
      ]),
      el('hr', { className: 'panel-divider' }),
      el('div', { className: 'wp-params-grid' }, [
        makeRangeField(tr.wp.opacity, cfg.wallpaper.opacity, '', 0.05, 1, 0.05, (v) =>
          patchConfig({ wallpaper: { opacity: v } }, tr.toast.saved)
        ),
        makeRangeField(tr.wp.blur, cfg.wallpaper.blur, 'px', 0, 24, 1, (v) =>
          patchConfig({ wallpaper: { blur: v } }, tr.toast.saved)
        ),
        makeRangeField(tr.wp.dim, cfg.wallpaper.dim, '', 0, 0.85, 0.05, (v) =>
          patchConfig({ wallpaper: { dim: v } }, tr.toast.saved)
        ),
        el('div', { className: 'field-col' }, [
          el('span', { className: 'field-label', textContent: tr.wp.fit }),
          fitSelect,
        ]),
      ]),
    ])
  );

  // 1.5 Music Sync & Live Scene Motion Controls
  const audioSyncEnabled = cfg.wallpaper.audioSync !== false;
  const audioSensitivity = Number.isFinite(Number(cfg.wallpaper.audioSensitivity))
    ? Number(cfg.wallpaper.audioSensitivity)
    : 1.2;
  const audioVisualizer = cfg.wallpaper.audioVisualizer || 'auto';
  const sceneMotionEnabled = cfg.wallpaper.sceneMotion !== false;
  const parallaxEnabled = cfg.wallpaper.parallax !== false;

  const meterBars = Array.from({ length: 7 }, () => el('span', { className: 'wp-audio-meter-bar' }));
  const audioStatusText = el('span', {
    textContent: audioSyncEnabled ? tr.wp.audioStatusListening : tr.wp.audioStatusOff,
  });
  const audioMeterPill = el(
    'span',
    { className: 'wp-audio-meter-pill', id: 'wp-audio-meter-pill' },
    [el('span', { className: 'wp-audio-meter-bars', 'aria-hidden': 'true' }, meterBars), audioStatusText]
  );

  const visualizerOptions = [
    { value: 'auto', label: tr.wp.vizAuto },
    { value: 'bars', label: tr.wp.vizBars },
    { value: 'ring', label: tr.wp.vizRing },
    { value: 'glow', label: tr.wp.vizGlow },
    { value: 'off', label: tr.wp.vizOff },
  ];
  const visualizerControl =
    typeof makeConnectedGroup === 'function'
      ? makeConnectedGroup({
          value: audioVisualizer,
          ariaLabel: tr.wp.audioVisualizer,
          options: visualizerOptions,
          onChange: (v) => patchConfig({ wallpaper: { audioVisualizer: v } }, tr.toast.saved),
        })
      : makeCustomSelect({
          value: audioVisualizer,
          options: visualizerOptions,
          onChange: (v) => patchConfig({ wallpaper: { audioVisualizer: v } }, tr.toast.saved),
        });

  const activeSupportsNativeAudio = Boolean(activeVaultItem && activeVaultItem.supportsAudioSync === true);
  const activeAudioStyleKey = activeSupportsNativeAudio ? resolveWallpaperAudioStyle(activeVaultItem) : 'none';
  const activeAudioStyleLabel = activeSupportsNativeAudio ? getAudioStyleLabel(activeAudioStyleKey, tr) : '';
  const isManualOverrideActive =
    cfg.wallpaper.enabled &&
    audioSyncEnabled &&
    (audioVisualizer === 'bars' || audioVisualizer === 'ring' || audioVisualizer === 'glow');

  let activeAudioPillClass = 'wp-audio-active-pill is-unsupported';
  let activeAudioPillText = tr.wp.audioActiveNone;
  let activeAudioPillTip = tr.wp.audioActiveNone;
  let activeAudioPillIcon = el('span', { className: 'wp-audio-status-dot', 'aria-hidden': 'true' });

  if (activeSupportsNativeAudio) {
    activeAudioPillClass = 'wp-audio-active-pill is-supported';
    activeAudioPillText = formatTemplate(tr.wp.audioActiveNative, {
      title: activeVaultItem.title || activeVaultItem.id,
      style: activeAudioStyleLabel,
    });
    activeAudioPillTip = formatTemplate(tr.wp.audioStyleBadgeTip, { style: activeAudioStyleLabel });
    activeAudioPillIcon = makeAudioWaveIconSvg('meta-tag-icon');
  } else if (cfg.wallpaper.enabled && (activeVaultItem || isDesktopWpActive)) {
    const activeTitle = activeVaultItem ? activeVaultItem.title || activeVaultItem.id : tr.wp.desktopWpActive;
    if (isManualOverrideActive) {
      const manualStyleLabel =
        audioVisualizer === 'ring' ? tr.wp.vizRing : audioVisualizer === 'glow' ? tr.wp.vizGlow : tr.wp.vizBars;
      activeAudioPillClass = 'wp-audio-active-pill is-override';
      activeAudioPillText = formatTemplate(tr.wp.audioActiveOverride, {
        title: activeTitle,
        style: manualStyleLabel,
      });
      activeAudioPillTip = tr.wp.audioActiveUnsupported;
      activeAudioPillIcon = makeAudioWaveIconSvg('meta-tag-icon');
    } else {
      activeAudioPillClass = 'wp-audio-active-pill is-unsupported';
      activeAudioPillText = tr.wp.audioActiveUnsupported;
      activeAudioPillTip = activeVaultItem ? `${activeTitle} · ${tr.wp.audioActiveUnsupported}` : tr.wp.audioActiveUnsupported;
    }
  }

  const activeAudioPill = el(
    'span',
    {
      className: activeAudioPillClass,
      id: 'wp-audio-active-pill',
      title: activeAudioPillTip,
      'data-audio-style': activeAudioStyleKey,
      'data-audio-supported': activeSupportsNativeAudio ? 'true' : 'false',
    },
    [activeAudioPillIcon, el('span', { className: 'wp-audio-active-pill-text', textContent: activeAudioPillText })]
  );

  container.appendChild(
    el('section', { className: 'panel panel-compact', id: 'audio-motion-panel' }, [
      el('div', { className: 'panel-head' }, [
        el('div', { className: 'wp-audio-head-copy' }, [
          el('h2', { className: 'panel-title', textContent: tr.wp.audioMotionTitle }),
          activeAudioPill,
        ]),
        audioMeterPill,
      ]),
      el('div', { className: 'toggle-grid-3' }, [
        makeToggleRow(tr.wp.audioSync, tr.wp.audioSyncDesc, audioSyncEnabled, (v) =>
          patchConfig({ wallpaper: { audioSync: v } }, tr.toast.saved)
        ),
        makeToggleRow(tr.wp.sceneMotion, tr.wp.sceneMotionDesc, sceneMotionEnabled, (v) =>
          patchConfig({ wallpaper: { sceneMotion: v } }, tr.toast.saved)
        ),
        makeToggleRow(tr.wp.parallax, tr.wp.parallaxDesc, parallaxEnabled, (v) =>
          patchConfig({ wallpaper: { parallax: v } }, tr.toast.saved)
        ),
      ]),
      el('hr', { className: 'panel-divider' }),
      el('div', { className: 'wp-audio-controls-grid' }, [
        makeRangeField(tr.wp.audioSensitivity, audioSensitivity, 'x', 0.2, 3.0, 0.05, (v) =>
          patchConfig({ wallpaper: { audioSensitivity: v } }, tr.toast.saved)
        ),
        el('div', { className: 'field-col' }, [
          el('span', { className: 'field-label', textContent: tr.wp.audioVisualizer }),
          visualizerControl,
        ]),
      ]),
    ])
  );

  studioMeterBinding = {
    pill: audioMeterPill,
    labelEl: audioStatusText,
    bars: meterBars,
    labels: {
      active: tr.wp.audioStatusActive,
      listening: tr.wp.audioStatusListening,
      off: tr.wp.audioStatusOff,
      unsupported: tr.wp.audioStatusUnsupported,
    },
  };
  syncStudioAudioMeter(audioSyncEnabled, studioMeterBinding.labels, apiJson);

  // 2. System Profile & Risk Advisor Bar
  const profileSelect = makeCustomSelect({
    value: state.advisorProfile || 'auto',
    options: [
      { value: 'auto', label: tr.wp.advisorProfileAuto },
      { value: 'eco-720p24', label: tr.wp.advisorProfile720 },
      { value: 'balanced-1080p30', label: tr.wp.advisorProfile1080 },
      { value: 'high-1440p30', label: tr.wp.advisorProfile1440 },
    ],
    onChange: (v) => {
      state.advisorProfile = v;
      applyPayload(state.payload);
    },
  });

  const advisorChildren = [
    el('div', { className: 'panel-head' }, [
      el('div', { className: 'field-col' }, [
        el('div', { className: 'inline-group' }, [
          el('h2', { className: 'panel-title', textContent: tr.wp.advisorTitle }),
          advisor?.hardware?.tier
            ? el('span', { className: 'meta-tag', textContent: tierLabel(advisor.hardware.tier, tr) })
            : null,
        ]),
        el('span', {
          className: 'advisor-spec-line',
          textContent: advisor?.hardware
            ? formatHardwareLine(advisor.hardware)
            : state.advisorLoading
              ? tr.wp.advisorLoading
              : tr.wp.advisorUnavailable,
        }),
      ]),
      el('div', { className: 'advisor-controls' }, [
        el('div', { className: 'advisor-profile-select', title: tr.wp.advisorProfileLabel }, [profileSelect]),
        el('button', {
          type: 'button',
          className: 'btn sm',
          textContent: tr.actions.refresh,
          onClick: () => refreshAdvisor(true),
        }),
      ]),
    ]),
  ];

  if (advisor?.summary) {
    const sum = advisor.summary;
    const flaggedCount = Number(sum.cautionCount || 0) + Number(sum.highCount || 0) + Number(sum.criticalCount || 0);
    advisorChildren.push(
      el('div', { className: 'advisor-summary-row' }, [
        el('span', { className: 'advisor-summary-item' }, [
          el('span', { className: 'advisor-dot safe' }),
          el('span', { textContent: formatTemplate(tr.wp.advisorSafeCount, { n: Number(sum.safeCount || 0) }) }),
        ]),
        flaggedCount > 0
          ? el('span', { className: 'advisor-summary-item' }, [
              el('span', { className: `advisor-dot ${sum.criticalCount || sum.highCount ? 'high' : 'caution'}` }),
              el('span', { textContent: formatTemplate(tr.wp.advisorWarnCount, { n: flaggedCount }) }),
            ])
          : null,
        Number(sum.convertibleCount || 0) > 0
          ? el('span', { className: 'advisor-summary-item' }, [
              el('span', { className: 'advisor-dot' }),
              el('span', {
                textContent: formatTemplate(tr.wp.advisorConvertibleCount, { n: Number(sum.convertibleCount || 0) }),
              }),
            ])
          : null,
        Number(sum.totalVaultBytes || 0) > 0
          ? el('span', { className: 'advisor-summary-item', textContent: formatBytes(sum.totalVaultBytes) })
          : null,
      ])
    );
  }

  const activeReport = activeVaultItem ? itemsById[activeVaultItem.id] || null : null;

  if (activeVaultItem && activeReport) {
    const sev = severityMeta(activeReport.severity, tr);
    const activeRisks = Array.isArray(activeReport.risks) ? activeReport.risks : [];
    const activeMediaParts = [];
    if (activeReport.media?.width && activeReport.media?.height) {
      activeMediaParts.push(`${activeReport.media.width}×${activeReport.media.height}`);
    }
    if (activeReport.media?.fps) activeMediaParts.push(`${Math.round(activeReport.media.fps)}fps`);
    if (activeReport.estimatedVramMb) activeMediaParts.push(`~${Math.round(activeReport.estimatedVramMb)} MB VRAM`);

    const canConvertActive =
      !activeVaultItem.ecoOptimized &&
      !activeVaultItem.convertedToVideo &&
      (activeReport.conversion?.canConvertToVideo || activeVaultItem.kind === 'video');

    const activeConvertLabel =
      (isEn ? activeReport.conversion?.actionLabelEn : activeReport.conversion?.actionLabelVi) ||
      (activeVaultItem.kind === 'video' ? tr.wp.ecoOptimizeBtn : tr.wp.advisorConvertBtn);

    advisorChildren.push(
      el('div', { className: 'advisor-active-box' }, [
        el('div', { className: 'field-row-wrap' }, [
          el('div', { className: 'inline-group' }, [
            el('span', { className: 'field-label', textContent: `${tr.wp.advisorActiveRisks}: ${activeVaultItem.title}` }),
            el('span', { className: `meta-tag ${sev.cls}`, textContent: sev.label }),
            activeMediaParts.length > 0
              ? el('span', { className: 'meta-tag mono', textContent: activeMediaParts.join(' · ') })
              : null,
          ]),
          canConvertActive
            ? el('button', {
                type: 'button',
                className: `btn sm ${activeReport.severity === 'high' || activeReport.severity === 'critical' ? 'tonal' : ''}`,
                disabled: Boolean(state.optimizingId) ? 'true' : null,
                textContent: state.optimizingId === activeVaultItem.id ? tr.wp.advisorConverting : activeConvertLabel,
                onClick: () => runConvertOrOptimize(activeVaultItem),
              })
            : null,
        ]),
        activeRisks.length > 0
          ? el(
              'ul',
              { className: 'advisor-risk-list' },
              activeRisks.map((rk) =>
                el('li', { className: 'advisor-risk-item' }, [
                  el('span', { className: `advisor-dot ${rk.severity || 'caution'}` }),
                  el('span', {
                    className: 'advisor-risk-title',
                    textContent: isEn ? rk.titleEn || rk.code : rk.titleVi || rk.titleEn || rk.code,
                  }),
                  el('span', {
                    className: 'advisor-risk-detail',
                    textContent: isEn ? rk.detailEn || '' : rk.detailVi || rk.detailEn || '',
                  }),
                ])
              )
            )
          : el('span', { className: 'field-hint', textContent: tr.wp.advisorNoRisks }),
      ])
    );
  }

  container.appendChild(el('section', { className: 'panel panel-compact', id: 'advisor-panel' }, advisorChildren));

  // 3. Installed Wallpaper Vault (with Prominent M3 Expressive Local Media Upload Dropzone)
  const uploadState = state.upload || {
    active: false,
    autoApply: true,
    fileName: '',
    fileIndex: 0,
    totalFiles: 0,
    loadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  };
  const isUploading = Boolean(uploadState.active);

  const autoApplyInput = el('input', { type: 'checkbox', className: 'm3-switch-input' });
  autoApplyInput.checked = uploadState.autoApply !== false;
  autoApplyInput.disabled = isUploading;
  autoApplyInput.addEventListener('change', () => {
    if (state.upload) {
      state.upload.autoApply = autoApplyInput.checked;
    }
  });
  const autoApplyControl = el('label', { className: 'wp-upload-auto-apply' }, [
    el('span', { className: 'wp-upload-auto-label', textContent: tr.wp.uploadAutoApply }),
    el('span', { className: 'm3-switch-control compact' }, [
      autoApplyInput,
      el('span', { className: 'm3-switch-track', 'aria-hidden': 'true' }, [
        el('span', { className: 'm3-switch-thumb' }, [
          typeof makeCheckSvg === 'function' ? makeCheckSvg('m3-switch-icon') : '✓',
        ]),
      ]),
    ]),
  ]);

  const uploadDescEl = el('div', {
    className: 'wp-upload-desc',
    textContent: tr.wp.uploadDesc,
  });

  const pickAllBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn primary sm',
      onClick: (ev) => {
        ev.stopPropagation();
        if (typeof openLocalMediaPicker === 'function') openLocalMediaPicker('all');
      },
    },
    [
      makeUploadIconSvg('btn-icon'),
      el('span', { textContent: isUploading ? tr.wp.uploadUploading : tr.wp.uploadPickAll }),
    ]
  );
  pickAllBtn.disabled = isUploading;

  const pickImageBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn tonal sm',
      onClick: (ev) => {
        ev.stopPropagation();
        if (typeof openLocalMediaPicker === 'function') openLocalMediaPicker('image');
      },
    },
    [makeImageIconSvg('btn-icon'), el('span', { textContent: tr.wp.uploadPickImage })]
  );
  pickImageBtn.disabled = isUploading;

  const pickVideoBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn tonal sm',
      onClick: (ev) => {
        ev.stopPropagation();
        if (typeof openLocalMediaPicker === 'function') openLocalMediaPicker('video');
      },
    },
    [makeVideoIconSvg('btn-icon'), el('span', { textContent: tr.wp.uploadPickVideo })]
  );
  pickVideoBtn.disabled = isUploading;

  const currentPct = Math.max(0, Math.min(100, Math.round(Number(uploadState.percent || 0))));
  const uploadProgressNode = isUploading
    ? el('div', { className: 'wp-upload-progress', id: 'wp-upload-progress' }, [
        el('div', { className: 'wp-upload-progress-meta' }, [
          el('span', {
            className: 'wp-upload-file-name',
            id: 'wp-upload-file',
            textContent:
              uploadState.totalFiles > 1
                ? formatTemplate(tr.wp.uploadProgressFile, {
                    index: uploadState.fileIndex || 1,
                    total: uploadState.totalFiles,
                    name: uploadState.fileName || '',
                  })
                : uploadState.fileName || tr.wp.uploadUploading,
          }),
          el('div', { className: 'wp-upload-stats' }, [
            el('span', {
              className: 'wp-upload-bytes',
              id: 'wp-upload-bytes',
              textContent: `${formatBytes(uploadState.loadedBytes)} / ${formatBytes(uploadState.totalBytes)}`,
            }),
            el('span', {
              className: 'numeric-readout',
              id: 'wp-upload-pct',
              textContent: `${currentPct}%`,
            }),
          ]),
        ]),
        el(
          'div',
          {
            className: 'wp-upload-progress-track',
            id: 'wp-upload-progress-track',
            role: 'progressbar',
            'aria-valuemin': '0',
            'aria-valuemax': '100',
            'aria-valuenow': String(currentPct),
          },
          [
            el('div', {
              className: 'wp-upload-bar-fill',
              id: 'wp-upload-bar-fill',
              style: { width: `${currentPct}%` },
            }),
          ]
        ),
      ])
    : null;

  const uploadDropzone = el(
    'div',
    {
      className: `wp-upload-dropzone${isUploading ? ' is-uploading' : ''}`,
      id: 'wp-upload-dropzone',
    },
    [
      el('div', { className: 'wp-upload-head' }, [
        el('div', { className: 'wp-upload-hero' }, [
          el('div', { className: 'wp-upload-icon-badge', 'aria-hidden': 'true' }, [
            makeUploadIconSvg('wp-upload-hero-svg'),
          ]),
          el('div', { className: 'wp-upload-copy' }, [
            el('div', { className: 'wp-upload-title', textContent: tr.wp.uploadTitle }),
            uploadDescEl,
          ]),
        ]),
        autoApplyControl,
      ]),
      el('div', { className: 'wp-upload-actions' }, [
        el('div', { className: 'inline-group' }, [pickAllBtn, pickImageBtn, pickVideoBtn]),
        el('span', { className: 'wp-upload-formats', textContent: tr.wp.uploadFormats }),
      ]),
      uploadProgressNode,
    ]
  );

  let dragDepth = 0;
  uploadDropzone.addEventListener('dragenter', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (state.upload?.active) return;
    dragDepth += 1;
    uploadDropzone.classList.add('is-dragover');
    uploadDescEl.textContent = tr.wp.uploadDropActive;
  });
  uploadDropzone.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) {
      ev.dataTransfer.dropEffect = state.upload?.active ? 'none' : 'copy';
    }
  });
  uploadDropzone.addEventListener('dragleave', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      uploadDropzone.classList.remove('is-dragover');
      uploadDescEl.textContent = tr.wp.uploadDesc;
    }
  });
  uploadDropzone.addEventListener('drop', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    dragDepth = 0;
    uploadDropzone.classList.remove('is-dragover');
    uploadDescEl.textContent = tr.wp.uploadDesc;
    if (state.upload?.active) return;
    const files = Array.from(ev.dataTransfer?.files || []);
    if (files.length > 0 && typeof uploadLocalWallpapers === 'function') {
      uploadLocalWallpapers(files);
    }
  });
  uploadDropzone.addEventListener('click', (ev) => {
    if (state.upload?.active) return;
    if (ev.target?.closest?.('button, label, input, a')) return;
    if (typeof openLocalMediaPicker === 'function') {
      openLocalMediaPicker('all');
    }
  });

  const vaultListEl =
    vault.length === 0
      ? el('p', { className: 'panel-desc', textContent: tr.wp.emptyVault })
      : el(
          'div',
          { className: 'we-grid' },
          vault.map((vItem) => {
            const attachInput = el('input', {
              type: 'file',
              accept: '.mp4,.webm,.mov,.m4v,.mkv',
              style: { display: 'none' },
            });
            attachInput.addEventListener('change', async () => {
              const f = attachInput.files?.[0];
              attachInput.value = '';
              if (!f) return;
              const res = await fetch(`/api/wallpapers/${encodeURIComponent(vItem.id)}/attach-video`, {
                method: 'POST',
                headers: { 'X-Filename': encodeURIComponent(f.name) },
                body: f,
              });
              const data = await res.json();
              if (!res.ok) return showToast(data.error || tr.wp.attachFailed);
              applyPayload(data);
              refreshAdvisor(true);
              showToast(tr.toast.wpInstalled);
            });

            const previewSrc = buildVaultThumbUrl(vItem);
            const isActive = cfg.wallpaper.activeId === vItem.id && cfg.wallpaper.enabled;
            const kindLabel = formatKind(vItem.kind, vItem);
            const isCapturing = state.capturingId === vItem.id;
            const isOptimizing = state.optimizingId === vItem.id;
            const isEcoDone = Boolean(vItem.ecoOptimized || vItem.convertedToVideo);
            const report = itemsById[vItem.id] || null;
            const risks = Array.isArray(report?.risks) ? report.risks : [];
            const sev = report ? severityMeta(report.severity, tr) : null;

            const canConvert =
              !isEcoDone && (Boolean(report?.conversion?.canConvertToVideo) || vItem.kind === 'video');
            const isVideoOptimize = vItem.kind === 'video' && (!report || report.conversion?.strategy === 'video-eco-transcode');
            const convertLabelBase =
              (isEn ? report?.conversion?.actionLabelEn : report?.conversion?.actionLabelVi) ||
              (isVideoOptimize ? tr.wp.ecoOptimizeBtn : tr.wp.advisorConvertBtn);
            const estPct = Number(report?.conversion?.estimatedSavingsPct || 0);
            const convertTitle =
              estPct > 0 ? `${convertLabelBase} (${formatTemplate(tr.wp.advisorEstSave, { pct: Math.round(estPct) })})` : convertLabelBase;

            const canCaptureWe =
              (vItem.kind === 'scene-image' || vItem.kind === 'scene-preview' || vItem.kind === 'scene-live') &&
              report?.conversion?.strategy !== 'we-scene-capture-video';

            const ecoTooltip =
              isEcoDone && Number(vItem.savedBytes) > 0
                ? `${formatBytes(vItem.originalSizeBytes)} → ${formatBytes(vItem.ecoSizeBytes || vItem.sizeBytes)} (${formatTemplate(tr.wp.ecoSaved, { saved: formatBytes(vItem.savedBytes) })})`
                : tr.wp.ecoBadge;

            const isLiveAnimated = Boolean(
              vItem.kind === 'scene-live' ||
                vItem.kind === 'scene-bundle' ||
                vItem.kind === 'scene-spritesheet'
            );
            const hasAudioSync = vItem.supportsAudioSync === true;
            const audioStyleKey = hasAudioSync ? resolveWallpaperAudioStyle(vItem) : 'none';
            const audioStyleLabel = hasAudioSync ? getAudioStyleLabel(audioStyleKey, tr) : '';
            const audioBadgeTip = hasAudioSync
              ? formatTemplate(tr.wp.audioStyleBadgeTip, { style: audioStyleLabel })
              : '';

            const metaTags = [
              isLiveAnimated
                ? el('span', { className: 'meta-tag live-motion' }, [
                    makeLiveSparkIconSvg('meta-tag-icon'),
                    el('span', { textContent: kindLabel }),
                  ])
                : el('span', { className: 'meta-tag', textContent: kindLabel }),
              hasAudioSync
                ? el(
                    'span',
                    {
                      className: 'meta-tag audio-sync',
                      title: audioBadgeTip,
                      'data-audio-style': audioStyleKey,
                    },
                    [
                      makeAudioWaveIconSvg('meta-tag-icon'),
                      el('span', { textContent: audioStyleLabel }),
                    ]
                  )
                : null,
              vItem.sizeBytes > 0
                ? el('span', { className: 'meta-tag mono', textContent: formatBytes(vItem.sizeBytes) })
                : null,
              report?.media?.width && report?.media?.height
                ? el('span', {
                    className: 'meta-tag mono',
                    textContent: `${report.media.width}×${report.media.height}`,
                  })
                : null,
              sev
                ? el('span', {
                    className: `meta-tag ${sev.cls}`,
                    title: risks.map((r) => (isEn ? `${r.titleEn}: ${r.detailEn}` : `${r.titleVi}: ${r.detailVi}`)).join('\n') || sev.label,
                    textContent: sev.label,
                  })
                : null,
              isEcoDone
                ? el('span', { className: 'meta-tag ok', title: ecoTooltip, textContent: tr.wp.ecoBadge })
                : vItem.ecoRecommended && !sev
                  ? el('span', { className: 'meta-tag warn', textContent: tr.wp.ecoRecommended })
                  : null,
            ];

            const riskLine =
              risks.length > 0 && report?.severity !== 'safe'
                ? el('div', {
                    className: `we-risk-summary${report.severity === 'high' || report.severity === 'critical' ? ' severe' : ''}`,
                    title: risks.map((r) => (isEn ? `${r.titleEn}: ${r.detailEn}` : `${r.titleVi}: ${r.detailVi}`)).join('\n'),
                    textContent: risks
                      .slice(0, 2)
                      .map((r) => (isEn ? r.titleEn || r.code : r.titleVi || r.titleEn || r.code))
                      .join(' · '),
                  })
                : null;

            return el('article', { className: `we-card${isActive ? ' active-wp' : ''}` }, [
              makeThumbNode(el, previewSrc, vItem.title, kindLabel, isActive ? tr.wp.activeLabel : ''),
              el('div', { className: 'we-body' }, [
                el('div', { className: 'we-title', title: vItem.title, textContent: vItem.title }),
                el('div', { className: 'we-meta' }, metaTags),
                riskLine,
                el('div', { className: 'we-actions' }, [
                  el('button', {
                    type: 'button',
                    className: `btn sm ${isActive ? '' : 'primary'}`,
                    textContent: isActive ? tr.wp.activeLabel : tr.wp.applyBtn,
                    onClick: async () => {
                      try {
                        const data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}/apply`, {
                          method: 'POST',
                        });
                        applyPayload(data);
                        refreshAdvisor();
                        refreshPerf();
                        showToast(tr.toast.saved);
                      } catch (err) {
                        showToast(err.message);
                      }
                    },
                  }),
                  canConvert
                    ? el('button', {
                        type: 'button',
                        className: `btn sm ${
                          vItem.ecoRecommended || report?.severity === 'high' || report?.severity === 'critical'
                            ? 'tonal'
                            : ''
                        }`,
                        disabled: Boolean(state.optimizingId) ? 'true' : null,
                        title: convertTitle,
                        textContent: isOptimizing
                          ? isVideoOptimize
                            ? tr.wp.ecoOptimizing
                            : tr.wp.advisorConverting
                          : convertLabelBase,
                        onClick: () => runConvertOrOptimize(vItem),
                      })
                    : null,
                  isEcoDone
                    ? el('button', {
                        type: 'button',
                        className: 'btn sm',
                        disabled: Boolean(state.optimizingId) ? 'true' : null,
                        textContent: isOptimizing ? tr.wp.ecoOptimizing : tr.wp.ecoRevertBtn,
                        onClick: () => runConvertOrOptimize(vItem, { revert: true }),
                      })
                    : null,
                  canCaptureWe
                    ? el('button', {
                        type: 'button',
                        className: 'btn sm',
                        disabled: Boolean(state.capturingId) ? 'true' : null,
                        textContent: isCapturing ? tr.wp.capturingBtn : tr.wp.captureBtn,
                        onClick: async () => {
                          if (state.capturingId) return;
                          state.capturingId = vItem.id;
                          applyPayload(state.payload);
                          try {
                            const data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}/capture`, {
                              method: 'POST',
                              body: JSON.stringify({ durationSec: 10, fps: 30, width: 1920, height: 1080 }),
                            });
                            state.capturingId = '';
                            applyPayload(data);
                            refreshAdvisor(true);
                            showToast(tr.wp.captureOk);
                          } catch (err) {
                            state.capturingId = '';
                            applyPayload(state.payload);
                            const msg = String(err?.message || '');
                            const hint = /interactive|desktop|session|start-atelier/i.test(msg)
                              ? tr.wp.captureDesktopHint
                              : msg || tr.wp.captureFailed;
                            showToast(hint);
                          }
                        },
                      })
                    : null,
                  vItem.kind === 'scene-preview'
                    ? el('button', {
                        type: 'button',
                        className: 'btn sm',
                        textContent: tr.wp.attachVideo,
                        onClick: () => attachInput.click(),
                      })
                    : null,
                  attachInput,
                  el('button', {
                    type: 'button',
                    className: 'btn quiet-danger sm',
                    textContent: tr.wp.removeBtn,
                    onClick: async () => {
                      try {
                        const data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}`, {
                          method: 'DELETE',
                        });
                        applyPayload(data);
                        await refreshWeScan(true);
                        refreshAdvisor(true);
                        refreshPerf();
                        showToast(tr.toast.wpRemoved);
                      } catch (err) {
                        showToast(err.message);
                      }
                    },
                  }),
                ]),
              ]),
            ]);
          })
        );

  const desktopWpInfo = state.payload?.desktopWallpaper || null;
  const desktopWpAvailable = desktopWpInfo ? Boolean(desktopWpInfo.available) : true;
  const desktopWpIcon = makeWpSvgIcon('btn-icon', [
    { tag: 'rect', x: '3', y: '4', width: '18', height: '13', rx: '2.2' },
    { d: 'M8.5 20h7' },
    { d: 'M12 17v3' },
  ]);
  const desktopWpBtn = el(
    'button',
    {
      type: 'button',
      id: 'btn-use-desktop-wallpaper',
      className: `btn sm ${isDesktopWpActive ? 'primary' : 'tonal'}`,
      'aria-pressed': isDesktopWpActive ? 'true' : 'false',
      disabled: !desktopWpAvailable ? 'true' : null,
      title: desktopWpAvailable ? tr.wp.desktopWpDesc : tr.wp.desktopWpUnavailable,
      onClick: async () => {
        if (!desktopWpAvailable) return;
        await patchConfig({ wallpaper: { enabled: true, activeId: '' } }, tr.toast.wpDesktopApplied);
        refreshAdvisor();
        refreshPerf();
      },
    },
    [
      desktopWpIcon,
      el('span', { textContent: isDesktopWpActive ? tr.wp.desktopWpActive : tr.wp.desktopWpBtn }),
    ]
  );

  container.appendChild(
    el('section', { className: 'panel', id: 'vault-panel' }, [
      el('div', { className: 'panel-head' }, [
        el('h2', { className: 'panel-title', textContent: tr.wp.vaultTitle }),
        el('div', { className: 'inline-group' }, [
          desktopWpBtn,
          el('span', { className: 'numeric-readout', textContent: formatTemplate(tr.wp.itemCount, { n: vault.length }) }),
        ]),
      ]),
      uploadDropzone,
      vaultListEl,
    ])
  );

  // 4. Steam Wallpaper Engine Library + Workshop Lookup + Custom Folders
  const pathInput = el('input', { type: 'text', className: 'input', placeholder: tr.wp.customPathPlaceholder });
  const lookupInput = el('input', { type: 'text', className: 'input', placeholder: tr.wp.lookupPlaceholder });

  const customPathChips = (cfg.wallpaperEngine.customPaths || []).map((p) =>
    el('span', { className: 'path-chip' }, [
      el('span', { className: 'path-chip-text', title: p, textContent: p }),
      el('button', {
        type: 'button',
        className: 'btn ghost sm',
        textContent: tr.wp.removePath,
        onClick: async () => {
          const next = cfg.wallpaperEngine.customPaths.filter((item) => item !== p);
          await patchConfig({ wallpaperEngine: { customPaths: next } });
          await refreshWeScan(true);
        },
      }),
    ])
  );

  let lookupBox = null;
  if (state.lookupResult) {
    const lk = state.lookupResult;
    const hasPreview = Boolean(lk.metadata?.previewUrl);
    lookupBox = el('div', { className: `lookup-result${hasPreview ? '' : ' no-preview'}` }, [
      hasPreview
        ? el('img', {
            className: 'lookup-thumb',
            src: lk.metadata.previewUrl,
            alt: lk.metadata?.title || '',
            loading: 'lazy',
            decoding: 'async',
          })
        : null,
      el('div', { className: 'field-col' }, [
        el('div', { className: 'inline-group' }, [
          el('span', { className: 'field-label', textContent: lk.metadata?.title || `Workshop #${lk.workshopId}` }),
          el('span', { className: 'meta-tag mono', textContent: `ID ${lk.workshopId}` }),
        ]),
        el('span', { className: 'field-hint', textContent: lk.lookupError || tr.wp.watchNote }),
        el('div', { className: 'inline-group' }, [
          lk.installedLocal
            ? el('button', {
                type: 'button',
                className: 'btn primary sm',
                textContent: tr.wp.installNow,
                onClick: async () => {
                  try {
                    const data = await apiJson('/api/we/install', {
                      method: 'POST',
                      body: JSON.stringify({ id: lk.localItemId, apply: true }),
                    });
                    applyPayload(data);
                    await refreshWeScan(true);
                    refreshAdvisor(true);
                    showToast(tr.toast.wpInstalled);
                  } catch (err) {
                    showToast(err.message);
                  }
                },
              })
            : el('a', {
                className: 'btn primary sm',
                href: lk.steamUri,
                textContent: tr.wp.openSteam,
              }),
          el('a', {
            className: 'btn sm',
            href: lk.steamUrl,
            target: '_blank',
            rel: 'noopener',
            textContent: tr.wp.steamWeb,
          }),
        ]),
      ]),
    ]);
  }

  const searchIconSvg = document.createElementNS(SVG_NS, 'svg');
  searchIconSvg.setAttribute('class', 'm3-search-icon');
  searchIconSvg.setAttribute('viewBox', '0 0 24 24');
  searchIconSvg.setAttribute('fill', 'none');
  searchIconSvg.setAttribute('stroke', 'currentColor');
  searchIconSvg.setAttribute('stroke-width', '1.8');
  searchIconSvg.setAttribute('stroke-linecap', 'round');
  searchIconSvg.setAttribute('stroke-linejoin', 'round');
  searchIconSvg.setAttribute('aria-hidden', 'true');
  const sc = document.createElementNS(SVG_NS, 'circle');
  sc.setAttribute('cx', '11');
  sc.setAttribute('cy', '11');
  sc.setAttribute('r', '7');
  const sl = document.createElementNS(SVG_NS, 'path');
  sl.setAttribute('d', 'M20 20l-3.5-3.5');
  searchIconSvg.appendChild(sc);
  searchIconSvg.appendChild(sl);

  const searchInput = el('input', {
    type: 'text',
    className: 'm3-search-input',
    value: state.weSearch,
    placeholder: tr.wp.searchPlaceholder,
  });
  const searchClearBtn = el('button', {
    type: 'button',
    className: `m3-search-clear${state.weSearch ? ' visible' : ''}`,
    'aria-label': 'Clear search',
    textContent: '×',
    onClick: () => {
      state.weSearch = '';
      searchInput.value = '';
      searchClearBtn.classList.remove('visible');
      renderFilteredGallery(galleryWrap);
      searchInput.focus();
    },
  });
  searchInput.addEventListener('input', () => {
    state.weSearch = searchInput.value;
    searchClearBtn.classList.toggle('visible', Boolean(searchInput.value));
    renderFilteredGallery(galleryWrap);
  });
  const searchBar = el('div', { className: 'm3-search-bar' }, [searchIconSvg, searchInput, searchClearBtn]);

  const filterKeys = ['all', 'video', 'web', 'scene', 'installed'];
  const filterSeg = el(
    'div',
    { className: 'filter-seg', role: 'group' },
    filterKeys.map((fk) => {
      const isAct = state.weFilter === fk;
      return el(
        'button',
        {
          type: 'button',
          className: `seg-btn${isAct ? ' active' : ''}`,
          'aria-pressed': isAct ? 'true' : 'false',
          onClick: () => {
            state.weFilter = fk;
            refreshFilterSeg();
            renderFilteredGallery(galleryWrap);
          },
        },
        [
          el('span', { className: 'seg-check', 'aria-hidden': 'true' }, [
            typeof makeCheckSvg === 'function' ? makeCheckSvg('seg-check-icon') : '✓',
          ]),
          el('span', { textContent: tr.wp.filters[fk] }),
        ]
      );
    })
  );

  function refreshFilterSeg() {
    const btns = filterSeg.querySelectorAll('button');
    btns.forEach((b, idx) => {
      const isAct = state.weFilter === filterKeys[idx];
      b.className = `seg-btn${isAct ? ' active' : ''}`;
      b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
    });
  }

  const galleryWrap = el('div');

  function renderFilteredGallery(targetEl) {
    while (targetEl.firstChild) targetEl.removeChild(targetEl.firstChild);
    const items = (scan?.items || []).filter((item) => {
      if (state.weFilter === 'installed' && !item.installedInVault) return false;
      if (state.weFilter !== 'all' && state.weFilter !== 'installed' && item.type !== state.weFilter) return false;
      if (state.weSearch.trim()) {
        const q = state.weSearch.trim().toLowerCase();
        const hay = `${item.title} ${(item.tags || []).join(' ')} ${item.workshopId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (items.length === 0) {
      targetEl.appendChild(el('p', { className: 'panel-desc', textContent: tr.wp.emptyWe }));
      return;
    }

    const cards = items.map((item) => {
      const previewUrl = item.hasPreview ? `/api/we/preview?id=${encodeURIComponent(item.id)}` : '';
      const kindText = formatKind(item.type);
      const isAnimatedScene = Boolean(item.hasMotion && item.type === 'scene');
      const hasAudioSync = item.supportsAudioSync === true;
      const audioStyleKey = hasAudioSync ? resolveWallpaperAudioStyle(item) : 'none';
      const audioStyleLabel = hasAudioSync ? getAudioStyleLabel(audioStyleKey, tr) : '';
      const audioBadgeTip = hasAudioSync
        ? formatTemplate(tr.wp.audioStyleBadgeTip, { style: audioStyleLabel })
        : '';
      const tags = [
        el('span', { className: 'meta-tag', textContent: kindText }),
        isAnimatedScene
          ? el('span', { className: 'meta-tag live-motion' }, [
              makeLiveSparkIconSvg('meta-tag-icon'),
              el('span', { textContent: tr.wp.badgeLiveScene }),
            ])
          : null,
        hasAudioSync
          ? el(
              'span',
              {
                className: 'meta-tag audio-sync',
                title: audioBadgeTip,
                'data-audio-style': audioStyleKey,
              },
              [
                makeAudioWaveIconSvg('meta-tag-icon'),
                el('span', { textContent: audioStyleLabel }),
              ]
            )
          : null,
        item.sizeBytes > 0 ? el('span', { className: 'meta-tag mono', textContent: formatBytes(item.sizeBytes) }) : null,
        item.activeOnDesktop ? el('span', { className: 'meta-tag ok', textContent: tr.wp.badgeDesktop }) : null,
        item.installedInVault ? el('span', { className: 'meta-tag accent', textContent: tr.wp.badgeInstalled }) : null,
      ];

      return el('article', { className: 'we-card' }, [
        makeThumbNode(el, previewUrl, item.title, kindText, ''),
        el('div', { className: 'we-body' }, [
          el('div', { className: 'we-title', title: item.title, textContent: item.title }),
          el('div', { className: 'we-meta' }, tags),
          el('div', { className: 'we-actions' }, [
            el('button', {
              type: 'button',
              className: 'btn primary sm',
              textContent: tr.wp.installAndApply,
              onClick: async () => {
                try {
                  const data = await apiJson('/api/we/install', {
                    method: 'POST',
                    body: JSON.stringify({ id: item.id, apply: true }),
                  });
                  applyPayload(data);
                  await refreshWeScan(true);
                  refreshAdvisor(true);
                  refreshPerf();
                  showToast(tr.toast.wpInstalled);
                } catch (err) {
                  showToast(err.message);
                }
              },
            }),
          ]),
        ]),
      ]);
    });

    targetEl.appendChild(el('div', { className: 'we-grid' }, cards));
  }

  renderFilteredGallery(galleryWrap);

  const totalWeItems = Array.isArray(scan?.items) ? scan.items.length : 0;

  container.appendChild(
    el('section', { className: 'panel' }, [
      el('div', { className: 'panel-head' }, [
        el('div', null, [
          el('h2', { className: 'panel-title', textContent: tr.wp.weTitle }),
          el('p', { className: 'panel-desc', textContent: tr.wp.weDesc }),
        ]),
        el('span', { className: 'numeric-readout', textContent: formatTemplate(tr.wp.itemCount, { n: totalWeItems }) }),
      ]),
      el('div', { className: 'grid-2' }, [
        el('div', { className: 'field-row' }, [
          pathInput,
          el('button', {
            type: 'button',
            className: 'btn sm',
            textContent: tr.wp.addPath,
            onClick: async () => {
              const val = pathInput.value.trim();
              if (!val) return;
              const next = [...new Set([...(cfg.wallpaperEngine.customPaths || []), val])];
              await patchConfig({ wallpaperEngine: { customPaths: next } });
              await refreshWeScan(true);
            },
          }),
        ]),
        el('div', { className: 'field-row' }, [
          lookupInput,
          el('button', {
            type: 'button',
            className: 'btn sm',
            textContent: tr.wp.lookupBtn,
            onClick: async () => {
              try {
                state.lookupResult = await apiJson('/api/we/lookup', {
                  method: 'POST',
                  body: JSON.stringify({ input: lookupInput.value }),
                });
                applyPayload(state.payload);
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        ]),
      ]),
      customPathChips.length > 0 ? el('div', { className: 'path-chip-list' }, customPathChips) : null,
      lookupBox,
      el('div', { className: 'wp-toolbar' }, [
        el('div', { className: 'wp-search-wrap' }, [searchBar]),
        filterSeg,
      ]),
      galleryWrap,
    ])
  );
}
