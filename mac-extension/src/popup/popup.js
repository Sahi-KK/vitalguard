/* global chrome */
/**
 * VitalGuard MV3 Extension Popup Controller
 * - Keeps any unlocked vault CryptoKey strictly inside this page's RAM (never persisted).
 * - Uses chrome.storage.local only for encrypted envelopes & non-secret settings.
 * - Zero innerHTML, zero inline handlers, zero external fetches unless user clicks Sync.
 */

import { DEFAULT_TIMEZONE } from '../vendor/lib/index.mjs';
import { STORAGE_KEYS } from '../core/storageKeys.js';
import {
  reencryptEventsIntoVault,
  syncCountersIntoVaultState,
  syncVaultWithSparkRest,
  unlockExtensionVault
} from '../core/localQueueCrypto.js';

const ramState = {
  status: null,
  vaultKey: null,
  passphraseInRam: '',
  breathProtocolIdx: 0,
  breathTimerId: null,
  breathRemaining: 60,
  breathElapsed: 0
};

/**
 * @param {string} id
 */
function $(id) {
  return document.getElementById(id);
}

/**
 * @param {string} text
 * @param {'neutral' | 'ok' | 'error'} [kind='neutral']
 */
function setStatusMsg(text, kind = 'neutral') {
  const el = $('popup-status-msg');
  el.textContent = text;
  el.className = kind === 'ok'
    ? 'vg-status-msg is-ok'
    : kind === 'error'
      ? 'vg-status-msg is-error'
      : 'vg-status-msg';
}

/**
 * @param {'light' | 'dark' | 'system'} theme
 */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'system');
  const btn = $('theme-toggle-btn');
  if (theme === 'dark') btn.textContent = 'Day';
  else btn.textContent = 'Dim';
}

/**
 * @param {Record<string, any>} message
 */
async function sendSw(message) {
  return chrome.runtime.sendMessage(message);
}

/**
 * Renders the status snapshot returned by the service worker.
 * @param {Record<string, any>} status
 */
function renderStatus(status) {
  ramState.status = status;
  applyTheme(status.theme);

  $('ist-clock').textContent = status.timeLabel || 'IST';
  $('glow-day-label').textContent = `Day ${status.glowUpDay} / 90`;
  $('anchor-phase-label').textContent = status.phase?.label || 'Daily Rhythm';
  $('anchor-windows-meta').textContent =
    `Eat ${status.anchors?.eatWindowLabel} · Curfew ${status.anchors?.windDownLabel}`;

  const badge = $('anchor-phase-badge');
  if (status.phase?.isCurfew) {
    badge.textContent = 'Curfew';
    badge.className = 'vg-badge vg-badge-clay';
  } else if (status.phase?.isLateNightEatingLock) {
    badge.textContent = 'Kitchen Closed';
    badge.className = 'vg-badge vg-badge-amber';
  } else {
    badge.textContent = 'Window Open';
    badge.className = 'vg-badge';
  }

  $('cnt-water').textContent = `${status.counters?.waterMl ?? 0} ml`;
  $('cnt-resisted').textContent = String(status.counters?.resistedUrges ?? 0);
  $('cnt-eye').textContent = String(status.counters?.eyeBreaks ?? 0);
  $('cnt-slips').textContent = String(status.counters?.slips ?? 0);

  // Quiet mode segmented buttons
  const activeQuiet = status.quietMode?.active ? status.quietMode.durationMin : 0;
  $('quiet-status').textContent = status.quietMode?.active
    ? `${status.quietMode.remainingMin}m left`
    : 'Off';
  document.querySelectorAll('[data-quiet-min]').forEach((btn) => {
    const mins = Number(btn.getAttribute('data-quiet-min'));
    const isActive = status.quietMode?.active ? mins === activeQuiet : mins === 0;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });

  // Vault & Privacy
  $('pause-details-toggle').checked = Boolean(status.pauseDetailsWhenLocked);
  const qCount = status.queueCount ?? 0;
  $('queue-status-line').textContent = status.pauseDetailsWhenLocked
    ? `${qCount} redacted event${qCount === 1 ? '' : 's'} queued (details paused while locked).`
    : `${qCount} event${qCount === 1 ? '' : 's'} queued (device-local AES-256-GCM wrapped).`;

  const unlockedHere = Boolean(ramState.vaultKey);
  const vBadge = $('vault-state-badge');
  if (!status.hasVault) {
    vBadge.textContent = 'No Vault';
    vBadge.className = 'vg-badge vg-badge-teal';
    $('vault-unlock-box').hidden = true;
    $('vault-unlocked-box').hidden = true;
  } else if (unlockedHere) {
    vBadge.textContent = 'Unlocked (RAM)';
    vBadge.className = 'vg-badge';
    $('vault-unlock-box').hidden = true;
    $('vault-unlocked-box').hidden = false;
    $('popup-sync-btn').hidden = !status.syncConfigured;
  } else {
    vBadge.textContent = 'Locked';
    vBadge.className = 'vg-badge vg-badge-amber';
    $('vault-unlock-box').hidden = false;
    $('vault-unlocked-box').hidden = true;
  }
}

