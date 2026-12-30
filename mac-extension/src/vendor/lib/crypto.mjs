/**
 * VitalGuard Zero-Dependency E2EE Crypto Module (ES2022)
 * Compatible with Node 22+, browsers, MV3 extensions, and Electron.
 * Strictly aligned with shared/E2EE_SPEC.md and firestore.rules.
 */

import { isValidCalendarDateKey } from './istTime.mjs';

export const SCHEMA_VERSION = 1;
export const KDF_ID = 'PBKDF2-SHA256';
export const DEFAULT_ITER = 210_000;
export const MIN_ITER = 100_000;
export const MAX_ITER = 600_000;
export const SALT_BYTE_LEN = 16;
export const IV_BYTE_LEN = 12;
export const TAG_BIT_LEN = 128;
export const TAG_BYTE_LEN = 16;
export const MAX_CIPHERTEXT_B64_LEN = 700_000;
export const MAX_PRESENCE_CIPHERTEXT_B64_LEN = 4_096;
export const MAX_VERIFIER_CIPHERTEXT_B64_LEN = 256;
export const VERIFIER_PLAINTEXT = 'vitalguard:verify:v1';
export const MAX_COMMIT_BATCH_OPS = 500;

const VALID_CLIENT_DEVICES = new Set(['web', 'android', 'mac-menubar', 'mac-extension']);
const PRESENCE_DEVICE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const STRICT_STD_B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_CHUNK_SIZE = 0x8000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export class CryptoError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {unknown} [cause]
   */
  constructor(code, message, cause) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'CryptoError';
    this.code = code;
  }
}

/**
 * Returns WebCrypto SubtleCrypto without requiring node:crypto imports.
 * @returns {SubtleCrypto}
 */
export function getSubtleCrypto() {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new CryptoError('webcrypto_unavailable', 'WebCrypto SubtleCrypto is unavailable in this runtime.');
  }
  return cryptoObj.subtle;
}

/**
 * Generates cryptographically strong random bytes.
 * @param {number} length
 * @returns {Uint8Array}
 */
export function randomBytes(length) {
  if (!Number.isInteger(length) || length < 0) {
    throw new CryptoError('invalid_length', 'Random byte length must be a non-negative integer.');
  }
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new CryptoError('webcrypto_unavailable', 'WebCrypto CSPRNG is unavailable in this runtime.');
  }
  const out = new Uint8Array(length);
  if (length > 0) {
    cryptoObj.getRandomValues(out);
  }
  return out;
}

/**
 * Encodes Uint8Array to canonical RFC 4648 standard Base64 with '=' padding and zero whitespace.
 * Uses chunked String.fromCharCode to avoid stack overflow on large payloads (64 KB+).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new CryptoError('invalid_input', 'bytesToBase64 expects a Uint8Array.');
  }
  if (bytes.length === 0) return '';
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return globalThis.btoa(binary);
}

/**
 * Decodes canonical RFC 4648 standard Base64 strictly (rejects whitespace, URL-safe chars, bad padding).
 * @param {string} b64
 * @returns {Uint8Array}
 */
