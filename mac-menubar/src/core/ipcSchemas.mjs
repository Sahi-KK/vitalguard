/**
 * VitalGuard Strict Runtime IPC Schema & Sender Validator
 * Zero electron imports. Allowlist-only channels, rejects prototype pollution,
 * oversized payloads, invalid sender origins, and any image/pixel data fields.
 */

import { CATALOG, VALID_PILLARS, VALID_SKIN_TYPES, parseHHMM } from '../vendor/lib/index.mjs';
import { isValidBaseline } from './postureMath.mjs';

export const MAX_IPC_JSON_BYTES = 16 * 1024;
export const MAX_BACKUP_IMPORT_BYTES = 5 * 1024 * 1024;

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_MEDIA_KEYS = new Set([
  'image',
  'images',
  'frame',
  'frames',
  'pixels',
  'rgba',
  'dataUrl',
  'dataURL',
  'blob',
  'base64Image',
  'screenshot',
  'video'
]);

const QUICK_ACTIONS = new Set([
  'water_250',
  'water_500',
  'hands_off_face',
  'hands_off_scalp',
  'lip_balm',
  'eye_break_done',
  'stand_break_done',
  'meal_breakfast',
  'meal_lunch',
  'meal_dinner',
  'toggle_late_night_lock',
  'skin_am',
  'skin_spf',
  'skin_post_workout',
  'skin_pm',
  'oral_am',
  'oral_tongue',
  'oral_pm',
  'oral_floss',
  'hair_wash',
  'hair_pillowcase',
  'wake_mission_done',
  'wind_down_start',
  'workout_done',
  'breathing_done',
  'log_slip',
  'recovery_done'
]);

const PILLAR_SET = new Set(VALID_PILLARS);
const SKIN_TYPE_SET = new Set(VALID_SKIN_TYPES);
const THEME_SET = new Set(['light', 'dark', 'system']);
const POSTURE_STATUS_SET = new Set(['ok', 'warning', 'no_subject']);
const POSTURE_WARNING_SET = new Set(['dark_room', 'too_close', 'slouching']);

export const ALLOWED_PUSH_EVENTS = Object.freeze([
  'state:changed',
  'vault:locked',
  'notification:action',
  'dimmer:countdown',
  'sync:status'
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function scanObjectSafety(node, depth = 0) {
  if (depth > 6) return 'Payload nesting depth exceeded.';
  if (node === null || node === undefined) return null;
  if (typeof node === 'function' || typeof node === 'symbol' || typeof node === 'bigint') {
    return 'Unsupported payload value type.';
  }
  if (typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    if (node.length > 200) return 'Array length limit exceeded.';
    for (const item of node) {
      const err = scanObjectSafety(item, depth + 1);
      if (err) return err;
    }
    return null;
  }
  for (const key of Object.keys(node)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) return `Forbidden key detected: ${key}.`;
    const err = scanObjectSafety(node[key], depth + 1);
    if (err) return err;
  }
  return null;
}

function checkAllowedKeys(obj, allowed) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      return `Unexpected field: ${k}.`;
    }
  }
  return null;
}

function validateNoPayload(payload) {
  if (payload === undefined || payload === null) return { valid: true };
  if (isPlainObject(payload) && Object.keys(payload).length === 0) return { valid: true };
  return { valid: false, error: 'This channel accepts no payload.' };
}

function validatePassphrase(payload, allowOptions = false) {
  if (!isPlainObject(payload)) return { valid: false, error: 'Expected object payload.' };
  const allowed = allowOptions ? new Set(['passphrase', 'skinType', 'anchors']) : new Set(['passphrase']);
  const extraErr = checkAllowedKeys(payload, allowed);
  if (extraErr) return { valid: false, error: extraErr };
  if (typeof payload.passphrase !== 'string' || payload.passphrase.length === 0 || payload.passphrase.length > 256) {
    return { valid: false, error: 'Passphrase must be a non-empty string up to 256 chars.' };
  }
  if (allowOptions && payload.skinType !== undefined && !SKIN_TYPE_SET.has(payload.skinType)) {
    return { valid: false, error: 'Invalid skinType.' };
  }
  if (allowOptions && payload.anchors !== undefined) {
    const aErr = validateAnchorsObject(payload.anchors);
    if (aErr) return { valid: false, error: aErr };
  }
  return { valid: true };
}

