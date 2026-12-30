/**
 * VitalGuard MV3 Service Worker (ES Module, Ephemeral & Stateless)
 * Strictly follows all Chrome MV3 rules:
 * - Zero mutable global variables (all state read/written via chrome.storage.local/session)
 * - Synchronous top-level event listener registration
 * - async/await everywhere (zero .then() chains)
 * - chrome.alarms only (zero setTimeout/setInterval)
 * - chrome.windows.getLastFocused (never .query())
 * - Real icon file via chrome.runtime.getURL('icons/icon-128.png')
 * - return true on async runtime.onMessage handlers with strict sender validation
 */

import {
  createDefaultRulesPayload,
  isSyncConfigured
} from '../vendor/lib/index.mjs';
import {
  ALARM_NAMES,
  ALARM_PERIODS_MIN,
  DEFAULT_DEVICE_PREFIX,
  DEFAULT_NUDGE_STATE,
  DEFAULT_SETTINGS,
  DEFAULT_SYNC_META,
  IDLE_THRESHOLD_SECONDS,
  MAX_WRAPPED_QUEUE_ITEMS,
  OPTIONAL_ALL_SITES_ORIGINS,
  SESSION_KEYS,
  STORAGE_KEYS
} from '../core/storageKeys.js';
import {
  buildHabitEvent,
  buildQuietModeState,
  buildStatusSnapshot,
  createTempException,
  evaluateTabUrl,
  incrementDailyCounter,
  isQuietModeActive,
  isRestrictedUrl,
  makeShortId,
  pruneExpiredExceptions,
  rolloverCountersIfNeeded,
  safeDomainForLog,
  shouldFirePeriodicNudge
} from '../core/extensionEngine.js';
import {
  generateOrImportWrapKey,
  unwrapQueueEvent,
  wrapQueueEvent
} from '../core/localQueueCrypto.js';

const ICON_128_PATH = 'icons/icon-128.png';
const PRIVILEGED_MESSAGES = new Set([
  'READ_UNWRAPPED_QUEUE',
  'CLEAR_WRAPPED_QUEUE',
  'WIPE_EXTENSION_DATA',
  'UPDATE_RULES',
  'UPDATE_SETTINGS',
  'SET_SESSION_UNLOCK_STATUS'
]);

/**
 * Safely reads keys from chrome.storage.local.
 * @param {string[]} keys
 */
async function localGet(keys) {
  return chrome.storage.local.get(keys);
}

/**
 * Safely writes object to chrome.storage.local.
 * @param {Record<string, any>} items
 */
async function localSet(items) {
  await chrome.storage.local.set(items);
}

/**
 * Reads from chrome.storage.session safely (fallback to empty object if unavailable).
 * @param {string[]} keys
 */
async function sessionGet(keys) {
  if (!chrome.storage?.session) return {};
  try {
    return await chrome.storage.session.get(keys);
  } catch {
    return {};
  }
}

/**
 * Writes to chrome.storage.session safely.
 * @param {Record<string, any>} items
 */
async function sessionSet(items) {
  if (!chrome.storage?.session) return;
  try {
    await chrome.storage.session.set(items);
  } catch {
    // Ignore transient session errors in constrained environments.
  }
}

/**
 * Ensures initial defaults exist in chrome.storage.local without overwriting user data.
 * @param {number} [nowMs=Date.now()]
 */
async function ensureDefaults(nowMs = Date.now()) {
  const data = await localGet([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.RULES,
    STORAGE_KEYS.DAILY_COUNTERS,
    STORAGE_KEYS.NUDGE_STATE,
    STORAGE_KEYS.ALLOWLIST_EXCEPTIONS,
    STORAGE_KEYS.ENC_EVENT_QUEUE,
    STORAGE_KEYS.SYNC_META
  ]);

  /** @type {Record<string, any>} */
  const patch = {};
  const rules = data[STORAGE_KEYS.RULES] ?? createDefaultRulesPayload(nowMs);
  if (!data[STORAGE_KEYS.RULES]) {
    patch[STORAGE_KEYS.RULES] = rules;
  }

  const tz = rules?.anchors?.timezone ?? 'Asia/Kolkata';
  const counters = rolloverCountersIfNeeded(data[STORAGE_KEYS.DAILY_COUNTERS], nowMs, tz);
  if (!data[STORAGE_KEYS.DAILY_COUNTERS] || counters.dateKey !== data[STORAGE_KEYS.DAILY_COUNTERS]?.dateKey) {
    patch[STORAGE_KEYS.DAILY_COUNTERS] = counters;
  }

  if (!data[STORAGE_KEYS.SETTINGS]) {
    const startIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(nowMs));
    patch[STORAGE_KEYS.SETTINGS] = {
      ...DEFAULT_SETTINGS,
      deviceId: makeShortId(DEFAULT_DEVICE_PREFIX.replace(/_$/, '')),
      glowUpStartIso: startIso
    };
  }
  if (!data[STORAGE_KEYS.NUDGE_STATE]) {
    patch[STORAGE_KEYS.NUDGE_STATE] = { ...DEFAULT_NUDGE_STATE };
  }
  if (!Array.isArray(data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS])) {
    patch[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] = [];
  }
  if (!Array.isArray(data[STORAGE_KEYS.ENC_EVENT_QUEUE])) {
    patch[STORAGE_KEYS.ENC_EVENT_QUEUE] = [];
  }
  if (!data[STORAGE_KEYS.SYNC_META]) {
    patch[STORAGE_KEYS.SYNC_META] = { ...DEFAULT_SYNC_META };
  }

  if (Object.keys(patch).length > 0) {
    await localSet(patch);
  }
}

/**
 * Ensures all periodic MV3 alarms are registered.
 */
