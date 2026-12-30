/**
 * VitalGuard Canonical Offline Local Vault Format & Backup Helpers
 * Format: "vitalguard-local-vault-v1"
 * Zero external dependencies, pure ES2022.
 */

import { CATALOG } from './catalogData.mjs';
import { generateLocalUid } from './crypto.mjs';
import { DEFAULT_TIMEZONE, getIstIsoDate } from './istTime.mjs';
import {
  validatePresenceDoc,
  validateProfileDoc,
  validateVaultDoc,
  validateVaultDocId
} from './schemas.mjs';

export const LOCAL_VAULT_FORMAT = 'vitalguard-local-vault-v1';

const FORBIDDEN_SECRET_KEYS = Object.freeze([
  'passphrase',
  'password',
  'rawKey',
  'aesKey',
  'derivedKey',
  'keyBytes',
  'keyHex'
]);

/**
 * Creates a default initial state_current payload for today's IST date.
 * @param {string} [dateIso]
 * @param {number} [nowMs=Date.now()]
 */
export function createDefaultStatePayload(dateIso, nowMs = Date.now()) {
  const dateKey = dateIso ?? getIstIsoDate(nowMs, DEFAULT_TIMEZONE);
  return {
    schemaVersion: 1,
    dateKey,
    streakDays: 0,
    glowUpDay: 1,
    waterMl: 0,
    steps: 0,
    meals: {
      breakfast: false,
      lunch: false,
      dinner: false,
      lateNightLocked: false
    },
    workout: {
      completedToday: false,
      lastCompletedDate: null,
      missedStreak: 0,
      workoutId: CATALOG.workouts?.[0]?.id ?? 'workout_full_body_a'
    },
    skincare: {
      amDone: false,
      spfReapplied: false,
      postWorkoutWash: false,
      pmDone: false,
      lipBalmCount: 0
    },
    hair: {
      lastWashDate: null,
      lastPillowcaseDate: null
    },
    oral: {
      amBrush: false,
      tongueClean: false,
      pmBrush: false,
      floss: false
    },
    sleep: {
      wakeCompletedAtMs: null,
      firstPickupBlocked: 0,
      windDownStarted: false,
      lastSleepAnchorHit: null
    },
    eyeCare: {
      breaksCompleted: 0,
      darkRoomWarnings: 0
    },
    posture: {
      standBreaks: 0,
      lastCheckResult: null
    },
    updatedAtMs: nowMs
  };
}

/**
 * Creates a default rules_v1 payload aligned to the user's settled /grill-me anchors.
 * @param {number} [nowMs=Date.now()]
 */
export function createDefaultRulesPayload(nowMs = Date.now()) {
  const anchors = CATALOG.anchors ?? {};
  return {
    schemaVersion: 1,
    anchors: {
      wake: anchors.wake ?? '08:00',
      eatStart: anchors.eatStart ?? '09:00',
      eatEnd: anchors.eatEnd ?? '21:00',
      windDown: anchors.windDown ?? '23:15',
      sleep: anchors.sleep ?? '00:00',
      timezone: anchors.timezone ?? DEFAULT_TIMEZONE
    },
    skinType: anchors.skinType ?? 'oily_acne_prone',
    waterTargetMl: anchors.waterTargetMl ?? 2500,
    stepsTarget: anchors.stepsTarget ?? 8000,
    hairWashEveryDays: anchors.hairWashEveryDays ?? 3,
    pillowcaseEveryDays: anchors.pillowcaseEveryDays ?? 7,
    quietHours: [],
    monitoredApps: [...(CATALOG.monitoredDefaults?.androidPackages ?? [])],
    monitoredDomains: [...(CATALOG.monitoredDefaults?.domains ?? [])],
    allowInstagramDirect: true,
    enableQuickCommerce: false,
    educationalAllowlist: [],
    customRules: [],
    updatedAtMs: nowMs
  };
}

/**
 * Creates a default empty log_YYYY_MM_DD payload.
 * @param {string} [dateIso]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 */