function validateAnchorsObject(anchors) {
  if (!isPlainObject(anchors)) return 'anchors must be an object.';
  const allowed = new Set(['wake', 'eatStart', 'eatEnd', 'windDown', 'sleep', 'timezone']);
  const extraErr = checkAllowedKeys(anchors, allowed);
  if (extraErr) return extraErr;
  for (const k of ['wake', 'eatStart', 'eatEnd', 'windDown', 'sleep']) {
    if (anchors[k] !== undefined) {
      try {
        parseHHMM(anchors[k]);
      } catch {
        return `Invalid HH:MM for anchors.${k}.`;
      }
    }
  }
  if (anchors.timezone !== undefined && (typeof anchors.timezone !== 'string' || anchors.timezone.length < 3 || anchors.timezone.length > 64)) {
    return 'Invalid timezone string.';
  }
  return null;
}

const CHANNEL_VALIDATORS = Object.freeze({
  'vault:getStatus': validateNoPayload,
  'vault:create': (p) => validatePassphrase(p, true),
  'vault:unlock': (p) => validatePassphrase(p, false),
  'vault:lock': validateNoPayload,
  'vault:getSnapshot': validateNoPayload,

  'vault:quickAction': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['action', 'pillar', 'trigger', 'note', 'amountMl']));
    if (extraErr) return { valid: false, error: extraErr };
    if (typeof p.action !== 'string' || !QUICK_ACTIONS.has(p.action)) {
      return { valid: false, error: 'Unsupported quick action.' };
    }
    if (p.pillar !== undefined && !PILLAR_SET.has(p.pillar)) {
      return { valid: false, error: 'Invalid pillar.' };
    }
    if (p.trigger !== undefined && (typeof p.trigger !== 'string' || p.trigger.length > 64)) {
      return { valid: false, error: 'Invalid trigger string.' };
    }
    if (p.note !== undefined && (typeof p.note !== 'string' || p.note.length > 240)) {
      return { valid: false, error: 'Note must be <= 240 chars.' };
    }
    if (p.amountMl !== undefined && (!Number.isInteger(p.amountMl) || p.amountMl < 50 || p.amountMl > 2000)) {
      return { valid: false, error: 'amountMl must be integer 50..2000.' };
    }
    return { valid: true };
  },

  'vault:startQuietMode': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['minutes', 'label']));
    if (extraErr) return { valid: false, error: extraErr };
    if (!Number.isInteger(p.minutes) || p.minutes < 0 || p.minutes > 240) {
      return { valid: false, error: 'minutes must be integer 0..240.' };
    }
    if (p.label !== undefined && (typeof p.label !== 'string' || p.label.length > 40)) {
      return { valid: false, error: 'label must be <= 40 chars.' };
    }
    return { valid: true };
  },

  'vault:saveSettings': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const allowed = new Set([
      'skinType',
      'anchors',
      'waterTargetMl',
      'stepsTarget',
      'hairWashEveryDays',
      'pillowcaseEveryDays',
      'autoLockMinutes',
      'privacyHideTitle',
      'privacyHideDetails',
      'theme',
      'dimmerEnabled',
      'launchAtLogin',
      'showDockWhenOpen',
      'watchdogEnabled',
      'pinned'
    ]);
    const extraErr = checkAllowedKeys(p, allowed);
    if (extraErr) return { valid: false, error: extraErr };
    if (p.skinType !== undefined && !SKIN_TYPE_SET.has(p.skinType)) return { valid: false, error: 'Invalid skinType.' };
    if (p.anchors !== undefined) {
      const aErr = validateAnchorsObject(p.anchors);
      if (aErr) return { valid: false, error: aErr };
    }
    if (p.waterTargetMl !== undefined && (!Number.isInteger(p.waterTargetMl) || p.waterTargetMl < 500 || p.waterTargetMl > 8000)) {
      return { valid: false, error: 'waterTargetMl must be integer 500..8000.' };
    }
    if (p.stepsTarget !== undefined && (!Number.isInteger(p.stepsTarget) || p.stepsTarget < 500 || p.stepsTarget > 50_000)) {
      return { valid: false, error: 'stepsTarget must be integer 500..50000.' };
    }
    if (p.hairWashEveryDays !== undefined && (!Number.isInteger(p.hairWashEveryDays) || p.hairWashEveryDays < 1 || p.hairWashEveryDays > 14)) {
      return { valid: false, error: 'hairWashEveryDays must be integer 1..14.' };
    }
    if (p.pillowcaseEveryDays !== undefined && (!Number.isInteger(p.pillowcaseEveryDays) || p.pillowcaseEveryDays < 1 || p.pillowcaseEveryDays > 30)) {
      return { valid: false, error: 'pillowcaseEveryDays must be integer 1..30.' };
    }
    if (p.autoLockMinutes !== undefined && (!Number.isInteger(p.autoLockMinutes) || p.autoLockMinutes < 1 || p.autoLockMinutes > 120)) {
      return { valid: false, error: 'autoLockMinutes must be integer 1..120.' };
    }
    if (p.theme !== undefined && !THEME_SET.has(p.theme)) return { valid: false, error: 'Invalid theme.' };
    for (const boolKey of ['privacyHideTitle', 'privacyHideDetails', 'dimmerEnabled', 'launchAtLogin', 'showDockWhenOpen', 'watchdogEnabled', 'pinned']) {
      if (p[boolKey] !== undefined && typeof p[boolKey] !== 'boolean') {
        return { valid: false, error: `${boolKey} must be boolean.` };
      }
    }
    return { valid: true };
  },

  'vault:saveSyncConfig': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const allowed = new Set(['enabled', 'apiKey', 'projectId', 'email', 'password', 'mode']);
    const extraErr = checkAllowedKeys(p, allowed);
    if (extraErr) return { valid: false, error: extraErr };
    if (typeof p.enabled !== 'boolean') return { valid: false, error: 'enabled must be boolean.' };
    if (p.enabled) {
      if (typeof p.apiKey !== 'string' || p.apiKey.trim().length < 8 || p.apiKey.length > 200) {
        return { valid: false, error: 'Invalid Firebase apiKey.' };
      }
      if (typeof p.projectId !== 'string' || !/^[a-z0-9-]{3,64}$/.test(p.projectId.trim())) {
        return { valid: false, error: 'Invalid Firebase projectId.' };
      }
      if (p.email !== undefined && (typeof p.email !== 'string' || p.email.length > 180)) {
        return { valid: false, error: 'Invalid email.' };
      }
      if (p.password !== undefined && (typeof p.password !== 'string' || p.password.length > 256)) {
        return { valid: false, error: 'Invalid password length.' };
      }
      if (p.mode !== undefined && p.mode !== 'signin' && p.mode !== 'signup') {
        return { valid: false, error: 'mode must be signin or signup.' };
      }
    }
    return { valid: true };
  },

  'vault:syncNow': validateNoPayload,
  'vault:exportBackup': validateNoPayload,

  'vault:importBackup': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['json']));
    if (extraErr) return { valid: false, error: extraErr };
    if (p.json !== undefined && (typeof p.json !== 'string' || p.json.length === 0 || p.json.length > MAX_BACKUP_IMPORT_BYTES)) {
      return { valid: false, error: 'Backup JSON must be a non-empty string <= 5 MB.' };
    }
    return { valid: true };
  },

  'vault:wipeAll': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['confirm']));
    if (extraErr) return { valid: false, error: extraErr };
    if (p.confirm !== 'WIPE_VITALGUARD') {
      return { valid: false, error: 'Explicit wipe confirmation token required.' };
    }
    return { valid: true };
  },

  'posture:setCameraActive': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['active']));
    if (extraErr) return { valid: false, error: extraErr };
    if (typeof p.active !== 'boolean') return { valid: false, error: 'active must be boolean.' };
    return { valid: true };
  },

  'posture:saveCalibration': (p) => {
    if (p === null) return { valid: true }; // reset baseline
    if (!isPlainObject(p)) return { valid: false, error: 'Expected 3-float calibration object or null.' };
    if (!isValidBaseline(p)) {
      return { valid: false, error: 'Calibration must contain exact keys { baselineWidthRatio, baselineCenterY, calibratedAt } with valid numbers.' };
    }
    return { valid: true };
  },

  'posture:recordCheckResult': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    for (const k of Object.keys(p)) {
      if (FORBIDDEN_MEDIA_KEYS.has(k)) {
        return { valid: false, error: `Media/image key "${k}" is forbidden over IPC.` };
      }
    }
    const allowed = new Set(['status', 'isDarkRoom', 'warnings', 'checkedAt']);
    const extraErr = checkAllowedKeys(p, allowed);
    if (extraErr) return { valid: false, error: extraErr };
    if (!POSTURE_STATUS_SET.has(p.status)) return { valid: false, error: 'Invalid posture status.' };
    if (typeof p.isDarkRoom !== 'boolean') return { valid: false, error: 'isDarkRoom must be boolean.' };
    if (!Array.isArray(p.warnings) || p.warnings.length > 5 || p.warnings.some((w) => !POSTURE_WARNING_SET.has(w))) {
      return { valid: false, error: 'Invalid posture warnings array.' };
    }
    if (!Number.isFinite(p.checkedAt) || p.checkedAt < 0) {
      return { valid: false, error: 'Invalid checkedAt timestamp.' };
    }
    return { valid: true };
  },

  'ui:showDimmer': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['show', 'seconds']));
    if (extraErr) return { valid: false, error: extraErr };
    if (typeof p.show !== 'boolean') return { valid: false, error: 'show must be boolean.' };
    if (p.seconds !== undefined && (!Number.isInteger(p.seconds) || p.seconds < 5 || p.seconds > 60)) {
      return { valid: false, error: 'seconds must be integer 5..60.' };
    }
    return { valid: true };
  },

  'ui:hidePopover': validateNoPayload,

  'ui:setPinned': (p) => {
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['pinned']));
    if (extraErr) return { valid: false, error: extraErr };
    if (typeof p.pinned !== 'boolean') return { valid: false, error: 'pinned must be boolean.' };
    return { valid: true };
  },

  'ui:testNotification': (p) => {
    if (p === undefined || p === null) return { valid: true };
    if (!isPlainObject(p)) return { valid: false, error: 'Expected object payload.' };
    const extraErr = checkAllowedKeys(p, new Set(['templateId']));
    if (extraErr) return { valid: false, error: extraErr };
    if (p.templateId !== undefined && !CATALOG.coachTemplates?.[p.templateId]) {
      return { valid: false, error: 'Unknown coach templateId.' };
    }
    return { valid: true };
  },

  'ui:clearActiveNotification': validateNoPayload
});