async function refreshStatus() {
  try {
    const res = await sendSw({ type: 'GET_STATUS' });
    if (res?.ok && res.status) {
      renderStatus(res.status);
    } else {
      setStatusMsg(res?.error || 'Could not load extension status.', 'error');
    }
  } catch {
    setStatusMsg('Service worker unavailable.', 'error');
  }
}

/**
 * Computes the active breathing phase cue for a given elapsed second.
 */
function getActiveProtocol() {
  const protocols = ramState.status?.breathingProtocols ?? [];
  if (protocols.length === 0) {
    return {
      id: 'box_4444',
      name: 'Box Breathing (4-4-4-4)',
      phases: [
        { label: 'Inhale slowly', seconds: 4 },
        { label: 'Hold softly', seconds: 4 },
        { label: 'Exhale fully', seconds: 4 },
        { label: 'Hold empty', seconds: 4 }
      ]
    };
  }
  return protocols[ramState.breathProtocolIdx % protocols.length];
}

function getBreathCue(protocol, elapsedSec) {
  const phases = protocol.phases ?? [];
  const cycleLen = phases.reduce((sum, p) => sum + p.seconds, 0) || 16;
  let offset = elapsedSec % cycleLen;
  for (const phase of phases) {
    if (offset < phase.seconds) return phase.label;
    offset -= phase.seconds;
  }
  return 'Breathe steadily';
}

function stopBreathingTimer() {
  if (ramState.breathTimerId !== null) {
    window.clearInterval(ramState.breathTimerId);
    ramState.breathTimerId = null;
  }
}

function startBreathing() {
  stopBreathingTimer();
  const protocol = getActiveProtocol();
  ramState.breathRemaining = 60;
  ramState.breathElapsed = 0;
  $('breath-protocol-name').textContent = protocol.name;
  $('breath-cue').textContent = getBreathCue(protocol, 0);
  $('breath-timer').textContent = '60s';

  ramState.breathTimerId = window.setInterval(async () => {
    ramState.breathElapsed += 1;
    ramState.breathRemaining = Math.max(0, 60 - ramState.breathElapsed);
    $('breath-timer').textContent = `${ramState.breathRemaining}s`;
    $('breath-cue').textContent = ramState.breathRemaining > 0
      ? getBreathCue(protocol, ramState.breathElapsed)
      : 'Reset complete. Return intentionally.';

    if (ramState.breathRemaining <= 0) {
      stopBreathingTimer();
      await sendSw({ type: 'LOG_BREATHING_DONE', protocolId: protocol.id });
      setStatusMsg('60s reset logged.', 'ok');
      await refreshStatus();
    }
  }, 1000);
}

