/**
 * VitalGuard Zero-SDK Firebase Auth + Firestore REST v1 Client
 * Pure ES2022, zero external dependencies. Works in browser, MV3, Electron, and Node 22.
 * Uses POST :commit with updateTransforms REQUEST_TIME to satisfy firestore.rules strictly.
 */

import {
  validatePresenceDeviceId,
  validatePresenceDoc,
  validateProfileDoc,
  validateVaultDoc,
  validateVaultDocId
} from './schemas.mjs';

export const FIRESTORE_API_BASE = 'https://firestore.googleapis.com/v1';
export const AUTH_API_BASE = 'https://identitytoolkit.googleapis.com/v1';
export const TOKEN_API_BASE = 'https://securetoken.googleapis.com/v1';
export const MAX_COMMIT_OPS = 500;

export class FirestoreRestError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ status?: number, retryable?: boolean, details?: unknown }} [meta]
   */
  constructor(code, message, meta = {}) {
    super(message);
    this.name = 'FirestoreRestError';
    this.code = code;
    this.status = meta.status ?? 0;
    this.retryable = Boolean(meta.retryable);
    this.details = meta.details ?? null;
  }
}

/**
 * Returns true iff minimum Spark REST config (apiKey + projectId) is present.
 * @param {{ apiKey?: string, projectId?: string } | null | undefined} config
 * @returns {boolean}
 */
export function isSyncConfigured(config) {
  return Boolean(
    config &&
      typeof config.apiKey === 'string' &&
      config.apiKey.trim().length > 0 &&
      typeof config.projectId === 'string' &&
      /^[a-z0-9-]+$/.test(config.projectId.trim())
  );
}

/**
 * Serializes a JS value into a Firestore REST v1 Value object.
 * Integers are encoded as decimal strings per Firestore REST specification.
 * @param {unknown} value
 * @returns {Record<string, any>}
 */
