function encodeRelPath(rel) {
  return String(rel || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildVaultThumbUrl(vItem) {
  const verParam = vItem.sizeBytes ? `&v=${encodeURIComponent(String(vItem.sizeBytes))}` : '';
  if (vItem.previewRel) {
    return `/api/media/${encodeURIComponent(vItem.id)}/${encodeRelPath(vItem.previewRel)}?thumb=1${verParam}`;
  }
  if (
    vItem.mediaRel &&
    (vItem.kind === 'video' || vItem.kind === 'image' || vItem.kind === 'scene-bundle' || vItem.kind === 'scene-image')
  ) {
    return `/api/media/${encodeURIComponent(vItem.id)}/${encodeRelPath(vItem.mediaRel)}?thumb=1${verParam}`;
  }
  return '';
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
    makeToggleRow,
    makeRangeField,
    makeCustomSelect,
    makeConnectedGroup,
    makeCheckSvg,
    formatWallpaperKind,
    formatBytes,
    formatTemplate,
  } = ctx;

  const formatKind = typeof formatWallpaperKind === 'function' ? formatWallpaperKind : (k) => String(k || '');
  const tr = t();
  const cfg = state.payload.config;
  const isEn = cfg.ui?.language !== 'vi';
  const vault = state.payload.vault || [];
  const scan = state.weScan;
  const advisor = state.advisor;
  const itemsById = advisor?.itemsById || {};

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

  const activeVaultItem = cfg.wallpaper.enabled && cfg.wallpaper.activeId
    ? vault.find((item) => item.id === cfg.wallpaper.activeId) || null
    : null;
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

  // 3. Installed Wallpaper Vault
  const vaultListEl =
    vault.length === 0
      ? el('p', { className: 'panel-desc', textContent: tr.wp.emptyVault })
      : el(
          'div',
          { className: 'we-grid' },
          vault.map((vItem) => {
            const attachInput = el('input', {
              type: 'file',
              accept: '.mp4,.webm,.mov,.m4v',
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
              (vItem.kind === 'scene-image' || vItem.kind === 'scene-preview') &&
              report?.conversion?.strategy !== 'we-scene-capture-video';

            const ecoTooltip =
              isEcoDone && Number(vItem.savedBytes) > 0
                ? `${formatBytes(vItem.originalSizeBytes)} → ${formatBytes(vItem.ecoSizeBytes || vItem.sizeBytes)} (${formatTemplate(tr.wp.ecoSaved, { saved: formatBytes(vItem.savedBytes) })})`
                : tr.wp.ecoBadge;

            const metaTags = [
              el('span', { className: 'meta-tag', textContent: kindLabel }),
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

  container.appendChild(
    el('section', { className: 'panel' }, [
      el('div', { className: 'panel-head' }, [
        el('h2', { className: 'panel-title', textContent: tr.wp.vaultTitle }),
        el('span', { className: 'numeric-readout', textContent: formatTemplate(tr.wp.itemCount, { n: vault.length }) }),
      ]),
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

  const SVG_NS = 'http://www.w3.org/2000/svg';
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
      const tags = [
        el('span', { className: 'meta-tag', textContent: kindText }),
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