/**
 * Unlocks vault in popup RAM and drains wrapped background queue into passphrase E2EE log docs.
 */
async function handleUnlockVault() {
  const passInput = $('popup-passphrase');
  const passphrase = passInput.value;
  if (!passphrase) {
    setStatusMsg('Enter your passphrase to unlock.', 'error');
    return;
  }
  setStatusMsg('Deriving AES-256-GCM key locally…');
  $('popup-unlock-btn').disabled = true;

  try {
    const stored = await chrome.storage.local.get([STORAGE_KEYS.VAULT]);
    const vault = stored[STORAGE_KEYS.VAULT];
    const unlocked = await unlockExtensionVault(passphrase, vault);
    if (!unlocked.ok) {
      setStatusMsg(unlocked.error || 'Wrong passphrase', 'error');
      return;
    }

    ramState.vaultKey = unlocked.key;
    ramState.passphraseInRam = passphrase;
    passInput.value = '';
    await sendSw({ type: 'SET_SESSION_UNLOCK_STATUS', unlocked: true });

    // Drain & re-encrypt queued events into canonical IST log_YYYY_MM_DD vault doc
    const tz = ramState.status?.timezone ?? DEFAULT_TIMEZONE;
    const queueRes = await sendSw({ type: 'READ_UNWRAPPED_QUEUE' });
    let workingVault = vault;
    let drainedCount = 0;

    if (queueRes?.ok && Array.isArray(queueRes.events) && queueRes.events.length > 0) {
      const merged = await reencryptEventsIntoVault({
        vault: workingVault,
        key: ramState.vaultKey,
        events: queueRes.events,
        timezone: tz
      });
      workingVault = merged.vault;
      drainedCount = merged.mergedEventCount;
      await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: workingVault });
      await sendSw({
        type: 'CLEAR_WRAPPED_QUEUE',
        eventIds: queueRes.events.map((e) => e.eventId)
      });
    }

    workingVault = await syncCountersIntoVaultState({
      vault: workingVault,
      key: ramState.vaultKey,
      counters: ramState.status?.counters,
      timezone: tz
    });
    await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: workingVault });

    setStatusMsg(
      drainedCount > 0
        ? `Unlocked & re-encrypted ${drainedCount} event${drainedCount === 1 ? '' : 's'} into E2EE vault.`
        : 'Vault unlocked in RAM.',
      'ok'
    );
    await refreshStatus();
  } catch (err) {
    setStatusMsg(err instanceof Error ? err.message : 'Unlock failed.', 'error');
  } finally {
    $('popup-unlock-btn').disabled = false;
  }
}

async function handleLockVault() {
  ramState.vaultKey = null;
  ramState.passphraseInRam = '';
  await sendSw({ type: 'SET_SESSION_UNLOCK_STATUS', unlocked: false });
  setStatusMsg('Vault locked. Key cleared from RAM.', 'ok');
  await refreshStatus();
}

async function handleCloudSync() {
  if (!ramState.vaultKey || !ramState.passphraseInRam) {
    setStatusMsg('Unlock vault first to sync.', 'error');
    return;
  }
  setStatusMsg('Syncing encrypted envelopes…');
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.VAULT,
    STORAGE_KEYS.AUTH_SESSION
  ]);
  const settings = stored[STORAGE_KEYS.SETTINGS];
  const vault = stored[STORAGE_KEYS.VAULT];
  const authSession = stored[STORAGE_KEYS.AUTH_SESSION];

  const res = await syncVaultWithSparkRest({
    syncConfig: settings?.syncConfig,
    authSession,
    vault,
    passphrase: ramState.passphraseInRam,
    deviceId: settings?.deviceId || 'macext_default',
    activeAnchor: ramState.status?.phase?.phase || 'daytime_focus',
    anchorLabel: ramState.status?.phase?.label || 'Extension Active'
  });

  if (!res.ok) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SYNC_META]: {
        lastSyncedAtMs: 0,
        lastSyncStatus: res.offline ? 'offline' : 'error',
        lastSyncError: res.error || 'Sync failed'
      }
    });
    setStatusMsg(res.error || 'Sync unavailable.', 'error');
    return;
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.VAULT]: res.vault,
    [STORAGE_KEYS.AUTH_SESSION]: res.authSession,
    [STORAGE_KEYS.SYNC_META]: {
      lastSyncedAtMs: res.syncedAtMs,
      lastSyncStatus: 'synced',
      lastSyncError: ''
    }
  });
  setStatusMsg(`Synced ${res.uploadedDocKeys.length} doc(s) via Spark REST.`, 'ok');
  await refreshStatus();
}