export function createDefaultDailyLogPayload(dateIso, timezone = DEFAULT_TIMEZONE) {
  return {
    schemaVersion: 1,
    date: dateIso ?? getIstIsoDate(Date.now(), timezone),
    timezone,
    events: []
  };
}

/**
 * Wraps a profile envelope into the canonical vitalguard-local-vault-v1 container.
 * @param {{
 *   vaultUid?: string,
 *   cloudUid?: string | null,
 *   profile: { schemaVersion: 1, kdf: 'PBKDF2-SHA256', iter: number, saltB64: string, verifierIvB64: string, verifierCiphertextB64: string },
 *   createdAtMs?: number
 * }} params
 */
export function createEmptyLocalVault({ vaultUid, cloudUid = null, profile, createdAtMs = Date.now() }) {
  const check = validateProfileDoc(profile, { requireTimestamps: false });
  if (!check.valid) {
    throw new TypeError(`Invalid profile envelope for local vault: ${check.errors.join(' ')}`);
  }
  return {
    format: LOCAL_VAULT_FORMAT,
    vaultUid: vaultUid ?? generateLocalUid(),
    cloudUid: cloudUid ?? null,
    profile: {
      schemaVersion: profile.schemaVersion,
      kdf: profile.kdf,
      iter: profile.iter,
      saltB64: profile.saltB64,
      verifierIvB64: profile.verifierIvB64,
      verifierCiphertextB64: profile.verifierCiphertextB64,
      createdAtMs,
      updatedAtMs: createdAtMs
    },
    docs: {}
  };
}

/**
 * Strips local wrapper metadata fields so only exact Firestore-allowed client keys remain.
 * @param {'profile' | 'vault' | 'presence'} kind
 * @param {Record<string, any>} record
 */
export function stripLocalWrapperForCloud(kind, record) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('stripLocalWrapperForCloud expects a record object.');
  }
  if (kind === 'profile') {
    const out = {
      schemaVersion: record.schemaVersion,
      kdf: record.kdf,
      iter: record.iter,
      saltB64: record.saltB64,
      verifierIvB64: record.verifierIvB64,
      verifierCiphertextB64: record.verifierCiphertextB64
    };
    const check = validateProfileDoc(out, { requireTimestamps: false });
    if (!check.valid) {
      throw new TypeError(`Stripped profile invalid for cloud: ${check.errors.join(' ')}`);
    }
    return out;
  }
  if (kind === 'vault') {
    const env = record.envelope && typeof record.envelope === 'object' ? record.envelope : record;
    const out = {
      schemaVersion: env.schemaVersion,
      kdf: env.kdf,
      iter: env.iter,
      saltB64: env.saltB64,
      ivB64: env.ivB64,
      ciphertextB64: env.ciphertextB64,
      clientDevice: env.clientDevice,
      revision: env.revision
    };
    const check = validateVaultDoc(out, { requireTimestamps: false });
    if (!check.valid) {
      throw new TypeError(`Stripped vault envelope invalid for cloud: ${check.errors.join(' ')}`);
    }
    return out;
  }
  if (kind === 'presence') {
    /** @type {Record<string, any>} */
    const out = {
      schemaVersion: record.schemaVersion,
      clientDevice: record.clientDevice,
      isActive: record.isActive
    };
    if (record.ivB64 !== undefined && record.ciphertextB64 !== undefined) {
      out.ivB64 = record.ivB64;
      out.ciphertextB64 = record.ciphertextB64;
    } else if (record.ivB64 !== undefined || record.ciphertextB64 !== undefined) {
      throw new TypeError('presence ivB64 and ciphertextB64 must be supplied together.');
    }
    const check = validatePresenceDoc(out, { requireTimestamps: false });
    if (!check.valid) {
      throw new TypeError(`Stripped presence doc invalid for cloud: ${check.errors.join(' ')}`);
    }
    return out;
  }
  throw new TypeError(`Unknown cloud strip kind: ${String(kind)}`);
}

/**
 * Recursively checks that no plaintext passphrase or raw key material snuck into a backup object.
 * @param {unknown} node
 * @param {string[]} found
 */
