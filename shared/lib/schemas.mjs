/**
 * VitalGuard Runtime Schema Validators
 * Strictly aligned with /home/antigravity/vitalguard/firestore.rules and shared/E2EE_SPEC.md.
 * Zero external dependencies, pure ES2022.
 */

import { isValidCalendarDateKey, isValidIsoDate, parseHHMM } from './istTime.mjs';

export const SCHEMA_VERSION = 1;
export const KDF_ID = 'PBKDF2-SHA256';
export const MIN_ITER = 100_000;
export const MAX_ITER = 600_000;
export const MAX_SAFE_REVISION = 9_007_199_254_740_991;
export const MAX_REVISION_JUMP = 1_000;

export const VALID_CLIENT_DEVICES = Object.freeze(['web', 'android', 'mac-menubar', 'mac-extension']);
export const VALID_SKIN_TYPES = Object.freeze(['oily_acne_prone', 'combo_normal']);
export const VALID_PILLARS = Object.freeze([
  'eating_snacking',
  'hydration',
  'fitness_mobility',
  'posture_breaks',
  'eye_care_screen',
  'face_skin_lip',
  'hair_scalp',
  'oral_hygiene',
  'sleep_phone',
  'stress_focus'
]);
export const VALID_EVENT_TYPES = Object.freeze([
  'nudge_shown',
  'pause_started',
  'pause_resisted',
  'slip_logged',
  'recovery_done',
  'habit_done',
  'snoozed'
]);
export const VALID_TRIGGER_TYPES = Object.freeze([
  'manual',
  'time_window',
  'app_open',
  'domain_visit',
  'idle_duration',
  'interval'
]);
export const VALID_SEVERITIES = Object.freeze(['gentle', 'firm', 'strict']);

const CLIENT_DEVICE_SET = new Set(VALID_CLIENT_DEVICES);
const SKIN_TYPE_SET = new Set(VALID_SKIN_TYPES);
const PILLAR_SET = new Set(VALID_PILLARS);
const EVENT_TYPE_SET = new Set(VALID_EVENT_TYPES);
const TRIGGER_TYPE_SET = new Set(VALID_TRIGGER_TYPES);
const SEVERITY_SET = new Set(VALID_SEVERITIES);

const STRICT_STD_B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const FIRESTORE_COMPAT_B64_RE = /^[A-Za-z0-9+/=_-]+$/;
const VAULT_LOG_ID_RE = /^log_[0-9]{4}_[0-9]{2}_[0-9]{2}$/;
const PRESENCE_DEVICE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

const PROFILE_EXACT_KEYS = Object.freeze([
  'schemaVersion',
  'kdf',
  'iter',
  'saltB64',
  'verifierIvB64',
  'verifierCiphertextB64',
  'createdAt',
  'updatedAt'
]);
const PROFILE_CLIENT_KEYS = Object.freeze([
  'schemaVersion',
  'kdf',
  'iter',
  'saltB64',
  'verifierIvB64',
  'verifierCiphertextB64'
]);
const VAULT_EXACT_KEYS = Object.freeze([
  'schemaVersion',
  'kdf',
  'iter',
  'saltB64',
  'ivB64',
  'ciphertextB64',
  'clientDevice',
  'revision',
  'updatedAt'
]);
const VAULT_CLIENT_KEYS = Object.freeze([
  'schemaVersion',
  'kdf',
  'iter',
  'saltB64',
  'ivB64',
  'ciphertextB64',
  'clientDevice',
  'revision'
]);
const PRESENCE_REQUIRED_KEYS = Object.freeze(['schemaVersion', 'clientDevice', 'activeAt', 'isActive']);
const PRESENCE_CLIENT_REQUIRED_KEYS = Object.freeze(['schemaVersion', 'clientDevice', 'isActive']);
const PRESENCE_ALLOWED_KEYS = Object.freeze([
  'schemaVersion',
  'clientDevice',
  'activeAt',
  'isActive',
  'ivB64',
  'ciphertextB64'
]);
const PRESENCE_CLIENT_ALLOWED_KEYS = Object.freeze([
  'schemaVersion',
  'clientDevice',
  'isActive',
  'ivB64',
  'ciphertextB64'
]);

/**
 * @param {unknown} obj
 * @returns {obj is Record<string, any>}
 */
function isPlainObject(obj) {
  return obj !== null && typeof obj === 'object' && !Array.isArray(obj);
}

