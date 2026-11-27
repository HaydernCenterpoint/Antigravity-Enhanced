export function renderWallpaperTab(container, state, ctx) {
  const { el, t, apiJson, patchConfig, applyPayload, showToast, refreshWeScan, makeToggleRow, makeRangeField, makeCustomSelect, formatWallpaperKind } = ctx;
  const formatKind = typeof formatWallpaperKind === 'function' ? formatWallpaperKind : (k) => String(k || '');
  const tr = t();
  const cfg = state.payload.config;
  const vault = state.payload.vault || [];
  const scan = state.weScan;

  // 1. Backdrop parameters card
  const fitSelect = makeCustomSelect({
    value: cfg.wallpaper.fit,
    options: [
      { value: 'cover', label: tr.wp.fitCover },
      { value: 'contain', label: tr.wp.fitContain },
    ],
    onChange: (v) => patchConfig({ wallpaper: { fit: v } }, tr.toast.saved),
  });

  container.appendChild(
    el('div', { className: 'card' }, [
      el('h3', { className: 'card-title', textContent: tr.wp.controlsTitle }),
      makeToggleRow(tr.wp.enable, '', cfg.wallpaper.enabled, (v) =>
        patchConfig({ wallpaper: { enabled: v } }, tr.toast.saved)
      ),
      el('div', { className: 'grid-2' }, [
        makeRangeField(tr.wp.opacity, cfg.wallpaper.opacity, '', 0.05, 1, 0.05, (v) =>
          patchConfig({ wallpaper: { opacity: v } }, tr.toast.saved)
        ),
        makeRangeField(tr.wp.blur, cfg.wallpaper.blur, 'px', 0, 24, 1, (v) =>
          patchConfig({ wallpaper: { blur: v } }, tr.toast.saved)
        ),
        makeRangeField(tr.wp.dim, cfg.wallpaper.dim, '', 0, 0.85, 0.05, (v) =>
          patchConfig({ wallpaper: { dim: v } }, tr.toast.saved)
        ),
        el('div', { className: 'field-col' }, [el('span', { className: 'field-label', textContent: tr.wp.fit }), fitSelect]),
      ]),
      makeToggleRow(tr.wp.pauseOnBlur, '', cfg.wallpaper.pauseOnBlur, (v) =>
        patchConfig({ wallpaper: { pauseOnBlur: v } }, tr.toast.saved)
      ),
    ])
  );

  // 2. Wallpaper Engine connector + Workshop lookup + Custom folders
  const uploadInput = el('input', {
    type: 'file',
    accept: '.mp4,.webm,.mov,.m4v,.jpg,.jpeg,.png,.webp,.gif',
    style: { display: 'none' },
  });
  uploadInput.addEventListener('change', async () => {
    const file = uploadInput.files?.[0];
    if (!file) return;
    try {
      const res = await fetch('/api/wallpapers/upload?apply=1', {
        method: 'POST',
        headers: { 'X-Filename': encodeURIComponent(file.name) },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || tr.wp.uploadFailed);
      applyPayload(data);
      showToast(tr.toast.wpInstalled);
    } catch (err) {
      showToast(err.message);
    }
  });

  const pathInput = el('input', { type: 'text', className: 'input', placeholder: tr.wp.customPathPlaceholder });
  const lookupInput = el('input', { type: 'text', className: 'input', placeholder: tr.wp.lookupPlaceholder });

  const customPathChips = (cfg.wallpaperEngine.customPaths || []).map((p) =>
    el('span', { className: 'badge' }, [
      el('span', { textContent: p }),
      el('button', {
        type: 'button',
        className: 'btn sm',
        textContent: tr.wp.removePath,
        onClick: async () => {
          const next = cfg.wallpaperEngine.customPaths.filter((item) => item !== p);
          await patchConfig({ wallpaperEngine: { customPaths: next } });
          await refreshWeScan();
        },
      }),
    ])
  );

  let lookupBox = null;
  if (state.lookupResult) {
    const lk = state.lookupResult;
    lookupBox = el('div', { className: 'card', style: { background: '#11192a' } }, [
      el('div', { className: 'field-row' }, [
        el('strong', { textContent: lk.metadata?.title || `Workshop #${lk.workshopId}` }),
        el('span', { className: 'badge accent', textContent: `ID ${lk.workshopId}` }),
      ]),
      lk.metadata?.previewUrl
        ? el('img', {
            src: lk.metadata.previewUrl,
            alt: '',
            style: { maxHeight: '140px', width: '100%', objectFit: 'cover', borderRadius: '8px' },
          })
        : null,
      el('p', { className: 'card-desc', textContent: lk.lookupError || tr.wp.watchNote }),
      el('div', { className: 'topbar-actions' }, [
        lk.installedLocal
          ? el('button', {
              type: 'button',
              className: 'btn primary',
              textContent: tr.wp.installNow,
              onClick: async () => {
                const data = await apiJson('/api/we/install', {
                  method: 'POST',
                  body: JSON.stringify({ id: lk.localItemId, apply: true }),
                });
                applyPayload(data);
                await refreshWeScan();
                showToast(tr.toast.wpInstalled);
              },
            })
          : el('a', {
              className: 'btn primary',
              href: lk.steamUri,
              textContent: tr.wp.openSteam,
            }),
        el('a', {
          className: 'btn',
          href: lk.steamUrl,
          target: '_blank',
          rel: 'noopener',
          textContent: tr.wp.steamWeb,
        }),
      ]),
    ]);
  }

  const searchInput = el('input', {
    type: 'text',
    className: 'input',
    value: state.weSearch,
    placeholder: tr.wp.searchPlaceholder,
  });
  searchInput.addEventListener('input', () => {
    state.weSearch = searchInput.value;
    renderFilteredGallery(galleryWrap);
  });

  const filterKeys = ['all', 'video', 'web', 'scene', 'installed'];
  const filterPills = el(
    'div',
    { className: 'filter-pills' },
    filterKeys.map((fk) =>
      el('button', {
        type: 'button',
        className: `pill-btn${state.weFilter === fk ? ' active' : ''}`,
        textContent: tr.wp.filters[fk],
        onClick: () => {
          state.weFilter = fk;
          refreshPills();
          renderFilteredGallery(galleryWrap);
        },
      })
    )
  );

  function refreshPills() {
    const btns = filterPills.querySelectorAll('button');
    btns.forEach((b, idx) => {
      b.className = `pill-btn${state.weFilter === filterKeys[idx] ? ' active' : ''}`;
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
      targetEl.appendChild(el('p', { className: 'card-desc', textContent: tr.wp.emptyWe }));
      return;
    }

    const cards = items.map((item) => {
      const thumbContent = item.hasPreview
        ? el('img', { src: `/api/we/preview?id=${encodeURIComponent(item.id)}`, alt: item.title, loading: 'lazy' })
        : el('div', { className: 'we-thumb-fallback', textContent: item.type.toUpperCase() });

      const badges = [
        el('span', { className: 'badge accent', textContent: item.type.toUpperCase() }),
        item.activeOnDesktop ? el('span', { className: 'badge ok', textContent: tr.wp.badgeDesktop }) : null,
        item.installedInVault ? el('span', { className: 'badge', textContent: tr.wp.badgeInstalled }) : null,
      ];

      return el('div', { className: 'we-card' }, [
        el('div', { className: 'we-thumb' }, [thumbContent]),
        el('div', { className: 'we-body' }, [
          el('div', { className: 'we-title', title: item.title, textContent: item.title }),
          el('div', { className: 'we-meta' }, badges),
          item.type === 'scene' ? el('div', { className: 'field-hint', textContent: tr.wp.sceneHint }) : null,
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
                  await refreshWeScan();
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

  container.appendChild(
    el('div', { className: 'card' }, [
      el('div', { className: 'field-row' }, [
        el('div', null, [
          el('h3', { className: 'card-title', textContent: tr.wp.weTitle }),
          el('p', { className: 'card-desc', textContent: tr.wp.weDesc }),
        ]),
        el('div', { className: 'topbar-actions' }, [
          el('button', { type: 'button', className: 'btn sm', textContent: tr.wp.rescan, onClick: refreshWeScan }),
          el('button', { type: 'button', className: 'btn sm', textContent: tr.wp.uploadLocal, onClick: () => uploadInput.click() }),
          uploadInput,
        ]),
      ]),
      el('div', { className: 'field-row' }, [
        el('div', { style: { flex: '1 1 260px' } }, [pathInput]),
        el('button', {
          type: 'button',
          className: 'btn',
          textContent: tr.wp.addPath,
          onClick: async () => {
            const val = pathInput.value.trim();
            if (!val) return;
            const next = [...new Set([...(cfg.wallpaperEngine.customPaths || []), val])];
            await patchConfig({ wallpaperEngine: { customPaths: next } });
            await refreshWeScan();
          },
        }),
      ]),
      customPathChips.length > 0 ? el('div', { className: 'topbar-actions' }, customPathChips) : null,
      el('div', { className: 'field-row' }, [
        el('div', { style: { flex: '1 1 260px' } }, [lookupInput]),
        el('button', {
          type: 'button',
          className: 'btn',
          textContent: tr.wp.lookupBtn,
          onClick: async () => {
            try {
              state.lookupResult = await apiJson('/api/we/lookup', {
                method: 'POST',
                body: JSON.stringify({ input: lookupInput.value }),
              });
              ctx.applyPayload(state.payload);
            } catch (err) {
              showToast(err.message);
            }
          },
        }),
      ]),
      lookupBox,
      searchInput,
      filterPills,
      galleryWrap,
    ])
  );

  // 3. Vault Card
  const vaultListEl =
    vault.length === 0
      ? el('p', { className: 'card-desc', textContent: tr.wp.emptyVault })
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
              if (!f) return;
              const res = await fetch(`/api/wallpapers/${encodeURIComponent(vItem.id)}/attach-video`, {
                method: 'POST',
                headers: { 'X-Filename': encodeURIComponent(f.name) },
                body: f,
              });
              const data = await res.json();
              if (!res.ok) return showToast(data.error || tr.wp.attachFailed);
              applyPayload(data);
              showToast(tr.toast.wpInstalled);
            });

            const verQ = vItem.sizeBytes ? `?v=${vItem.sizeBytes}` : '';
            const previewSrc = vItem.previewRel
              ? `/api/media/${encodeURIComponent(vItem.id)}/${vItem.previewRel}${verQ}`
              : (vItem.kind === 'image' || vItem.kind === 'scene-bundle' || vItem.kind === 'scene-image') && vItem.mediaRel
                ? `/api/media/${encodeURIComponent(vItem.id)}/${vItem.mediaRel}${verQ}`
                : '';

            const isActive = cfg.wallpaper.activeId === vItem.id && cfg.wallpaper.enabled;
            const kindLabel = formatKind(vItem.kind, vItem);
            const isEn = cfg.ui?.language === 'en';
            const isCapturing = state.capturingId === vItem.id;
            const canCaptureWe = vItem.kind === 'scene-image' || vItem.kind === 'scene-preview';
            return el('div', { className: 'we-card' }, [
              el('div', { className: 'we-thumb' }, [
                previewSrc
                  ? el('img', { src: previewSrc, alt: vItem.title })
                  : el('div', { className: 'we-thumb-fallback', textContent: kindLabel.toUpperCase() }),
              ]),
              el('div', { className: 'we-body' }, [
                el('div', { className: 'we-title', textContent: vItem.title }),
                el('div', { className: 'we-meta' }, [
                  el('span', { className: 'badge accent', textContent: kindLabel }),
                  isActive ? el('span', { className: 'badge ok', textContent: tr.wp.activeLabel }) : null,
                ]),
                el('div', { className: 'we-actions' }, [
                  el('button', {
                    type: 'button',
                    className: 'btn primary sm',
                    textContent: tr.wp.applyBtn,
                    onClick: async () => {
                      const data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}/apply`, { method: 'POST' });
                      applyPayload(data);
                      showToast(tr.toast.saved);
                    },
                  }),
                  canCaptureWe
                    ? el('button', {
                        type: 'button',
                        className: 'btn sm',
                        disabled: Boolean(state.capturingId) ? 'true' : null,
                        textContent: isCapturing
                          ? (isEn ? 'Capturing (WE)...' : 'Đang ghi từ WE...')
                          : (isEn ? 'Capture Exact (WE)' : 'Ghi chính xác (WE)'),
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
                            showToast(
                              isEn
                                ? 'Captured exact Wallpaper Engine loop!'
                                : 'Đã ghi video chính xác từ Wallpaper Engine!'
                            );
                          } catch (err) {
                            state.capturingId = '';
                            applyPayload(state.payload);
                            const msg = String(err?.message || '');
                            const hint = /interactive|desktop|session|start-atelier/i.test(msg)
                              ? (isEn
                                  ? 'Run start-atelier.cmd from your Windows desktop session to capture directly from Wallpaper Engine.'
                                  : 'Hãy chạy start-atelier.cmd trực tiếp trên Windows Desktop để ghi hình nền từ Wallpaper Engine.')
                              : msg || (isEn ? 'Wallpaper Engine capture failed.' : 'Không thể ghi hình nền từ Wallpaper Engine.');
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
                    className: 'btn danger sm',
                    textContent: tr.wp.removeBtn,
                    onClick: async () => {
                      const data = await apiJson(`/api/wallpapers/${encodeURIComponent(vItem.id)}`, { method: 'DELETE' });
                      applyPayload(data);
                      await refreshWeScan();
                      showToast(tr.toast.wpRemoved);
                    },
                  }),
                ]),
              ]),
            ]);
          })
        );

  container.appendChild(
    el('div', { className: 'card' }, [
      el('h3', { className: 'card-title', textContent: tr.wp.vaultTitle }),
      vaultListEl,
    ])
  );
}