export function toFirestoreValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Cannot serialize non-finite number to Firestore value: ${value}`);
    }
    if (Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: toFirestoreFields(value) } };
  }
  throw new TypeError(`Unsupported Firestore value type: ${typeof value}`);
}

/**
 * Parses a Firestore REST v1 Value object back into native JS.
 * @param {Record<string, any>} field
 * @returns {any}
 */
export function fromFirestoreValue(field) {
  if (!field || typeof field !== 'object') return null;
  if ('nullValue' in field) return null;
  if ('booleanValue' in field) return Boolean(field.booleanValue);
  if ('integerValue' in field) return Number.parseInt(String(field.integerValue), 10);
  if ('doubleValue' in field) return Number(field.doubleValue);
  if ('stringValue' in field) return String(field.stringValue);
  if ('timestampValue' in field) return String(field.timestampValue);
  if ('arrayValue' in field) {
    const vals = field.arrayValue?.values;
    return Array.isArray(vals) ? vals.map((v) => fromFirestoreValue(v)) : [];
  }
  if ('mapValue' in field) {
    return fromFirestoreFields(field.mapValue?.fields ?? {});
  }
  return null;
}

/**
 * @param {Record<string, any>} obj
 * @returns {Record<string, any>}
 */
export function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

/**
 * @param {Record<string, any>} fields
 * @returns {Record<string, any>}
 */
export function fromFirestoreFields(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

/**
 * Builds full Firestore REST v1 document resource name (default Standard edition DB).
 * @param {string} projectId
 * @param {string} docPath - e.g. "users/{uid}/vault/state_current"
 * @returns {string}
 */
export function buildDocName(projectId, docPath) {
  const cleanProject = String(projectId || '').trim();
  const cleanPath = String(docPath || '').replace(/^\/+/, '');
  if (!cleanProject || !/^[a-z0-9-]+$/.test(cleanProject)) {
    throw new FirestoreRestError('invalid_config', 'Invalid Firebase projectId.');
  }
  if (
    cleanPath === '' ||
    cleanPath.includes('..') ||
    /\s/.test(cleanPath) ||
    /^users\/[^/]+$/.test(cleanPath)
  ) {
    throw new FirestoreRestError(
      'forbidden_path',
      'Invalid path or direct access to root/parent /users/{uid} document is forbidden by firestore.rules.'
    );
  }
  return `projects/${cleanProject}/databases/(default)/documents/${cleanPath}`;
}

/**
 * Builds Firestore REST v1 :commit Write for creating users/{uid}/meta/profile.
 * Uses currentDocument: { exists: false } and sets createdAt & updatedAt via REQUEST_TIME.
 * @param {string} projectId
 * @param {string} uid
 * @param {Record<string, any>} profileEnvelope - exact 6 client fields (no timestamps)
 */
export function buildProfileCreateWrite(projectId, uid, profileEnvelope) {
  const check = validateProfileDoc(profileEnvelope, { requireTimestamps: false });
  if (!check.valid) {
    throw new FirestoreRestError('validation_failed', `Invalid meta/profile create: ${check.errors.join(' ')}`);
  }
  return {
    update: {
      name: buildDocName(projectId, `users/${uid}/meta/profile`),
      fields: toFirestoreFields(profileEnvelope)
    },
    updateTransforms: [
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }
    ],
    currentDocument: { exists: false }
  };
}

/**
 * Builds Firestore REST v1 :commit Write for updating users/{uid}/meta/profile.
 * Preserves immutable createdAt via updateMask + currentDocument: { exists: true }.
 * @param {string} projectId
 * @param {string} uid
 * @param {Record<string, any>} profileEnvelope - exact 6 client fields (no timestamps)
 */
export function buildProfileUpdateWrite(projectId, uid, profileEnvelope) {
  const check = validateProfileDoc(profileEnvelope, { requireTimestamps: false });
  if (!check.valid) {
    throw new FirestoreRestError('validation_failed', `Invalid meta/profile update: ${check.errors.join(' ')}`);
  }
  return {
    update: {
      name: buildDocName(projectId, `users/${uid}/meta/profile`),
      fields: toFirestoreFields(profileEnvelope)
    },
    updateMask: {
      fieldPaths: [
        'schemaVersion',
        'kdf',
        'iter',
        'saltB64',
        'verifierIvB64',
        'verifierCiphertextB64'
      ]
    },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    currentDocument: { exists: true }
  };
}

/**
 * Builds Firestore REST v1 :commit Write for users/{uid}/vault/{docId}.
 * Replaces the full document with exact 8 client fields + server updatedAt transform.
 * @param {string} projectId
 * @param {string} uid
 * @param {string} docId
 * @param {Record<string, any>} vaultEnvelope - exact 8 client fields (no updatedAt)
 * @param {{ previousRevision?: number, updateTime?: string }} [options]
 */
export function buildVaultDocWrite(projectId, uid, docId, vaultEnvelope, options = {}) {
  const idCheck = validateVaultDocId(docId);
  if (!idCheck.valid) {
    throw new FirestoreRestError('validation_failed', idCheck.errors.join(' '));
  }
  const check = validateVaultDoc(vaultEnvelope, {
    requireTimestamps: false,
    previousRevision: options.previousRevision,
    docId
  });
  if (!check.valid) {
    throw new FirestoreRestError('validation_failed', `Invalid vault doc "${docId}": ${check.errors.join(' ')}`);
  }
  const write = {
    update: {
      name: buildDocName(projectId, `users/${uid}/vault/${docId}`),
      fields: toFirestoreFields(vaultEnvelope)
    },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
  };
  if (options.updateTime) {
    write.currentDocument = { updateTime: options.updateTime };
  }
  return write;
}

/**
 * Builds Firestore REST v1 :commit Write for users/{uid}/presence/{deviceId}.
 * @param {string} projectId
 * @param {string} uid
 * @param {string} deviceId
 * @param {Record<string, any>} presenceEnvelope - 3 required (+ optional ivB64/ciphertextB64 pair)
 */
export function buildPresenceWrite(projectId, uid, deviceId, presenceEnvelope) {
  const idCheck = validatePresenceDeviceId(deviceId);
  if (!idCheck.valid) {
    throw new FirestoreRestError('validation_failed', idCheck.errors.join(' '));
  }
  const check = validatePresenceDoc(presenceEnvelope, {
    requireTimestamps: false,
    deviceId
  });
  if (!check.valid) {
    throw new FirestoreRestError('validation_failed', `Invalid presence doc: ${check.errors.join(' ')}`);
  }
  return {
    update: {
      name: buildDocName(projectId, `users/${uid}/presence/${deviceId}`),
      fields: toFirestoreFields(presenceEnvelope)
    },
    updateTransforms: [{ fieldPath: 'activeAt', setToServerValue: 'REQUEST_TIME' }]
  };
}

/**
 * Builds Firestore REST v1 :commit Delete write.
 * @param {string} projectId
 * @param {string} docPath
 */
export function buildDeleteWrite(projectId, docPath) {
  return { delete: buildDocName(projectId, docPath) };
}

/**
 * Performs fetch with graceful offline error normalization.
 * @param {string} url
 * @param {RequestInit} init
 * @param {typeof globalThis.fetch} [fetchImpl]
 */
async function safeFetchJson(url, init, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') {
    throw new FirestoreRestError('fetch_unavailable', 'fetch API is unavailable in this runtime.');
  }
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    throw new FirestoreRestError(
      'network_offline',
      'Unable to reach Firebase (offline or DNS unavailable). Continuing in local-only mode.',
      { retryable: true, details: err instanceof Error ? err.message : String(err) }
    );
  }

  let body = null;
  const text = await response.text();
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }

  if (!response.ok) {
    const errMsg =
      body?.error?.message ||
      (typeof body?.raw === 'string' ? body.raw : `HTTP ${response.status}`);
    const retryable = response.status === 429 || response.status >= 500;
    const code =
      response.status === 401
        ? 'auth_expired'
        : response.status === 403
          ? 'permission_denied'
          : response.status === 404
            ? 'not_found'
            : response.status === 409
              ? 'conflict'
              : 'http_error';
    throw new FirestoreRestError(code, errMsg, {
      status: response.status,
      retryable,
      details: body?.error ?? body
    });
  }
  return body;
}

/**
 * Creates a Firebase Auth email/password account via REST API.
 * @param {{ apiKey: string, email: string, password: string, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function signUp({ apiKey, email, password, fetchImpl }) {
  if (!apiKey) throw new FirestoreRestError('not_configured', 'Firebase apiKey is not configured.');
  const url = `${AUTH_API_BASE}/accounts:signUp?key=${encodeURIComponent(apiKey)}`;
  const data = await safeFetchJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    },
    fetchImpl
  );
  return {
    uid: data.localId,
    email: data.email,
    idToken: data.idToken,
    refreshToken: data.refreshToken,
    expiresInSec: Number.parseInt(String(data.expiresIn ?? '3600'), 10)
  };
}

/**
 * Signs in with Firebase Auth email/password via REST API.
 * @param {{ apiKey: string, email: string, password: string, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function signInWithPassword({ apiKey, email, password, fetchImpl }) {
  if (!apiKey) throw new FirestoreRestError('not_configured', 'Firebase apiKey is not configured.');
  const url = `${AUTH_API_BASE}/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`;
  const data = await safeFetchJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    },
    fetchImpl
  );
  return {
    uid: data.localId,
    email: data.email,
    idToken: data.idToken,
    refreshToken: data.refreshToken,
    expiresInSec: Number.parseInt(String(data.expiresIn ?? '3600'), 10)
  };
}

/**
 * Exchanges a Firebase refresh token for a fresh ID token.
 * @param {{ apiKey: string, refreshToken: string, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function refreshIdToken({ apiKey, refreshToken, fetchImpl }) {
  if (!apiKey) throw new FirestoreRestError('not_configured', 'Firebase apiKey is not configured.');
  const url = `${TOKEN_API_BASE}/token?key=${encodeURIComponent(apiKey)}`;
  const body = `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`;
  const data = await safeFetchJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    },
    fetchImpl
  );
  return {
    uid: data.user_id,
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresInSec: Number.parseInt(String(data.expires_in ?? '3600'), 10)
  };
}

/**
 * Fetches a single Firestore document by path. Returns null on HTTP 404.
 * @param {{ projectId: string, idToken: string, docPath: string, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function getDoc({ projectId, idToken, docPath, fetchImpl }) {
  const name = buildDocName(projectId, docPath);
  const url = `${FIRESTORE_API_BASE}/${name}`;
  try {
    const doc = await safeFetchJson(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` }
      },
      fetchImpl
    );
    return {
      name: doc.name,
      data: fromFirestoreFields(doc.fields ?? {}),
      createTime: doc.createTime ?? null,
      updateTime: doc.updateTime ?? null
    };
  } catch (err) {
    if (err instanceof FirestoreRestError && err.code === 'not_found') {
      return null;
    }
    throw err;
  }
}