export function base64ToBytes(b64) {
  if (typeof b64 !== 'string') {
    throw new CryptoError('invalid_base64', 'Base64 input must be a string.');
  }
  if (b64.length === 0) return new Uint8Array(0);
  if (b64.length % 4 !== 0 || !STRICT_STD_B64_RE.test(b64)) {
    throw new CryptoError('invalid_base64', 'Input is not canonical standard RFC 4648 Base64 without whitespace.');
  }
  let binary;
  try {
    binary = globalThis.atob(b64);
  } catch (err) {
    throw new CryptoError('invalid_base64', 'Failed to decode Base64 string.', err);
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  // Reject non-canonical trailing unused bits
  if (bytesToBase64(out) !== b64) {
    throw new CryptoError('invalid_base64', 'Non-canonical Base64 padding bits detected.');
  }
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToHex(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new CryptoError('invalid_input', 'bytesToHex expects a Uint8Array.');
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * @param {string} hex
 * @returns {Uint8Array}
 */
export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new CryptoError('invalid_hex', 'Hex input must have even length and contain only hex characters.');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Generates an offline-mode local UID ("local_" + 24 lowercase hex chars).
 * @returns {string}
 */
export function generateLocalUid() {
  return `local_${bytesToHex(randomBytes(12))}`;
}

/**
 * Validates that a logical docKey conforms to E2EE_SPEC.md.
 * @param {string} docKey
 * @returns {boolean}
 */
export function isValidDocKey(docKey) {
  if (typeof docKey !== 'string' || docKey.length === 0) return false;
  if (docKey === 'meta/profile:verifier' || docKey === 'state_current' || docKey === 'rules_v1') {
    return true;
  }
  if (/^log_[0-9]{4}_[0-9]{2}_[0-9]{2}$/.test(docKey)) {
    return isValidCalendarDateKey(docKey.slice(4));
  }
  if (docKey.startsWith('presence:')) {
    return PRESENCE_DEVICE_ID_RE.test(docKey.slice('presence:'.length));
  }
  return false;
}

/**
 * Builds UTF-8 AAD string: "vitalguard:v1:" + uid + ":" + docKey.
 * @param {string} uid
 * @param {string} docKey
 * @returns {string}
 */
export function buildAad(uid, docKey) {
  if (typeof uid !== 'string' || uid.length === 0 || /[:\s]/.test(uid)) {
    throw new CryptoError('invalid_aad', 'uid must be a non-empty string without colons or whitespace.');
  }
  if (!isValidDocKey(docKey)) {
    throw new CryptoError('invalid_aad', `Invalid docKey for AAD: ${String(docKey)}`);
  }
  return `vitalguard:v1:${uid}:${docKey}`;
}

/**
 * @param {number} iter
 */
function assertValidIter(iter) {
  if (!Number.isInteger(iter) || iter < MIN_ITER || iter > MAX_ITER) {
    throw new CryptoError('invalid_iter', `PBKDF2 iterations must be an integer in ${MIN_ITER}..${MAX_ITER}.`);
  }
}

/**
 * @param {string} passphrase
 * @param {Uint8Array} saltBytes
 * @param {number} iter
 * @param {boolean} extractable
 * @returns {Promise<CryptoKey>}
 */
async function deriveAesKeyInternal(passphrase, saltBytes, iter, extractable) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new CryptoError('invalid_passphrase', 'Passphrase must be a non-empty string.');
  }
  if (!(saltBytes instanceof Uint8Array) || saltBytes.length < 12 || saltBytes.length > 48) {
    throw new CryptoError('invalid_salt', 'Salt must be a Uint8Array between 12 and 48 bytes.');
  }
  assertValidIter(iter);

  const subtle = getSubtleCrypto();
  // Exact UTF-8 bytes without trimming or Unicode normalization.
  const passBytes = textEncoder.encode(passphrase);
  const keyMaterial = await subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveKey']);
  const derived = await subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: iter, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
  passBytes.fill(0);
  return derived;
}

/**
 * Derives a non-extractable 256-bit AES-GCM CryptoKey using PBKDF2-SHA256.
 * @param {string} passphrase
 * @param {Uint8Array | string} salt - raw bytes or canonical Base64 string
 * @param {number} [iter=DEFAULT_ITER]
 * @returns {Promise<CryptoKey>}
 */
export async function deriveKey(passphrase, salt, iter = DEFAULT_ITER) {
  const saltBytes = typeof salt === 'string' ? base64ToBytes(salt) : salt;
  return deriveAesKeyInternal(passphrase, saltBytes, iter, false);
}

/**
 * Derives raw 32-byte key material (for golden-vector verification only; do not persist).
 * @param {string} passphrase
 * @param {Uint8Array | string} salt
 * @param {number} [iter=DEFAULT_ITER]
 * @returns {Promise<Uint8Array>}
 */
export async function deriveKeyBytes(passphrase, salt, iter = DEFAULT_ITER) {
  const saltBytes = typeof salt === 'string' ? base64ToBytes(salt) : salt;
  const key = await deriveAesKeyInternal(passphrase, saltBytes, iter, true);
  const raw = await getSubtleCrypto().exportKey('raw', key);
  return new Uint8Array(raw);
}

/**
 * Encrypts raw bytes with AES-256-GCM returning ciphertext || tag16 bytes.
 * @param {CryptoKey} key
 * @param {Uint8Array} plaintextBytes
 * @param {string | Uint8Array} aad
 * @param {Uint8Array} [ivOverride] - ONLY for deterministic golden-vector testing
 * @returns {Promise<{ iv: Uint8Array, ciphertext: Uint8Array, ivB64: string, ciphertextB64: string }>}
 */
export async function encryptBytes(key, plaintextBytes, aad, ivOverride) {
  if (!(plaintextBytes instanceof Uint8Array)) {
    throw new CryptoError('invalid_input', 'plaintextBytes must be a Uint8Array.');
  }
  const iv = ivOverride ?? randomBytes(IV_BYTE_LEN);
  if (!(iv instanceof Uint8Array) || iv.length !== IV_BYTE_LEN) {
    throw new CryptoError('invalid_iv', `AES-GCM IV must be exactly ${IV_BYTE_LEN} bytes.`);
  }
  const aadBytes = typeof aad === 'string' ? textEncoder.encode(aad) : aad;
  if (!(aadBytes instanceof Uint8Array)) {
    throw new CryptoError('invalid_aad', 'AAD must be a string or Uint8Array.');
  }

  const subtle = getSubtleCrypto();
  const encrypted = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aadBytes, tagLength: TAG_BIT_LEN },
    key,
    plaintextBytes
  );
  const ciphertext = new Uint8Array(encrypted);
  return {
    iv,
    ciphertext,
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(ciphertext)
  };
}

