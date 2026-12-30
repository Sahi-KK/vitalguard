/* global chrome */
/**
 * VitalGuard MV3 Options Controller
 * Strictly follows MV3 rules:
 * - chrome.permissions.request() called SYNCHRONOUSLY inside click handlers (zero await before it!)
 * - Passphrase & derived CryptoKey kept strictly in this tab's RAM only (never persisted)
 * - Zero innerHTML, zero eval, zero remote CDN fonts
 */

import {
  DEFAULT_TIMEZONE,
  createDefaultRulesPayload,
  formatIstTime12h,
  isSyncConfigured
} from '../vendor/lib/index.mjs';
import {
  OPTIONAL_ALL_SITES_ORIGINS,
  OPTIONAL_FIREBASE_ORIGINS,
  STORAGE_KEYS
} from '../core/storageKeys.js';
import { createCustomDomainRule } from '../core/extensionEngine.js';
import {
  createExtensionVault,
  decryptVaultDailyLogs,
  exportVaultBackup,
  reencryptEventsIntoVault,
  saveRulesIntoVault,
  syncVaultWithSparkRest,
  unlockExtensionVault
} from '../core/localQueueCrypto.js';

const ramState = {
  vaultKey: null,
  passphraseInRam: '',
  currentRules: null,
  currentSettings: null,
  currentVault: null
};

/**
 * @param {string} id
 */
function $(id) {
  return document.getElementById(id);
}

/**
 * @param {string} id
 * @param {string} text
 * @param {'neutral' | 'ok' | 'error'} [kind='neutral']
 */
function setMsg(id, text, kind = 'neutral') {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = kind === 'ok'
    ? 'vg-status-msg is-ok'
    : kind === 'error'
      ? 'vg-status-msg is-error'
      : 'vg-status-msg';
}

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {'light' | 'dark' | 'system'} theme
 */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'system');
  document.querySelectorAll('[data-theme-pref]').forEach((btn) => {
    const isAct = btn.getAttribute('data-theme-pref') === (theme || 'system');
    btn.classList.toggle('is-active', isAct);
    btn.setAttribute('aria-pressed', String(isAct));
  });
}

async function sendSw(message) {
  return chrome.runtime.sendMessage(message);
}

function renderCustomRules(rules) {
  const list = $('custom-rule-list');
  list.replaceChildren();
  const visible = (rules?.customRules ?? []).filter((r) => r && !r.deleted);
  if (visible.length === 0) {
    list.appendChild(makeEl('li', 'vg-empty-note', 'No custom domain rules added yet.'));
    return;
  }

  for (const rule of visible) {
    const li = makeEl('li', 'vg-rule-row');
    const info = makeEl('div');
    info.appendChild(makeEl('strong', '', rule.title));
    info.appendChild(makeEl(
      'p',
      'vg-rule-meta',
      `${(rule.matchTargets ?? []).join(', ')} · ${rule.pauseSeconds}s pause · ${rule.pillar}`
    ));
    li.appendChild(info);

    const actions = makeEl('div', 'vg-inline-gap');
    const toggleBtn = makeEl('button', 'vg-btn', rule.enabled ? 'Pause Rule' : 'Enable Rule');
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', async () => {
      await updateRules((draft) => {
        const idx = (draft.customRules ?? []).findIndex((r) => r.id === rule.id);
        if (idx >= 0) {
          draft.customRules[idx] = {
            ...draft.customRules[idx],
            enabled: !draft.customRules[idx].enabled,
            updatedAtMs: Date.now()
          };
        }
      });
      setMsg('rules-status', rule.enabled ? 'Rule paused.' : 'Rule enabled.', 'ok');
    });

    const delBtn = makeEl('button', 'vg-btn vg-btn-danger', 'Delete');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      await updateRules((draft) => {
        const idx = (draft.customRules ?? []).findIndex((r) => r.id === rule.id);
        if (idx >= 0) {
          draft.customRules[idx] = {
            ...draft.customRules[idx],
            deleted: true,
            enabled: false,
            updatedAtMs: Date.now()
          };
        }
      });
      setMsg('rules-status', 'Rule removed (tombstone preserved for cross-device merge).', 'ok');
    });

    actions.appendChild(toggleBtn);
    actions.appendChild(delBtn);
    li.appendChild(actions);
    list.appendChild(li);
  }
}