async function ensureAlarms() {
  if (!chrome.alarms) return;
  const specs = [
    { name: ALARM_NAMES.EYE_20_20_20, periodInMinutes: ALARM_PERIODS_MIN.EYE_20_20_20 },
    { name: ALARM_NAMES.POSTURE_60M, periodInMinutes: ALARM_PERIODS_MIN.POSTURE_60M },
    { name: ALARM_NAMES.HYDRATION_90M, periodInMinutes: ALARM_PERIODS_MIN.HYDRATION_90M },
    { name: ALARM_NAMES.WIND_DOWN_CHECK, periodInMinutes: ALARM_PERIODS_MIN.WIND_DOWN_CHECK },
    { name: ALARM_NAMES.PAUSE_EXPIRY_CLEANUP, periodInMinutes: ALARM_PERIODS_MIN.PAUSE_EXPIRY_CLEANUP }
  ];
  for (const spec of specs) {
    const existing = await chrome.alarms.get(spec.name);
    if (!existing) {
      await chrome.alarms.create(spec.name, {
        delayInMinutes: spec.periodInMinutes,
        periodInMinutes: spec.periodInMinutes
      });
    }
  }
}

/**
 * Updates the toolbar badge cleanly to reflect Quiet Mode, slips, or resisted urges.
 * @param {number} [nowMs=Date.now()]
 */
async function updateBadge(nowMs = Date.now()) {
  if (!chrome.action?.setBadgeText) return;
  const data = await localGet([
    STORAGE_KEYS.QUIET_MODE,
    STORAGE_KEYS.DAILY_COUNTERS,
    STORAGE_KEYS.RULES
  ]);
  const quietMode = data[STORAGE_KEYS.QUIET_MODE];
  const tz = data[STORAGE_KEYS.RULES]?.anchors?.timezone ?? 'Asia/Kolkata';
  const counters = rolloverCountersIfNeeded(data[STORAGE_KEYS.DAILY_COUNTERS], nowMs, tz);

  if (isQuietModeActive(quietMode, nowMs)) {
    await chrome.action.setBadgeText({ text: 'Q' });
    await chrome.action.setBadgeBackgroundColor({ color: '#356070' });
    return;
  }
  if (counters.resistedUrges > 0) {
    const text = counters.resistedUrges > 99 ? '99+' : String(counters.resistedUrges);
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color: '#315E48' });
    return;
  }
  await chrome.action.setBadgeText({ text: '' });
}

/**
 * Obtains (or creates) the device-local AES-256-GCM wrapping key from chrome.storage.local.
 */
async function getWrapKey() {
  const data = await localGet([STORAGE_KEYS.LOCAL_WRAP_KEY]);
  const result = await generateOrImportWrapKey(data[STORAGE_KEYS.LOCAL_WRAP_KEY]);
  if (result.created) {
    await localSet({ [STORAGE_KEYS.LOCAL_WRAP_KEY]: result.jwk });
  }
  return result.key;
}

/**
 * Encrypts and appends a habit event to the device-local queue in chrome.storage.local.
 * Honors "Pause event details when locked" privacy mode.
 * @param {{
 *   pillar: string,
 *   type: string,
 *   trigger: string,
 *   severity?: 'gentle' | 'firm' | 'strict',
 *   note?: string,
 *   recoveryFixId?: string,
 *   pausedSeconds?: number,
 *   tsMs?: number
 * }} rawEvent
 */
async function enqueueWrappedEvent(rawEvent) {
  const data = await localGet([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.ENC_EVENT_QUEUE]);
  const session = await sessionGet([SESSION_KEYS.UNLOCK_STATUS]);
  const settings = data[STORAGE_KEYS.SETTINGS] ?? DEFAULT_SETTINGS;
  const vaultUnlocked = Boolean(session[SESSION_KEYS.UNLOCK_STATUS]?.unlocked);

  const eventObj = buildHabitEvent({
    ...rawEvent,
    pauseDetailsWhenLocked: Boolean(settings.pauseDetailsWhenLocked),
    vaultUnlocked
  });

  const wrapKey = await getWrapKey();
  const wrapped = await wrapQueueEvent(wrapKey, eventObj);

  const queue = Array.isArray(data[STORAGE_KEYS.ENC_EVENT_QUEUE])
    ? [...data[STORAGE_KEYS.ENC_EVENT_QUEUE], wrapped]
    : [wrapped];
  const bounded = queue.length > MAX_WRAPPED_QUEUE_ITEMS
    ? queue.slice(queue.length - MAX_WRAPPED_QUEUE_ITEMS)
    : queue;

  await localSet({ [STORAGE_KEYS.ENC_EVENT_QUEUE]: bounded });
  return { eventId: eventObj.eventId, queueLength: bounded.length };
}

/**
 * Decrypts all wrapped background queue events (ONLY callable by trusted popup/options UI).
 */
async function readUnwrappedQueue() {
  const data = await localGet([STORAGE_KEYS.ENC_EVENT_QUEUE]);
  const queue = Array.isArray(data[STORAGE_KEYS.ENC_EVENT_QUEUE])
    ? data[STORAGE_KEYS.ENC_EVENT_QUEUE]
    : [];
  if (queue.length === 0) return { events: [], skipped: 0 };

  const wrapKey = await getWrapKey();
  const events = [];
  let skipped = 0;
  for (const envelope of queue) {
    try {
      const ev = await unwrapQueueEvent(wrapKey, envelope);
      events.push(ev);
    } catch {
      skipped += 1;
    }
  }
  return { events, skipped };
}

/**
 * Safely displays a rich notification using the real bundled 128×128 PNG icon.
 * @param {{ id: string, kind: string, templateId?: string, title: string, message: string, buttons?: Array<{ title: string }> }} spec
 * @param {number} [nowMs=Date.now()]
 */
async function showNotification(spec, nowMs = Date.now()) {
  if (!chrome.notifications?.create) return;
  const iconUrl = chrome.runtime.getURL(ICON_128_PATH);
  try {
    await chrome.notifications.create(spec.id, {
      type: 'basic',
      iconUrl,
      title: spec.title,
      message: spec.message,
      priority: 2,
      buttons: Array.isArray(spec.buttons) ? spec.buttons.slice(0, 2) : []
    });
    await localSet({
      [STORAGE_KEYS.LAST_NOTIFICATION]: {
        id: spec.id,
        kind: spec.kind,
        templateId: spec.templateId ?? '',
        tsMs: nowMs
      }
    });
  } catch {
    // Headless or OS-muted notification center — keep extension running cleanly.
  }
}

