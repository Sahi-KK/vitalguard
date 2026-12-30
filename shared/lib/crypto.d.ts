export const SCHEMA_VERSION: 1;
export const KDF_ID: 'PBKDF2-SHA256';
export const DEFAULT_ITER: 210000;
export const MIN_ITER: 100000;
export const MAX_ITER: 600000;
export const SALT_BYTE_LEN: 16;
export const IV_BYTE_LEN: 12;
export const TAG_BIT_LEN: 128;
export const TAG_BYTE_LEN: 16;
export const MAX_CIPHERTEXT_B64_LEN: 700000;
export const MAX_PRESENCE_CIPHERTEXT_B64_LEN: 4096;
export const MAX_VERIFIER_CIPHERTEXT_B64_LEN: 256;
export const VERIFIER_PLAINTEXT: 'vitalguard:verify:v1';
export const MAX_COMMIT_BATCH_OPS: 500;

export type ClientDevice = 'web' | 'android' | 'mac-menubar' | 'mac-extension';

export interface ProfileEnvelope {
  schemaVersion: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  saltB64: string;
  verifierIvB64: string;
  verifierCiphertextB64: string;
}

export interface VaultEnvelope {
  schemaVersion: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  clientDevice: ClientDevice;
  revision: number;
}

export class CryptoError extends Error {
  code: string;
  constructor(code: string, message: string, cause?: unknown);
}

export function getSubtleCrypto(): SubtleCrypto;
export function randomBytes(length: number): Uint8Array;
export function bytesToBase64(bytes: Uint8Array): string;
export function base64ToBytes(b64: string): Uint8Array;
export function bytesToHex(bytes: Uint8Array): string;
export function hexToBytes(hex: string): Uint8Array;
export function generateLocalUid(): string;
export function isValidDocKey(docKey: string): boolean;
export function buildAad(uid: string, docKey: string): string;
export function deriveKey(passphrase: string, salt: Uint8Array | string, iter?: number): Promise<CryptoKey>;
export function deriveKeyBytes(passphrase: string, salt: Uint8Array | string, iter?: number): Promise<Uint8Array>;
export function encryptBytes(
  key: CryptoKey,
  plaintextBytes: Uint8Array,
  aad: string | Uint8Array,
  ivOverride?: Uint8Array
): Promise<{ iv: Uint8Array; ciphertext: Uint8Array; ivB64: string; ciphertextB64: string }>;
export function decryptBytes(
  key: CryptoKey,
  ciphertext: Uint8Array | string,
  iv: Uint8Array | string,
  aad: string | Uint8Array
): Promise<Uint8Array>;
export function encryptJson(
  key: CryptoKey,
  value: unknown,
  aad: string,
  ivOverride?: Uint8Array
): Promise<{ ivB64: string; ciphertextB64: string }>;
export function decryptJson<T = unknown>(
  key: CryptoKey,
  ciphertextB64: string,
  ivB64: string,
  aad: string
): Promise<T>;
export function createProfileEnvelope(
  passphrase: string,
  uid: string,
  options?: { iter?: number; saltBytes?: Uint8Array; ivOverride?: Uint8Array }
): Promise<{ profile: ProfileEnvelope; key: CryptoKey }>;
export function verifyPassphrase(
  passphrase: string,
  uid: string,
  profile: ProfileEnvelope
): Promise<{ ok: true; key: CryptoKey } | { ok: false; error: string }>;
export function encryptVaultDoc(params: {
  key: CryptoKey;
  uid: string;
  docKey: string;
  payload: unknown;
  saltB64: string;
  iter: number;
  clientDevice: ClientDevice;
  revision: number;
  ivOverride?: Uint8Array;
}): Promise<VaultEnvelope>;
export function decryptVaultDoc<T = unknown>(params: {
  key?: CryptoKey;
  passphrase?: string;
  uid: string;
  docKey: string;
  envelope: VaultEnvelope;
  profileSaltB64?: string;
  profileIter?: number;
}): Promise<T>;
export function encryptPresenceStatus(params: {
  key: CryptoKey;
  uid: string;
  deviceId: string;
  status: Record<string, unknown>;
  ivOverride?: Uint8Array;
}): Promise<{ ivB64: string; ciphertextB64: string }>;
export function decryptPresenceStatus<T = unknown>(params: {
  key: CryptoKey;
  uid: string;
  deviceId: string;
  ivB64: string;
  ciphertextB64: string;
}): Promise<T>;
export function rotateVaultEnvelopes(params: {
  oldPassphrase: string;
  newPassphrase: string;
  uid: string;
  oldProfile: ProfileEnvelope;
  vaultDocs: Array<{ docKey: string; envelope: VaultEnvelope }>;
  newIter?: number;
  clientDevice: ClientDevice;
}): Promise<{
  newProfile: ProfileEnvelope;
  newKey: CryptoKey;
  rotatedDocs: Array<{ docKey: string; envelope: VaultEnvelope }>;
  batches: Array<{
    vaultDocs: Array<{ docKey: string; envelope: VaultEnvelope }>;
    includeProfileUpdate: boolean;
  }>;
}>;