async function updateRules(mutator) {
  const draft = JSON.parse(JSON.stringify(ramState.currentRules ?? createDefaultRulesPayload()));
  mutator(draft);
  draft.updatedAtMs = Date.now();
  const swRes = await sendSw({ type: 'UPDATE_RULES', rules: draft });
  if (!swRes?.ok) {
    throw new Error(swRes?.error || 'Could not save rules to extension storage.');
  }
  ramState.currentRules = draft;
  if (ramState.vaultKey && ramState.currentVault) {
    ramState.currentVault = await saveRulesIntoVault({
      vault: ramState.currentVault,
      key: ramState.vaultKey,
      rulesPayload: draft
    });
    await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: ramState.currentVault });
  }
  renderCustomRules(draft);
}

async function renderPermissionBadges() {
  if (!chrome.permissions?.contains) return;
  const hasAllSites = await chrome.permissions.contains({
    permissions: ['scripting'],
    origins: [...OPTIONAL_ALL_SITES_ORIGINS]
  });
  const badge = $('dimmer-perm-badge');
  if (hasAllSites) {
    badge.textContent = 'Granted';
    badge.className = 'vg-badge';
    $('grant-all-sites-btn').hidden = true;
    $('revoke-all-sites-btn').hidden = false;
  } else {
    badge.textContent = 'Not Granted';
    badge.className = 'vg-badge vg-badge-teal';
    $('grant-all-sites-btn').hidden = false;
    $('revoke-all-sites-btn').hidden = true;
  }

  const hasFirebase = await chrome.permissions.contains({
    origins: [...OPTIONAL_FIREBASE_ORIGINS]
  });
  const syncBadge = $('sync-perm-badge');
  const configured = isSyncConfigured(ramState.currentSettings?.syncConfig);
  if (hasFirebase && configured) {
    syncBadge.textContent = 'Spark Ready';
    syncBadge.className = 'vg-badge';
  } else if (configured) {
    syncBadge.textContent = 'Permission Pending';
    syncBadge.className = 'vg-badge vg-badge-amber';
  } else {
    syncBadge.textContent = 'Offline Mode';
    syncBadge.className = 'vg-badge vg-badge-teal';
  }
}