/**
 * Decrypts AES-256-GCM ciphertext || tag16 bytes with exact AAD verification.
 * @param {CryptoKey} key
 * @param {Uint8Array | string} ciphertext
 * @param {Uint8Array | string} iv
 * @param {string | Uint8Array} aad
 * @returns {Promise<Uint8Array>}
 */
export async function decryptBytes(key, ciphertext, iv, aad) {
  const ctBytes = typeof ciphertext === 'string' ? base64ToBytes(ciphertext) : ciphertext;
  const ivBytes = typeof iv === 'string' ? base64ToBytes(iv) : iv;
  const aadBytes = typeof aad === 'string' ? textEncoder.encode(aad) : aad;

  if (!(ctBytes instanceof Uint8Array) || ctBytes.length < TAG_BYTE_LEN) {
    throw new CryptoError('authentication_failed', 'Ciphertext is shorter than the 16-byte GCM tag.');
  }
  if (!(ivBytes instanceof Uint8Array) || ivBytes.length !== IV_BYTE_LEN) {
    throw new CryptoError('invalid_iv', `AES-GCM IV must be exactly ${IV_BYTE_LEN} bytes.`);
  }
  if (!(aadBytes instanceof Uint8Array)) {
    throw new CryptoError('invalid_aad', 'AAD must be a string or Uint8Array.');
  }

  const subtle = getSubtleCrypto();
  try {
    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes, additionalData: aadBytes, tagLength: TAG_BIT_LEN },
      key,
      ctBytes
    );
    return new Uint8Array(decrypted);
  } catch (err) {
    throw new CryptoError('authentication_failed', 'Decryption failed (wrong key, tampered data, or mismatched AAD).', err);
  }
}

/**
 * Encrypts a JSON-serializable value with AES-256-GCM.
 * @param {CryptoKey} key
 * @param {unknown} value
 * @param {string} aad
 * @param {Uint8Array} [ivOverride]
 * @returns {Promise<{ ivB64: string, ciphertextB64: string }>}
 */
export async function encryptJson(key, value, aad, ivOverride) {
  const json = JSON.stringify(value);
  if (json === undefined) {
    throw new CryptoError('invalid_input', 'Payload is not JSON-serializable.');
  }
  const res = await encryptBytes(key, textEncoder.encode(json), aad, ivOverride);
  return { ivB64: res.ivB64, ciphertextB64: res.ciphertextB64 };
}

/**
 * Decrypts AES-256-GCM ciphertext and parses UTF-8 JSON.
 * @param {CryptoKey} key
 * @param {string} ciphertextB64
 * @param {string} ivB64
 * @param {string} aad
 * @returns {Promise<any>}
 */
