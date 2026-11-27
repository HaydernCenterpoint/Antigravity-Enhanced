// Material 3 Expressive motion, pointer-origin ripple, sliding indicator, and dynamic color utilities.
// Zero external dependencies, zero HTML string sinks, GPU transform/opacity only.

const REDUCED_MOTION_MQ =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

export function prefersReducedMotion() {
  return Boolean(REDUCED_MOTION_MQ && REDUCED_MOTION_MQ.matches);
}

const RIPPLE_SELECTOR = [
  '.btn',
  '.nav-item',
  '.preset-card',
  '.seg-btn',
  '.m3-chip',
  '.m3-icon-btn',
  '.m3-dropdown-trigger',
  '.m3-dropdown-item',
  '.cdp-status-btn',
  '.btn-reset-quiet',
].join(', ');

function spawnRipple(host, ev) {
  if (!host || prefersReducedMotion()) return;
  if (host.disabled || host.getAttribute('aria-disabled') === 'true') return;

  const rect = host.getBoundingClientRect();
  if (!rect || rect.width < 2 || rect.height < 2) return;

  const isKeyboard = ev && ev.pointerType === '' && ev.clientX === 0 && ev.clientY === 0;
  const x = isKeyboard ? rect.width / 2 : (ev.clientX - rect.left);
  const y = isKeyboard ? rect.height / 2 : (ev.clientY - rect.top);
  const dx = Math.max(x, rect.width - x);
  const dy = Math.max(y, rect.height - y);
  const diameter = Math.max(24, Math.hypot(dx, dy) * 2.15);

  const wave = document.createElement('span');
  wave.className = 'm3-ripple-wave';
  wave.style.width = `${diameter}px`;
  wave.style.height = `${diameter}px`;
  wave.style.left = `${x - diameter / 2}px`;
  wave.style.top = `${y - diameter / 2}px`;

  // Cap concurrent ripples per element for cleanliness
  const existing = host.querySelectorAll(':scope > .m3-ripple-wave');
  if (existing.length >= 3) {
    existing[0].remove();
  }
  host.appendChild(wave);

  let released = false;
  const fadeOut = () => {
    if (released) return;
    released = true;
    wave.classList.add('is-fading');
    setTimeout(() => wave.remove(), 380);
  };

  const onUp = () => {
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    setTimeout(fadeOut, 110);
  };
  window.addEventListener('pointerup', onUp, { once: true });
  window.addEventListener('pointercancel', onUp, { once: true });
  window.addEventListener('blur', onUp, { once: true });
  // Fallback cleanup if pointerup never fires
  setTimeout(fadeOut, 720);
}

let rippleWired = false;
export function initMaterialRipples(root = document) {
  if (rippleWired || !root) return;
  rippleWired = true;
  root.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.button !== 0) return;
      const target = ev.target?.closest?.(RIPPLE_SELECTOR);
      if (target) spawnRipple(target, ev);
    },
    { passive: true }
  );
}

/**
 * Slides a persistent pill indicator inside a vertical navigation rail cleanly using GPU transform.
 */
export function syncVerticalNavIndicator(navEl, activeSelector = '.nav-item.active') {
  if (!navEl) return;
  let indicator = navEl.querySelector(':scope > .nav-active-pill');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.className = 'nav-active-pill';
    indicator.setAttribute('aria-hidden', 'true');
    navEl.insertBefore(indicator, navEl.firstChild);
  }
  const activeEl = navEl.querySelector(activeSelector);
  if (!activeEl) {
    indicator.style.opacity = '0';
    return;
  }
  const top = activeEl.offsetTop;
  const height = activeEl.offsetHeight;
  if (height <= 0) return;
  indicator.style.opacity = '1';
  indicator.style.height = `${height}px`;
  indicator.style.transform = `translate3d(0, ${top}px, 0)`;
}

/**
 * Animates a tab pane entrance ONLY when switching between tabs (never on in-tab config updates).
 */
export function animateTabEntrance(containerEl, direction = 1) {
  if (!containerEl || prefersReducedMotion()) return;
  containerEl.classList.remove('pane-enter-down', 'pane-enter-up');
  // Force reflow to restart animation on rapid tab switch
  void containerEl.offsetWidth;
  containerEl.classList.add(direction >= 0 ? 'pane-enter-down' : 'pane-enter-up');
}

/**
 * Updates Studio's M3 Dynamic Color seed cleanly from the user's selected accent color or preset.
 */
export function applyDynamicAccent(accentHex) {
  const root = document.documentElement;
  const clean = typeof accentHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(accentHex.trim())
    ? accentHex.trim().toUpperCase()
    : '';
  if (!clean) {
    root.style.removeProperty('--md-seed-primary');
    return;
  }
  root.style.setProperty('--md-seed-primary', clean);
}

/**
 * Opens / closes M3 menus with animated exit before hiding.
 */
export function setMenuOpen(wrapEl, open) {
  if (!wrapEl) return;
  const trigger = wrapEl.querySelector('.m3-dropdown-trigger');
  if (open) {
    wrapEl.classList.remove('is-closing');
    wrapEl.classList.add('open');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    return;
  }
  if (!wrapEl.classList.contains('open')) return;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  if (prefersReducedMotion()) {
    wrapEl.classList.remove('open', 'is-closing');
    return;
  }
  wrapEl.classList.add('is-closing');
  setTimeout(() => {
    if (wrapEl.classList.contains('is-closing')) {
      wrapEl.classList.remove('open', 'is-closing');
    }
  }, 150);
}