async function renderLogViewer() {
  const container = $('log-viewer-container');
  container.replaceChildren();
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.ENC_EVENT_QUEUE,
    STORAGE_KEYS.VAULT
  ]);
  const queue = Array.isArray(stored[STORAGE_KEYS.ENC_EVENT_QUEUE])
    ? stored[STORAGE_KEYS.ENC_EVENT_QUEUE]
    : [];
  const vault = stored[STORAGE_KEYS.VAULT];
  ramState.currentVault = vault ?? null;

  if (!ramState.vaultKey || !vault) {
    // Strictly opaque ciphertext preview while locked!
    const vaultDocKeys = Object.keys(vault?.docs ?? {});
    container.appendChild(makeEl(
      'p',
      'vg-empty-note',
      `Locked — unlock with your passphrase to decrypt events in RAM. Queued device-local envelopes: ${queue.length}. Vault encrypted docs: ${vaultDocKeys.length}.`
    ));
    for (const env of queue.slice(-5).reverse()) {
      const row = makeEl('div', 'vg-log-entry');
      row.appendChild(makeEl('div', 'vg-log-top', 'Encrypted queued event (device-local AES-256-GCM)'));
      row.appendChild(makeEl(
        'p',
        'vg-log-mono',
        `iv=${String(env.ivB64).slice(0, 12)}… · ctLen=${String(env.ciphertextB64).length} chars`
      ));
      container.appendChild(row);
    }
    for (const docKey of vaultDocKeys.filter((k) => k.startsWith('log_')).slice(0, 5)) {
      const env = vault.docs[docKey]?.envelope;
      const row = makeEl('div', 'vg-log-entry');
      row.appendChild(makeEl('div', 'vg-log-top', `${docKey} (passphrase E2EE · rev ${env?.revision ?? 1})`));
      row.appendChild(makeEl(
        'p',
        'vg-log-mono',
        `kdf=${env?.kdf} iter=${env?.iter} · ctLen=${String(env?.ciphertextB64 ?? '').length} chars`
      ));
      container.appendChild(row);
    }
    return;
  }

  // Unlocked in RAM: decrypt and show clean human-readable log entries
  const tz = ramState.currentRules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const logs = await decryptVaultDailyLogs({ vault, key: ramState.vaultKey });
  const events = [];
  for (const log of logs) {
    for (const ev of log.payload?.events ?? []) {
      events.push(ev);
    }
  }
  events.sort((a, b) => (b.tsMs ?? 0) - (a.tsMs ?? 0));

  if (events.length === 0) {
    container.appendChild(makeEl(
      'p',
      'vg-empty-note',
      `Vault unlocked in RAM. No events logged yet. (${queue.length} queued event(s) pending drain.)`
    ));
    return;
  }

  for (const ev of events.slice(0, 100)) {
    const row = makeEl('div', 'vg-log-entry');
    const top = makeEl('div', 'vg-log-top');
    top.appendChild(makeEl('span', '', `${ev.pillar} · ${ev.type}`));
    top.appendChild(makeEl('span', 'tabular-nums', formatIstTime12h(ev.tsMs, tz)));
    row.appendChild(top);
    const detailText = [
      ev.trigger ? `Trigger: ${ev.trigger}` : '',
      ev.note ? ev.note : '',
      ev.recoveryFixId ? `Fix: ${ev.recoveryFixId}` : ''
    ].filter(Boolean).join(' — ');
    row.appendChild(makeEl('p', 'vg-rule-meta', detailText));
    container.appendChild(row);
  }
}

function renderVaultPanels() {
  const hasVault = Boolean(ramState.currentVault?.profile);
  const unlocked = Boolean(ramState.vaultKey);
  const badge = $('opt-vault-badge');

  if (!hasVault) {
    badge.textContent = 'Not Created';
    badge.className = 'vg-badge vg-badge-teal';
    $('opt-vault-create-panel').hidden = false;
    $('opt-vault-unlock-panel').hidden = true;
    $('opt-vault-unlocked-actions').hidden = true;
    $('export-backup-btn').disabled = true;
  } else if (unlocked) {
    badge.textContent = 'Unlocked (RAM)';
    badge.className = 'vg-badge';
    $('opt-vault-create-panel').hidden = true;
    $('opt-vault-unlock-panel').hidden = true;
    $('opt-vault-unlocked-actions').hidden = false;
    $('export-backup-btn').disabled = false;
  } else {
    badge.textContent = 'Locked';
    badge.className = 'vg-badge vg-badge-amber';
    $('opt-vault-create-panel').hidden = true;
    $('opt-vault-unlock-panel').hidden = false;
    $('opt-vault-unlocked-actions').hidden = true;
    $('export-backup-btn').disabled = false;
  }
}

async function drainQueueIntoVault() {
  if (!ramState.vaultKey || !ramState.currentVault) return 0;
  const tz = ramState.currentRules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const queueRes = await sendSw({ type: 'READ_UNWRAPPED_QUEUE' });
  if (!queueRes?.ok || !Array.isArray(queueRes.events) || queueRes.events.length === 0) {
    return 0;
  }
  const merged = await reencryptEventsIntoVault({
    vault: ramState.currentVault,
    key: ramState.vaultKey,
    events: queueRes.events,
    timezone: tz
  });
  ramState.currentVault = merged.vault;
  await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: ramState.currentVault });
  await sendSw({
    type: 'CLEAR_WRAPPED_QUEUE',
    eventIds: queueRes.events.map((e) => e.eventId)
  });
  return merged.mergedEventCount;
}