export const ALLOWED_IPC_CHANNELS = Object.freeze(Object.keys(CHANNEL_VALIDATORS));

/**
 * @param {string} channel
 * @returns {boolean}
 */
export function isAllowedChannel(channel) {
  return typeof channel === 'string' && Object.prototype.hasOwnProperty.call(CHANNEL_VALIDATORS, channel);
}

/**
 * Verifies an IPC sender frame URL strictly matches the packaged renderer index.html file:// URL.
 * Rejects http/https/data/javascript origins, query-smuggled paths, and path traversal.
 * @param {string | undefined | null} senderUrl
 * @param {string} expectedRendererFileUrl
 * @returns {boolean}
 */
export function isAllowedSenderUrl(senderUrl, expectedRendererFileUrl) {
  if (typeof senderUrl !== 'string' || typeof expectedRendererFileUrl !== 'string') {
    return false;
  }
  if (senderUrl.includes('..') || senderUrl.includes('\\')) {
    return false;
  }
  let parsedSender;
  let parsedExpected;
  try {
    parsedSender = new URL(senderUrl);
    parsedExpected = new URL(expectedRendererFileUrl);
  } catch {
    return false;
  }
  if (parsedSender.protocol !== 'file:' || parsedExpected.protocol !== 'file:') {
    return false;
  }
  if (parsedSender.host !== parsedExpected.host) {
    return false;
  }
  // Ignore hash fragment (SPA routing safety) while requiring exact pathname match.
  return parsedSender.pathname === parsedExpected.pathname;
}

