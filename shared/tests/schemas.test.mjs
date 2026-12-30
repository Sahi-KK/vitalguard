import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assertExactKeys,
  validateProfileDoc,
  validateVaultDoc,
  validatePresenceDoc,
  validateVaultDocId,
  validatePresenceDeviceId,
  validateClientDevice,
  validateCustomRule,
  validateStatePayload,
  validateRulesPayload,
  validateDailyLogPayload,
  validatePresenceStatusPayload
} from '../lib/schemas.mjs';
import {
  createDefaultStatePayload,
  createDefaultRulesPayload,
  createDefaultDailyLogPayload,
  stripLocalWrapperForCloud,
  validateImportBackup,
  createEmptyLocalVault,
  prepareExportBackup
} from '../lib/localVault.mjs';

const VALID_SALT = 'AAECAwQFBgcICQoLDA0ODw==';
const VALID_IV = 'EBESExQVFhcYGRob';
const VALID_VERIFIER_CT = 'eC9o3SnzIAWLu7Hps8zpuQmJHy6tda9AUTO3ZxeDAB2EqXbV';
const VALID_CT = '2R/BAAq4mUA+0ZqzyV0l6cVVHDHiX67g6YQR38+pzd8QBmvt0nx8Qfs/AdOuUb+jAORH0XsCGwwlosttbTNa0XHp6XOBWbLWF5u8MoaGYKsfij3pGeYOtdycpjRzF++C2JU=';

test('meta/profile exact 8-key validation and kdf/iter/extra-key rejections', () => {
  const validProfile = {
    schemaVersion: 1,
    kdf: 'PBKDF2-SHA256',
    iter: 210_000,
    saltB64: VALID_SALT,
    verifierIvB64: VALID_IV,
    verifierCiphertextB64: VALID_VERIFIER_CT,
    createdAt: 'REQUEST_TIME',
    updatedAt: 'REQUEST_TIME'
  };
  assert.equal(validateProfileDoc(validProfile).valid, true);
  assert.equal(validateProfileDoc({ ...validProfile, kdf: 'PBKDF2-HMAC-SHA256' }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, iter: 99_999 }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, iter: 600_001 }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, iter: 210000.5 }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, schemaVersion: 2 }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, ownerId: 'uid_1' }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, saltB64: 'short==' }).valid, false);
  assert.equal(validateProfileDoc({ ...validProfile, saltB64: 'AAECAwQFBgcICQoLDA0ODw==\n' }).valid, false);

  const missingTs = { ...validProfile };
  delete missingTs.createdAt;
  delete missingTs.updatedAt;
  assert.equal(validateProfileDoc(missingTs).valid, false);
  assert.equal(validateProfileDoc(missingTs, { requireTimestamps: false }).valid, true);
});

test('vault/{docId} exact 9-key validation, real calendar date, ciphertext bounds, and +1000 revision clamp', () => {
  const validVault = {
    schemaVersion: 1,
    kdf: 'PBKDF2-SHA256',
    iter: 210_000,
    saltB64: VALID_SALT,
    ivB64: VALID_IV,
    ciphertextB64: VALID_CT,
    clientDevice: 'web',
    revision: 5,
    updatedAt: 'REQUEST_TIME'
  };

  assert.equal(validateVaultDoc(validVault, { docId: 'state_current' }).valid, true);
  assert.equal(validateVaultDoc(validVault, { docId: 'rules_v1' }).valid, true);
  assert.equal(validateVaultDoc(validVault, { docId: 'log_2026_12_29' }).valid, true);
  assert.equal(validateVaultDoc(validVault, { docId: 'log_2024_02_29' }).valid, true);

  // Impossible calendar dates rejected
  assert.equal(validateVaultDocId('log_2026_02_31').valid, false);
  assert.equal(validateVaultDocId('log_2025_02_29').valid, false);
  assert.equal(validateVaultDocId('log_2026-12-29').valid, false);
  assert.equal(validateVaultDocId('other_doc').valid, false);

  // Extra key (like tagB64 or localDirty) rejected
  assert.equal(validateVaultDoc({ ...validVault, tagB64: 'AAAA' }).valid, false);
  assert.equal(validateVaultDoc({ ...validVault, localDirty: true }).valid, false);

  // Ciphertext bounds
  assert.equal(validateVaultDoc({ ...validVault, ciphertextB64: 'AAAAAAAAAAAA' }).valid, false); // 12 < 16
  assert.equal(validateVaultDoc({ ...validVault, ciphertextB64: 'A'.repeat(700_004) }).valid, false); // > 700000
  assert.equal(validateVaultDoc({ ...validVault, ciphertextB64: `${VALID_CT.slice(0, 12)} ${VALID_CT.slice(12)}` }).valid, false);

  // Revision bounds and +1000 clamp
  assert.equal(validateVaultDoc({ ...validVault, revision: 0 }).valid, false);
  assert.equal(validateVaultDoc({ ...validVault, revision: 5 }, { previousRevision: 5 }).valid, true); // idempotent retry
  assert.equal(validateVaultDoc({ ...validVault, revision: 4 }, { previousRevision: 5 }).valid, false); // rollback
  assert.equal(validateVaultDoc({ ...validVault, revision: 1005 }, { previousRevision: 5 }).valid, true); // exact +1000
  assert.equal(validateVaultDoc({ ...validVault, revision: 1006 }, { previousRevision: 5 }).valid, false); // +1001 rejected
  assert.equal(validateVaultDoc({ ...validVault, revision: Number.MAX_SAFE_INTEGER + 1 }).valid, false);

  // Device enum
  assert.equal(validateClientDevice('mac-extension').valid, true);
  assert.equal(validateClientDevice('ios').valid, false);
});