async function loadAll() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.RULES,
    STORAGE_KEYS.VAULT
  ]);
  const settings = stored[STORAGE_KEYS.SETTINGS] ?? {};
  const rules = stored[STORAGE_KEYS.RULES] ?? createDefaultRulesPayload();
  ramState.currentSettings = settings;
  ramState.currentRules = rules;
  ramState.currentVault = stored[STORAGE_KEYS.VAULT] ?? null;

  applyTheme(settings.theme ?? 'system');

  $('anchor-wake').value = rules.anchors?.wake ?? '08:00';
  $('anchor-eat-start').value = rules.anchors?.eatStart ?? '09:00';
  $('anchor-eat-end').value = rules.anchors?.eatEnd ?? '21:00';
  $('anchor-wind-down').value = rules.anchors?.windDown ?? '23:15';
  $('anchor-sleep').value = rules.anchors?.sleep ?? '00:00';
  $('water-target').value = String(rules.waterTargetMl ?? 2500);
  $('steps-target').value = String(rules.stepsTarget ?? 8000);

  $('opt-quick-commerce').checked = Boolean(rules.enableQuickCommerce);
  $('opt-ig-dm').checked = rules.allowInstagramDirect !== false;
  $('edu-allowlist-input').value = (rules.educationalAllowlist ?? []).join('\n');
  $('opt-pause-details').checked = Boolean(settings.pauseDetailsWhenLocked);

  $('fb-api-key').value = settings.syncConfig?.apiKey ?? '';
  $('fb-project-id').value = settings.syncConfig?.projectId ?? '';

  renderCustomRules(rules);
  renderVaultPanels();
  await renderPermissionBadges();
  await renderLogViewer();
  document.body.setAttribute('data-vg-loaded', '1');
}

/**
 * Runs optional Spark REST sync AFTER synchronous permission grant has completed.
 * @param {'signin' | 'signup'} mode
 */
async function performSparkSync(mode) {
  const apiKey = $('fb-api-key').value.trim();
  const projectId = $('fb-project-id').value.trim();
  const email = $('fb-email').value.trim();
  const password = $('fb-password').value;

  if (!apiKey || !projectId) {
    setMsg('sync-status', 'Enter Firebase API Key and Project ID first.', 'error');
    return;
  }
  if (!ramState.currentVault || !ramState.passphraseInRam) {
    setMsg('sync-status', 'Create and unlock your E2EE vault above before syncing.', 'error');
    return;
  }

  setMsg('sync-status', 'Connecting to Spark REST v1 (zero SDK)…');
  await sendSw({ type: 'UPDATE_SETTINGS', patch: { syncConfig: { apiKey, projectId } } });
  const stored = await chrome.storage.local.get([STORAGE_KEYS.AUTH_SESSION, STORAGE_KEYS.SETTINGS]);
  const settings = stored[STORAGE_KEYS.SETTINGS] ?? {};
  const authSession = stored[STORAGE_KEYS.AUTH_SESSION] ?? null;

  const res = await syncVaultWithSparkRest({
    syncConfig: { apiKey, projectId },
    authSession,
    credentials: email && password ? { email, password, mode } : null,
    vault: ramState.currentVault,
    passphrase: ramState.passphraseInRam,
    deviceId: settings.deviceId || 'macext_options'
  });

  $('fb-password').value = '';
  if (!res.ok) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SYNC_META]: {
        lastSyncedAtMs: 0,
        lastSyncStatus: res.offline ? 'offline' : 'error',
        lastSyncError: res.error || 'Sync failed'
      }
    });
    setMsg('sync-status', res.error || 'Unable to sync.', 'error');
    return;
  }

  ramState.currentVault = res.vault;
  ramState.vaultKey = res.key;
  await chrome.storage.local.set({
    [STORAGE_KEYS.VAULT]: res.vault,
    [STORAGE_KEYS.AUTH_SESSION]: res.authSession,
    [STORAGE_KEYS.SYNC_META]: {
      lastSyncedAtMs: res.syncedAtMs,
      lastSyncStatus: 'synced',
      lastSyncError: ''
    }
  });
  setMsg('sync-status', `Synced ${res.uploadedDocKeys.length} encrypted doc(s) via Spark REST.`, 'ok');
  await renderPermissionBadges();
  await renderLogViewer();
}