function wireEvents() {
  $('theme-toggle-btn').addEventListener('click', async () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    await sendSw({ type: 'UPDATE_SETTINGS', patch: { theme: next } });
    applyTheme(next);
  });

  const openOptions = () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    }
  };
  $('open-options-btn').addEventListener('click', openOptions);
  $('open-options-top-btn').addEventListener('click', openOptions);

  $('add-water-btn').addEventListener('click', async () => {
    const res = await sendSw({ type: 'LOG_WATER_250' });
    if (res?.ok) {
      setStatusMsg('Logged +250 ml water.', 'ok');
      await refreshStatus();
    }
  });

  $('test-dimmer-btn').addEventListener('click', async () => {
    const res = await sendSw({ type: 'TEST_EYE_DIMMER' });
    setStatusMsg(res?.hint || '20-20-20 check triggered.', res?.shown ? 'ok' : 'neutral');
  });

  document.querySelectorAll('[data-quiet-min]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const minutes = Number(btn.getAttribute('data-quiet-min')) || 0;
      await sendSw({ type: 'SET_QUIET_MODE', minutes });
      setStatusMsg(minutes > 0 ? `Quiet mode active for ${minutes} min.` : 'Quiet mode turned off.', 'ok');
      await refreshStatus();
    });
  });

  $('toggle-reset-btn').addEventListener('click', () => {
    const panel = $('breathing-panel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      const protocol = getActiveProtocol();
      $('breath-protocol-name').textContent = protocol.name;
      $('breath-cue').textContent = 'Press Begin when ready.';
      $('breath-timer').textContent = '60s';
    } else {
      stopBreathingTimer();
    }
  });

  $('breath-start-btn').addEventListener('click', startBreathing);
  $('breath-stop-btn').addEventListener('click', () => {
    stopBreathingTimer();
    $('breath-cue').textContent = 'Paused.';
  });
  $('breath-switch-btn').addEventListener('click', () => {
    stopBreathingTimer();
    ramState.breathProtocolIdx += 1;
    const protocol = getActiveProtocol();
    $('breath-protocol-name').textContent = protocol.name;
    $('breath-cue').textContent = 'Press Begin when ready.';
    $('breath-timer').textContent = '60s';
  });

  $('pause-details-toggle').addEventListener('change', async (ev) => {
    const checked = Boolean(ev.target.checked);
    await sendSw({ type: 'UPDATE_SETTINGS', patch: { pauseDetailsWhenLocked: checked } });
    setStatusMsg(
      checked ? 'Event details paused while vault is locked.' : 'Device-local event details enabled.',
      'ok'
    );
    await refreshStatus();
  });

  $('popup-unlock-btn').addEventListener('click', handleUnlockVault);
  $('popup-passphrase').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') void handleUnlockVault();
  });
  $('popup-lock-btn').addEventListener('click', handleLockVault);
  $('popup-sync-btn').addEventListener('click', handleCloudSync);

  window.addEventListener('pagehide', () => {
    stopBreathingTimer();
    ramState.vaultKey = null;
    ramState.passphraseInRam = '';
  });
}

wireEvents();
void refreshStatus();