test('presence/{deviceId} enforces 4 required keys, rejects KDF keys, and requires paired ivB64/ciphertextB64', () => {
  const base = {
    schemaVersion: 1,
    clientDevice: 'android',
    activeAt: 'REQUEST_TIME',
    isActive: true
  };
  assert.equal(validatePresenceDoc(base, { deviceId: 'android_9f2a1b' }).valid, true);
  assert.equal(validatePresenceDoc({ ...base, ivB64: VALID_IV, ciphertextB64: VALID_VERIFIER_CT }).valid, true);
  // Half-pair rejected
  assert.equal(validatePresenceDoc({ ...base, ivB64: VALID_IV }).valid, false);
  assert.equal(validatePresenceDoc({ ...base, ciphertextB64: VALID_VERIFIER_CT }).valid, false);
  // Forbidden KDF / updatedAt fields rejected
  assert.equal(validatePresenceDoc({ ...base, kdf: 'PBKDF2-SHA256' }).valid, false);
  assert.equal(validatePresenceDoc({ ...base, iter: 210_000 }).valid, false);
  assert.equal(validatePresenceDoc({ ...base, saltB64: VALID_SALT }).valid, false);
  assert.equal(validatePresenceDoc({ ...base, updatedAt: 'REQUEST_TIME' }).valid, false);
  // Oversized presence ciphertext > 4096 rejected
  assert.equal(validatePresenceDoc({ ...base, ivB64: VALID_IV, ciphertextB64: 'A'.repeat(4100) }).valid, false);

  assert.equal(validatePresenceDeviceId('abc').valid, false);
  assert.equal(validatePresenceDeviceId('valid_dev-123').valid, true);
  assert.equal(validatePresenceDeviceId('bad space').valid, false);
  assert.equal(validatePresenceDeviceId('a'.repeat(65)).valid, false);
});

test('assertExactKeys throws on missing or unexpected keys', () => {
  assert.doesNotThrow(() => assertExactKeys({ a: 1, b: 2 }, ['a', 'b']));
  assert.throws(() => assertExactKeys({ a: 1 }, ['a', 'b']), /Missing: \[b\]/);
  assert.throws(() => assertExactKeys({ a: 1, b: 2, c: 3 }, ['a', 'b']), /Extra: \[c\]/);
});

test('default plaintext payloads and localVault backup/strip invariants', () => {
  const state = createDefaultStatePayload('2026-12-29', 1798538400000);
  const rules = createDefaultRulesPayload(1798538400000);
  const log = createDefaultDailyLogPayload('2026-12-29');

  assert.equal(validateStatePayload(state).valid, true);
  assert.equal(validateRulesPayload(rules).valid, true);
  assert.equal(validateDailyLogPayload(log).valid, true);
  assert.equal(
    validatePresenceStatusPayload({
      schemaVersion: 1,
      activeAnchor: 'wind_down',
      label: 'Wind-down',
      updatedAtMs: 1798538400000
    }).valid,
    true
  );

  assert.equal(
    validateCustomRule({
      id: 'rule_no_soda',
      title: 'No cold drinks after lunch',
      pillar: 'eating_snacking',
      triggerType: 'domain_visit',
      schedule: { days: [1, 2, 3, 4, 5], start: '14:00', end: '23:30' },
      matchTargets: ['swiggy.com'],
      intervalMin: null,
      pauseSeconds: 60,
      cooldownMin: 30,
      severity: 'firm',
      promptMessage: 'Grab chaas or lemon water.',
      recoveryFix: 'Drink 500 ml water.',
      enabled: true,
      updatedAtMs: 1798538400000,
      deleted: false
    }).valid,
    true
  );

  const localVault = createEmptyLocalVault({
    profile: {
      schemaVersion: 1,
      kdf: 'PBKDF2-SHA256',
      iter: 210_000,
      saltB64: VALID_SALT,
      verifierIvB64: VALID_IV,
      verifierCiphertextB64: VALID_VERIFIER_CT
    },
    createdAtMs: 1798538400000
  });
  localVault.docs.state_current = {
    docKey: 'state_current',
    envelope: {
      schemaVersion: 1,
      kdf: 'PBKDF2-SHA256',
      iter: 210_000,
      saltB64: VALID_SALT,
      ivB64: VALID_IV,
      ciphertextB64: VALID_CT,
      clientDevice: 'web',
      revision: 1
    },
    localDirty: true,
    syncedRevision: 0,
    updatedAtMs: 1798538400000
  };

  const strippedProfile = stripLocalWrapperForCloud('profile', localVault.profile);
  assert.deepEqual(Object.keys(strippedProfile).sort(), [
    'iter', 'kdf', 'saltB64', 'schemaVersion', 'verifierCiphertextB64', 'verifierIvB64'
  ]);
  const strippedVault = stripLocalWrapperForCloud('vault', localVault.docs.state_current);
  assert.deepEqual(Object.keys(strippedVault).sort(), [
    'ciphertextB64', 'clientDevice', 'iter', 'ivB64', 'kdf', 'revision', 'saltB64', 'schemaVersion'
  ]);

  const exported = prepareExportBackup(localVault, Date.parse('2026-12-28T18:30:00Z'));
  assert.equal(exported.filename, 'vitalguard-backup-2026-12-29.vgb.json');
  assert.equal(validateImportBackup(exported.json).valid, true);

  // Backup containing secret passphrase field MUST fail validation
  const poisoned = { ...localVault, passphrase: 'oops' };
  assert.equal(validateImportBackup(poisoned).valid, false);
});
