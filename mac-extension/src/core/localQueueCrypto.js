/**
 * VitalGuard MV3 Extension — Honest 2-Tier Encryption Layer
 *
 * Tier 1 — Device-Local Queue Encryption at Rest:
 *   When the service worker logs a habit event in the background while the user's
 *   passphrase vault is locked, it encrypts the event with a device-local AES-256-GCM
 *   wrapping key stored as JWK in chrome.storage.local (NOT chrome.storage.sync).
 *   This prevents casual plaintext browsing of the background queue while allowing
 *   ephemeral MV3 service worker restarts without keeping the user's passphrase in memory.
 *   Note: This is NOT passphrase E2EE — it is explicitly labeled as device-local at-rest wrapping.
 *
 * Tier 2 — Full Passphrase E2EE Vault & Optional Firebase Spark REST Sync:
 *   Upon unlock in the popup or options page (CryptoKey held in page RAM ONLY, never persisted),
 *   queued events are decrypted from Tier 1, merged into the canonical IST log_YYYY_MM_DD
 *   document, re-encrypted with PBKDF2-SHA256 (210,000 iter) -> AES-256-GCM (fresh 12B IV,
 *   AAD "vitalguard:v1:<uid>:<docKey>") via vendor/lib/crypto.mjs, and optionally synced
 *   to Firebase Spark Firestore REST v1 (:commit + REQUEST_TIME transforms).
 */

import {
  DEFAULT_ITER,
  DEFAULT_TIMEZONE,
  base64ToBytes,
  commitPresence,
  commitProfileCreate,
  commitVaultDoc,
  createDefaultDailyLogPayload,
  createDefaultRulesPayload,
  createDefaultStatePayload,
  createEmptyLocalVault,
  createProfileEnvelope,
  decryptBytes,
  decryptVaultDoc,
  encryptBytes,
  encryptPresenceStatus,
  encryptVaultDoc,
  generateLocalUid,
  getDoc,
  getIstDateKey,
  getIstIsoDate,
  isSyncConfigured,
  listCollection,
  mergeDailyLogPayloads,
  mergeRulesPayloads,
  mergeStatePayloads,
  nextRevision,
  prepareExportBackup,
  refreshIdToken,
  signInWithPassword,
  signUp,
  stripLocalWrapperForCloud,
  validateDailyLogPayload,
  validateImportBackup,
  validatePresenceDeviceId,
  validateProfileDoc,
  validateRulesPayload,
  validateStatePayload,
  validateVaultDoc,
  verifyPassphrase
} from '../vendor/lib/index.mjs';
import { CLIENT_DEVICE_ID } from './storageKeys.js';

const LOCAL_QUEUE_AAD_PREFIX = 'vitalguard:local-queue:v1:';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Generates or imports the device-local AES-256-GCM queue wrapping key.
 * The returned JWK should be persisted ONLY in chrome.storage.local (never sync/cloud).
 * @param {JsonWebKey | null | undefined} existingJwk
 * @returns {Promise<{ key: CryptoKey, jwk: JsonWebKey, created: boolean }>}
 */