/**
 * Sends a message to a tab, suppressing benign "Receiving end does not exist" errors.
 * @param {number} tabId
 * @param {Record<string, any>} payload
 * @returns {Promise<boolean>}
 */
async function safeTabSendMessage(tabId, payload) {
  if (!Number.isInteger(tabId) || tabId < 0 || !chrome.tabs?.sendMessage) return false;
  try {
    await chrome.tabs.sendMessage(tabId, payload);
    return true;
  } catch {
    return false;
  }
}

/**
 * Broadcasts the 20-20-20 eye-break dimmer to the active tab in the last focused window.
 * If the user granted optional all-sites scripting permissions, dynamically injects guard.js.
 * @param {Record<string, any>} dimmerPayload
 */
async function sendDimmerToActiveTab(dimmerPayload) {
  if (!chrome.windows?.getLastFocused) return false;
  let activeTab = null;
  try {
    const win = await chrome.windows.getLastFocused({ populate: true });
    activeTab = (win?.tabs ?? []).find((t) => t.active && Number.isInteger(t.id)) ?? null;
  } catch {
    return false;
  }
  if (!activeTab || isRestrictedUrl(activeTab.url)) return false;

  const sent = await safeTabSendMessage(activeTab.id, {
    type: 'SHOW_DIMMER',
    payload: dimmerPayload
  });
  if (sent) return true;

  // Optional dynamic injection ONLY when user explicitly opted in & granted permission
  const data = await localGet([STORAGE_KEYS.SETTINGS]);
  const settings = data[STORAGE_KEYS.SETTINGS] ?? DEFAULT_SETTINGS;
  if (!settings.allSitesDimmerEnabled || !chrome.scripting?.executeScript || !chrome.permissions?.contains) {
    return false;
  }
  try {
    const hasPerm = await chrome.permissions.contains({
      permissions: ['scripting'],
      origins: [...OPTIONAL_ALL_SITES_ORIGINS]
    });
    if (!hasPerm) return false;
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['src/content/guard.js']
    });
    return await safeTabSendMessage(activeTab.id, {
      type: 'SHOW_DIMMER',
      payload: dimmerPayload
    });
  } catch {
    return false;
  }
}

/**
 * Evaluates a tab URL against rules, IST anchor windows, and temporary allowlists.
 * @param {string} urlString
 * @param {number} [nowMs=Date.now()]
 */
async function evaluateUrlFromStorage(urlString, nowMs = Date.now()) {
  const data = await localGet([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.RULES,
    STORAGE_KEYS.QUIET_MODE,
    STORAGE_KEYS.ALLOWLIST_EXCEPTIONS
  ]);
  const settings = data[STORAGE_KEYS.SETTINGS] ?? DEFAULT_SETTINGS;
  const rules = data[STORAGE_KEYS.RULES] ?? createDefaultRulesPayload(nowMs);
  const quietMode = data[STORAGE_KEYS.QUIET_MODE] ?? null;
  const rawExceptions = data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] ?? [];
  const pruned = pruneExpiredExceptions(rawExceptions, nowMs);
  if (pruned.length !== rawExceptions.length) {
    await localSet({ [STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]: pruned });
  }

  return evaluateTabUrl({
    urlString,
    nowMs,
    rules,
    quietMode,
    tempExceptions: pruned,
    theme: settings.theme ?? 'system'
  });
}

/**
 * Queries current idle state with a 120-second threshold.
 */
async function queryCurrentIdleState() {
  if (!chrome.idle?.queryState) return 'active';
  try {
    return await chrome.idle.queryState(IDLE_THRESHOLD_SECONDS);
  } catch {
    return 'active';
  }
}

/**
 * Builds the popup/options status snapshot from storage.
 * @param {number} [nowMs=Date.now()]
 */
async function buildCurrentStatus(nowMs = Date.now()) {
  const data = await localGet([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.RULES,
    STORAGE_KEYS.DAILY_COUNTERS,
    STORAGE_KEYS.QUIET_MODE,
    STORAGE_KEYS.ALLOWLIST_EXCEPTIONS,
    STORAGE_KEYS.NUDGE_STATE,
    STORAGE_KEYS.ENC_EVENT_QUEUE,
    STORAGE_KEYS.VAULT,
    STORAGE_KEYS.SYNC_META
  ]);
  const session = await sessionGet([SESSION_KEYS.UNLOCK_STATUS]);
  const settings = data[STORAGE_KEYS.SETTINGS] ?? DEFAULT_SETTINGS;
  const rules = data[STORAGE_KEYS.RULES] ?? createDefaultRulesPayload(nowMs);
  const queue = Array.isArray(data[STORAGE_KEYS.ENC_EVENT_QUEUE])
    ? data[STORAGE_KEYS.ENC_EVENT_QUEUE]
    : [];
  const syncMeta = {
    ...(data[STORAGE_KEYS.SYNC_META] ?? DEFAULT_SYNC_META),
    configured: isSyncConfigured(settings.syncConfig)
  };
  const tz = rules?.anchors?.timezone ?? 'Asia/Kolkata';
  const counters = rolloverCountersIfNeeded(data[STORAGE_KEYS.DAILY_COUNTERS], nowMs, tz);
  if (counters.dateKey !== data[STORAGE_KEYS.DAILY_COUNTERS]?.dateKey) {
    await localSet({ [STORAGE_KEYS.DAILY_COUNTERS]: counters });
  }

  return buildStatusSnapshot({
    settings,
    rules,
    counters,
    quietMode: data[STORAGE_KEYS.QUIET_MODE] ?? null,
    tempExceptions: data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] ?? [],
    nudgeState: data[STORAGE_KEYS.NUDGE_STATE] ?? DEFAULT_NUDGE_STATE,
    queueCount: queue.length,
    hasVault: Boolean(data[STORAGE_KEYS.VAULT]?.profile),
    vaultUnlocked: Boolean(session[SESSION_KEYS.UNLOCK_STATUS]?.unlocked),
    syncMeta,
    nowMs
  });
}