export async function decryptJson(key, ciphertextB64, ivB64, aad) {
  const ptBytes = await decryptBytes(key, ciphertextB64, ivB64, aad);
  let text;
  try {
    text = textDecoder.decode(ptBytes);
  } catch (err) {
    throw new CryptoError('invalid_utf8', 'Decrypted payload is not valid UTF-8.', err);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CryptoError('invalid_json', 'Decrypted payload is not valid JSON.', err);
  }
}

/**
 * Creates a meta/profile envelope (6 client-supplied fields; timestamps added server-side or locally).
 * @param {string} passphrase
 * @param {string} uid
 * @param {{ iter?: number, saltBytes?: Uint8Array, ivOverride?: Uint8Array }} [options]
 * @returns {Promise<{ profile: { schemaVersion: 1, kdf: 'PBKDF2-SHA256', iter: number, saltB64: string, verifierIvB64: string, verifierCiphertextB64: string }, key: CryptoKey }>}
 */
export async function createProfileEnvelope(passphrase, uid, options = {}) {
  const iter = options.iter ?? DEFAULT_ITER;
  assertValidIter(iter);
  const saltBytes = options.saltBytes ?? randomBytes(SALT_BYTE_LEN);
  if (saltBytes.length !== SALT_BYTE_LEN) {
    throw new CryptoError('invalid_salt', `Salt must be ${SALT_BYTE_LEN} bytes for new profile envelopes.`);
  }
  const saltB64 = bytesToBase64(saltBytes);
  const key = await deriveKey(passphrase, saltBytes, iter);
  const aad = buildAad(uid, 'meta/profile:verifier');
  const encrypted = await encryptBytes(
    key,
    textEncoder.encode(VERIFIER_PLAINTEXT),
    aad,
    options.ivOverride
  );
  if (encrypted.ciphertextB64.length > MAX_VERIFIER_CIPHERTEXT_B64_LEN) {
    throw new CryptoError('size_limit', 'Verifier ciphertext exceeded Firestore rule limit.');
  }
  return {
    profile: {
      schemaVersion: SCHEMA_VERSION,
      kdf: KDF_ID,
      iter,
      saltB64,
      verifierIvB64: encrypted.ivB64,
      verifierCiphertextB64: encrypted.ciphertextB64
    },
    key
  };
}

/**
 * Verifies a passphrase against a meta/profile envelope. Returns generic error on auth failure.
 * @param {string} passphrase
 * @param {string} uid
 * @param {{ schemaVersion: number, kdf: string, iter: number, saltB64: string, verifierIvB64: string, verifierCiphertextB64: string }} profile
 * @returns {Promise<{ ok: true, key: CryptoKey } | { ok: false, error: string }>}
 */
export async function verifyPassphrase(passphrase, uid, profile) {
  if (!profile || profile.schemaVersion !== SCHEMA_VERSION || profile.kdf !== KDF_ID) {
    return { ok: false, error: 'Unsupported profile format.' };
  }
  try {
    const key = await deriveKey(passphrase, profile.saltB64, profile.iter);
    const aad = buildAad(uid, 'meta/profile:verifier');
    const ptBytes = await decryptBytes(key, profile.verifierCiphertextB64, profile.verifierIvB64, aad);
    const pt = textDecoder.decode(ptBytes);
    if (pt !== VERIFIER_PLAINTEXT) {
      return { ok: false, error: 'Wrong passphrase' };
    }
    return { ok: true, key };
  } catch (err) {
    if (err instanceof CryptoError && (err.code === 'authentication_failed' || err.code === 'invalid_passphrase')) {
      return { ok: false, error: 'Wrong passphrase' };
    }
    return { ok: false, error: 'Wrong passphrase' };
  }
}

/**
 * Encrypts a vault document payload into the exact 8 client keys for users/{uid}/vault/{docId}.
 * (Server adds updatedAt via REQUEST_TIME transform on :commit.)
 * @param {{
 *   key: CryptoKey,
 *   uid: string,
 *   docKey: string,
 *   payload: unknown,
 *   saltB64: string,
 *   iter: number,
 *   clientDevice: 'web' | 'android' | 'mac-menubar' | 'mac-extension',
 *   revision: number,
 *   ivOverride?: Uint8Array
 * }} params
 */
