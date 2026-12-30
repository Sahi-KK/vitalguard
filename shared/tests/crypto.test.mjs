import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  KDF_ID,
  DEFAULT_ITER,
  VERIFIER_PLAINTEXT,
  CryptoError,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  hexToBytes,
  generateLocalUid,
  buildAad,
  deriveKey,
  deriveKeyBytes,
  encryptBytes,
  decryptBytes,
  createProfileEnvelope,
  verifyPassphrase,
  encryptVaultDoc,
  decryptVaultDoc,
  encryptPresenceStatus,
  decryptPresenceStatus,
  rotateVaultEnvelopes
} from '../lib/crypto.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const vectorsData = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'test-vectors.json'), 'utf8')
);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

test('golden vectors match key hex, ciphertextB64, tag hex, and decrypted plaintext', async () => {
  assert.equal(vectorsData.kdf, KDF_ID);
  assert.equal(vectorsData.verifierPlaintext, VERIFIER_PLAINTEXT);

  for (const vec of vectorsData.vectors) {
    assert.equal(buildAad(vec.uid, vec.docKey), vec.aad);
    assert.equal(bytesToBase64(hexToBytes(vec.saltHex)), vec.saltB64);
    assert.equal(bytesToBase64(hexToBytes(vec.ivHex)), vec.ivB64);

    const rawKey = await deriveKeyBytes(vec.passphrase, vec.saltB64, vec.iter);
    assert.equal(bytesToHex(rawKey), vec.derivedKeyHex, `derivedKey mismatch for ${vec.id}`);

    const key = await deriveKey(vec.passphrase, vec.saltB64, vec.iter);
    const enc = await encryptBytes(
      key,
      encoder.encode(vec.plaintext),
      vec.aad,
      hexToBytes(vec.ivHex)
    );
    assert.equal(enc.ciphertextB64, vec.ciphertextB64, `ciphertextB64 mismatch for ${vec.id}`);
    assert.equal(enc.ciphertext.length, vec.ciphertextByteLen, `byteLen mismatch for ${vec.id}`);
    assert.equal(
      bytesToHex(enc.ciphertext.subarray(enc.ciphertext.length - 16)),
      vec.tagHex,
      `tagHex mismatch for ${vec.id}`
    );

    const ptBytes = await decryptBytes(key, vec.ciphertextB64, vec.ivB64, vec.aad);
    assert.equal(decoder.decode(ptBytes), vec.plaintext, `plaintext mismatch for ${vec.id}`);
  }
});

test('all negative tamper cases fail with expected error codes', async () => {
  const byId = new Map(vectorsData.vectors.map((v) => [v.id, v]));

  for (const neg of vectorsData.negativeCases) {
    const base = byId.get(neg.baseVectorId);
    assert.ok(base, `missing base vector ${neg.baseVectorId}`);

    if (neg.mutation === 'insert_newline_in_ciphertext_b64') {
      const broken = `${base.ciphertextB64.slice(0, 12)}\n${base.ciphertextB64.slice(12)}`;
      assert.throws(() => base64ToBytes(broken), (err) => err instanceof CryptoError && err.code === neg.expectedError);
      continue;
    }

    const passphrase = neg.mutation === 'override_passphrase' ? neg.overridePassphrase : base.passphrase;
    const uid = neg.mutation === 'override_uid' ? neg.overrideUid : base.uid;
    const docKey = neg.mutation === 'override_doc_key' ? neg.overrideDocKey : base.docKey;
    const key = await deriveKey(passphrase, base.saltB64, base.iter);

    const ctBytes = base64ToBytes(base.ciphertextB64);
    const ivBytes = base64ToBytes(base.ivB64);
    if (neg.mutation === 'flip_ciphertext_byte') {
      const idx = neg.byteIndex < 0 ? ctBytes.length + neg.byteIndex : neg.byteIndex;
      ctBytes[idx] ^= neg.xorMask;
    } else if (neg.mutation === 'flip_iv_byte') {
      ivBytes[neg.byteIndex] ^= neg.xorMask;
    }

    await assert.rejects(
      decryptBytes(key, ctBytes, ivBytes, buildAad(uid, docKey)),
      (err) => err instanceof CryptoError && err.code === neg.expectedError,
      `negative case ${neg.id} should fail with ${neg.expectedError}`
    );
  }
});

