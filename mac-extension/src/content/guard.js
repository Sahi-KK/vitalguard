/* global chrome */
/**
 * VitalGuard MV3 Content Script — Closed Shadow DOM Friction Pause & 20-20-20 Dimmer
 * - Zero external imports (classic content script)
 * - Zero innerHTML / eval / remote fonts
 * - Closed Shadow DOM (:host { all: initial !important; ... z-index: 2147483647 !important; })
 * - Visibility-aware countdown (pauses automatically when document.visibilityState !== 'visible')
 * - SPA route detection (popstate, yt-navigate-finish, hashchange, throttled MutationObserver, 1s href check)
 * - Tab focus trap + Escape warning instead of silent dismissal
 */

(() => {
  'use strict';

  if (window.__VITALGUARD_GUARD_LOADED__) {
    return;
  }
  window.__VITALGUARD_GUARD_LOADED__ = true;

  const ROOT_ID = 'vitalguard-overlay-root';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    lastHref: window.location.href,
    activeMode: null, // 'pause' | 'dimmer' | 'recovery' | null
    overlayRoot: null,
    shadowRoot: null,
    pauseTimerId: null,
    dimmerTimerId: null,
    pausePayload: null,
    dimmerPayload: null,
    remainingSeconds: 0,
    totalSeconds: 60,
    elapsedVisibleSeconds: 0,
    dimmerRemaining: 20,
    routeObserver: null,
    integrityObserver: null,
    hrefIntervalId: null,
    lastRouteCheckAt: 0,
    isEvaluating: false,
    startedUrl: '',
    noticeText: ''
  };

  const SHADOW_CSS = `
    :host {
      all: initial !important;
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      z-index: 2147483647 !important;
      display: block !important;
      pointer-events: auto !important;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif !important;
      font-size: 15px !important;
      line-height: 1.5 !important;
      color-scheme: light dark !important;
      -webkit-font-smoothing: antialiased !important;
      box-sizing: border-box !important;
    }

    *, *::before, *::after {
      box-sizing: border-box !important;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif !important;
    }

    .vg-scope {
      --vg-canvas: hsl(38, 33%, 97%);
      --vg-surface: hsl(36, 30%, 99%);
      --vg-recessed: hsl(35, 22%, 93%);
      --vg-border: hsl(32, 18%, 84%);
      --vg-ink: hsl(28, 18%, 14%);
      --vg-muted: hsl(28, 10%, 40%);
      --vg-sage: hsl(152, 32%, 28%);
      --vg-sage-hover: hsl(152, 34%, 23%);
      --vg-sage-soft: hsl(152, 26%, 91%);
      --vg-amber: hsl(22, 68%, 44%);
      --vg-amber-soft: hsl(28, 66%, 93%);
      --vg-teal: hsl(196, 38%, 34%);
      --vg-teal-soft: hsl(196, 34%, 92%);
      --vg-clay: hsl(6, 56%, 43%);
      --vg-clay-soft: hsl(6, 54%, 93%);
      --vg-scrim: hsla(28, 22%, 12%, 0.72);
      --vg-dimmer-scrim: hsla(34, 28%, 18%, 0.56);
      --vg-shadow: 0 18px 48px hsla(28, 25%, 10%, 0.24);
      position: fixed !important;
      inset: 0 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      padding: 20px !important;
      background: var(--vg-scrim) !important;
      color: var(--vg-ink) !important;
      margin: 0 !important;
    }

    .vg-scope[data-theme="dark"] {
      --vg-canvas: hsl(28, 14%, 10%);
      --vg-surface: hsl(28, 12%, 14%);
      --vg-recessed: hsl(28, 12%, 18%);
      --vg-border: hsl(28, 10%, 26%);
      --vg-ink: hsl(38, 25%, 92%);
      --vg-muted: hsl(34, 14%, 68%);
      --vg-sage: hsl(150, 28%, 58%);
      --vg-sage-hover: hsl(150, 30%, 64%);
      --vg-sage-soft: hsla(150, 28%, 32%, 0.34);
      --vg-amber: hsl(28, 62%, 62%);
      --vg-amber-soft: hsla(28, 56%, 32%, 0.34);
      --vg-teal: hsl(194, 40%, 62%);
      --vg-teal-soft: hsla(196, 36%, 30%, 0.38);
      --vg-clay: hsl(8, 62%, 64%);
      --vg-clay-soft: hsla(6, 48%, 30%, 0.38);
      --vg-scrim: hsla(26, 20%, 6%, 0.84);
      --vg-dimmer-scrim: hsla(28, 22%, 8%, 0.68);
    }

    @media (prefers-color-scheme: dark) {
      .vg-scope[data-theme="system"] {
        --vg-canvas: hsl(28, 14%, 10%);
        --vg-surface: hsl(28, 12%, 14%);
        --vg-recessed: hsl(28, 12%, 18%);
        --vg-border: hsl(28, 10%, 26%);
        --vg-ink: hsl(38, 25%, 92%);
        --vg-muted: hsl(34, 14%, 68%);
        --vg-sage: hsl(150, 28%, 58%);
        --vg-sage-hover: hsl(150, 30%, 64%);
        --vg-sage-soft: hsla(150, 28%, 32%, 0.34);
        --vg-amber: hsl(28, 62%, 62%);
        --vg-amber-soft: hsla(28, 56%, 32%, 0.34);
        --vg-teal: hsl(194, 40%, 62%);
        --vg-teal-soft: hsla(196, 36%, 30%, 0.38);
        --vg-clay: hsl(8, 62%, 64%);
        --vg-clay-soft: hsla(6, 48%, 30%, 0.38);
        --vg-scrim: hsla(26, 20%, 6%, 0.84);
        --vg-dimmer-scrim: hsla(28, 22%, 8%, 0.68);
      }
    }

    .vg-scope.vg-dimmer {
      background: var(--vg-dimmer-scrim) !important;
      backdrop-filter: blur(5px) !important;
    }

    .vg-card {
      width: 100% !important;
      max-width: 560px !important;
      max-height: 92vh !important;
      overflow-y: auto !important;
      background: var(--vg-surface) !important;
      color: var(--vg-ink) !important;
      border: 1px solid var(--vg-border) !important;
      border-radius: 16px !important;
      padding: 24px !important;
      box-shadow: var(--vg-shadow) !important;
      text-align: left !important;
      margin: 0 !important;
    }

    .vg-dimmer-card {
      max-width: 440px !important;
      text-align: center !important;
      padding: 28px 24px !important;
    }

    .vg-topbar {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 12px !important;
      margin: 0 0 14px 0 !important;
    }

    .vg-brand {
      display: flex !important;
      align-items: center !important;
      gap: 8px !important;
      font-size: 13px !important;
      font-weight: 700 !important;
      letter-spacing: 0.02em !important;
      color: var(--vg-sage) !important;
      margin: 0 !important;
    }

    .vg-badge {
      display: inline-flex !important;
      align-items: center !important;
      padding: 4px 10px !important;
      border-radius: 999px !important;
      font-size: 12px !important;
      font-weight: 600 !important;
      background: var(--vg-amber-soft) !important;
      color: var(--vg-amber) !important;
      margin: 0 !important;
    }

    .vg-badge.vg-strict {
      background: var(--vg-clay-soft) !important;
      color: var(--vg-clay) !important;
    }

    .vg-badge.vg-teal {
      background: var(--vg-teal-soft) !important;
      color: var(--vg-teal) !important;
    }

    .vg-title {
      font-size: 22px !important;
      font-weight: 700 !important;
      line-height: 1.25 !important;
      color: var(--vg-ink) !important;
      margin: 0 0 8px 0 !important;
      padding: 0 !important;
    }

    .vg-reason {
      font-size: 15px !important;
      line-height: 1.5 !important;
      color: var(--vg-ink) !important;
      margin: 0 0 10px 0 !important;
    }

    .vg-why {
      background: var(--vg-recessed) !important;
      border-left: 3px solid var(--vg-amber) !important;
      border-radius: 6px !important;
      padding: 10px 12px !important;
      font-size: 13px !important;
      line-height: 1.45 !important;
      color: var(--vg-muted) !important;
      margin: 0 0 16px 0 !important;
    }

    .vg-timer-box {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 14px !important;
      background: var(--vg-canvas) !important;
      border: 1px solid var(--vg-border) !important;
      border-radius: 12px !important;
      padding: 12px 14px !important;
      margin: 0 0 16px 0 !important;
    }

    .vg-timer-num {
      font-size: 28px !important;
      font-weight: 700 !important;
      color: var(--vg-sage) !important;
      font-variant-numeric: tabular-nums !important;
      min-width: 58px !important;
      margin: 0 !important;
    }

    .vg-timer-meta {
      flex: 1 !important;
      min-width: 0 !important;
    }

    .vg-timer-status {
      font-size: 13px !important;
      font-weight: 600 !important;
      color: var(--vg-ink) !important;
      margin: 0 0 6px 0 !important;
    }

    .vg-progress-track {
      width: 100% !important;
      height: 8px !important;
      border-radius: 999px !important;
      background: var(--vg-recessed) !important;
      overflow: hidden !important;
      margin: 0 !important;
    }

    .vg-progress-fill {
      height: 100% !important;
      border-radius: 999px !important;
      background: var(--vg-sage) !important;
      transition: width 0.25s linear !important;
    }

    .vg-section-label {
      font-size: 12px !important;
      font-weight: 700 !important;
      text-transform: uppercase !important;
      letter-spacing: 0.05em !important;
      color: var(--vg-muted) !important;
      margin: 0 0 8px 0 !important;
    }

    .vg-swap-list {
      display: flex !important;
      flex-direction: column !important;
      gap: 8px !important;
      margin: 0 0 16px 0 !important;
      padding: 0 !important;
      list-style: none !important;
    }

    .vg-swap-item {
      background: var(--vg-canvas) !important;
      border: 1px solid var(--vg-border) !important;
      border-radius: 10px !important;
      padding: 10px 12px !important;
      margin: 0 !important;
    }

    .vg-swap-title {
      font-size: 13px !important;
      font-weight: 700 !important;
      color: var(--vg-ink) !important;
      margin: 0 0 2px 0 !important;
    }

    .vg-swap-detail {
      font-size: 12.5px !important;
      line-height: 1.4 !important;
      color: var(--vg-muted) !important;
      margin: 0 !important;
    }

    .vg-notice {
      background: var(--vg-amber-soft) !important;
      color: var(--vg-amber) !important;
      border: 1px solid var(--vg-amber) !important;
      border-radius: 8px !important;
      padding: 8px 12px !important;
      font-size: 13px !important;
      font-weight: 600 !important;
      margin: 0 0 12px 0 !important;
    }

    .vg-notice[hidden] {
      display: none !important;
    }

    .vg-actions {
      display: flex !important;
      flex-direction: column !important;
      gap: 10px !important;
      margin: 0 !important;
    }

    .vg-row {
      display: flex !important;
      gap: 10px !important;
      flex-wrap: wrap !important;
    }

    .vg-btn {
      appearance: none !important;
      -webkit-appearance: none !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      min-height: 44px !important;
      padding: 10px 16px !important;
      border-radius: 10px !important;
      border: 1px solid var(--vg-border) !important;
      background: var(--vg-canvas) !important;
      color: var(--vg-ink) !important;
      font-size: 14px !important;
      font-weight: 600 !important;
      line-height: 1.2 !important;
      cursor: pointer !important;
      text-decoration: none !important;
      margin: 0 !important;
      flex: 1 !important;
    }

    .vg-btn:focus-visible {
      outline: 3px solid var(--vg-amber) !important;
      outline-offset: 2px !important;
    }

    .vg-btn-primary {
      background: var(--vg-sage) !important;
      border-color: var(--vg-sage) !important;
      color: hsl(38, 33%, 98%) !important;
    }

    .vg-scope[data-theme="dark"] .vg-btn-primary {
      color: hsl(28, 18%, 10%) !important;
    }

    @media (prefers-color-scheme: dark) {
      .vg-scope[data-theme="system"] .vg-btn-primary {
        color: hsl(28, 18%, 10%) !important;
      }
    }

    .vg-btn-primary:hover {
      background: var(--vg-sage-hover) !important;
    }

    .vg-btn-bypass {
      background: var(--vg-recessed) !important;
      color: var(--vg-ink) !important;
    }

    .vg-btn-bypass:disabled {
      opacity: 0.58 !important;
      cursor: not-allowed !important;
      color: var(--vg-muted) !important;
    }

    .vg-btn-edu {
      background: var(--vg-teal-soft) !important;
      border-color: var(--vg-teal) !important;
      color: var(--vg-teal) !important;
    }

    .vg-foot {
      margin: 12px 0 0 0 !important;
      font-size: 12px !important;
      color: var(--vg-muted) !important;
      display: flex !important;
      justify-content: space-between !important;
      gap: 8px !important;
    }

    .vg-dimmer-count {
      font-size: 42px !important;
      font-weight: 700 !important;
      color: var(--vg-teal) !important;
      font-variant-numeric: tabular-nums !important;
      margin: 10px 0 12px 0 !important;
    }

    .vg-steps {
      margin: 0 0 16px 0 !important;
      padding-left: 20px !important;
      color: var(--vg-ink) !important;
      font-size: 14px !important;
      line-height: 1.55 !important;
    }

    .vg-steps li {
      margin: 0 0 6px 0 !important;
    }

    @media (prefers-reduced-motion: reduce) {
      .vg-progress-fill {
        transition: none !important;
      }
      .vg-scope.vg-dimmer {
        backdrop-filter: none !important;
      }
    }
  `;

  /**
   * Sends a message to the VitalGuard service worker safely.
   * @param {Record<string, any>} message
   * @returns {Promise<any>}
   */
  async function sendRuntimeMessage(message) {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        return { ok: false, error: 'Extension runtime unavailable.' };
      }
      return await chrome.runtime.sendMessage(message);
    } catch {
      return { ok: false, error: 'Background unreachable.' };
    }
  }

  /**
   * Creates a DOM element with attributes and safe textContent (never innerHTML).
   * @param {string} tag
   * @param {Record<string, string>} [attrs={}]
   * @param {string} [text]
   */
  function el(tag, attrs = {}, text) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else node.setAttribute(k, v);
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /**
   * Builds the crisp inline VitalGuard sage shield SVG icon (no external URL).
   */
  function buildShieldSvg() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');

    const shield = document.createElementNS(SVG_NS, 'path');
    shield.setAttribute('d', 'M12 2.5L4.5 5.6V11.2C4.5 16 7.7 20.1 12 21.5C16.3 20.1 19.5 16 19.5 11.2V5.6L12 2.5Z');
    shield.setAttribute('fill', 'currentColor');
    shield.setAttribute('fill-opacity', '0.18');
    shield.setAttribute('stroke', 'currentColor');
    shield.setAttribute('stroke-width', '1.8');
    shield.setAttribute('stroke-linejoin', 'round');

    const check = document.createElementNS(SVG_NS, 'path');
    check.setAttribute('d', 'M8.5 12.2L11 14.7L15.8 9.8');
    check.setAttribute('stroke', 'currentColor');
    check.setAttribute('stroke-width', '2');
    check.setAttribute('stroke-linecap', 'round');
    check.setAttribute('stroke-linejoin', 'round');

    svg.appendChild(shield);
    svg.appendChild(check);
    return svg;
  }

  /**
   * Stops active countdown timers cleanly.
   */
  function clearTimers() {
    if (state.pauseTimerId !== null) {
      window.clearInterval(state.pauseTimerId);
      state.pauseTimerId = null;
    }
    if (state.dimmerTimerId !== null) {
      window.clearInterval(state.dimmerTimerId);
      state.dimmerTimerId = null;
    }
  }

  /**
   * Ensures our closed Shadow DOM host exists and stays attached to document.documentElement.
   */
  function ensureShadowHost() {
    if (state.overlayRoot && state.shadowRoot && state.overlayRoot.isConnected) {
      return state.shadowRoot;
    }
    const existing = document.getElementById(ROOT_ID);
    if (existing && existing !== state.overlayRoot) {
      existing.remove();
    }
    const host = document.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('data-vitalguard-host', '1');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = SHADOW_CSS;
    shadow.appendChild(style);
    document.documentElement.appendChild(host);
    state.overlayRoot = host;
    state.shadowRoot = shadow;
    startIntegrityObserver();
    return shadow;
  }

  /**
   * Removes the overlay host and restores page scroll.
   */
  function teardownOverlay() {
    clearTimers();
    state.activeMode = null;
    state.pausePayload = null;
    state.dimmerPayload = null;
    state.noticeText = '';
    if (state.integrityObserver) {
      state.integrityObserver.disconnect();
      state.integrityObserver = null;
    }
    if (state.overlayRoot) {
      state.overlayRoot.remove();
      state.overlayRoot = null;
      state.shadowRoot = null;
    }
    document.removeEventListener('keydown', handleKeydownTrap, true);
  }

  /**
   * Guards against hostile host scripts removing the active overlay node.
   */
  function startIntegrityObserver() {
    if (state.integrityObserver || !document.documentElement) return;
    let scheduled = false;
    state.integrityObserver = new MutationObserver(() => {
      if (scheduled || !state.activeMode) return;
      scheduled = true;
      window.requestAnimationFrame(() => {
        scheduled = false;
        if (state.activeMode && state.overlayRoot && !state.overlayRoot.isConnected) {
          document.documentElement.appendChild(state.overlayRoot);
        }
      });
    });
    state.integrityObserver.observe(document.documentElement, { childList: true });
  }

  /**
   * Traps Tab focus inside the active Shadow DOM dialog and intercepts Escape safely.
   * @param {KeyboardEvent} event
   */
  function handleKeydownTrap(event) {
    if (!state.activeMode || !state.shadowRoot) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (state.activeMode === 'dimmer') {
        void sendRuntimeMessage({ type: 'DIMMER_SNOOZE_5M' });
        teardownOverlay();
        return;
      }
      if (state.activeMode === 'pause') {
        showNotice('Pause stays active — wait for the countdown or close this tab.');
        return;
      }
      if (state.activeMode === 'recovery') {
        teardownOverlay();
      }
      return;
    }

    if (event.key === 'Tab') {
      const focusable = Array.from(
        state.shadowRoot.querySelectorAll('button:not([disabled]), [tabindex="0"]')
      );
      if (focusable.length === 0) return;
      event.preventDefault();
      const active = state.shadowRoot.activeElement;
      const idx = focusable.indexOf(active);
      let nextIdx = 0;
      if (event.shiftKey) {
        nextIdx = idx <= 0 ? focusable.length - 1 : idx - 1;
      } else {
        nextIdx = idx === -1 || idx >= focusable.length - 1 ? 0 : idx + 1;
      }
      focusable[nextIdx].focus();
    }
  }

  /**
   * Updates the inline polite warning banner inside the active pause card.
   * @param {string} text
   */
  function showNotice(text) {
    state.noticeText = text;
    const noticeEl = state.shadowRoot?.querySelector('[data-vg-notice]');
    if (noticeEl) {
      noticeEl.textContent = text;
      noticeEl.removeAttribute('hidden');
    }
  }

  /**
   * Returns true only when the current tab is actively visible to the user.
   */
  function isPageVisible() {
    return document.visibilityState === 'visible' && !document.hidden;
  }

  /**
   * Updates countdown display nodes without recreating the dialog DOM.
   */
  function updatePauseCountdownUi() {
    if (!state.shadowRoot || state.activeMode !== 'pause') return;
    const numEl = state.shadowRoot.querySelector('[data-vg-countdown]');
    const statusEl = state.shadowRoot.querySelector('[data-vg-timer-status]');
    const fillEl = state.shadowRoot.querySelector('[data-vg-progress]');
    const bypassBtn = state.shadowRoot.querySelector('[data-vg-bypass]');
    const slipMins = state.pausePayload?.slipMinutes ?? 10;

    if (numEl) numEl.textContent = `${state.remainingSeconds}s`;
    if (fillEl) {
      const pct = state.totalSeconds > 0
        ? Math.round(((state.totalSeconds - state.remainingSeconds) / state.totalSeconds) * 100)
        : 100;
      fillEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }

    if (state.remainingSeconds <= 0) {
      if (statusEl) statusEl.textContent = 'Reflection complete. Choose intentionally.';
      if (bypassBtn) {
        bypassBtn.disabled = false;
        bypassBtn.textContent = `Unlock for ${slipMins} min (Log slip & get fix)`;
      }
      return;
    }

    if (statusEl) {
      statusEl.textContent = isPageVisible()
        ? 'Take slow breaths — bypass unlocks when timer hits 0s.'
        : 'Timer paused — return to this tab to finish the reflection.';
    }
    if (bypassBtn) {
      bypassBtn.disabled = true;
      bypassBtn.textContent = `Unlock for ${slipMins} min (Log slip & get fix) · ${state.remainingSeconds}s`;
    }
  }

  /**
   * Renders the instant zero-guilt Recovery Fix card after a slip unlock.
   * @param {{ title: string, steps: string[] }} fix
   */
  function renderRecoveryCard(fix) {
    clearTimers();
    state.activeMode = 'recovery';
    const shadow = ensureShadowHost();
    state.overlayRoot.setAttribute('data-vitalguard-active', 'recovery');
    const prevScope = shadow.querySelector('.vg-scope');
    if (prevScope) prevScope.remove();

    const scope = el('div', {
      class: 'vg-scope',
      'data-theme': state.pausePayload?.theme ?? 'system'
    });
    const card = el('div', {
      class: 'vg-card',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'vg-recovery-title'
    });

    const top = el('div', { class: 'vg-topbar' });
    const brand = el('div', { class: 'vg-brand' });
    brand.appendChild(buildShieldSvg());
    brand.appendChild(el('span', {}, 'VitalGuard'));
    top.appendChild(brand);
    top.appendChild(el('span', { class: 'vg-badge vg-teal' }, 'Slip logged · Zero guilt'));
    card.appendChild(top);

    card.appendChild(el('h1', { class: 'vg-title', id: 'vg-recovery-title' }, fix?.title || 'Instant Recovery Fix'));
    card.appendChild(el(
      'p',
      { class: 'vg-reason' },
      'You have a 10-minute unlock on this site. Run this reset right after so one slip never snowballs:'
    ));

    const list = el('ol', { class: 'vg-steps' });
    const steps = Array.isArray(fix?.steps) && fix.steps.length > 0
      ? fix.steps
      : ['Drink a full glass of water.', 'Stand up and take 5 slow breaths.', 'Return to your anchor schedule.'];
    for (const step of steps) {
      list.appendChild(el('li', {}, step));
    }
    card.appendChild(list);

    const actions = el('div', { class: 'vg-row' });
    const closeBtn = el('button', { class: 'vg-btn vg-btn-primary', type: 'button' }, 'Close tab instead');
    closeBtn.addEventListener('click', async () => {
      await sendRuntimeMessage({
        type: 'CLOSE_THIS_TAB',
        url: state.startedUrl,
        pillar: state.pausePayload?.pillar ?? 'stress_focus',
        severity: state.pausePayload?.severity ?? 'firm',
        elapsedSeconds: state.elapsedVisibleSeconds
      });
      teardownOverlay();
    });

    const contBtn = el('button', { class: 'vg-btn', type: 'button' }, 'Continue (10 min)');
    contBtn.addEventListener('click', () => {
      teardownOverlay();
    });

    actions.appendChild(closeBtn);
    actions.appendChild(contBtn);
    card.appendChild(actions);

    scope.appendChild(card);
    shadow.appendChild(scope);
    closeBtn.focus();
  }

  /**
   * Renders the 60-second friction pause overlay inside the closed Shadow DOM.
   * @param {Record<string, any>} payload
   */
  function renderPauseOverlay(payload) {
    if (state.activeMode === 'pause' && state.startedUrl === window.location.href) {
      return;
    }
    clearTimers();
    state.activeMode = 'pause';
    state.pausePayload = payload;
    state.startedUrl = window.location.href;
    state.totalSeconds = Number.isInteger(payload.pauseSeconds) && payload.pauseSeconds > 0
      ? payload.pauseSeconds
      : 60;
    state.remainingSeconds = state.totalSeconds;
    state.elapsedVisibleSeconds = 0;
    state.noticeText = '';

    const shadow = ensureShadowHost();
    state.overlayRoot.setAttribute('data-vitalguard-active', 'pause');
    const prevScope = shadow.querySelector('.vg-scope');
    if (prevScope) prevScope.remove();

    const scope = el('div', {
      class: 'vg-scope',
      'data-theme': payload.theme ?? 'system'
    });
    const card = el('div', {
      class: 'vg-card',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'vg-pause-title'
    });

    // Header
    const top = el('div', { class: 'vg-topbar' });
    const brand = el('div', { class: 'vg-brand' });
    brand.appendChild(buildShieldSvg());
    brand.appendChild(el('span', {}, 'VitalGuard'));
    top.appendChild(brand);

    const badgeClass = payload.severity === 'strict' ? 'vg-badge vg-strict' : 'vg-badge';
    top.appendChild(el('span', { class: badgeClass }, payload.badgeLabel || '60s Pause'));
    card.appendChild(top);

    // Coach headline + reason
    card.appendChild(el('h1', { class: 'vg-title', id: 'vg-pause-title' }, payload.title || 'Pause for 60 seconds'));
    card.appendChild(el('p', { class: 'vg-reason' }, payload.reason || 'Step back for one slow minute before continuing.'));
    if (payload.why) {
      card.appendChild(el('p', { class: 'vg-why' }, `Why: ${payload.why}`));
    }

    // Visibility-aware timer box
    const timerBox = el('div', { class: 'vg-timer-box' });
    const numEl = el('div', {
      class: 'vg-timer-num',
      'data-vg-countdown': '1',
      'aria-live': 'off'
    }, `${state.remainingSeconds}s`);
    const meta = el('div', { class: 'vg-timer-meta' });
    const statusEl = el('p', {
      class: 'vg-timer-status',
      'data-vg-timer-status': '1',
      'aria-live': 'polite'
    }, isPageVisible()
      ? 'Take slow breaths — bypass unlocks when timer hits 0s.'
      : 'Timer paused — return to this tab to finish the reflection.');
    const track = el('div', { class: 'vg-progress-track' });
    const fill = el('div', { class: 'vg-progress-fill', 'data-vg-progress': '1' });
    fill.style.width = '0%';
    track.appendChild(fill);
    meta.appendChild(statusEl);
    meta.appendChild(track);
    timerBox.appendChild(numEl);
    timerBox.appendChild(meta);
    card.appendChild(timerBox);

    // 3 concrete ₹0 Indian swaps or quick reset tips
    if (Array.isArray(payload.swaps) && payload.swaps.length > 0) {
      card.appendChild(el('p', { class: 'vg-section-label' }, '₹0 / Low-Cost Indian Swaps First'));
      const swapList = el('ul', { class: 'vg-swap-list' });
      for (const swap of payload.swaps.slice(0, 3)) {
        const li = el('li', { class: 'vg-swap-item' });
        const costNote = swap.estimatedHomeCostInr > 0 ? ` (~₹${swap.estimatedHomeCostInr})` : ' (₹0)';
        li.appendChild(el('p', { class: 'vg-swap-title' }, `${swap.title}${costNote}`));
        li.appendChild(el('p', { class: 'vg-swap-detail' }, `Home: ${swap.quickHomeSwap}`));
        swapList.appendChild(li);
      }
      card.appendChild(swapList);
    } else if (Array.isArray(payload.resetTips) && payload.resetTips.length > 0) {
      card.appendChild(el('p', { class: 'vg-section-label' }, '60-Second Reset Options'));
      const tipList = el('ul', { class: 'vg-swap-list' });
      for (const tip of payload.resetTips.slice(0, 3)) {
        const li = el('li', { class: 'vg-swap-item' });
        li.appendChild(el('p', { class: 'vg-swap-title' }, tip.title));
        li.appendChild(el('p', { class: 'vg-swap-detail' }, tip.detail));
        tipList.appendChild(li);
      }
      card.appendChild(tipList);
    }

    // Inline notice banner (Escape key warning / errors)
    const notice = el('div', {
      class: 'vg-notice',
      'data-vg-notice': '1',
      role: 'alert',
      'aria-live': 'assertive',
      hidden: 'hidden'
    });
    card.appendChild(notice);

    // Actions
    const actions = el('div', { class: 'vg-actions' });

    const closeBtn = el('button', {
      class: 'vg-btn vg-btn-primary',
      type: 'button',
      'data-vg-close-tab': '1'
    }, 'Close this tab & recover');
    closeBtn.addEventListener('click', async () => {
      closeBtn.disabled = true;
      await sendRuntimeMessage({
        type: 'CLOSE_THIS_TAB',
        url: state.startedUrl,
        pillar: payload.pillar ?? 'stress_focus',
        severity: payload.severity ?? 'firm',
        elapsedSeconds: state.elapsedVisibleSeconds
      });
      teardownOverlay();
    });
    actions.appendChild(closeBtn);

    const row = el('div', { class: 'vg-row' });
    if (payload.canUseEduAllowlist) {
      const eduBtn = el('button', {
        class: 'vg-btn vg-btn-edu',
        type: 'button',
        'data-vg-edu': '1'
      }, `Educational / Class (${payload.eduMinutes ?? 30} min)`);
      eduBtn.addEventListener('click', async () => {
        const res = await sendRuntimeMessage({
          type: 'GRANT_EDU_ALLOWLIST',
          url: state.startedUrl
        });
        if (res?.ok) {
          teardownOverlay();
        } else {
          showNotice(res?.error || 'Could not enable educational allowlist.');
        }
      });
      row.appendChild(eduBtn);
    }

    const bypassBtn = el('button', {
      class: 'vg-btn vg-btn-bypass',
      type: 'button',
      'data-vg-bypass': '1',
      disabled: 'disabled'
    }, `Unlock for ${payload.slipMinutes ?? 10} min (Log slip & get fix) · ${state.remainingSeconds}s`);
    bypassBtn.addEventListener('click', async () => {
      if (state.remainingSeconds > 0) return;
      const res = await sendRuntimeMessage({
        type: 'GRANT_SLIP_UNLOCK',
        url: state.startedUrl,
        pillar: payload.pillar ?? 'stress_focus',
        requiredSeconds: state.totalSeconds,
        waitedSeconds: state.elapsedVisibleSeconds
      });
      if (res?.ok) {
        renderRecoveryCard(res.recoveryFix || payload.recoveryFix);
      } else {
        showNotice(res?.error || 'Please finish the full pause timer first.');
      }
    });
    row.appendChild(bypassBtn);
    actions.appendChild(row);
    card.appendChild(actions);

    const foot = el('div', { class: 'vg-foot' });
    foot.appendChild(el('span', {}, payload.anchorLabel || 'IST Anchor Active'));
    foot.appendChild(el('span', {}, payload.timeLabel || ''));
    card.appendChild(foot);

    scope.appendChild(card);
    shadow.appendChild(scope);
    document.addEventListener('keydown', handleKeydownTrap, true);
    closeBtn.focus();

    void sendRuntimeMessage({
      type: 'RECORD_PAUSE_STARTED',
      url: state.startedUrl,
      pillar: payload.pillar ?? 'stress_focus',
      severity: payload.severity ?? 'firm',
      pauseSeconds: state.totalSeconds
    });

    // Visibility-aware 1-second tick
    state.pauseTimerId = window.setInterval(() => {
      if (state.activeMode !== 'pause') return;
      if (isPageVisible() && state.remainingSeconds > 0) {
        state.remainingSeconds -= 1;
        state.elapsedVisibleSeconds += 1;
      }
      updatePauseCountdownUi();
      if (state.remainingSeconds <= 0 && state.pauseTimerId !== null) {
        window.clearInterval(state.pauseTimerId);
        state.pauseTimerId = null;
      }
    }, 1000);
  }

  /**
   * Renders the calm 20-20-20 screen break dimmer overlay.
   * @param {Record<string, any>} payload
   */
  function renderDimmerOverlay(payload) {
    // Do not interrupt an active 60s distraction pause overlay.
    if (state.activeMode === 'pause') return;
    clearTimers();
    state.activeMode = 'dimmer';
    state.dimmerPayload = payload;
    state.dimmerRemaining = Number.isInteger(payload?.durationSeconds) ? payload.durationSeconds : 20;

    const shadow = ensureShadowHost();
    state.overlayRoot.setAttribute('data-vitalguard-active', 'dimmer');
    const prevScope = shadow.querySelector('.vg-scope');
    if (prevScope) prevScope.remove();

    const scope = el('div', {
      class: 'vg-scope vg-dimmer',
      'data-theme': payload?.theme ?? 'system'
    });
    const card = el('div', {
      class: 'vg-card vg-dimmer-card',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'vg-dimmer-title'
    });

    const top = el('div', { class: 'vg-topbar' });
    const brand = el('div', { class: 'vg-brand' });
    brand.appendChild(buildShieldSvg());
    brand.appendChild(el('span', {}, 'VitalGuard'));
    top.appendChild(brand);
    top.appendChild(el('span', { class: 'vg-badge vg-teal' }, 'Eye Care'));
    card.appendChild(top);

    card.appendChild(el('h1', { class: 'vg-title', id: 'vg-dimmer-title' }, payload?.title || '20-20-20 Eye Break'));
    card.appendChild(el(
      'p',
      { class: 'vg-reason' },
      payload?.prompt || 'Look 20 feet away · 10 slow blinks · Relax shoulders'
    ));

    const countEl = el('div', {
      class: 'vg-dimmer-count',
      'data-vg-dimmer-count': '1',
      'aria-live': 'polite'
    }, `${state.dimmerRemaining}s`);
    card.appendChild(countEl);

    const row = el('div', { class: 'vg-row' });
    const doneBtn = el('button', {
      class: 'vg-btn vg-btn-primary',
      type: 'button',
      'data-vg-dimmer-done': '1'
    }, 'Done');
    doneBtn.addEventListener('click', async () => {
      await sendRuntimeMessage({ type: 'DIMMER_DONE' });
      teardownOverlay();
    });

    const snoozeBtn = el('button', {
      class: 'vg-btn',
      type: 'button',
      'data-vg-dimmer-snooze': '1'
    }, `Snooze ${payload?.snoozeMinutes ?? 5}m`);
    snoozeBtn.addEventListener('click', async () => {
      await sendRuntimeMessage({ type: 'DIMMER_SNOOZE_5M' });
      teardownOverlay();
    });

    row.appendChild(doneBtn);
    row.appendChild(snoozeBtn);
    card.appendChild(row);
    scope.appendChild(card);
    shadow.appendChild(scope);
    document.addEventListener('keydown', handleKeydownTrap, true);
    doneBtn.focus();

    state.dimmerTimerId = window.setInterval(() => {
      if (state.activeMode !== 'dimmer') return;
      if (isPageVisible() && state.dimmerRemaining > 0) {
        state.dimmerRemaining -= 1;
        const cEl = state.shadowRoot?.querySelector('[data-vg-dimmer-count]');
        if (cEl) cEl.textContent = state.dimmerRemaining > 0 ? `${state.dimmerRemaining}s` : 'Ready';
      }
      if (state.dimmerRemaining <= 0 && state.dimmerTimerId !== null) {
        window.clearInterval(state.dimmerTimerId);
        state.dimmerTimerId = null;
      }
    }, 1000);
  }

  /**
   * Asks the service worker to evaluate the current URL and renders/clears pause overlay.
   */
  async function evaluateCurrentUrl() {
    if (state.isEvaluating) return;
    state.isEvaluating = true;
    try {
      const currentHref = window.location.href;
      state.lastHref = currentHref;
      const res = await sendRuntimeMessage({ type: 'EVALUATE_URL', url: currentHref });
      if (!res?.ok) return;
      if (res.shouldPause && res.payload) {
        renderPauseOverlay(res.payload);
      } else if (state.activeMode === 'pause') {
        teardownOverlay();
      }
    } finally {
      state.isEvaluating = false;
    }
  }

  /**
   * Throttled route-change detector for SPA transitions.
   */
  function checkRouteChange() {
    const now = Date.now();
    if (now - state.lastRouteCheckAt < 250) return;
    state.lastRouteCheckAt = now;
    if (window.location.href !== state.lastHref) {
      state.lastHref = window.location.href;
      void evaluateCurrentUrl();
    }
  }

  /**
   * Wires up SPA navigation detection + visibility listener + SW message listener.
   */
  function init() {
    window.addEventListener('popstate', () => {
      void evaluateCurrentUrl();
    });
    window.addEventListener('hashchange', () => {
      void evaluateCurrentUrl();
    });
    window.addEventListener('yt-navigate-finish', () => {
      void evaluateCurrentUrl();
    });
    document.addEventListener('visibilitychange', () => {
      if (state.activeMode === 'pause') {
        updatePauseCountdownUi();
      }
    });

    // Lightweight 1s URL check catches pushState/replaceState without monkey-patching host JS
    state.hrefIntervalId = window.setInterval(checkRouteChange, 1000);

    // Throttled MutationObserver on <title> / documentElement to notice fast SPA transitions
    if (document.documentElement) {
      let pending = false;
      state.routeObserver = new MutationObserver(() => {
        if (pending) return;
        pending = true;
        window.requestAnimationFrame(() => {
          pending = false;
          checkRouteChange();
        });
      });
      state.routeObserver.observe(document.documentElement, { childList: true, subtree: false });
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message.type !== 'string') return undefined;
        if (message.type === 'SHOW_PAUSE' && message.payload) {
          renderPauseOverlay(message.payload);
          sendResponse({ ok: true });
          return false;
        }
        if (message.type === 'CLEAR_PAUSE') {
          if (state.activeMode === 'pause') teardownOverlay();
          sendResponse({ ok: true });
          return false;
        }
        if (message.type === 'SHOW_DIMMER' && message.payload) {
          renderDimmerOverlay(message.payload);
          sendResponse({ ok: true });
          return false;
        }
        if (message.type === 'CLEAR_DIMMER') {
          if (state.activeMode === 'dimmer') teardownOverlay();
          sendResponse({ ok: true });
          return false;
        }
        if (message.type === 'EVALUATE_URL') {
          void evaluateCurrentUrl();
          sendResponse({ ok: true });
          return false;
        }
        return undefined;
      });
    }

    void evaluateCurrentUrl();
  }

  init();
})();