/**
 * Increments a daily counter in chrome.storage.local and refreshes the badge.
 * @param {'waterMl' | 'resistedUrges' | 'slips' | 'eyeBreaks' | 'postureBreaks'} field
 * @param {number} amount
 * @param {number} [nowMs=Date.now()]
 */
async function bumpCounter(field, amount = 1, nowMs = Date.now()) {
  const data = await localGet([STORAGE_KEYS.DAILY_COUNTERS, STORAGE_KEYS.RULES]);
  const tz = data[STORAGE_KEYS.RULES]?.anchors?.timezone ?? 'Asia/Kolkata';
  const updated = incrementDailyCounter(data[STORAGE_KEYS.DAILY_COUNTERS], field, amount, nowMs, tz);
  await localSet({ [STORAGE_KEYS.DAILY_COUNTERS]: updated });
  await updateBadge(nowMs);
  return updated;
}

/**
 * Exported handler: runtime.onInstalled
 */
export async function handleInstalled() {
  const nowMs = Date.now();
  await ensureDefaults(nowMs);
  await ensureAlarms();
  await updateBadge(nowMs);
}

/**
 * Exported handler: runtime.onStartup
 */
export async function handleStartup() {
  const nowMs = Date.now();
  await ensureDefaults(nowMs);
  await ensureAlarms();
  const data = await localGet([STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]);
  const pruned = pruneExpiredExceptions(data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] ?? [], nowMs);
  await localSet({ [STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]: pruned });
  await updateBadge(nowMs);
}

/**
 * Exported handler: alarms.onAlarm
 * @param {{ name: string }} alarm
 */
export async function handleAlarm(alarm) {
  if (!alarm?.name) return { handled: false, reason: 'missing_alarm_name' };
  const nowMs = Date.now();

  if (alarm.name === ALARM_NAMES.PAUSE_EXPIRY_CLEANUP) {
    const data = await localGet([STORAGE_KEYS.ALLOWLIST_EXCEPTIONS, STORAGE_KEYS.QUIET_MODE]);
    const pruned = pruneExpiredExceptions(data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] ?? [], nowMs);
    /** @type {Record<string, any>} */
    const patch = { [STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]: pruned };
    if (data[STORAGE_KEYS.QUIET_MODE] && !isQuietModeActive(data[STORAGE_KEYS.QUIET_MODE], nowMs)) {
      patch[STORAGE_KEYS.QUIET_MODE] = null;
    }
    await localSet(patch);
    await updateBadge(nowMs);
    return { handled: true, reason: 'cleanup_done', remainingExceptions: pruned.length };
  }

  if (alarm.name === ALARM_NAMES.QUIET_EXPIRE) {
    await localSet({ [STORAGE_KEYS.QUIET_MODE]: null });
    await updateBadge(nowMs);
    return { handled: true, reason: 'quiet_mode_expired' };
  }

  /** @type {'eye_20_20_20' | 'posture_60m' | 'hydration_90m' | 'wind_down_check' | null} */
  let kind = null;
  if (alarm.name === ALARM_NAMES.EYE_20_20_20 || alarm.name === ALARM_NAMES.SNOOZE_EYE) {
    kind = 'eye_20_20_20';
  } else if (alarm.name === ALARM_NAMES.POSTURE_60M) {
    kind = 'posture_60m';
  } else if (alarm.name === ALARM_NAMES.HYDRATION_90M) {
    kind = 'hydration_90m';
  } else if (alarm.name === ALARM_NAMES.WIND_DOWN_CHECK) {
    kind = 'wind_down_check';
  }

  if (!kind) return { handled: false, reason: 'unknown_alarm' };

  const idleState = await queryCurrentIdleState();
  const data = await localGet([
    STORAGE_KEYS.QUIET_MODE,
    STORAGE_KEYS.NUDGE_STATE,
    STORAGE_KEYS.RULES
  ]);
  const quietMode = data[STORAGE_KEYS.QUIET_MODE] ?? null;
  const nudgeState = data[STORAGE_KEYS.NUDGE_STATE] ?? DEFAULT_NUDGE_STATE;
  const rules = data[STORAGE_KEYS.RULES] ?? createDefaultRulesPayload(nowMs);

  const decision = shouldFirePeriodicNudge({
    kind,
    idleState,
    quietMode,
    nudgeState,
    rules,
    nowMs
  });

  if (!decision.fire) {
    return { handled: true, fired: false, reason: decision.reason };
  }

  /** @type {Record<string, any>} */
  const nextNudge = { ...nudgeState, idleState };
  if (kind === 'eye_20_20_20') nextNudge.lastEyeAlertAtMs = nowMs;
  if (kind === 'posture_60m') nextNudge.lastPostureAlertAtMs = nowMs;
  if (kind === 'hydration_90m') nextNudge.lastHydrationAlertAtMs = nowMs;
  if (kind === 'wind_down_check' && decision.dateKey) {
    nextNudge.lastWindDownAlertDateKey = decision.dateKey;
  }
  await localSet({ [STORAGE_KEYS.NUDGE_STATE]: nextNudge });

  if (decision.notification) {
    await showNotification(decision.notification, nowMs);
  }
  if (decision.showDimmer && decision.dimmerPayload) {
    await sessionSet({
      [SESSION_KEYS.ACTIVE_DIMMER]: { active: true, startedAtMs: nowMs }
    });
    await sendDimmerToActiveTab(decision.dimmerPayload);
  }

  return { handled: true, fired: true, kind, reason: decision.reason };
}

/**
 * Exported handler: tabs.onUpdated
 * @param {number} tabId
 * @param {{ url?: string, status?: string }} changeInfo
 * @param {{ id?: number, url?: string }} tab
 */