test('strict Base64 rejects whitespace, URL-safe chars, bad length, and non-canonical padding bits', () => {
  assert.throws(() => base64ToBytes('AAEC Aw=='), { code: 'invalid_base64' });
  assert.throws(() => base64ToBytes('AAECAw-_'), { code: 'invalid_base64' });
  assert.throws(() => base64ToBytes('AAECA'), { code: 'invalid_base64' });
  // 'AB==' has unused trailing bits set (canonical encoding for [0] is 'AA==')
  assert.throws(() => base64ToBytes('AB=='), { code: 'invalid_base64' });
  assert.equal(base64ToBytes('').length, 0);
});

test('chunked Base64 round-trips 128 KB payload without stack overflow', () => {
  const big = new Uint8Array(128 * 1024);
  for (let i = 0; i < big.length; i += 1) {
    big[i] = (i * 37 + 13) & 0xff;
  }
  const b64 = bytesToBase64(big);
  assert.equal(b64.includes('\n'), false);
  assert.equal(b64.length % 4, 0);
  const back = base64ToBytes(b64);
  assert.deepEqual(back, big);
});

test('empty plaintext round-trips as 16-byte tag / 24 Base64 chars', async () => {
  const key = await deriveKey('empty-pt-pass', hexToBytes('0102030405060708090a0b0c0d0e0f10'), 100_000);
  const aad = buildAad('uid_empty', 'state_current');
  const enc = await encryptBytes(key, new Uint8Array(0), aad);
  assert.equal(enc.ciphertext.length, 16);
  assert.equal(enc.ciphertextB64.length, 24);
  const dec = await decryptBytes(key, enc.ciphertextB64, enc.ivB64, aad);
  assert.equal(dec.length, 0);
});

test('deriveKey preserves leading/trailing whitespace and Unicode without trimming', async () => {
  const salt = 'AAECAwQFBgcICQoLDA0ODw==';
  const a = bytesToHex(await deriveKeyBytes(' pass₹ ', salt, 100_000));
  const b = bytesToHex(await deriveKeyBytes('pass₹', salt, 100_000));
  assert.notEqual(a, b);
});

test('random salt/IV uniqueness and offline localUid format', async () => {
  const localUid = generateLocalUid();
  assert.match(localUid, /^local_[0-9a-f]{24}$/);

  const p1 = await createProfileEnvelope('same-pass', localUid, { iter: 100_000 });
  const p2 = await createProfileEnvelope('same-pass', localUid, { iter: 100_000 });
  assert.notEqual(p1.profile.saltB64, p2.profile.saltB64);
  assert.notEqual(p1.profile.verifierIvB64, p2.profile.verifierIvB64);

  const ok = await verifyPassphrase('same-pass', localUid, p1.profile);
  assert.equal(ok.ok, true);
  const bad = await verifyPassphrase('other-pass', localUid, p1.profile);
  assert.deepEqual(bad, { ok: false, error: 'Wrong passphrase' });

  // Non-extractable key check
  assert.equal(ok.key.extractable, false);

  const env1 = await encryptVaultDoc({
    key: p1.key,
    uid: localUid,
    docKey: 'state_current',
    payload: { hello: 'world' },
    saltB64: p1.profile.saltB64,
    iter: p1.profile.iter,
    clientDevice: 'web',
    revision: 1
  });
  const env2 = await encryptVaultDoc({
    key: p1.key,
    uid: localUid,
    docKey: 'state_current',
    payload: { hello: 'world' },
    saltB64: p1.profile.saltB64,
    iter: p1.profile.iter,
    clientDevice: 'web',
    revision: 2
  });
  assert.notEqual(env1.ivB64, env2.ivB64);
  assert.notEqual(env1.ciphertextB64, env2.ciphertextB64);
});