export async function encryptVaultDoc(params) {
  const { key, uid, docKey, payload, saltB64, iter, clientDevice, revision, ivOverride } = params;
  if (docKey === 'meta/profile:verifier' || docKey.startsWith('presence:')) {
    throw new CryptoError('invalid_doc_key', `docKey "${docKey}" is not a vault document ID.`);
  }
  const aad = buildAad(uid, docKey);
  assertValidIter(iter);
  const saltBytes = base64ToBytes(saltB64);
  if (saltB64.length < 16 || saltB64.length > 64 || saltBytes.length < 12) {
    throw new CryptoError('invalid_salt', 'saltB64 must be canonical Base64 with length 16..64.');
  }
  if (!VALID_CLIENT_DEVICES.has(clientDevice)) {
    throw new CryptoError('invalid_device', `Invalid clientDevice: ${String(clientDevice)}`);
  }
  if (!Number.isSafeInteger(revision) || revision < 1 || revision > Number.MAX_SAFE_INTEGER) {
    throw new CryptoError('invalid_revision', 'revision must be a safe integer >= 1.');
  }

  const { ivB64, ciphertextB64 } = await encryptJson(key, payload, aad, ivOverride);
  if (ciphertextB64.length < 16 || ciphertextB64.length > MAX_CIPHERTEXT_B64_LEN) {
    throw new CryptoError(
      'size_limit',
      `Vault ciphertextB64 length (${ciphertextB64.length}) exceeds allowed 16..${MAX_CIPHERTEXT_B64_LEN} bounds.`
    );
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    kdf: KDF_ID,
    iter,
    saltB64,
    ivB64,
    ciphertextB64,
    clientDevice,
    revision
  };
}

/**
 * Decrypts a vault document envelope. Honors per-doc saltB64/iter when passphrase is supplied.
 * @param {{
 *   key?: CryptoKey,
 *   passphrase?: string,
 *   uid: string,
 *   docKey: string,
 *   envelope: { schemaVersion: number, kdf: string, iter: number, saltB64: string, ivB64: string, ciphertextB64: string },
 *   profileSaltB64?: string,
 *   profileIter?: number
 * }} params
 * @returns {Promise<any>}
 */
export async function decryptVaultDoc(params) {
  const { key, passphrase, uid, docKey, envelope, profileSaltB64, profileIter } = params;
  if (!envelope || envelope.schemaVersion !== SCHEMA_VERSION || envelope.kdf !== KDF_ID) {
    throw new CryptoError('invalid_envelope', 'Unsupported vault document envelope.');
  }
  if (docKey === 'meta/profile:verifier' || docKey.startsWith('presence:')) {
    throw new CryptoError('invalid_doc_key', `docKey "${docKey}" is not a vault document ID.`);
  }
  const aad = buildAad(uid, docKey);
  const differsFromProfile =
    (profileSaltB64 !== undefined && envelope.saltB64 !== profileSaltB64) ||
    (profileIter !== undefined && envelope.iter !== profileIter);

  let activeKey = key;
  if ((!activeKey || differsFromProfile) && typeof passphrase === 'string') {
    activeKey = await deriveKey(passphrase, envelope.saltB64, envelope.iter);
  }
  if (!activeKey) {
    throw new CryptoError('missing_key', 'A derived key or passphrase is required to decrypt this document.');
  }
  return decryptJson(activeKey, envelope.ciphertextB64, envelope.ivB64, aad);
}

/**
 * Encrypts the optional tiny status payload for users/{uid}/presence/{deviceId}.
 * @param {{ key: CryptoKey, uid: string, deviceId: string, status: Record<string, unknown>, ivOverride?: Uint8Array }} params
 * @returns {Promise<{ ivB64: string, ciphertextB64: string }>}
 */
export async function encryptPresenceStatus(params) {
  const { key, uid, deviceId, status, ivOverride } = params;
  if (!PRESENCE_DEVICE_ID_RE.test(deviceId)) {
    throw new CryptoError('invalid_device_id', `Invalid presence deviceId: ${String(deviceId)}`);
  }
  const aad = buildAad(uid, `presence:${deviceId}`);
  const { ivB64, ciphertextB64 } = await encryptJson(key, status, aad, ivOverride);
  if (ciphertextB64.length < 16 || ciphertextB64.length > MAX_PRESENCE_CIPHERTEXT_B64_LEN) {
    throw new CryptoError(
      'size_limit',
      `Presence status ciphertextB64 length (${ciphertextB64.length}) exceeds 16..${MAX_PRESENCE_CIPHERTEXT_B64_LEN}.`
    );
  }
  return { ivB64, ciphertextB64 };
}