export async function handleTabUpdated(tabId, changeInfo, tab) {
  if (!changeInfo?.url && changeInfo?.status !== 'complete') return;
  const targetUrl = changeInfo.url ?? tab?.url;
  if (!targetUrl || isRestrictedUrl(targetUrl)) return;

  const evalRes = await evaluateUrlFromStorage(targetUrl, Date.now());
  if (evalRes.shouldPause && evalRes.overlayPayload) {
    await safeTabSendMessage(tabId, { type: 'SHOW_PAUSE', payload: evalRes.overlayPayload });
  } else if (evalRes.classification?.allowlisted) {
    await safeTabSendMessage(tabId, { type: 'CLEAR_PAUSE' });
  }
}

/**
 * Exported handler: tabs.onActivated
 * @param {{ tabId: number }} activeInfo
 */
export async function handleTabActivated(activeInfo) {
  if (!Number.isInteger(activeInfo?.tabId) || !chrome.tabs?.get) return;
  let tab;
  try {
    tab = await chrome.tabs.get(activeInfo.tabId);
  } catch {
    return;
  }
  if (!tab?.url || isRestrictedUrl(tab.url)) return;
  const evalRes = await evaluateUrlFromStorage(tab.url, Date.now());
  if (evalRes.shouldPause && evalRes.overlayPayload) {
    await safeTabSendMessage(activeInfo.tabId, { type: 'SHOW_PAUSE', payload: evalRes.overlayPayload });
  }
}

/**
 * Exported handler: idle.onStateChanged
 * @param {'active' | 'idle' | 'locked'} newState
 */
export async function handleIdleStateChanged(newState) {
  const nowMs = Date.now();
  const data = await localGet([STORAGE_KEYS.NUDGE_STATE]);
  const prev = data[STORAGE_KEYS.NUDGE_STATE] ?? DEFAULT_NUDGE_STATE;
  const isAway = newState === 'idle' || newState === 'locked';
  await localSet({
    [STORAGE_KEYS.NUDGE_STATE]: {
      ...prev,
      idleState: newState,
      idleSinceMs: isAway ? (prev.idleSinceMs || nowMs) : 0
    }
  });
}

/**
 * Exported handler: notifications.onClicked
 * @param {string} notificationId
 */
export async function handleNotificationClicked(notificationId) {
  if (chrome.notifications?.clear) {
    try {
      await chrome.notifications.clear(notificationId);
    } catch {
      // Ignore missing notification.
    }
  }
  if (chrome.runtime?.openOptionsPage && notificationId.startsWith('vg_wind_down_')) {
    try {
      await chrome.runtime.openOptionsPage();
    } catch {
      // Ignore if UI context unavailable.
    }
  }
}

/**
 * Exported handler: notifications.onButtonClicked
 * @param {string} notificationId
 * @param {number} buttonIndex
 */
export async function handleNotificationButtonClicked(notificationId, buttonIndex) {
  const nowMs = Date.now();
  const isEye = notificationId.startsWith('vg_eye_');
  const isPosture = notificationId.startsWith('vg_posture_');
  const isWater = notificationId.startsWith('vg_water_');
  const isWindDown = notificationId.startsWith('vg_wind_down_');

  if (buttonIndex === 0) {
    if (isEye) {
      await bumpCounter('eyeBreaks', 1, nowMs);
      await enqueueWrappedEvent({
        pillar: 'eye_care_screen',
        type: 'habit_done',
        trigger: 'eye_20_20_20',
        severity: 'gentle',
        note: '20-20-20 break completed from notification.',
        tsMs: nowMs
      });
    } else if (isPosture) {
      await bumpCounter('postureBreaks', 1, nowMs);
      await enqueueWrappedEvent({
        pillar: 'posture_breaks',
        type: 'habit_done',
        trigger: 'posture_sit_60m',
        severity: 'firm',
        note: 'Posture stand/stretch completed from notification.',
        tsMs: nowMs
      });
    } else if (isWater) {
      await bumpCounter('waterMl', 250, nowMs);
      await enqueueWrappedEvent({
        pillar: 'hydration',
        type: 'habit_done',
        trigger: 'hydration_90m',
        severity: 'firm',
        note: 'Logged +250 ml water from notification.',
        tsMs: nowMs
      });
    } else if (isWindDown) {
      await enqueueWrappedEvent({
        pillar: 'sleep_phone',
        type: 'habit_done',
        trigger: 'sleep_wind_down',
        severity: 'strict',
        note: 'Started 11:15 PM IST wind-down.',
        tsMs: nowMs
      });
    }
  } else if (buttonIndex === 1) {
    if (isWindDown) {
      await sessionSet({ [SESSION_KEYS.ACTIVE_DIMMER]: { active: false, startedAtMs: 0 } });
    } else {
      const snoozedUntilMs = nowMs + 10 * 60_000;
      const data = await localGet([STORAGE_KEYS.NUDGE_STATE]);
      const prev = data[STORAGE_KEYS.NUDGE_STATE] ?? DEFAULT_NUDGE_STATE;
      await localSet({
        [STORAGE_KEYS.NUDGE_STATE]: {
          ...prev,
          snoozedUntilMs,
          snoozeKind: isEye ? 'eye_20_20_20' : isPosture ? 'posture_60m' : isWater ? 'hydration_90m' : 'all'
        }
      });
      if (isEye && chrome.alarms?.create) {
        await chrome.alarms.create(ALARM_NAMES.SNOOZE_EYE, { delayInMinutes: 10 });
      }
      await enqueueWrappedEvent({
        pillar: isEye ? 'eye_care_screen' : isPosture ? 'posture_breaks' : 'hydration',
        type: 'snoozed',
        trigger: notificationId.split('_').slice(0, 2).join('_'),
        severity: 'gentle',
        note: 'Snoozed reminder by 10 min.',
        tsMs: nowMs
      });
    }
  }

  if (chrome.notifications?.clear) {
    try {
      await chrome.notifications.clear(notificationId);
    } catch {
      // Ignore already cleared.
    }
  }
  return { handled: true, notificationId, buttonIndex };
}