/**
 * Validates channel allowlist, payload size limit, prototype safety, and channel schema.
 * @param {string} channel
 * @param {unknown} payload
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateIpcPayload(channel, payload) {
  if (!isAllowedChannel(channel)) {
    return { valid: false, error: `Disallowed IPC channel: ${String(channel)}` };
  }
  if (payload !== undefined && payload !== null) {
    const safetyErr = scanObjectSafety(payload);
    if (safetyErr) return { valid: false, error: safetyErr };

    const maxBytes = channel === 'vault:importBackup' ? MAX_BACKUP_IMPORT_BYTES + 1024 : MAX_IPC_JSON_BYTES;
    try {
      const encoded = JSON.stringify(payload);
      if (encoded && encoded.length > maxBytes) {
        return { valid: false, error: `IPC payload exceeded ${maxBytes} bytes.` };
      }
    } catch {
      return { valid: false, error: 'IPC payload is not JSON-serializable.' };
    }
  }
  return CHANNEL_VALIDATORS[channel](payload);
}

/**
 * Full IPC guard asserting sender URL AND channel/payload schema.
 * @param {string} channel
 * @param {unknown} payload
 * @param {string | undefined | null} senderUrl
 * @param {string} expectedRendererFileUrl
 */
export function assertValidIpcCall(channel, payload, senderUrl, expectedRendererFileUrl) {
  if (!isAllowedSenderUrl(senderUrl, expectedRendererFileUrl)) {
    throw new Error('Blocked IPC request from untrusted sender origin.');
  }
  const check = validateIpcPayload(channel, payload);
  if (!check.valid) {
    throw new TypeError(check.error || 'Invalid IPC payload.');
  }
}