function scanForbiddenSecretKeys(node, found) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) scanForbiddenSecretKeys(item, found);
    return;
  }
  for (const [k, v] of Object.entries(node)) {
    if (FORBIDDEN_SECRET_KEYS.includes(k)) {
      found.push(k);
    }
    scanForbiddenSecretKeys(v, found);
  }
}

/**
 * Validates an imported encrypted backup (JSON string or parsed object).
 * @param {string | Record<string, any>} raw
 * @returns {{ valid: boolean, errors: string[], vault?: Record<string, any> }}
 */
export function validateImportBackup(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { valid: false, errors: ['Backup file is not valid JSON.'] };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, errors: ['Backup root must be a JSON object.'] };
  }
  /** @type {string[]} */
  const errors = [];
  if (parsed.format !== LOCAL_VAULT_FORMAT) {
    errors.push(`Backup format must be "${LOCAL_VAULT_FORMAT}".`);
  }
  if (typeof parsed.vaultUid !== 'string' || parsed.vaultUid.length === 0 || /[:\s]/.test(parsed.vaultUid)) {
    errors.push('vaultUid must be a non-empty string without colons or whitespace.');
  }
  if (parsed.cloudUid !== null && parsed.cloudUid !== undefined && typeof parsed.cloudUid !== 'string') {
    errors.push('cloudUid must be null or a string.');
  }

  const forbidden = [];
  scanForbiddenSecretKeys(parsed, forbidden);
  if (forbidden.length > 0) {
    errors.push(`Backup contains forbidden plaintext secret fields: ${forbidden.join(', ')}.`);
  }

  if (!parsed.profile || typeof parsed.profile !== 'object') {
    errors.push('Missing profile metadata object.');
  } else {
    const profileEnvelope = {
      schemaVersion: parsed.profile.schemaVersion,
      kdf: parsed.profile.kdf,
      iter: parsed.profile.iter,
      saltB64: parsed.profile.saltB64,
      verifierIvB64: parsed.profile.verifierIvB64,
      verifierCiphertextB64: parsed.profile.verifierCiphertextB64
    };
    const pCheck = validateProfileDoc(profileEnvelope, { requireTimestamps: false });
    if (!pCheck.valid) {
      errors.push(...pCheck.errors.map((e) => `profile: ${e}`));
    }
  }

  if (!parsed.docs || typeof parsed.docs !== 'object' || Array.isArray(parsed.docs)) {
    errors.push('docs must be a plain object keyed by docKey.');
  } else {
    for (const [docKey, entry] of Object.entries(parsed.docs)) {
      const idCheck = validateVaultDocId(docKey);
      if (!idCheck.valid) {
        errors.push(`docs["${docKey}"]: ${idCheck.errors.join(' ')}`);
        continue;
      }
      if (!entry || typeof entry !== 'object') {
        errors.push(`docs["${docKey}"] must be an object.`);
        continue;
      }
      if (entry.docKey !== docKey) {
        errors.push(`docs["${docKey}"].docKey does not match map key.`);
      }
      const envCheck = validateVaultDoc(entry.envelope, { requireTimestamps: false, docId: docKey });
      if (!envCheck.valid) {
        errors.push(...envCheck.errors.map((e) => `docs["${docKey}"].envelope: ${e}`));
      }
    }
  }

  return errors.length === 0 ? { valid: true, errors: [], vault: parsed } : { valid: false, errors };
}

/**
 * Produces an encrypted, safe-to-export backup payload + suggested IST filename.
 * @param {Record<string, any>} vault
 * @param {number} [nowMs=Date.now()]
 */
export function prepareExportBackup(vault, nowMs = Date.now()) {
  const check = validateImportBackup(vault);
  if (!check.valid) {
    throw new TypeError(`Cannot export invalid vault backup: ${check.errors.join(' ')}`);
  }
  const cloned = JSON.parse(JSON.stringify(vault));
  const dateIso = getIstIsoDate(nowMs, DEFAULT_TIMEZONE);
  return {
    filename: `vitalguard-backup-${dateIso}.vgb.json`,
    json: JSON.stringify(cloned, null, 2),
    vault: cloned
  };
}