/**
 * Asserts an object contains the exact allowed key set (no missing, no extra).
 * @param {unknown} obj
 * @param {readonly string[]} expectedKeys
 */
export function assertExactKeys(obj, expectedKeys) {
  if (!isPlainObject(obj)) {
    throw new TypeError('Expected a plain object.');
  }
  const actual = Object.keys(obj);
  const expectedSet = new Set(expectedKeys);
  const actualSet = new Set(actual);
  const missing = expectedKeys.filter((k) => !actualSet.has(k));
  const extra = actual.filter((k) => !expectedSet.has(k));
  if (missing.length > 0 || extra.length > 0) {
    throw new TypeError(
      `Object keys mismatch. Missing: [${missing.join(', ')}]; Extra: [${extra.join(', ')}].`
    );
  }
}

/**
 * Validates canonical RFC 4648 standard Base64 (with '=' padding, zero whitespace, no URL-safe chars).
 * @param {unknown} value
 * @param {number} minLen
 * @param {number} maxLen
 * @returns {boolean}
 */
export function isValidStandardBase64(value, minLen, maxLen) {
  if (typeof value !== 'string') return false;
  if (value.length < minLen || value.length > maxLen) return false;
  if (value.length % 4 !== 0) return false;
  return STRICT_STD_B64_RE.test(value);
}

/**
 * Matches firestore.rules isValidBase64 (standard or URL-safe, no whitespace).
 * @param {unknown} value
 * @param {number} minLen
 * @param {number} maxLen
 * @returns {boolean}
 */
export function isValidBase64FirestoreCompat(value, minLen, maxLen) {
  return (
    typeof value === 'string' &&
    value.length >= minLen &&
    value.length <= maxLen &&
    FIRESTORE_COMPAT_B64_RE.test(value)
  );
}

/**
 * Checks whether a timestamp field value is present and plausible (Date, ISO string, finite ms, or REQUEST_TIME sentinel object).
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidTimestampValue(value) {
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (typeof value === 'string' && value.length > 0) {
    return value === 'REQUEST_TIME' || !Number.isNaN(Date.parse(value));
  }
  if (isPlainObject(value) && value.setToServerValue === 'REQUEST_TIME') return true;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return true;
  return false;
}

/**
 * @param {unknown} device
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateClientDevice(device) {
  if (typeof device === 'string' && CLIENT_DEVICE_SET.has(device)) {
    return { valid: true, errors: [] };
  }
  return {
    valid: false,
    errors: [`clientDevice must be one of ${VALID_CLIENT_DEVICES.join(', ')}.`]
  };
}

/**
 * Validates vault doc ID format AND real Gregorian calendar date for log_YYYY_MM_DD.
 * @param {unknown} docId
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateVaultDocId(docId) {
  if (typeof docId !== 'string') {
    return { valid: false, errors: ['vault docId must be a string.'] };
  }
  if (docId === 'state_current' || docId === 'rules_v1') {
    return { valid: true, errors: [] };
  }
  if (!VAULT_LOG_ID_RE.test(docId)) {
    return {
      valid: false,
      errors: ['vault docId must be "state_current", "rules_v1", or match ^log_YYYY_MM_DD$.']
    };
  }
  const datePart = docId.slice(4);
  if (!isValidCalendarDateKey(datePart)) {
    return {
      valid: false,
      errors: [`vault log docId contains an invalid calendar date: ${datePart}.`]
    };
  }
  return { valid: true, errors: [] };
}

/**
 * @param {unknown} deviceId
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePresenceDeviceId(deviceId) {
  if (typeof deviceId === 'string' && PRESENCE_DEVICE_ID_RE.test(deviceId)) {
    return { valid: true, errors: [] };
  }
  return {
    valid: false,
    errors: ['presence deviceId must match ^[a-zA-Z0-9_-]{4,64}$.']
  };
}

/**
 * Validates shared KDF parameters for profile and vault documents.
 * @param {Record<string, any>} data
 * @param {string[]} errors
 */
function validateKdfParams(data, errors) {
  if (data.schemaVersion !== SCHEMA_VERSION || !Number.isInteger(data.schemaVersion)) {
    errors.push('schemaVersion must be integer 1.');
  }
  if (data.kdf !== KDF_ID) {
    errors.push(`kdf must be exact string "${KDF_ID}".`);
  }
  if (!Number.isInteger(data.iter) || data.iter < MIN_ITER || data.iter > MAX_ITER) {
    errors.push(`iter must be an integer in ${MIN_ITER}..${MAX_ITER}.`);
  }
  if (!isValidStandardBase64(data.saltB64, 16, 64)) {
    errors.push('saltB64 must be canonical standard Base64 with length 16..64.');
  }
}