export async function generateOrImportWrapKey(existingJwk) {
  const subtle = globalThis.crypto.subtle;
  if (existingJwk && typeof existingJwk === 'object' && existingJwk.kty === 'oct' && typeof existingJwk.k === 'string') {
    const imported = await subtle.importKey(
      'jwk',
      existingJwk,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    return { key: imported, jwk: existingJwk, created: false };
  }
  const generated = await subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const jwk = await subtle.exportKey('jwk', generated);
  const nonExtractable = await subtle.importKey(
    'jwk',
    jwk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { key: nonExtractable, jwk, created: true };
}

/**
 * Encrypts a single background habit event for chrome.storage.local queueing.
 * Uses a fresh 12-byte random IV and event-ID-bound AAD.
 * @param {CryptoKey} wrapKey
 * @param {Record<string, any>} eventPayload
 * @returns {Promise<{ id: string, tsMs: number, ivB64: string, ciphertextB64: string, protection: 'device_local_aes_gcm' }>}
 */
export async function wrapQueueEvent(wrapKey, eventPayload) {
  if (!eventPayload || typeof eventPayload.eventId !== 'string' || eventPayload.eventId.length < 4) {
    throw new TypeError('Queue event requires a valid eventId string.');
  }
  const aad = `${LOCAL_QUEUE_AAD_PREFIX}${eventPayload.eventId}`;
  const ptBytes = textEncoder.encode(JSON.stringify(eventPayload));
  const encrypted = await encryptBytes(wrapKey, ptBytes, aad);
  return {
    id: eventPayload.eventId,
    tsMs: Number.isFinite(eventPayload.tsMs) ? Math.round(eventPayload.tsMs) : Date.now(),
    ivB64: encrypted.ivB64,
    ciphertextB64: encrypted.ciphertextB64,
    protection: 'device_local_aes_gcm'
  };
}

/**
 * Decrypts a single wrapped queue envelope using the device-local wrapping key.
 * @param {CryptoKey} wrapKey
 * @param {{ id: string, ivB64: string, ciphertextB64: string }} envelope
 * @returns {Promise<Record<string, any>>}
 */
export async function unwrapQueueEvent(wrapKey, envelope) {
  if (!envelope || typeof envelope.id !== 'string' || !envelope.ivB64 || !envelope.ciphertextB64) {
    throw new TypeError('Invalid wrapped queue envelope.');
  }
  const aad = `${LOCAL_QUEUE_AAD_PREFIX}${envelope.id}`;
  const ptBytes = await decryptBytes(wrapKey, envelope.ciphertextB64, envelope.ivB64, aad);
  const parsed = JSON.parse(textDecoder.decode(ptBytes));
  if (!parsed || parsed.eventId !== envelope.id) {
    throw new Error('Queue event ID mismatch after decryption.');
  }
  return parsed;
}

/**
 * Returns the effective AAD UID for a vault (cloudUid once linked, else local vaultUid).
 * @param {any} vault
 * @returns {string}
 */
export function getEffectiveVaultUid(vault) {
  return vault?.cloudUid || vault?.vaultUid || '';
}

/**
 * Creates a brand-new passphrase-protected E2EE local vault seeded with state_current and rules_v1.
 * @param {{
 *   passphrase: string,
 *   rulesPayload?: any,
 *   counters?: any,
 *   iter?: number,
 *   nowMs?: number
 * }} params
 */
export async function createExtensionVault({
  passphrase,
  rulesPayload = null,
  counters = null,
  iter = DEFAULT_ITER,
  nowMs = Date.now()
}) {
  const tempVaultUid = generateLocalUid();
  const created = await createProfileEnvelope(passphrase, tempVaultUid, { iter });
  const initial = createEmptyLocalVault({
    vaultUid: tempVaultUid,
    profile: created.profile,
    createdAtMs: nowMs
  });
  const key = created.key;
  const tz = rulesPayload?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const todayIso = getIstIsoDate(nowMs, tz);

  const state = createDefaultStatePayload(todayIso, nowMs);
  if (counters && counters.dateKey === getIstDateKey(nowMs, tz)) {
    state.waterMl = Math.max(0, Number(counters.waterMl) || 0);
    state.eyeCare.breaksCompleted = Math.max(0, Number(counters.eyeBreaks) || 0);
    state.posture.standBreaks = Math.max(0, Number(counters.postureBreaks) || 0);
  }
  const rules = rulesPayload ?? createDefaultRulesPayload(nowMs);

  const stateEnv = await encryptVaultDoc({
    key,
    uid: initial.vaultUid,
    docKey: 'state_current',
    payload: state,
    saltB64: initial.profile.saltB64,
    iter: initial.profile.iter,
    clientDevice: CLIENT_DEVICE_ID,
    revision: 1
  });
  const rulesEnv = await encryptVaultDoc({
    key,
    uid: initial.vaultUid,
    docKey: 'rules_v1',
    payload: rules,
    saltB64: initial.profile.saltB64,
    iter: initial.profile.iter,
    clientDevice: CLIENT_DEVICE_ID,
    revision: 1
  });

  initial.docs.state_current = {
    docKey: 'state_current',
    envelope: stateEnv,
    localDirty: true,
    syncedRevision: 0,
    updatedAtMs: nowMs
  };
  initial.docs.rules_v1 = {
    docKey: 'rules_v1',
    envelope: rulesEnv,
    localDirty: true,
    syncedRevision: 0,
    updatedAtMs: nowMs
  };

  return { vault: initial, key };
}

/**
 * Unlocks an existing local vault using the user's passphrase. Returns RAM-only non-extractable CryptoKey.
 * @param {string} passphrase
 * @param {any} vault
 */
export async function unlockExtensionVault(passphrase, vault) {
  if (!vault || !vault.profile) {
    return { ok: false, error: 'No vault configured yet.' };
  }
  const uid = getEffectiveVaultUid(vault);
  if (!uid) {
    return { ok: false, error: 'Vault UID is missing.' };
  }
  const check = await verifyPassphrase(passphrase, uid, vault.profile);
  if (!check.ok) {
    return { ok: false, error: 'Wrong passphrase' };
  }
  return { ok: true, key: check.key, uid };
}

/**
 * Re-encrypts unwrapped background events into canonical IST log_YYYY_MM_DD E2EE vault documents.
 * @param {{
 *   vault: any,
 *   key: CryptoKey,
 *   events: Array<Record<string, any>>,
 *   timezone?: string,
 *   nowMs?: number
 * }} params
 */
export async function reencryptEventsIntoVault({
  vault,
  key,
  events,
  timezone = DEFAULT_TIMEZONE,
  nowMs = Date.now()
}) {
  if (!Array.isArray(events) || events.length === 0) {
    return { vault, mergedEventCount: 0, touchedDocKeys: [] };
  }

  const uid = getEffectiveVaultUid(vault);
  const nextVault = JSON.parse(JSON.stringify(vault));
  /** @type {Map<string, { dateIso: string, events: Array<any> }>} */
  const byDocKey = new Map();

  for (const ev of events) {
    if (!ev || typeof ev.eventId !== 'string' || !Number.isFinite(ev.tsMs)) continue;
    const dateKey = getIstDateKey(ev.tsMs, timezone);
    const dateIso = getIstIsoDate(ev.tsMs, timezone);
    const docKey = `log_${dateKey}`;
    if (!byDocKey.has(docKey)) {
      byDocKey.set(docKey, { dateIso, events: [] });
    }
    byDocKey.get(docKey).events.push(ev);
  }

  let mergedEventCount = 0;
  const touchedDocKeys = [];

  for (const [docKey, group] of byDocKey.entries()) {
    const existingEntry = nextVault.docs?.[docKey] ?? null;
    let existingPayload = createDefaultDailyLogPayload(group.dateIso, timezone);
    if (existingEntry?.envelope) {
      existingPayload = await decryptVaultDoc({
        key,
        uid,
        docKey,
        envelope: existingEntry.envelope
      });
    }
    const merged = mergeDailyLogPayloads(
      {
        schemaVersion: 1,
        date: group.dateIso,
        timezone,
        events: group.events
      },
      existingPayload
    );
    const validation = validateDailyLogPayload(merged);
    if (!validation.valid) {
      throw new Error(`Merged daily log invalid for ${docKey}: ${validation.errors.join(' ')}`);
    }
    const rev = nextRevision(existingEntry?.envelope?.revision ?? 0, existingEntry?.syncedRevision ?? 0);
    const newEnv = await encryptVaultDoc({
      key,
      uid,
      docKey,
      payload: merged,
      saltB64: nextVault.profile.saltB64,
      iter: nextVault.profile.iter,
      clientDevice: CLIENT_DEVICE_ID,
      revision: rev
    });
    nextVault.docs[docKey] = {
      docKey,
      envelope: newEnv,
      localDirty: true,
      syncedRevision: existingEntry?.syncedRevision ?? 0,
      updatedAtMs: nowMs
    };
    mergedEventCount += group.events.length;
    touchedDocKeys.push(docKey);
  }

  return { vault: nextVault, mergedEventCount, touchedDocKeys };
}

/**
 * Encrypts updated rules_v1 payload into the local E2EE vault.
 * @param {{ vault: any, key: CryptoKey, rulesPayload: any, nowMs?: number }} params
 */
export async function saveRulesIntoVault({ vault, key, rulesPayload, nowMs = Date.now() }) {
  const check = validateRulesPayload(rulesPayload);
  if (!check.valid) {
    throw new TypeError(`Invalid rules payload: ${check.errors.join(' ')}`);
  }
  const uid = getEffectiveVaultUid(vault);
  const nextVault = JSON.parse(JSON.stringify(vault));
  const existing = nextVault.docs?.rules_v1 ?? null;
  const rev = nextRevision(existing?.envelope?.revision ?? 0, existing?.syncedRevision ?? 0);
  const envelope = await encryptVaultDoc({
    key,
    uid,
    docKey: 'rules_v1',
    payload: { ...rulesPayload, updatedAtMs: nowMs },
    saltB64: nextVault.profile.saltB64,
    iter: nextVault.profile.iter,
    clientDevice: CLIENT_DEVICE_ID,
    revision: rev
  });
  nextVault.docs.rules_v1 = {
    docKey: 'rules_v1',
    envelope,
    localDirty: true,
    syncedRevision: existing?.syncedRevision ?? 0,
    updatedAtMs: nowMs
  };
  return nextVault;
}

/**
 * Encrypts updated daily counters into state_current inside the local E2EE vault.
 * @param {{ vault: any, key: CryptoKey, counters: any, timezone?: string, nowMs?: number }} params
 */
export async function syncCountersIntoVaultState({
  vault,
  key,
  counters,
  timezone = DEFAULT_TIMEZONE,
  nowMs = Date.now()
}) {
  const uid = getEffectiveVaultUid(vault);
  const nextVault = JSON.parse(JSON.stringify(vault));
  const existing = nextVault.docs?.state_current ?? null;
  const todayIso = getIstIsoDate(nowMs, timezone);
  let statePayload = createDefaultStatePayload(todayIso, nowMs);
  if (existing?.envelope) {
    statePayload = await decryptVaultDoc({
      key,
      uid,
      docKey: 'state_current',
      envelope: existing.envelope
    });
  }
  if (counters && counters.dateKey === getIstDateKey(nowMs, timezone)) {
    statePayload.dateKey = todayIso;
    statePayload.waterMl = Math.max(statePayload.waterMl ?? 0, Number(counters.waterMl) || 0);
    statePayload.eyeCare = {
      ...(statePayload.eyeCare ?? { breaksCompleted: 0, darkRoomWarnings: 0 }),
      breaksCompleted: Math.max(statePayload.eyeCare?.breaksCompleted ?? 0, Number(counters.eyeBreaks) || 0)
    };
    statePayload.posture = {
      ...(statePayload.posture ?? { standBreaks: 0, lastCheckResult: null }),
      standBreaks: Math.max(statePayload.posture?.standBreaks ?? 0, Number(counters.postureBreaks) || 0)
    };
  }
  statePayload.updatedAtMs = nowMs;
  const valid = validateStatePayload(statePayload);
  if (!valid.valid) {
    throw new TypeError(`Invalid state payload: ${valid.errors.join(' ')}`);
  }
  const rev = nextRevision(existing?.envelope?.revision ?? 0, existing?.syncedRevision ?? 0);
  const envelope = await encryptVaultDoc({
    key,
    uid,
    docKey: 'state_current',
    payload: statePayload,
    saltB64: nextVault.profile.saltB64,
    iter: nextVault.profile.iter,
    clientDevice: CLIENT_DEVICE_ID,
    revision: rev
  });
  nextVault.docs.state_current = {
    docKey: 'state_current',
    envelope,
    localDirty: true,
    syncedRevision: existing?.syncedRevision ?? 0,
    updatedAtMs: nowMs
  };
  return nextVault;
}

/**
 * Decrypts all log_YYYY_MM_DD documents from the vault in RAM (newest date first).
 * @param {{ vault: any, key: CryptoKey }} params
 */
export async function decryptVaultDailyLogs({ vault, key }) {
  const uid = getEffectiveVaultUid(vault);
  const docs = vault?.docs ?? {};
  const logKeys = Object.keys(docs)
    .filter((k) => k.startsWith('log_'))
    .sort()
    .reverse();

  const logs = [];
  for (const docKey of logKeys) {
    const entry = docs[docKey];
    if (!entry?.envelope) continue;
    const payload = await decryptVaultDoc({
      key,
      uid,
      docKey,
      envelope: entry.envelope
    });
    logs.push({
      docKey,
      revision: entry.envelope.revision,
      localDirty: Boolean(entry.localDirty),
      syncedRevision: entry.syncedRevision ?? 0,
      payload
    });
  }
  return logs;
}

/**
 * Re-encrypts every vault document from localUid AAD to real Firebase cloudUid AAD.
 * Required by E2EE_SPEC.md §2.5 before uploading an offline vault to Firestore.
 * @param {{ vault: any, passphrase: string, cloudUid: string, nowMs?: number }} params
 */
export async function reencryptVaultForCloudUid({ vault, passphrase, cloudUid, nowMs = Date.now() }) {
  if (typeof cloudUid !== 'string' || cloudUid.length === 0 || /[:\s]/.test(cloudUid)) {
    throw new TypeError('Invalid cloudUid for AAD re-binding.');
  }
  const oldUid = getEffectiveVaultUid(vault);
  if (oldUid === cloudUid) {
    const unlocked = await unlockExtensionVault(passphrase, vault);
    if (!unlocked.ok) throw new Error(unlocked.error);
    return { vault, key: unlocked.key };
  }

  const checkOld = await verifyPassphrase(passphrase, oldUid, vault.profile);
  if (!checkOld.ok) {
    throw new Error('Wrong passphrase');
  }
  const oldKey = checkOld.key;
  const saltBytes = base64ToBytes(vault.profile.saltB64);
  const { profile: newProfile, key: newKey } = await createProfileEnvelope(passphrase, cloudUid, {
    iter: vault.profile.iter,
    saltBytes
  });

  const nextVault = {
    format: vault.format,
    vaultUid: vault.vaultUid,
    cloudUid,
    profile: {
      ...newProfile,
      createdAtMs: vault.profile.createdAtMs ?? nowMs,
      updatedAtMs: nowMs
    },
    docs: {}
  };

  for (const [docKey, entry] of Object.entries(vault.docs ?? {})) {
    if (!entry?.envelope) continue;
    const pt = await decryptVaultDoc({
      key: oldKey,
      passphrase,
      uid: oldUid,
      docKey,
      envelope: entry.envelope,
      profileSaltB64: vault.profile.saltB64,
      profileIter: vault.profile.iter
    });
    const newEnv = await encryptVaultDoc({
      key: newKey,
      uid: cloudUid,
      docKey,
      payload: pt,
      saltB64: newProfile.saltB64,
      iter: newProfile.iter,
      clientDevice: CLIENT_DEVICE_ID,
      revision: Math.max(1, entry.envelope.revision ?? 1)
    });
    nextVault.docs[docKey] = {
      docKey,
      envelope: newEnv,
      localDirty: true,
      syncedRevision: 0,
      updatedAtMs: nowMs
    };
  }

  return { vault: nextVault, key: newKey };
}

/**
 * Exports an encrypted `.vgb.json` backup verified against forbidden secret fields.
 * @param {any} vault
 * @param {number} [nowMs=Date.now()]
 */
export function exportVaultBackup(vault, nowMs = Date.now()) {
  return prepareExportBackup(vault, nowMs);
}

/**
 * Validates a backup JSON string before import.
 * @param {string} jsonText
 */
export function checkImportBackup(jsonText) {
  return validateImportBackup(jsonText);
}

/**
 * Authenticates or refreshes Firebase Spark REST credentials and syncs the E2EE vault
 * using exact firestore.rules-compliant :commit payloads + REQUEST_TIME transforms.
 * @param {{
 *   syncConfig: { apiKey: string, projectId: string },
 *   authSession?: { uid?: string, email?: string, refreshToken?: string } | null,
 *   credentials?: { email: string, password: string, mode?: 'signin' | 'signup' } | null,
 *   vault: any,
 *   passphrase: string,
 *   deviceId: string,
 *   anchorLabel?: string,
 *   activeAnchor?: string,
 *   nowMs?: number,
 *   fetchImpl?: typeof globalThis.fetch
 * }} params
 */
export async function syncVaultWithSparkRest({
  syncConfig,
  authSession = null,
  credentials = null,
  vault,
  passphrase,
  deviceId,
  anchorLabel = 'Extension Active',
  activeAnchor = 'daytime_focus',
  nowMs = Date.now(),
  fetchImpl
}) {
  if (!isSyncConfigured(syncConfig)) {
    return { ok: false, offline: true, error: 'Firebase Spark config (apiKey + projectId) is not set.' };
  }
  const deviceCheck = validatePresenceDeviceId(deviceId);
  if (!deviceCheck.valid) {
    return { ok: false, offline: false, error: deviceCheck.errors.join(' ') };
  }

  try {
    let auth;
    if (credentials?.email && credentials?.password) {
      auth = credentials.mode === 'signup'
        ? await signUp({
            apiKey: syncConfig.apiKey,
            email: credentials.email,
            password: credentials.password,
            fetchImpl
          })
        : await signInWithPassword({
            apiKey: syncConfig.apiKey,
            email: credentials.email,
            password: credentials.password,
            fetchImpl
          });
    } else if (authSession?.refreshToken) {
      const refreshed = await refreshIdToken({
        apiKey: syncConfig.apiKey,
        refreshToken: authSession.refreshToken,
        fetchImpl
      });
      auth = {
        uid: refreshed.uid,
        email: authSession.email ?? '',
        idToken: refreshed.idToken,
        refreshToken: refreshed.refreshToken
      };
    } else {
      return { ok: false, offline: false, error: 'Sign in with email & password to sync.' };
    }

    const uid = auth.uid;
    const idToken = auth.idToken;
    const projectId = syncConfig.projectId;

    // 1. Check remote meta/profile
    const remoteProfile = await getDoc({
      projectId,
      idToken,
      docPath: `users/${uid}/meta/profile`,
      fetchImpl
    });

    let workingVault = vault;
    let vaultKey;
    let localDocsAlreadyRebound = false;
    if (!remoteProfile) {
      const rebound = await reencryptVaultForCloudUid({ vault, passphrase, cloudUid: uid, nowMs });
      workingVault = rebound.vault;
      vaultKey = rebound.key;
      localDocsAlreadyRebound = true;
      const cleanProfile = stripLocalWrapperForCloud('profile', workingVault.profile);
      const pCheck = validateProfileDoc(cleanProfile, { requireTimestamps: false });
      if (!pCheck.valid) throw new Error(pCheck.errors.join(' '));
      await commitProfileCreate({ projectId, idToken, uid, profileEnvelope: cleanProfile, fetchImpl });
    } else {
      const remoteData = remoteProfile.data;
      const verifyRemote = await verifyPassphrase(passphrase, uid, remoteData);
      if (!verifyRemote.ok) {
        return { ok: false, offline: false, error: 'Wrong passphrase for remote cloud vault.' };
      }
      vaultKey = verifyRemote.key;
      // Adopt remote salt/iter if local vault wasn't bound to this cloudUid yet
      if (workingVault.cloudUid !== uid) {
        workingVault = {
          ...JSON.parse(JSON.stringify(workingVault)),
          cloudUid: uid,
          profile: {
            schemaVersion: remoteData.schemaVersion,
            kdf: remoteData.kdf,
            iter: remoteData.iter,
            saltB64: remoteData.saltB64,
            verifierIvB64: remoteData.verifierIvB64,
            verifierCiphertextB64: remoteData.verifierCiphertextB64,
            createdAtMs: workingVault.profile.createdAtMs ?? nowMs,
            updatedAtMs: nowMs
          }
        };
      }
    }

    // 2. Pull remote vault docs and merge deterministically
    const remoteVaultList = await listCollection({
      projectId,
      idToken,
      collectionPath: `users/${uid}/vault`,
      fetchImpl
    });
    const remoteById = new Map(remoteVaultList.map((d) => [d.id, d]));
    const allDocKeys = new Set([
      ...Object.keys(workingVault.docs ?? {}),
      ...remoteVaultList.map((d) => d.id)
    ]);

    const nextDocs = { ...(workingVault.docs ?? {}) };
    const uploadedDocKeys = [];
    const oldLocalUid = vault.cloudUid || vault.vaultUid;
    const localDocsUid = localDocsAlreadyRebound || vault.cloudUid === uid ? uid : oldLocalUid;
    let localDecryptKey = vaultKey;
    if (!localDocsAlreadyRebound && vault.cloudUid !== uid && oldLocalUid && vault.profile?.saltB64 && Object.keys(vault.docs ?? {}).length > 0) {
      const checkLocal = await verifyPassphrase(passphrase, oldLocalUid, vault.profile);
      if (checkLocal.ok) {
        localDecryptKey = checkLocal.key;
      }
    }

    for (const docKey of allDocKeys) {
      const localEntry = workingVault.docs?.[docKey] ?? null;
      const remoteEntry = remoteById.get(docKey) ?? null;

      let localPayload = null;
      if (localEntry?.envelope) {
        localPayload = await decryptVaultDoc({
          key: localDecryptKey,
          passphrase,
          uid: localDocsUid,
          docKey,
          envelope: localEntry.envelope,
          profileSaltB64: localDocsAlreadyRebound ? workingVault.profile.saltB64 : vault.profile.saltB64,
          profileIter: localDocsAlreadyRebound ? workingVault.profile.iter : vault.profile.iter
        });
      }
      let remotePayload = null;
      if (remoteEntry?.data) {
        remotePayload = await decryptVaultDoc({
          key: vaultKey,
          passphrase,
          uid,
          docKey,
          envelope: remoteEntry.data,
          profileSaltB64: workingVault.profile.saltB64,
          profileIter: workingVault.profile.iter
        });
      }

      let mergedPayload;
      if (docKey === 'state_current') {
        mergedPayload = mergeStatePayloads(localPayload, remotePayload);
      } else if (docKey === 'rules_v1') {
        mergedPayload = mergeRulesPayloads(localPayload, remotePayload);
      } else {
        mergedPayload = mergeDailyLogPayloads(localPayload, remotePayload);
      }

      const remoteRev = remoteEntry?.data?.revision ?? 0;
      const localRev = localEntry?.envelope?.revision ?? 0;
      const needsUpload = !remoteEntry || Boolean(localEntry?.localDirty) || (vault.cloudUid !== uid && Boolean(localEntry));

      if (needsUpload) {
        const rev = nextRevision(localRev, remoteRev);
        const envelope = await encryptVaultDoc({
          key: vaultKey,
          uid,
          docKey,
          payload: mergedPayload,
          saltB64: workingVault.profile.saltB64,
          iter: workingVault.profile.iter,
          clientDevice: CLIENT_DEVICE_ID,
          revision: rev
        });
        const cloudCheck = validateVaultDoc(envelope, {
          requireTimestamps: false,
          previousRevision: remoteRev > 0 ? remoteRev : undefined,
          docId: docKey
        });
        if (!cloudCheck.valid) {
          throw new Error(`Invalid cloud vault doc ${docKey}: ${cloudCheck.errors.join(' ')}`);
        }
        await commitVaultDoc({
          projectId,
          idToken,
          uid,
          docId: docKey,
          vaultEnvelope: stripLocalWrapperForCloud('vault', envelope),
          previousRevision: remoteRev > 0 ? remoteRev : undefined,
          fetchImpl
        });
        nextDocs[docKey] = {
          docKey,
          envelope,
          localDirty: false,
          syncedRevision: rev,
          updatedAtMs: nowMs
        };
        uploadedDocKeys.push(docKey);
      } else if (remoteEntry) {
        const cleanRemoteEnv = stripLocalWrapperForCloud('vault', remoteEntry.data);
        nextDocs[docKey] = {
          docKey,
          envelope: cleanRemoteEnv,
          localDirty: false,
          syncedRevision: remoteRev,
          updatedAtMs: nowMs
        };
      }
    }

    // 3. Minimal presence heartbeat (strictly zero URLs/apps/notes!)
    const statusPayload = {
      schemaVersion: 1,
      activeAnchor: String(activeAnchor).slice(0, 40),
      label: String(anchorLabel).slice(0, 60),
      updatedAtMs: nowMs
    };
    const encStatus = await encryptPresenceStatus({
      key: vaultKey,
      uid,
      deviceId,
      status: statusPayload
    });
    await commitPresence({
      projectId,
      idToken,
      uid,
      deviceId,
      presenceEnvelope: {
        schemaVersion: 1,
        clientDevice: CLIENT_DEVICE_ID,
        isActive: true,
        ivB64: encStatus.ivB64,
        ciphertextB64: encStatus.ciphertextB64
      },
      fetchImpl
    });

    workingVault.docs = nextDocs;
    return {
      ok: true,
      offline: false,
      vault: workingVault,
      key: vaultKey,
      authSession: {
        uid,
        email: auth.email ?? '',
        refreshToken: auth.refreshToken
      },
      uploadedDocKeys,
      syncedAtMs: nowMs
    };
  } catch (err) {
    const isOffline = err?.code === 'network_offline' || err?.code === 'fetch_unavailable';
    return {
      ok: false,
      offline: isOffline,
      error: err instanceof Error ? err.message : 'Sync failed.'
    };
  }
}