/**
 * Safely closes a guarded tab (or navigates to chrome://newtab if it's the only tab in the window).
 * Uses chrome.windows.getLastFocused (never .query()).
 * @param {number | undefined} tabId
 */
async function closeOrRedirectTab(tabId) {
  if (!Number.isInteger(tabId)) return { closed: false, redirected: false };
  try {
    const win = await chrome.windows.getLastFocused({ populate: true });
    const tabsInWindow = win?.tabs ?? [];
    if (tabsInWindow.length <= 1 && chrome.tabs?.update) {
      await chrome.tabs.update(tabId, { url: 'about:blank' });
      return { closed: false, redirected: true };
    }
    if (chrome.tabs?.remove) {
      await chrome.tabs.remove(tabId);
      return { closed: true, redirected: false };
    }
  } catch {
    if (chrome.tabs?.update) {
      try {
        await chrome.tabs.update(tabId, { url: 'about:blank' });
        return { closed: false, redirected: true };
      } catch {
        return { closed: false, redirected: false };
      }
    }
  }
  return { closed: false, redirected: false };
}

/**
 * Exported core message dispatcher (called by synchronous onMessage listener).
 * @param {any} message
 * @param {chrome.runtime.MessageSender} sender
 */
export async function handleMessage(message, sender) {
  if (chrome.runtime?.id && sender?.id && sender.id !== chrome.runtime.id) {
    return { ok: false, error: 'Unauthorized sender.' };
  }
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
    return { ok: false, error: 'Malformed message.' };
  }

  // Block content scripts from reading decrypted queue, modifying rules, or wiping data.
  // Note: options.html opened as a full tab has sender.tab defined, so verify sender.url
  // starts with our chrome-extension://<id>/ origin rather than rejecting all tab senders.
  const extOrigin = chrome.runtime?.getURL ? chrome.runtime.getURL('') : '';
  const isExtensionPage = !sender?.tab ||
    (Boolean(extOrigin) && typeof sender?.url === 'string' && sender.url.startsWith(extOrigin));
  if (PRIVILEGED_MESSAGES.has(message.type) && !isExtensionPage) {
    return { ok: false, error: 'Forbidden from content script context.' };
  }

  const nowMs = Date.now();
  await ensureDefaults(nowMs);

  switch (message.type) {
    case 'GET_STATUS': {
      const status = await buildCurrentStatus(nowMs);
      return { ok: true, status };
    }

    case 'EVALUATE_URL': {
      const candidateUrl = typeof message.url === 'string' && message.url.length > 0
        ? message.url
        : (sender?.tab?.url ?? '');
      const evalRes = await evaluateUrlFromStorage(candidateUrl, nowMs);
      if (evalRes.shouldPause && sender?.tab?.id !== undefined) {
        const sess = await sessionGet([SESSION_KEYS.ACTIVE_PAUSES]);
        const map = { ...(sess[SESSION_KEYS.ACTIVE_PAUSES] ?? {}) };
        const key = `${sender.tab.id}:${safeDomainForLog(candidateUrl)}`;
        if (!map[key]) {
          map[key] = {
            startedAtMs: nowMs,
            requiredSeconds: evalRes.overlayPayload?.pauseSeconds ?? 60
          };
          await sessionSet({ [SESSION_KEYS.ACTIVE_PAUSES]: map });
        }
      }
      return {
        ok: true,
        shouldPause: evalRes.shouldPause,
        isQuietSuppressed: Boolean(evalRes.isQuietSuppressed),
        payload: evalRes.overlayPayload
      };
    }

    case 'RECORD_PAUSE_STARTED': {
      const host = safeDomainForLog(message.url ?? sender?.tab?.url ?? '');
      const pillar = typeof message.pillar === 'string' ? message.pillar : 'stress_focus';
      const requiredSeconds = Number.isInteger(message.pauseSeconds) ? message.pauseSeconds : 60;
      if (sender?.tab?.id !== undefined) {
        const sess = await sessionGet([SESSION_KEYS.ACTIVE_PAUSES]);
        const map = { ...(sess[SESSION_KEYS.ACTIVE_PAUSES] ?? {}) };
        map[`${sender.tab.id}:${host}`] = { startedAtMs: nowMs, requiredSeconds };
        await sessionSet({ [SESSION_KEYS.ACTIVE_PAUSES]: map });
      }
      await enqueueWrappedEvent({
        pillar,
        type: 'pause_started',
        trigger: host,
        severity: message.severity ?? 'firm',
        pausedSeconds: requiredSeconds,
        note: `Started ${requiredSeconds}s pause on ${host}.`,
        tsMs: nowMs
      });
      return { ok: true };
    }

    case 'CLOSE_THIS_TAB': {
      const host = safeDomainForLog(message.url ?? sender?.tab?.url ?? '');
      const pillar = typeof message.pillar === 'string' ? message.pillar : 'stress_focus';
      const counters = await bumpCounter('resistedUrges', 1, nowMs);
      await enqueueWrappedEvent({
        pillar,
        type: 'pause_resisted',
        trigger: host,
        severity: message.severity ?? 'firm',
        pausedSeconds: Number.isInteger(message.elapsedSeconds) ? message.elapsedSeconds : 0,
        note: `Closed ${host} and resisted urge.`,
        tsMs: nowMs
      });
      if (sender?.tab?.id !== undefined) {
        const sess = await sessionGet([SESSION_KEYS.ACTIVE_PAUSES]);
        const map = { ...(sess[SESSION_KEYS.ACTIVE_PAUSES] ?? {}) };
        delete map[`${sender.tab.id}:${host}`];
        await sessionSet({ [SESSION_KEYS.ACTIVE_PAUSES]: map });
      }
      const closeRes = await closeOrRedirectTab(sender?.tab?.id);
      return { ok: true, counters, ...closeRes };
    }

    case 'GRANT_SLIP_UNLOCK': {
      const targetUrl = typeof message.url === 'string' ? message.url : (sender?.tab?.url ?? '');
      const host = safeDomainForLog(targetUrl);
      const requiredSeconds = Number.isInteger(message.requiredSeconds) ? message.requiredSeconds : 60;
      const reportedWaited = Number.isFinite(message.waitedSeconds) ? message.waitedSeconds : 0;

      // Verify pause wait against session start timestamp when available (allow 2s timer slack)
      let waitedEnough = reportedWaited >= Math.max(0, requiredSeconds);
      if (sender?.tab?.id !== undefined) {
        const sess = await sessionGet([SESSION_KEYS.ACTIVE_PAUSES]);
        const rec = sess[SESSION_KEYS.ACTIVE_PAUSES]?.[`${sender.tab.id}:${host}`];
        if (rec?.startedAtMs) {
          const elapsedSec = (nowMs - rec.startedAtMs) / 1000;
          waitedEnough = waitedEnough && elapsedSec >= Math.max(0, (rec.requiredSeconds ?? requiredSeconds) - 2);
        }
      }
      if (!waitedEnough) {
        return { ok: false, error: 'Complete the full pause countdown before unlocking.' };
      }

      const evalRes = await evaluateUrlFromStorage(targetUrl, nowMs);
      const exception = createTempException({
        urlString: targetUrl || `https://${host}/`,
        kind: 'slip_10m',
        durationMinutes: 10,
        nowMs
      });
      const data = await localGet([STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]);
      const nextExceptions = [
        ...pruneExpiredExceptions(data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] ?? [], nowMs),
        exception
      ];
      await localSet({ [STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]: nextExceptions });
      const counters = await bumpCounter('slips', 1, nowMs);

      const fix = evalRes.overlayPayload?.recoveryFix ?? {
        id: 'fix_sigh_one_task',
        title: 'Quick Reset',
        steps: ['Drink a glass of water.', 'Take one physiological sigh.', 'Set a 10-minute stop timer.']
      };
      await enqueueWrappedEvent({
        pillar: evalRes.overlayPayload?.pillar ?? message.pillar ?? 'stress_focus',
        type: 'slip_logged',
        trigger: host,
        severity: evalRes.overlayPayload?.severity ?? 'firm',
        recoveryFixId: fix.id,
        pausedSeconds: requiredSeconds,
        note: `10-minute slip unlock on ${host}. Recovery fix shown.`,
        tsMs: nowMs
      });
      return {
        ok: true,
        exception,
        counters,
        recoveryFix: fix
      };
    }

    case 'GRANT_EDU_ALLOWLIST': {
      const targetUrl = typeof message.url === 'string' ? message.url : (sender?.tab?.url ?? '');
      if (!targetUrl || isRestrictedUrl(targetUrl)) {
        return { ok: false, error: 'Invalid URL for educational allowlist.' };
      }
      const exception = createTempException({
        urlString: targetUrl,
        kind: 'edu_30m',
        durationMinutes: 30,
        nowMs
      });
      const data = await localGet([STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]);
      const nextExceptions = [
        ...pruneExpiredExceptions(data[STORAGE_KEYS.ALLOWLIST_EXCEPTIONS] ?? [], nowMs),
        exception
      ];
      await localSet({ [STORAGE_KEYS.ALLOWLIST_EXCEPTIONS]: nextExceptions });
      await enqueueWrappedEvent({
        pillar: 'stress_focus',
        type: 'habit_done',
        trigger: exception.pattern.slice(0, 80),
        severity: 'gentle',
        note: `30-min Educational / Class allowlist enabled for ${exception.host}.`,
        tsMs: nowMs
      });
      return { ok: true, exception };
    }

    case 'DIMMER_DONE': {
      const counters = await bumpCounter('eyeBreaks', 1, nowMs);
      await sessionSet({ [SESSION_KEYS.ACTIVE_DIMMER]: { active: false, startedAtMs: 0 } });
      await enqueueWrappedEvent({
        pillar: 'eye_care_screen',
        type: 'habit_done',
        trigger: 'eye_20_20_20_dimmer',
        severity: 'gentle',
        note: 'Completed 20-20-20 eye break.',
        tsMs: nowMs
      });
      return { ok: true, counters };
    }

    case 'DIMMER_SNOOZE_5M': {
      const snoozedUntilMs = nowMs + 5 * 60_000;
      const data = await localGet([STORAGE_KEYS.NUDGE_STATE]);
      const prev = data[STORAGE_KEYS.NUDGE_STATE] ?? DEFAULT_NUDGE_STATE;
      await localSet({
        [STORAGE_KEYS.NUDGE_STATE]: {
          ...prev,
          snoozedUntilMs,
          snoozeKind: 'eye_20_20_20'
        }
      });
      await sessionSet({ [SESSION_KEYS.ACTIVE_DIMMER]: { active: false, startedAtMs: 0 } });
      if (chrome.alarms?.create) {
        await chrome.alarms.create(ALARM_NAMES.SNOOZE_EYE, { delayInMinutes: 5 });
      }
      await enqueueWrappedEvent({
        pillar: 'eye_care_screen',
        type: 'snoozed',
        trigger: 'eye_20_20_20_dimmer',
        severity: 'gentle',
        note: 'Snoozed 20-20-20 dimmer for 5 min.',
        tsMs: nowMs
      });
      return { ok: true, snoozedUntilMs };
    }

    case 'LOG_WATER_250': {
      const counters = await bumpCounter('waterMl', 250, nowMs);
      await enqueueWrappedEvent({
        pillar: 'hydration',
        type: 'habit_done',
        trigger: 'quick_water_250',
        severity: 'gentle',
        note: 'Logged +250 ml water from popup.',
        tsMs: nowMs
      });
      return { ok: true, counters };
    }

    case 'SET_QUIET_MODE': {
      const minutes = Number(message.minutes) || 0;
      const quietMode = buildQuietModeState(minutes, nowMs);
      await localSet({ [STORAGE_KEYS.QUIET_MODE]: quietMode });
      if (chrome.alarms) {
        await chrome.alarms.clear(ALARM_NAMES.QUIET_EXPIRE);
        if (quietMode) {
          await chrome.alarms.create(ALARM_NAMES.QUIET_EXPIRE, { delayInMinutes: quietMode.durationMin });
        }
      }
      await updateBadge(nowMs);
      return { ok: true, quietMode };
    }

    case 'LOG_BREATHING_DONE': {
      const counters = await bumpCounter('resistedUrges', 1, nowMs);
      await enqueueWrappedEvent({
        pillar: 'stress_focus',
        type: 'habit_done',
        trigger: typeof message.protocolId === 'string' ? message.protocolId : 'box_4444',
        severity: 'gentle',
        note: 'Completed 60s guided breathing reset.',
        tsMs: nowMs
      });
      return { ok: true, counters };
    }

    case 'TEST_EYE_DIMMER': {
      const sent = await sendDimmerToActiveTab({
        title: '20-20-20 Eye Break',
        prompt: 'Look 20 feet away · 10 slow blinks · Relax shoulders',
        durationSeconds: 20,
        snoozeMinutes: 5
      });
      return {
        ok: true,
        shown: sent,
        hint: sent
          ? 'Dimmer shown on active tab.'
          : 'Open a guarded tab (Swiggy/Zomato/IG/YT) or enable optional all-sites dimmer in Options.'
      };
    }

    case 'UPDATE_SETTINGS': {
      const data = await localGet([STORAGE_KEYS.SETTINGS]);
      const prev = data[STORAGE_KEYS.SETTINGS] ?? DEFAULT_SETTINGS;
      const allowedPatch = {};
      if (message.patch?.theme === 'light' || message.patch?.theme === 'dark' || message.patch?.theme === 'system') {
        allowedPatch.theme = message.patch.theme;
      }
      if (typeof message.patch?.pauseDetailsWhenLocked === 'boolean') {
        allowedPatch.pauseDetailsWhenLocked = message.patch.pauseDetailsWhenLocked;
      }
      if (typeof message.patch?.allSitesDimmerEnabled === 'boolean') {
        allowedPatch.allSitesDimmerEnabled = message.patch.allSitesDimmerEnabled;
      }
      if (message.patch?.syncConfig === null) {
        allowedPatch.syncConfig = null;
      } else if (message.patch?.syncConfig && typeof message.patch.syncConfig === 'object') {
        allowedPatch.syncConfig = {
          apiKey: String(message.patch.syncConfig.apiKey ?? '').trim(),
          projectId: String(message.patch.syncConfig.projectId ?? '').trim()
        };
      }
      const next = { ...prev, ...allowedPatch };
      await localSet({ [STORAGE_KEYS.SETTINGS]: next });
      return { ok: true, settings: next };
    }

    case 'UPDATE_RULES': {
      if (!message.rules || typeof message.rules !== 'object') {
        return { ok: false, error: 'Missing rules payload.' };
      }
      await localSet({ [STORAGE_KEYS.RULES]: { ...message.rules, updatedAtMs: nowMs } });
      return { ok: true };
    }

    case 'SET_SESSION_UNLOCK_STATUS': {
      await sessionSet({
        [SESSION_KEYS.UNLOCK_STATUS]: {
          unlocked: Boolean(message.unlocked),
          unlockedAtMs: message.unlocked ? nowMs : 0
        }
      });
      return { ok: true };
    }

    case 'READ_UNWRAPPED_QUEUE': {
      const res = await readUnwrappedQueue();
      return { ok: true, ...res };
    }

    case 'CLEAR_WRAPPED_QUEUE': {
      const consumedIds = new Set(Array.isArray(message.eventIds) ? message.eventIds : []);
      const data = await localGet([STORAGE_KEYS.ENC_EVENT_QUEUE]);
      const queue = Array.isArray(data[STORAGE_KEYS.ENC_EVENT_QUEUE])
        ? data[STORAGE_KEYS.ENC_EVENT_QUEUE]
        : [];
      const remaining = consumedIds.size > 0
        ? queue.filter((item) => !consumedIds.has(item.id))
        : [];
      await localSet({ [STORAGE_KEYS.ENC_EVENT_QUEUE]: remaining });
      return { ok: true, remainingCount: remaining.length };
    }

    case 'WIPE_EXTENSION_DATA': {
      await chrome.storage.local.clear();
      if (chrome.storage?.session?.clear) {
        await chrome.storage.session.clear();
      }
      if (chrome.alarms?.clearAll) {
        await chrome.alarms.clearAll();
      }
      await ensureDefaults(nowMs);
      await ensureAlarms();
      await updateBadge(nowMs);
      return { ok: true };
    }

    default:
      return { ok: false, error: `Unknown message type: ${message.type}` };
  }
}

// =====================================================================
// Top-level synchronous MV3 event listener registrations
// =====================================================================
if (globalThis.chrome?.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    void handleInstalled();
  });
}

if (globalThis.chrome?.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    void handleStartup();
  });
}

if (globalThis.chrome?.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    void handleAlarm(alarm);
  });
}

if (globalThis.chrome?.tabs?.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    void handleTabUpdated(tabId, changeInfo, tab);
  });
}

if (globalThis.chrome?.tabs?.onActivated) {
  chrome.tabs.onActivated.addListener((activeInfo) => {
    void handleTabActivated(activeInfo);
  });
}

if (globalThis.chrome?.idle?.onStateChanged) {
  chrome.idle.onStateChanged.addListener((newState) => {
    void handleIdleStateChanged(newState);
  });
}

if (globalThis.chrome?.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener((notificationId) => {
    void handleNotificationClicked(notificationId);
  });
}

if (globalThis.chrome?.notifications?.onButtonClicked) {
  chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
    void handleNotificationButtonClicked(notificationId, buttonIndex);
  });
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      try {
        const result = await handleMessage(message, sender);
        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Service worker error.'
        });
      }
    })();
    return true; // keep channel open for async response
  });
}