/**
 * Validates exact key match and pushes descriptive errors.
 * @param {Record<string, any>} data
 * @param {readonly string[]} expectedKeys
 * @param {string[]} errors
 */
function checkExactKeys(data, expectedKeys, errors) {
  const actualKeys = Object.keys(data);
  const expectedSet = new Set(expectedKeys);
  const actualSet = new Set(actualKeys);
  for (const key of expectedKeys) {
    if (!actualSet.has(key)) errors.push(`Missing required key: ${key}.`);
  }
  for (const key of actualKeys) {
    if (!expectedSet.has(key)) errors.push(`Unexpected extra key: ${key}.`);
  }
}

/**
 * Validates users/{uid}/meta/profile (exact 8 keys, or 6 client keys before :commit transforms).
 * @param {unknown} doc
 * @param {{ requireTimestamps?: boolean }} [options]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateProfileDoc(doc, options = {}) {
  const requireTimestamps = options.requireTimestamps !== false;
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(doc)) {
    return { valid: false, errors: ['profile document must be a plain object.'] };
  }
  checkExactKeys(doc, requireTimestamps ? PROFILE_EXACT_KEYS : PROFILE_CLIENT_KEYS, errors);
  validateKdfParams(doc, errors);

  if (!isValidStandardBase64(doc.verifierIvB64, 12, 32)) {
    errors.push('verifierIvB64 must be canonical standard Base64 with length 12..32.');
  }
  if (!isValidStandardBase64(doc.verifierCiphertextB64, 16, 256)) {
    errors.push('verifierCiphertextB64 must be canonical standard Base64 with length 16..256.');
  }
  if (requireTimestamps) {
    if (!isValidTimestampValue(doc.createdAt)) {
      errors.push('createdAt must be a valid timestamp / REQUEST_TIME.');
    }
    if (!isValidTimestampValue(doc.updatedAt)) {
      errors.push('updatedAt must be a valid timestamp / REQUEST_TIME.');
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates users/{uid}/vault/{docId} (exact 9 keys, or 8 client keys before :commit transforms).
 * @param {unknown} doc
 * @param {{ requireTimestamps?: boolean, previousRevision?: number, docId?: string }} [options]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateVaultDoc(doc, options = {}) {
  const requireTimestamps = options.requireTimestamps !== false;
  /** @type {string[]} */
  const errors = [];
  if (options.docId !== undefined) {
    const idCheck = validateVaultDocId(options.docId);
    errors.push(...idCheck.errors);
  }
  if (!isPlainObject(doc)) {
    errors.push('vault document must be a plain object.');
    return { valid: false, errors };
  }
  checkExactKeys(doc, requireTimestamps ? VAULT_EXACT_KEYS : VAULT_CLIENT_KEYS, errors);
  validateKdfParams(doc, errors);

  if (!isValidStandardBase64(doc.ivB64, 12, 32)) {
    errors.push('ivB64 must be canonical standard Base64 with length 12..32.');
  }
  if (!isValidStandardBase64(doc.ciphertextB64, 16, 700_000)) {
    errors.push('ciphertextB64 must be canonical standard Base64 with length 16..700000.');
  }
  const deviceCheck = validateClientDevice(doc.clientDevice);
  errors.push(...deviceCheck.errors);

  if (
    !Number.isSafeInteger(doc.revision) ||
    doc.revision < 1 ||
    doc.revision > MAX_SAFE_REVISION
  ) {
    errors.push(`revision must be an integer in 1..${MAX_SAFE_REVISION}.`);
  } else if (options.previousRevision !== undefined) {
    const prev = options.previousRevision;
    if (!Number.isSafeInteger(prev) || prev < 1) {
      errors.push('previousRevision must be a safe integer >= 1.');
    } else if (doc.revision < prev || doc.revision > prev + MAX_REVISION_JUMP) {
      errors.push(
        `revision update (${doc.revision}) must be in [${prev}, ${prev + MAX_REVISION_JUMP}].`
      );
    }
  }
  if (requireTimestamps && !isValidTimestampValue(doc.updatedAt)) {
    errors.push('updatedAt must be a valid timestamp / REQUEST_TIME.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates users/{uid}/presence/{deviceId} (4 required, optional paired ivB64 + ciphertextB64).
 * @param {unknown} doc
 * @param {{ requireTimestamps?: boolean, deviceId?: string }} [options]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePresenceDoc(doc, options = {}) {
  const requireTimestamps = options.requireTimestamps !== false;
  /** @type {string[]} */
  const errors = [];
  if (options.deviceId !== undefined) {
    const idCheck = validatePresenceDeviceId(options.deviceId);
    errors.push(...idCheck.errors);
  }
  if (!isPlainObject(doc)) {
    errors.push('presence document must be a plain object.');
    return { valid: false, errors };
  }

  const required = requireTimestamps ? PRESENCE_REQUIRED_KEYS : PRESENCE_CLIENT_REQUIRED_KEYS;
  const allowedSet = new Set(requireTimestamps ? PRESENCE_ALLOWED_KEYS : PRESENCE_CLIENT_ALLOWED_KEYS);
  for (const key of required) {
    if (!(key in doc)) errors.push(`Missing required key: ${key}.`);
  }
  for (const key of Object.keys(doc)) {
    if (!allowedSet.has(key)) errors.push(`Unexpected extra key: ${key}.`);
  }

  if (doc.schemaVersion !== SCHEMA_VERSION || !Number.isInteger(doc.schemaVersion)) {
    errors.push('schemaVersion must be integer 1.');
  }
  const deviceCheck = validateClientDevice(doc.clientDevice);
  errors.push(...deviceCheck.errors);

  if (requireTimestamps && !isValidTimestampValue(doc.activeAt)) {
    errors.push('activeAt must be a valid timestamp / REQUEST_TIME.');
  }
  if (typeof doc.isActive !== 'boolean') {
    errors.push('isActive must be a boolean.');
  }

  const hasIv = 'ivB64' in doc && doc.ivB64 !== undefined;
  const hasCt = 'ciphertextB64' in doc && doc.ciphertextB64 !== undefined;
  if (hasIv !== hasCt) {
    errors.push('ivB64 and ciphertextB64 must be provided together (both or neither).');
  } else if (hasIv && hasCt) {
    if (!isValidStandardBase64(doc.ivB64, 12, 32)) {
      errors.push('ivB64 must be canonical standard Base64 with length 12..32.');
    }
    if (!isValidStandardBase64(doc.ciphertextB64, 16, 4_096)) {
      errors.push('ciphertextB64 must be canonical standard Base64 with length 16..4096.');
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates a decrypted CustomRule entry inside rules_v1.
 * @param {unknown} rule
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateCustomRule(rule) {
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(rule)) {
    return { valid: false, errors: ['customRule must be a plain object.'] };
  }
  if (typeof rule.id !== 'string' || rule.id.trim().length < 2 || rule.id.length > 80) {
    errors.push('id must be a string of length 2..80.');
  }
  if (typeof rule.title !== 'string' || rule.title.trim().length === 0 || rule.title.length > 120) {
    errors.push('title must be a non-empty string up to 120 chars.');
  }
  if (!PILLAR_SET.has(rule.pillar)) {
    errors.push(`pillar must be one of ${VALID_PILLARS.join(', ')}.`);
  }
  if (!TRIGGER_TYPE_SET.has(rule.triggerType)) {
    errors.push(`triggerType must be one of ${VALID_TRIGGER_TYPES.join(', ')}.`);
  }
  if (rule.schedule !== null && rule.schedule !== undefined) {
    if (!isPlainObject(rule.schedule)) {
      errors.push('schedule must be an object or null.');
    } else {
      if (
        !Array.isArray(rule.schedule.days) ||
        rule.schedule.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
      ) {
        errors.push('schedule.days must be an array of integers 0..6.');
      }
      try {
        parseHHMM(rule.schedule.start);
        parseHHMM(rule.schedule.end);
      } catch {
        errors.push('schedule.start and schedule.end must be valid HH:MM 24h strings.');
      }
    }
  }
  if (!Array.isArray(rule.matchTargets) || rule.matchTargets.some((t) => typeof t !== 'string')) {
    errors.push('matchTargets must be an array of strings.');
  }
  if (
    rule.intervalMin !== null &&
    rule.intervalMin !== undefined &&
    (!Number.isInteger(rule.intervalMin) || rule.intervalMin < 1 || rule.intervalMin > 1440)
  ) {
    errors.push('intervalMin must be null or integer 1..1440.');
  }
  if (!Number.isInteger(rule.pauseSeconds) || rule.pauseSeconds < 0 || rule.pauseSeconds > 600) {
    errors.push('pauseSeconds must be an integer 0..600.');
  }
  if (!Number.isInteger(rule.cooldownMin) || rule.cooldownMin < 0 || rule.cooldownMin > 1440) {
    errors.push('cooldownMin must be an integer 0..1440.');
  }
  if (!SEVERITY_SET.has(rule.severity)) {
    errors.push(`severity must be one of ${VALID_SEVERITIES.join(', ')}.`);
  }
  if (typeof rule.promptMessage !== 'string' || rule.promptMessage.length > 400) {
    errors.push('promptMessage must be a string up to 400 chars.');
  }
  if (typeof rule.recoveryFix !== 'string' || rule.recoveryFix.length > 400) {
    errors.push('recoveryFix must be a string up to 400 chars.');
  }
  if (typeof rule.enabled !== 'boolean') {
    errors.push('enabled must be a boolean.');
  }
  if (!Number.isFinite(rule.updatedAtMs) || rule.updatedAtMs < 0) {
    errors.push('updatedAtMs must be a non-negative finite number.');
  }
  if (typeof rule.deleted !== 'boolean') {
    errors.push('deleted must be a boolean.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates decrypted state_current plaintext payload.
 * @param {unknown} payload
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateStatePayload(payload) {
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ['state payload must be a plain object.'] };
  }
  if (payload.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion must be 1.');
  if (!isValidIsoDate(payload.dateKey)) errors.push('dateKey must be a valid YYYY-MM-DD calendar date.');
  if (!Number.isInteger(payload.streakDays) || payload.streakDays < 0) {
    errors.push('streakDays must be a non-negative integer.');
  }
  if (!Number.isInteger(payload.glowUpDay) || payload.glowUpDay < 1) {
    errors.push('glowUpDay must be an integer >= 1.');
  }
  if (!Number.isInteger(payload.waterMl) || payload.waterMl < 0 || payload.waterMl > 20_000) {
    errors.push('waterMl must be an integer in 0..20000.');
  }
  if (!Number.isInteger(payload.steps) || payload.steps < 0 || payload.steps > 200_000) {
    errors.push('steps must be an integer in 0..200000.');
  }
  if (!isPlainObject(payload.meals)) {
    errors.push('meals must be an object.');
  } else {
    for (const k of ['breakfast', 'lunch', 'dinner', 'lateNightLocked']) {
      if (typeof payload.meals[k] !== 'boolean') errors.push(`meals.${k} must be boolean.`);
    }
  }
  if (!isPlainObject(payload.workout)) {
    errors.push('workout must be an object.');
  } else {
    if (typeof payload.workout.completedToday !== 'boolean') errors.push('workout.completedToday must be boolean.');
    if (payload.workout.lastCompletedDate !== null && !isValidIsoDate(payload.workout.lastCompletedDate)) {
      errors.push('workout.lastCompletedDate must be null or valid YYYY-MM-DD.');
    }
    if (!Number.isInteger(payload.workout.missedStreak) || payload.workout.missedStreak < 0) {
      errors.push('workout.missedStreak must be a non-negative integer.');
    }
    if (typeof payload.workout.workoutId !== 'string' || payload.workout.workoutId.length === 0) {
      errors.push('workout.workoutId must be a non-empty string.');
    }
  }
  if (!isPlainObject(payload.skincare)) {
    errors.push('skincare must be an object.');
  } else {
    for (const k of ['amDone', 'spfReapplied', 'postWorkoutWash', 'pmDone']) {
      if (typeof payload.skincare[k] !== 'boolean') errors.push(`skincare.${k} must be boolean.`);
    }
    if (!Number.isInteger(payload.skincare.lipBalmCount) || payload.skincare.lipBalmCount < 0) {
      errors.push('skincare.lipBalmCount must be a non-negative integer.');
    }
  }
  if (!isPlainObject(payload.hair)) {
    errors.push('hair must be an object.');
  } else {
    if (payload.hair.lastWashDate !== null && !isValidIsoDate(payload.hair.lastWashDate)) {
      errors.push('hair.lastWashDate must be null or valid YYYY-MM-DD.');
    }
    if (payload.hair.lastPillowcaseDate !== null && !isValidIsoDate(payload.hair.lastPillowcaseDate)) {
      errors.push('hair.lastPillowcaseDate must be null or valid YYYY-MM-DD.');
    }
  }
  if (!isPlainObject(payload.oral)) {
    errors.push('oral must be an object.');
  } else {
    for (const k of ['amBrush', 'tongueClean', 'pmBrush', 'floss']) {
      if (typeof payload.oral[k] !== 'boolean') errors.push(`oral.${k} must be boolean.`);
    }
  }
  if (!isPlainObject(payload.sleep)) {
    errors.push('sleep must be an object.');
  } else {
    if (
      payload.sleep.wakeCompletedAtMs !== null &&
      (!Number.isFinite(payload.sleep.wakeCompletedAtMs) || payload.sleep.wakeCompletedAtMs < 0)
    ) {
      errors.push('sleep.wakeCompletedAtMs must be null or non-negative number.');
    }
    if (!Number.isInteger(payload.sleep.firstPickupBlocked) || payload.sleep.firstPickupBlocked < 0) {
      errors.push('sleep.firstPickupBlocked must be a non-negative integer.');
    }
    if (typeof payload.sleep.windDownStarted !== 'boolean') {
      errors.push('sleep.windDownStarted must be boolean.');
    }
    if (
      payload.sleep.lastSleepAnchorHit !== null &&
      !isValidIsoDate(payload.sleep.lastSleepAnchorHit) &&
      typeof payload.sleep.lastSleepAnchorHit !== 'boolean'
    ) {
      errors.push('sleep.lastSleepAnchorHit must be null, boolean, or valid YYYY-MM-DD.');
    }
  }
  if (!isPlainObject(payload.eyeCare)) {
    errors.push('eyeCare must be an object.');
  } else {
    if (!Number.isInteger(payload.eyeCare.breaksCompleted) || payload.eyeCare.breaksCompleted < 0) {
      errors.push('eyeCare.breaksCompleted must be a non-negative integer.');
    }
    if (!Number.isInteger(payload.eyeCare.darkRoomWarnings) || payload.eyeCare.darkRoomWarnings < 0) {
      errors.push('eyeCare.darkRoomWarnings must be a non-negative integer.');
    }
  }
  if (!isPlainObject(payload.posture)) {
    errors.push('posture must be an object.');
  } else {
    if (!Number.isInteger(payload.posture.standBreaks) || payload.posture.standBreaks < 0) {
      errors.push('posture.standBreaks must be a non-negative integer.');
    }
  }
  if (!Number.isFinite(payload.updatedAtMs) || payload.updatedAtMs < 0) {
    errors.push('updatedAtMs must be a non-negative finite number.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates decrypted rules_v1 plaintext payload.
 * @param {unknown} payload
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateRulesPayload(payload) {
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ['rules payload must be a plain object.'] };
  }
  if (payload.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion must be 1.');
  if (!isPlainObject(payload.anchors)) {
    errors.push('anchors must be an object.');
  } else {
    for (const k of ['wake', 'eatStart', 'eatEnd', 'windDown', 'sleep']) {
      try {
        parseHHMM(payload.anchors[k]);
      } catch {
        errors.push(`anchors.${k} must be a valid HH:MM 24h string.`);
      }
    }
    if (typeof payload.anchors.timezone !== 'string' || payload.anchors.timezone.length === 0) {
      errors.push('anchors.timezone must be a non-empty IANA timezone string.');
    }
  }
  if (!SKIN_TYPE_SET.has(payload.skinType)) {
    errors.push(`skinType must be one of ${VALID_SKIN_TYPES.join(', ')}.`);
  }
  if (!Number.isInteger(payload.waterTargetMl) || payload.waterTargetMl < 500 || payload.waterTargetMl > 8000) {
    errors.push('waterTargetMl must be an integer 500..8000.');
  }
  if (!Number.isInteger(payload.stepsTarget) || payload.stepsTarget < 500 || payload.stepsTarget > 50_000) {
    errors.push('stepsTarget must be an integer 500..50000.');
  }
  if (!Number.isInteger(payload.hairWashEveryDays) || payload.hairWashEveryDays < 1 || payload.hairWashEveryDays > 14) {
    errors.push('hairWashEveryDays must be an integer 1..14.');
  }
  if (
    !Number.isInteger(payload.pillowcaseEveryDays) ||
    payload.pillowcaseEveryDays < 1 ||
    payload.pillowcaseEveryDays > 30
  ) {
    errors.push('pillowcaseEveryDays must be an integer 1..30.');
  }
  if (!Array.isArray(payload.quietHours)) {
    errors.push('quietHours must be an array.');
  } else {
    payload.quietHours.forEach((qh, idx) => {
      if (!isPlainObject(qh)) {
        errors.push(`quietHours[${idx}] must be an object.`);
        return;
      }
      if (!Array.isArray(qh.days) || qh.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
        errors.push(`quietHours[${idx}].days must be integers 0..6.`);
      }
      try {
        parseHHMM(qh.start);
        parseHHMM(qh.end);
      } catch {
        errors.push(`quietHours[${idx}] start/end must be HH:MM.`);
      }
    });
  }
  if (!Array.isArray(payload.monitoredApps) || payload.monitoredApps.some((a) => typeof a !== 'string')) {
    errors.push('monitoredApps must be an array of strings.');
  }
  if (!Array.isArray(payload.monitoredDomains) || payload.monitoredDomains.some((d) => typeof d !== 'string')) {
    errors.push('monitoredDomains must be an array of strings.');
  }
  if (!Array.isArray(payload.customRules)) {
    errors.push('customRules must be an array.');
  } else {
    payload.customRules.forEach((rule, idx) => {
      const check = validateCustomRule(rule);
      for (const err of check.errors) {
        errors.push(`customRules[${idx}]: ${err}`);
      }
    });
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates decrypted log_YYYY_MM_DD plaintext payload.
 * @param {unknown} payload
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateDailyLogPayload(payload) {
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ['daily log payload must be a plain object.'] };
  }
  if (payload.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion must be 1.');
  if (!isValidIsoDate(payload.date)) errors.push('date must be a valid YYYY-MM-DD calendar date.');
  if (typeof payload.timezone !== 'string' || payload.timezone.length === 0) {
    errors.push('timezone must be a non-empty string.');
  }
  if (!Array.isArray(payload.events)) {
    errors.push('events must be an array.');
  } else {
    payload.events.forEach((ev, idx) => {
      if (!isPlainObject(ev)) {
        errors.push(`events[${idx}] must be an object.`);
        return;
      }
      if (typeof ev.eventId !== 'string' || ev.eventId.length < 4 || ev.eventId.length > 80) {
        errors.push(`events[${idx}].eventId must be a string of length 4..80.`);
      }
      if (!Number.isFinite(ev.tsMs) || ev.tsMs < 0) {
        errors.push(`events[${idx}].tsMs must be a non-negative finite number.`);
      }
      if (!PILLAR_SET.has(ev.pillar)) {
        errors.push(`events[${idx}].pillar is invalid.`);
      }
      if (!EVENT_TYPE_SET.has(ev.type)) {
        errors.push(`events[${idx}].type is invalid.`);
      }
      if (typeof ev.trigger !== 'string' || ev.trigger.length === 0) {
        errors.push(`events[${idx}].trigger must be a non-empty string.`);
      }
      if (!CLIENT_DEVICE_SET.has(ev.sourceDevice)) {
        errors.push(`events[${idx}].sourceDevice is invalid.`);
      }
      if (!SEVERITY_SET.has(ev.severity)) {
        errors.push(`events[${idx}].severity is invalid.`);
      }
      if (ev.note !== undefined && (typeof ev.note !== 'string' || ev.note.length > 500)) {
        errors.push(`events[${idx}].note must be a string <= 500 chars.`);
      }
    });
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates optional tiny encrypted status JSON inside presence/{deviceId}.
 * Must never contain raw app names, URLs, or screenshots.
 * @param {unknown} payload
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePresenceStatusPayload(payload) {
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ['presence status payload must be a plain object.'] };
  }
  if (payload.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion must be 1.');
  if (typeof payload.activeAnchor !== 'string' || payload.activeAnchor.length > 40) {
    errors.push('activeAnchor must be a string up to 40 chars.');
  }
  if (typeof payload.label !== 'string' || payload.label.length > 60) {
    errors.push('label must be a string up to 60 chars.');
  }
  if (!Number.isFinite(payload.updatedAtMs) || payload.updatedAtMs < 0) {
    errors.push('updatedAtMs must be a non-negative finite number.');
  }
  return { valid: errors.length === 0, errors };
}
