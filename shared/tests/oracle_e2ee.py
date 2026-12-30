#!/usr/bin/env python3
"""
Independent Python cryptography 50.0.2 E2EE oracle for VitalGuard.
Verifies:
  1. All 3 golden vectors in shared/test-vectors.json (key hex, ciphertextB64, tag hex, decrypt).
  2. All negative tamper cases (ciphertext flip, tag flip, IV flip, wrong docKey, wrong uid, wrong passphrase, newline Base64).
  3. Empty plaintext round-trip (16B tag / 24 Base64 chars).
  4. Fresh Node 22 WebCrypto ciphertext passed via stdin or --node-sample decrypts cleanly in Python.
"""

from __future__ import annotations

import base64
import json
import re
import subprocess
import sys
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT = Path(__file__).resolve().parent.parent
VECTORS_PATH = ROOT / "test-vectors.json"
STRICT_B64_RE = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")


def derive_key(passphrase: str, salt: bytes, iterations: int) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=iterations,
    )
    return kdf.derive(passphrase.encode("utf-8"))


def strict_b64decode(value: str) -> bytes:
    if len(value) % 4 != 0 or not STRICT_B64_RE.match(value):
        raise ValueError("invalid_base64")
    raw = base64.b64decode(value, validate=True)
    if base64.b64encode(raw).decode("ascii") != value:
        raise ValueError("invalid_base64")
    return raw


def verify_vectors(data: dict) -> None:
    by_id = {v["id"]: v for v in data["vectors"]}

    for vec in data["vectors"]:
        aad = f"vitalguard:v1:{vec['uid']}:{vec['docKey']}"
        assert aad == vec["aad"], f"AAD mismatch for {vec['id']}"
        salt = strict_b64decode(vec["saltB64"])
        iv = strict_b64decode(vec["ivB64"])
        assert salt.hex() == vec["saltHex"]
        assert iv.hex() == vec["ivHex"]

        key = derive_key(vec["passphrase"], salt, vec["iter"])
        assert key.hex() == vec["derivedKeyHex"], f"Key mismatch for {vec['id']}"

        aesgcm = AESGCM(key)
        ct = aesgcm.encrypt(iv, vec["plaintext"].encode("utf-8"), aad.encode("utf-8"))
        assert len(ct) == vec["ciphertextByteLen"]
        assert ct[-16:].hex() == vec["tagHex"]
        assert base64.b64encode(ct).decode("ascii") == vec["ciphertextB64"]

        pt = aesgcm.decrypt(iv, strict_b64decode(vec["ciphertextB64"]), aad.encode("utf-8"))
        assert pt.decode("utf-8") == vec["plaintext"]
        print(f"PASS [python]: {vec['id']}")

    for neg in data["negativeCases"]:
        base = by_id[neg["baseVectorId"]]
        mut = neg["mutation"]
        if mut == "insert_newline_in_ciphertext_b64":
            broken = base["ciphertextB64"][:10] + "\n" + base["ciphertextB64"][10:]
            try:
                strict_b64decode(broken)
                raise AssertionError(f"{neg['id']} should have rejected newline Base64")
            except ValueError:
                print(f"PASS [python]: {neg['id']} (rejected invalid_base64)")
                continue

        passphrase = neg["overridePassphrase"] if mut == "override_passphrase" else base["passphrase"]
        uid = neg["overrideUid"] if mut == "override_uid" else base["uid"]
        doc_key = neg["overrideDocKey"] if mut == "override_doc_key" else base["docKey"]
        aad = f"vitalguard:v1:{uid}:{doc_key}".encode("utf-8")
        key = derive_key(passphrase, strict_b64decode(base["saltB64"]), base["iter"])
        ct = bytearray(strict_b64decode(base["ciphertextB64"]))
        iv = bytearray(strict_b64decode(base["ivB64"]))

        if mut == "flip_ciphertext_byte":
            ct[neg["byteIndex"]] ^= neg["xorMask"]
        elif mut == "flip_iv_byte":
            iv[neg["byteIndex"]] ^= neg["xorMask"]

        try:
            AESGCM(key).decrypt(bytes(iv), bytes(ct), aad)
            raise AssertionError(f"{neg['id']} should have failed GCM authentication")
        except InvalidTag:
            print(f"PASS [python]: {neg['id']} (rejected InvalidTag)")

    # Empty plaintext edge case
    empty_key = derive_key("edge-empty-₹", bytes(range(16)), 100_000)
    empty_iv = bytes(range(16, 28))
    empty_aad = b"vitalguard:v1:uid_edge:state_current"
    empty_ct = AESGCM(empty_key).encrypt(empty_iv, b"", empty_aad)
    assert len(empty_ct) == 16
    assert len(base64.b64encode(empty_ct).decode("ascii")) == 24
    assert AESGCM(empty_key).decrypt(empty_iv, empty_ct, empty_aad) == b""
    print("PASS [python]: edge_empty_plaintext_roundtrip")


def verify_fresh_node_interop() -> None:
    """Encrypts a fresh random-salt/random-IV doc via Node 22 shared/lib/crypto.mjs and decrypts in Python."""
    js_script = f"""
import {{ createProfileEnvelope, encryptVaultDoc, generateLocalUid }} from '{(ROOT / 'lib' / 'crypto.mjs').as_uri()}';
const uid = generateLocalUid();
const pass = 'interop-pass-₹0-नमस्ते';
const {{ profile, key }} = await createProfileEnvelope(pass, uid, {{ iter: 210000 }});
const payload = {{ schemaVersion: 1, waterMl: 1250, note: 'Node->Python live check ✓' }};
const env = await encryptVaultDoc({{
  key, uid, docKey: 'state_current', payload,
  saltB64: profile.saltB64, iter: profile.iter,
  clientDevice: 'web', revision: 1
}});
console.log(JSON.stringify({{ uid, pass, profile, env, expected: payload }}));
"""
    proc = subprocess.run(["node", "--input-type=module", "-e", js_script], capture_output=True, text=True, check=True)
    bundle = json.loads(proc.stdout.strip())
    key = derive_key(bundle["pass"], strict_b64decode(bundle["profile"]["saltB64"]), bundle["profile"]["iter"])

    # Verify meta/profile verifier too
    ver_aad = f"vitalguard:v1:{bundle['uid']}:meta/profile:verifier".encode("utf-8")
    ver_pt = AESGCM(key).decrypt(
        strict_b64decode(bundle["profile"]["verifierIvB64"]),
        strict_b64decode(bundle["profile"]["verifierCiphertextB64"]),
        ver_aad,
    )
    assert ver_pt == b"vitalguard:verify:v1"

    # Verify vault doc
    doc_aad = f"vitalguard:v1:{bundle['uid']}:state_current".encode("utf-8")
    doc_pt = AESGCM(key).decrypt(
        strict_b64decode(bundle["env"]["ivB64"]),
        strict_b64decode(bundle["env"]["ciphertextB64"]),
        doc_aad,
    )
    assert json.loads(doc_pt.decode("utf-8")) == bundle["expected"]
    print("PASS [python<-node22]: fresh random-salt/random-IV profile + vault round-trip")


def main() -> int:
    data = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))
    verify_vectors(data)
    verify_fresh_node_interop()
    print("ALL PYTHON ORACLE CHECKS PASSED.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