function wireEvents() {
  document.querySelectorAll('[data-theme-pref]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pref = btn.getAttribute('data-theme-pref') || 'system';
      await sendSw({ type: 'UPDATE_SETTINGS', patch: { theme: pref } });
      applyTheme(pref);
    });
  });

  $('anchors-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await updateRules((draft) => {
        draft.anchors = {
          ...(draft.anchors ?? {}),
          wake: $('anchor-wake').value || '08:00',
          eatStart: $('anchor-eat-start').value || '09:00',
          eatEnd: $('anchor-eat-end').value || '21:00',
          windDown: $('anchor-wind-down').value || '23:15',
          sleep: $('anchor-sleep').value || '00:00',
          timezone: DEFAULT_TIMEZONE
        };
        draft.waterTargetMl = Number($('water-target').value) || 2500;
        draft.stepsTarget = Number($('steps-target').value) || 8000;
      });
      setMsg('anchors-status', 'Anchor schedule saved.', 'ok');
    } catch (err) {
      setMsg('anchors-status', err instanceof Error ? err.message : 'Failed to save anchors.', 'error');
    }
  });

  $('save-site-prefs-btn').addEventListener('click', async () => {
    try {
      const allowLines = $('edu-allowlist-input').value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await updateRules((draft) => {
        draft.enableQuickCommerce = $('opt-quick-commerce').checked;
        draft.allowInstagramDirect = $('opt-ig-dm').checked;
        draft.educationalAllowlist = allowLines;
      });
      setMsg('rules-status', 'Site preferences saved.', 'ok');
    } catch (err) {
      setMsg('rules-status', err instanceof Error ? err.message : 'Save failed.', 'error');
    }
  });

  $('custom-rule-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const rule = createCustomDomainRule({
        title: $('rule-title').value,
        domain: $('rule-domain').value,
        pillar: $('rule-pillar').value,
        pauseSeconds: Number($('rule-pause-sec').value) || 60,
        promptMessage: $('rule-prompt').value.trim() || undefined
      });
      await updateRules((draft) => {
        draft.customRules = [...(draft.customRules ?? []), rule];
      });
      $('custom-rule-form').reset();
      $('rule-pause-sec').value = '60';
      setMsg('rules-status', `Added custom rule for ${rule.matchTargets[0]}.`, 'ok');
    } catch (err) {
      setMsg('rules-status', err instanceof Error ? err.message : 'Invalid rule.', 'error');
    }
  });

  // MV3 Rule #20: Call chrome.permissions.request() SYNCHRONOUSLY before any await!
  $('grant-all-sites-btn').addEventListener('click', () => {
    const reqPromise = chrome.permissions.request({
      permissions: ['scripting'],
      origins: [...OPTIONAL_ALL_SITES_ORIGINS]
    });
    void (async () => {
      try {
        const granted = await reqPromise;
        await sendSw({ type: 'UPDATE_SETTINGS', patch: { allSitesDimmerEnabled: Boolean(granted) } });
        setMsg(
          'dimmer-perm-status',
          granted
            ? 'All-sites 20-20-20 dimmer enabled.'
            : 'Permission declined — dimmer stays scoped to the 4 default sites.',
          granted ? 'ok' : 'neutral'
        );
        await renderPermissionBadges();
      } catch (err) {
        setMsg('dimmer-perm-status', err instanceof Error ? err.message : 'Permission request failed.', 'error');
      }
    })();
  });

  $('revoke-all-sites-btn').addEventListener('click', async () => {
    try {
      await chrome.permissions.remove({
        permissions: ['scripting'],
        origins: [...OPTIONAL_ALL_SITES_ORIGINS]
      });
      await sendSw({ type: 'UPDATE_SETTINGS', patch: { allSitesDimmerEnabled: false } });
      setMsg('dimmer-perm-status', 'All-sites permission revoked.', 'ok');
      await renderPermissionBadges();
    } catch (err) {
      setMsg('dimmer-perm-status', err instanceof Error ? err.message : 'Could not revoke permission.', 'error');
    }
  });

  $('opt-pause-details').addEventListener('change', async (ev) => {
    const checked = Boolean(ev.target.checked);
    await sendSw({ type: 'UPDATE_SETTINGS', patch: { pauseDetailsWhenLocked: checked } });
    setMsg(
      'vault-status',
      checked ? 'Event details paused while vault is locked.' : 'Background wrapping includes event details.',
      'ok'
    );
  });

  $('create-vault-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pass = $('create-passphrase').value;
    const confirm = $('confirm-passphrase').value;
    if (pass.length < 8) {
      setMsg('vault-status', 'Passphrase must be at least 8 characters.', 'error');
      return;
    }
    if (pass !== confirm) {
      setMsg('vault-status', 'Passphrases do not match.', 'error');
      return;
    }
    setMsg('vault-status', 'Deriving PBKDF2-SHA256 (210,000 iter) key locally…');
    try {
      const stored = await chrome.storage.local.get([STORAGE_KEYS.DAILY_COUNTERS]);
      const created = await createExtensionVault({
        passphrase: pass,
        rulesPayload: ramState.currentRules,
        counters: stored[STORAGE_KEYS.DAILY_COUNTERS]
      });
      ramState.currentVault = created.vault;
      ramState.vaultKey = created.key;
      ramState.passphraseInRam = pass;
      $('create-passphrase').value = '';
      $('confirm-passphrase').value = '';
      await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: ramState.currentVault });
      await sendSw({ type: 'SET_SESSION_UNLOCK_STATUS', unlocked: true });
      const drained = await drainQueueIntoVault();
      renderVaultPanels();
      await renderLogViewer();
      setMsg(
        'vault-status',
        drained > 0
          ? `E2EE vault created & ${drained} queued event(s) encrypted.`
          : 'E2EE vault created and unlocked in RAM.',
        'ok'
      );
    } catch (err) {
      setMsg('vault-status', err instanceof Error ? err.message : 'Vault creation failed.', 'error');
    }
  });

  $('unlock-vault-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pass = $('unlock-passphrase').value;
    if (!pass) return;
    setMsg('vault-status', 'Verifying passphrase locally…');
    try {
      const stored = await chrome.storage.local.get([STORAGE_KEYS.VAULT]);
      const vault = stored[STORAGE_KEYS.VAULT];
      const unlocked = await unlockExtensionVault(pass, vault);
      if (!unlocked.ok) {
        setMsg('vault-status', unlocked.error || 'Wrong passphrase', 'error');
        return;
      }
      ramState.currentVault = vault;
      ramState.vaultKey = unlocked.key;
      ramState.passphraseInRam = pass;
      $('unlock-passphrase').value = '';
      await sendSw({ type: 'SET_SESSION_UNLOCK_STATUS', unlocked: true });
      const drained = await drainQueueIntoVault();
      renderVaultPanels();
      await renderLogViewer();
      setMsg(
        'vault-status',
        drained > 0
          ? `Unlocked & re-encrypted ${drained} queued event(s) into E2EE log.`
          : 'Vault unlocked in RAM.',
        'ok'
      );
    } catch (err) {
      setMsg('vault-status', err instanceof Error ? err.message : 'Unlock failed.', 'error');
    }
  });

  $('drain-queue-btn').addEventListener('click', async () => {
    const drained = await drainQueueIntoVault();
    await renderLogViewer();
    setMsg(
      'vault-status',
      drained > 0 ? `Re-encrypted ${drained} queued event(s).` : 'Queue is already empty.',
      'ok'
    );
  });

  $('lock-vault-btn').addEventListener('click', async () => {
    ramState.vaultKey = null;
    ramState.passphraseInRam = '';
    await sendSw({ type: 'SET_SESSION_UNLOCK_STATUS', unlocked: false });
    renderVaultPanels();
    await renderLogViewer();
    setMsg('vault-status', 'Vault locked. RAM key cleared.', 'ok');
  });

  $('export-backup-btn').addEventListener('click', () => {
    if (!ramState.currentVault) {
      setMsg('vault-status', 'Create a vault first before exporting.', 'error');
      return;
    }
    try {
      const backup = exportVaultBackup(ramState.currentVault);
      const blob = new Blob([backup.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backup.filename;
      a.click();
      URL.revokeObjectURL(url);
      setMsg('vault-status', `Exported encrypted backup ${backup.filename}.`, 'ok');
    } catch (err) {
      setMsg('vault-status', err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  });

  $('spark-config-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const apiKey = $('fb-api-key').value.trim();
    const projectId = $('fb-project-id').value.trim();
    const syncConfig = apiKey && projectId ? { apiKey, projectId } : null;
    await sendSw({ type: 'UPDATE_SETTINGS', patch: { syncConfig } });
    ramState.currentSettings = { ...(ramState.currentSettings ?? {}), syncConfig };
    setMsg('sync-status', syncConfig ? 'Spark config saved.' : 'Spark config cleared (offline mode).', 'ok');
    await renderPermissionBadges();
  });

  // MV3 Rule #20: Synchronous chrome.permissions.request() before any await!
  $('spark-sync-btn').addEventListener('click', () => {
    const reqPromise = chrome.permissions.request({
      origins: [...OPTIONAL_FIREBASE_ORIGINS]
    });
    void (async () => {
      const granted = await reqPromise;
      if (!granted) {
        setMsg('sync-status', 'Firebase host permission declined. Staying offline.', 'neutral');
        return;
      }
      await performSparkSync('signin');
    })();
  });

  $('spark-signup-btn').addEventListener('click', () => {
    const reqPromise = chrome.permissions.request({
      origins: [...OPTIONAL_FIREBASE_ORIGINS]
    });
    void (async () => {
      const granted = await reqPromise;
      if (!granted) {
        setMsg('sync-status', 'Firebase host permission declined. Staying offline.', 'neutral');
        return;
      }
      await performSparkSync('signup');
    })();
  });

  const wipeDialog = $('wipe-dialog');
  $('wipe-open-btn').addEventListener('click', () => {
    if (typeof wipeDialog.showModal === 'function') {
      wipeDialog.showModal();
    } else {
      wipeDialog.setAttribute('open', 'open');
    }
  });
  $('wipe-cancel-btn').addEventListener('click', () => {
    if (typeof wipeDialog.close === 'function') wipeDialog.close();
    else wipeDialog.removeAttribute('open');
  });
  $('wipe-confirm-btn').addEventListener('click', async () => {
    ramState.vaultKey = null;
    ramState.passphraseInRam = '';
    await sendSw({ type: 'WIPE_EXTENSION_DATA' });
    if (typeof wipeDialog.close === 'function') wipeDialog.close();
    else wipeDialog.removeAttribute('open');
    await loadAll();
    setMsg('vault-status', 'All local VitalGuard data wiped cleanly.', 'ok');
  });

  window.addEventListener('pagehide', () => {
    ramState.vaultKey = null;
    ramState.passphraseInRam = '';
  });
}

wireEvents();
void loadAll();
