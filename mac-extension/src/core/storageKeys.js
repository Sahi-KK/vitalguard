/**
 * VitalGuard MV3 Extension — Canonical Storage Keys & Defaults
 * Pure ESM, zero chrome.* imports so unit tests can import directly.
 *
 * Security rule (E2EE_SPEC.md §4):
 * - NEVER use chrome.storage.sync (would transmit data to Google servers).
 * - NEVER store raw passphrases or exported vault AES keys in chrome.storage.local or .session.
 * - Background wrapping key in STORAGE_KEYS.LOCAL_WRAP_KEY is strictly for device-local
 *   at-rest protection of queued events while the passphrase vault is locked.
 */

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'vg_settings_v1',
  RULES: 'vg_rules_v1',
  DAILY_COUNTERS: 'vg_daily_counters_v1',
  QUIET_MODE: 'vg_quiet_mode_v1',
  ALLOWLIST_EXCEPTIONS: 'vg_temp_allowlist_v1',
  LOCAL_WRAP_KEY: 'vg_local_queue_wrap_jwk_v1',
  ENC_EVENT_QUEUE: 'vg_encrypted_event_queue_v1',
  VAULT: 'vg_local_vault_v1',
  AUTH_SESSION: 'vg_firebase_auth_v1',
  SYNC_META: 'vg_sync_meta_v1',
  NUDGE_STATE: 'vg_nudge_state_v1',
  LAST_NOTIFICATION: 'vg_last_notification_v1'
});

export const SESSION_KEYS = Object.freeze({
  UNLOCK_STATUS: 'vg_session_vault_status_v1',
  TAB_STATE: 'vg_session_tab_state_v1',
  ACTIVE_DIMMER: 'vg_session_active_dimmer_v1',
  ACTIVE_PAUSES: 'vg_session_active_pauses_v1'
});

export const ALARM_NAMES = Object.freeze({
  EYE_20_20_20: 'vg_alarm_eye_20_20_20',
  POSTURE_60M: 'vg_alarm_posture_60m',
  HYDRATION_90M: 'vg_alarm_hydration_90m',
  WIND_DOWN_CHECK: 'vg_alarm_wind_down_check',
  PAUSE_EXPIRY_CLEANUP: 'vg_alarm_pause_expiry_cleanup',
  SNOOZE_EYE: 'vg_alarm_snooze_eye',
  SNOOZE_GENERAL: 'vg_alarm_snooze_general',
  QUIET_EXPIRE: 'vg_alarm_quiet_expire'
});

export const ALARM_PERIODS_MIN = Object.freeze({
  EYE_20_20_20: 20,
  POSTURE_60M: 60,
  HYDRATION_90M: 90,
  WIND_DOWN_CHECK: 5,
  PAUSE_EXPIRY_CLEANUP: 5
});

export const DEFAULT_DEVICE_PREFIX = 'macext_';
export const CLIENT_DEVICE_ID = 'mac-extension';
export const IDLE_THRESHOLD_SECONDS = 120;
export const MAX_WRAPPED_QUEUE_ITEMS = 500;

export const OPTIONAL_ALL_SITES_ORIGINS = Object.freeze([
  'https://*/*',
  'http://*/*'
]);

export const OPTIONAL_FIREBASE_ORIGINS = Object.freeze([
  'https://identitytoolkit.googleapis.com/*',
  'https://securetoken.googleapis.com/*',
  'https://firestore.googleapis.com/*'
]);

export const DEFAULT_SETTINGS = Object.freeze({
  schemaVersion: 1,
  theme: 'system', // 'light' | 'dark' | 'system'
  pauseDetailsWhenLocked: false,
  allSitesDimmerEnabled: false,
  deviceId: '',
  glowUpStartIso: '',
  syncConfig: null // { apiKey: string, projectId: string } | null
});

export const DEFAULT_QUIET_MODE = null;

export const DEFAULT_NUDGE_STATE = Object.freeze({
  snoozedUntilMs: 0,
  snoozeKind: null,
  idleState: 'active',
  idleSinceMs: 0,
  lastEyeAlertAtMs: 0,
  lastPostureAlertAtMs: 0,
  lastHydrationAlertAtMs: 0,
  lastWindDownAlertDateKey: '',
  lastDimmerShownAtMs: 0
});

export const DEFAULT_SYNC_META = Object.freeze({
  lastSyncedAtMs: 0,
  lastSyncStatus: 'local_only',
  lastSyncError: ''
});

/**
 * Returns a fresh daily counter object for the supplied IST YYYY_MM_DD key.
 * @param {string} dateKey
 * @param {number} [nowMs=Date.now()]
 */
export function createEmptyDailyCounters(dateKey, nowMs = Date.now()) {
  return {
    schemaVersion: 1,
    dateKey,
    waterMl: 0,
    resistedUrges: 0,
    slips: 0,
    eyeBreaks: 0,
    postureBreaks: 0,
    updatedAtMs: nowMs
  };
}