/**
 * Lists documents inside an owner subcollection (e.g. "users/{uid}/vault").
 * Automatically follows nextPageToken.
 * @param {{ projectId: string, idToken: string, collectionPath: string, pageSize?: number, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function listCollection({ projectId, idToken, collectionPath, pageSize = 200, fetchImpl }) {
  const cleanPath = String(collectionPath || '').replace(/^\/+/, '');
  if (!/^users\/[^/]+\/(vault|presence)$/.test(cleanPath)) {
    throw new FirestoreRestError(
      'forbidden_path',
      'Only users/{uid}/vault and users/{uid}/presence support listing under firestore.rules.'
    );
  }
  const results = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) params.set('pageToken', pageToken);
    const url = `${FIRESTORE_API_BASE}/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${cleanPath}?${params.toString()}`;
    const body = await safeFetchJson(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` }
      },
      fetchImpl
    );
    for (const doc of body.documents ?? []) {
      const id = String(doc.name ?? '').split('/').pop() ?? '';
      results.push({
        id,
        name: doc.name,
        data: fromFirestoreFields(doc.fields ?? {}),
        createTime: doc.createTime ?? null,
        updateTime: doc.updateTime ?? null
      });
    }
    pageToken = body.nextPageToken ?? '';
  } while (pageToken);

  return results;
}

/**
 * Executes Firestore REST v1 :commit requests, chunking automatically at 500 ops per batch.
 * @param {{ projectId: string, idToken: string, writes: Array<Record<string, any>>, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function commitWrites({ projectId, idToken, writes, fetchImpl }) {
  if (!Array.isArray(writes) || writes.length === 0) {
    return { commitTimes: [], writeResults: [] };
  }
  const url = `${FIRESTORE_API_BASE}/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:commit`;
  const commitTimes = [];
  const writeResults = [];
  for (let i = 0; i < writes.length; i += MAX_COMMIT_OPS) {
    const chunk = writes.slice(i, i + MAX_COMMIT_OPS);
    const resp = await safeFetchJson(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ writes: chunk })
      },
      fetchImpl
    );
    if (resp?.commitTime) commitTimes.push(resp.commitTime);
    if (Array.isArray(resp?.writeResults)) writeResults.push(...resp.writeResults);
  }
  return { commitTimes, writeResults };
}

/**
 * @param {{ projectId: string, idToken: string, uid: string, profileEnvelope: Record<string, any>, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function commitProfileCreate({ projectId, idToken, uid, profileEnvelope, fetchImpl }) {
  const write = buildProfileCreateWrite(projectId, uid, profileEnvelope);
  return commitWrites({ projectId, idToken, writes: [write], fetchImpl });
}

/**
 * @param {{ projectId: string, idToken: string, uid: string, profileEnvelope: Record<string, any>, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function commitProfileUpdate({ projectId, idToken, uid, profileEnvelope, fetchImpl }) {
  const write = buildProfileUpdateWrite(projectId, uid, profileEnvelope);
  return commitWrites({ projectId, idToken, writes: [write], fetchImpl });
}

/**
 * @param {{
 *   projectId: string,
 *   idToken: string,
 *   uid: string,
 *   docId: string,
 *   vaultEnvelope: Record<string, any>,
 *   previousRevision?: number,
 *   updateTime?: string,
 *   fetchImpl?: typeof globalThis.fetch
 * }} params
 */
export async function commitVaultDoc({
  projectId,
  idToken,
  uid,
  docId,
  vaultEnvelope,
  previousRevision,
  updateTime,
  fetchImpl
}) {
  const write = buildVaultDocWrite(projectId, uid, docId, vaultEnvelope, { previousRevision, updateTime });
  return commitWrites({ projectId, idToken, writes: [write], fetchImpl });
}

/**
 * @param {{ projectId: string, idToken: string, uid: string, deviceId: string, presenceEnvelope: Record<string, any>, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function commitPresence({ projectId, idToken, uid, deviceId, presenceEnvelope, fetchImpl }) {
  const write = buildPresenceWrite(projectId, uid, deviceId, presenceEnvelope);
  return commitWrites({ projectId, idToken, writes: [write], fetchImpl });
}

/**
 * @param {{ projectId: string, idToken: string, docPath: string, fetchImpl?: typeof globalThis.fetch }} params
 */
export async function deleteDoc({ projectId, idToken, docPath, fetchImpl }) {
  const write = buildDeleteWrite(projectId, docPath);
  return commitWrites({ projectId, idToken, writes: [write], fetchImpl });
}