/**
 * Decrypts optional presence status payload.
 * @param {{ key: CryptoKey, uid: string, deviceId: string, ivB64: string, ciphertextB64: string }} params
 * @returns {Promise<any>}
 */
export async function decryptPresenceStatus(params) {
  const { key, uid, deviceId, ivB64, ciphertextB64 } = params;
  if (!PRESENCE_DEVICE_ID_RE.test(deviceId)) {
    throw new CryptoError('invalid_device_id', `Invalid presence deviceId: ${String(deviceId)}`);
  }
  const aad = buildAad(uid, `presence:${deviceId}`);
  return decryptJson(key, ciphertextB64, ivB64, aad);
}

/**
 * Rotates passphrase and/or KDF iterations across profile + all vault documents.
 * Chunks operations into batches of <= 500 ops with meta/profile updated in the final batch.
 * @param {{
 *   oldPassphrase: string,
 *   newPassphrase: string,
 *   uid: string,
 *   oldProfile: { schemaVersion: 1, kdf: 'PBKDF2-SHA256', iter: number, saltB64: string, verifierIvB64: string, verifierCiphertextB64: string },
 *   vaultDocs: Array<{ docKey: string, envelope: any }>,
 *   newIter?: number,
 *   clientDevice: 'web' | 'android' | 'mac-menubar' | 'mac-extension'
 * }} params
 */
export async function rotateVaultEnvelopes(params) {
  const { oldPassphrase, newPassphrase, uid, oldProfile, vaultDocs, newIter = DEFAULT_ITER, clientDevice } = params;
  const check = await verifyPassphrase(oldPassphrase, uid, oldProfile);
  if (!check.ok) {
    throw new CryptoError('authentication_failed', 'Wrong passphrase');
  }
  const oldKey = check.key;
  const { profile: newProfile, key: newKey } = await createProfileEnvelope(newPassphrase, uid, { iter: newIter });

  /** @type {Array<{ docKey: string, envelope: any }>} */
  const rotatedDocs = [];
  for (const item of vaultDocs) {
    const plaintext = await decryptVaultDoc({
      key: oldKey,
      passphrase: oldPassphrase,
      uid,
      docKey: item.docKey,
      envelope: item.envelope,
      profileSaltB64: oldProfile.saltB64,
      profileIter: oldProfile.iter
    });
    const nextRev = Math.min(Number.MAX_SAFE_INTEGER, item.envelope.revision + 1);
    const newEnv = await encryptVaultDoc({
      key: newKey,
      uid,
      docKey: item.docKey,
      payload: plaintext,
      saltB64: newProfile.saltB64,
      iter: newProfile.iter,
      clientDevice,
      revision: nextRev
    });
    rotatedDocs.push({ docKey: item.docKey, envelope: newEnv });
  }

  // Group into Firestore 500-op batches; meta/profile update goes in the final batch.
  /** @type {Array<{ vaultDocs: Array<{ docKey: string, envelope: any }>, includeProfileUpdate: boolean }>} */
  const batches = [];
  if (rotatedDocs.length === 0) {
    batches.push({ vaultDocs: [], includeProfileUpdate: true });
  } else {
    let idx = 0;
    while (idx < rotatedDocs.length) {
      const remaining = rotatedDocs.length - idx;
      if (remaining <= MAX_COMMIT_BATCH_OPS - 1) {
        batches.push({
          vaultDocs: rotatedDocs.slice(idx),
          includeProfileUpdate: true
        });
        break;
      }
      batches.push({
        vaultDocs: rotatedDocs.slice(idx, idx + MAX_COMMIT_BATCH_OPS),
        includeProfileUpdate: false
      });
      idx += MAX_COMMIT_BATCH_OPS;
    }
  }

  return { newProfile, newKey, rotatedDocs, batches };
}