test('presence optional encrypted status round-trip and AAD isolation', async () => {
  const uid = 'uid_pres_1';
  const { profile, key } = await createProfileEnvelope('pres-pass', uid, { iter: 100_000 });
  assert.equal(profile.kdf, 'PBKDF2-SHA256');
  const status = { schemaVersion: 1, activeAnchor: 'wind_down', label: 'Wind-down', updatedAtMs: 1798538400000 };
  const enc = await encryptPresenceStatus({ key, uid, deviceId: 'mac_book_01', status });
  const dec = await decryptPresenceStatus({
    key,
    uid,
    deviceId: 'mac_book_01',
    ivB64: enc.ivB64,
    ciphertextB64: enc.ciphertextB64
  });
  assert.deepEqual(dec, status);

  await assert.rejects(
    decryptPresenceStatus({
      key,
      uid,
      deviceId: 'other_dev_02',
      ivB64: enc.ivB64,
      ciphertextB64: enc.ciphertextB64
    }),
    { code: 'authentication_failed' }
  );
});

test('buildAad rejects invalid uid and impossible log date', () => {
  assert.throws(() => buildAad('bad:uid', 'state_current'), { code: 'invalid_aad' });
  assert.throws(() => buildAad('', 'state_current'), { code: 'invalid_aad' });
  assert.throws(() => buildAad('uid_ok', 'log_2026_02_31'), { code: 'invalid_aad' });
  assert.throws(() => buildAad('uid_ok', 'presence:ab'), { code: 'invalid_aad' });
  assert.equal(buildAad('uid_ok', 'log_2024_02_29'), 'vitalguard:v1:uid_ok:log_2024_02_29');
});

test('rotateVaultEnvelopes re-encrypts docs and chunks batches at 500 ops', async () => {
  const uid = 'uid_rotate';
  const { profile: oldProfile, key: oldKey } = await createProfileEnvelope('old-secret', uid, { iter: 100_000 });

  // Create 501 lightweight docs to verify 500-op batch chunking across 2 batches (500 + 1+profile)
  const docKeys = ['state_current', 'rules_v1'];
  for (let i = 0; i < 499; i += 1) {
    const day = new Date(Date.UTC(2025, 0, 1 + i));
    const dk = `log_${day.getUTCFullYear()}_${String(day.getUTCMonth() + 1).padStart(2, '0')}_${String(day.getUTCDate()).padStart(2, '0')}`;
    docKeys.push(dk);
  }
  const vaultDocs = [];
  for (let i = 0; i < docKeys.length; i += 1) {
    const dk = docKeys[i];
    const envelope = await encryptVaultDoc({
      key: oldKey,
      uid,
      docKey: dk,
      payload: { idx: i },
      saltB64: oldProfile.saltB64,
      iter: oldProfile.iter,
      clientDevice: 'web',
      revision: 3
    });
    vaultDocs.push({ docKey: dk, envelope });
  }

  // Test rotation with default iter override to keep test fast (100000) while checking 500-op batching
  const rotated = await rotateVaultEnvelopes({
    oldPassphrase: 'old-secret',
    newPassphrase: 'new-secret-₹0',
    uid,
    oldProfile,
    vaultDocs,
    newIter: 100_000,
    clientDevice: 'mac-menubar'
  });

  assert.equal(rotated.rotatedDocs.length, 501);
  assert.equal(rotated.batches.length, 2);
  assert.equal(rotated.batches[0].vaultDocs.length, 500);
  assert.equal(rotated.batches[0].includeProfileUpdate, false);
  assert.equal(rotated.batches[1].vaultDocs.length, 1);
  assert.equal(rotated.batches[1].includeProfileUpdate, true);
  assert.notEqual(rotated.newProfile.saltB64, oldProfile.saltB64);

  const oldCheck = await verifyPassphrase('old-secret', uid, rotated.newProfile);
  assert.equal(oldCheck.ok, false);
  const newCheck = await verifyPassphrase('new-secret-₹0', uid, rotated.newProfile);
  assert.equal(newCheck.ok, true);

  const sample = await decryptVaultDoc({
    key: newCheck.key,
    uid,
    docKey: rotated.rotatedDocs[0].docKey,
    envelope: rotated.rotatedDocs[0].envelope
  });
  assert.deepEqual(sample, { idx: 0 });
  assert.equal(rotated.rotatedDocs[0].envelope.revision, 4);
  assert.equal(rotated.rotatedDocs[0].envelope.clientDevice, 'mac-menubar');
});

test('DEFAULT_ITER constant matches OWASP baseline 210000', () => {
  assert.equal(DEFAULT_ITER, 210_000);
});
