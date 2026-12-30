# VitalGuard E2EE & Cloud Schema Specification (`v1`)

**Status:** Normative (aligned strictly to `/home/antigravity/vitalguard/firestore.rules`)  
**Scope:** Web PWA (`web/`), Chrome/Brave/Arc MV3 Extension (`mac-extension/`), MacBook Menu-Bar App (`mac-menubar/`), Native Android App (`android/`), Shared Core (`shared/`).

---

## 1. Zero-Snooping Privacy Boundary

VitalGuard guarantees that **only the user's passphrase-derived key** can decrypt synced habit data. Cloud storage (optional Firebase Spark Standard edition `(default)` Firestore) acts strictly as a blind ciphertext store.

| Data Category | Leaves Device? | Protection |
|---|---|---|
| Raw Android `UsageStats` app lists & foreground timestamps | **NEVER** | In-memory / local-only |
| Active macOS bundle IDs & browser URL history | **NEVER** | In-memory / local-only |
| Screen unlock timestamps, ambient lux readings, raw step/accel streams | **NEVER** | In-memory / local-only |
| Optional camera posture/distance frames | **NEVER** | Processed in RAM only, immediately discarded; zero disk/cloud storage |
| User email / name / timezone / habit labels | **NEVER** in plaintext Firestore docs | Timezone & labels live only inside encrypted `ciphertextB64` |
| Encryption metadata (`schemaVersion`, `kdf`, `iter`, `saltB64`, IVs, `clientDevice`, `revision`, server timestamps) | Only when Spark sync enabled | Minimum metadata required by `firestore.rules` |
| Encrypted `state_current`, `rules_v1`, `log_YYYY_MM_DD` | Only when Spark sync enabled | `AES-256-GCM` ciphertext + 16-byte tag + bound AAD |
| Minimal device heartbeat (`presence/{deviceId}`) | Only when Spark sync enabled | `isActive` bool + server `activeAt` + optional tiny encrypted status |

Zero analytics SDKs, zero ad SDKs, zero crash-reporting telemetry, zero external font/CDN requests, and `android:allowBackup="false"` apply across all clients.

**Passphrase Loss Warning:** There is no server-side password reset or key escrow. If the user forgets their passphrase, cloud and local encrypted data cannot be recovered and must be reset.

---

## 2. Cryptographic Primitives

### 2.1 Key Derivation Function (KDF)
- **Algorithm:** `PBKDF2-HMAC-SHA256`
- **Serialized identifier (`kdf`):** `"PBKDF2-SHA256"` (EXACT literal enforced by `firestore.rules:139` — **do NOT write `"PBKDF2-HMAC-SHA256"`**).
- **Iterations (`iter`):** integer in `[100000, 600000]`; default **`210000`** (OWASP recommended baseline for SHA-256).
- **Salt (`saltB64`):** `16` cryptographically random bytes per vault/profile (from `crypto.getRandomValues` / `SecureRandom`).
- **Output key length:** `256` bits (`32` bytes) raw AES key.
- **Passphrase encoding:** **exact UTF-8 bytes without trimming or Unicode normalization** (preserve leading/trailing spaces and non-ASCII characters such as `₹`).
- **Android API 26+ UTF-8 Note:** Conscrypt `PBKDF2WithHmacSHA256` encodes UTF-8 on Android 8.0+. Any client running on an older/custom JCE provider that fails the Unicode `₹0` golden vector must fall back to an RFC 2898 PBKDF2 implementation over `javax.crypto.Mac("HmacSHA256")` fed with explicit `passphrase.toByteArray(Charsets.UTF_8)`.

### 2.2 Authenticated Encryption (AEAD)
- **Cipher:** `AES-256-GCM`
- **IV / Nonce (`ivB64` / `verifierIvB64`):** `12` bytes (`96` bits), generated freshly from CSPRNG on **every single encryption / write**. Never reuse an IV under the same key; never use a persistent counter that could reset.
- **Authentication tag length:** `128` bits (`16` bytes).
- **Canonical byte layout:** **`ciphertext || tag16`** concatenated into a single byte array and encoded as `ciphertextB64` (or `verifierCiphertextB64`).
  - Matches WebCrypto `SubtleCrypto.encrypt({ name: "AES-GCM", iv, additionalData, tagLength: 128 })` natively.
  - Matches JVM / Android `Cipher.getInstance("AES/GCM/NoPadding")` with `GCMParameterSpec(128, iv)` and `updateAAD(aad)` natively.
  - Matches Python `cryptography` `AESGCM(key).encrypt(iv, plaintext, aad)` natively.
  - **No separate `tagB64` field is permitted.**

### 2.3 Canonical Base64 Encoding
- **Format:** Standard **RFC 4648 Base64** (`A-Z`, `a-z`, `0-9`, `+`, `/`) with **`=` padding** and **zero whitespace or line breaks**.
- Although `firestore.rules` regex `^[A-Za-z0-9+/=_-]+$` permits Base64URL on short metadata fields, **all VitalGuard clients MUST emit and strictly validate standard padded RFC 4648 Base64** for cross-platform determinism.
- **Platform requirements:**
  - Browser / MV3 / Electron / Node (no `Buffer` dependency): chunked `Uint8Array -> binary string -> btoa(...)` with chunk size `<= 32768` (`0x8000`) to prevent call-stack overflow on payloads above ~64 KB.
  - Kotlin / Android (`minSdk 26`): `java.util.Base64.getEncoder().encodeToString(bytes)` or `android.util.Base64.encodeToString(bytes, Base64.NO_WRAP)`. **Never use `Base64.DEFAULT`** (inserts `\n` every 76 chars).
  - Python: `base64.b64encode(data).decode("ascii")`.

### 2.4 Associated Authenticated Data (AAD)
Every ciphertext binds its owning user ID and logical document slot via UTF-8 bytes of:

```
"vitalguard:v1:" + uid + ":" + docKey
```

Swapping ciphertexts between users, document types, or days causes immediate GCM authentication failure.

| Purpose | Firestore Path | `docKey` | Plaintext Content | Example AAD |
|---|---|---|---|---|
| Key verifier | `users/{uid}/meta/profile` | `meta/profile:verifier` | Literal UTF-8 `"vitalguard:verify:v1"` | `vitalguard:v1:<uid>:meta/profile:verifier` |
| Current habit state | `users/{uid}/vault/state_current` | `state_current` | UTF-8 JSON (`StatePayload`) | `vitalguard:v1:<uid>:state_current` |
| Custom rules & prefs | `users/{uid}/vault/rules_v1` | `rules_v1` | UTF-8 JSON (`RulesPayload`) | `vitalguard:v1:<uid>:rules_v1` |
| Daily event log | `users/{uid}/vault/log_YYYY_MM_DD` | `log_YYYY_MM_DD` | UTF-8 JSON (`DailyLogPayload`) | `vitalguard:v1:<uid>:log_2026_12_29` |
| Optional presence status | `users/{uid}/presence/{deviceId}` | `presence:{deviceId}` | Tiny UTF-8 JSON (`PresenceStatus`) | `vitalguard:v1:<uid>:presence:android_9f2a1b` |

- `uid` MUST be non-empty and contain no `:` characters.
- `docKey` MUST match one of the exact formats above (`meta/profile:verifier`, `state_current`, `rules_v1`, valid real-date `log_YYYY_MM_DD`, or `presence:<deviceId>` where `<deviceId>` matches `^[a-zA-Z0-9_-]{4,64}$`).

### 2.5 Offline `localUid` & Account Linking
- When operating offline (no Firebase Auth account linked), each client generates a persistent random ID once on vault creation:
  ```
  localUid = "local_" + randomHex(12)   // 12 random bytes -> 24 lowercase hex chars
  ```
- All offline documents are encrypted under AAD `vitalguard:v1:<localUid>:<docKey>`.
- When linking a Firebase Spark account with real `uid`, the client MUST decrypt every local document under `localUid` AAD and re-encrypt it with fresh 12-byte IVs under the real Firebase `uid` AAD before uploading.

---

## 3. Exact Firestore Cloud Schemas (`firestore.rules`)

**No parent `/users/{uid}` document exists** (default deny). Listing `/users` or `/users/{uid}/meta` is denied. All owner paths allow `delete` for full account/data wipe.

### 3.1 `users/{uid}/meta/profile` — **Exact 8 Keys**
Single document with literal ID `profile`:

| Field | Type | Rule / Constraint |
|---|---|---|
| `schemaVersion` | `int` | `== 1` |
| `kdf` | `string` | `== "PBKDF2-SHA256"` |
| `iter` | `int` | `100000..600000` (default `210000`) |
| `saltB64` | `string` | Base64, `16..64` chars (`24` chars for 16 bytes) |
| `verifierIvB64` | `string` | Base64, `12..32` chars (`16` chars for 12 bytes) |
| `verifierCiphertextB64` | `string` | Base64, `16..256` chars (`48` chars for `"vitalguard:verify:v1"` + 16B tag) |
| `createdAt` | `timestamp` | `== request.time` on create; **immutable on update** |
| `updatedAt` | `timestamp` | `== request.time` on create and update |

### 3.2 `users/{uid}/vault/{docId}` — **Exact 9 Keys**
Allowed `docId`: `"state_current"`, `"rules_v1"`, or regex `^log_[0-9]{4}_[0-9]{2}_[0-9]{2}$` (clients MUST additionally validate that `YYYY_MM_DD` is a real calendar date; `firestore.rules` regex alone does not reject Feb 31).

| Field | Type | Rule / Constraint |
|---|---|---|
| `schemaVersion` | `int` | `== 1` |
| `kdf` | `string` | `== "PBKDF2-SHA256"` |
| `iter` | `int` | `100000..600000` |
| `saltB64` | `string` | Base64, `16..64` chars |
| `ivB64` | `string` | Base64, `12..32` chars (fresh random per write) |
| `ciphertextB64` | `string` | Standard ASCII Base64, `16..700000` chars (`ciphertext \|\| tag16`) |
| `clientDevice` | `string` | One of `"web"`, `"android"`, `"mac-menubar"`, `"mac-extension"` |
| `revision` | `int` | `1..9007199254740991`; on update `>= prev && <= prev + 1000` |
| `updatedAt` | `timestamp` | `== request.time` on create and update |

- **Reuse profile salt/iter for normal writes:** New vault writes reuse `meta/profile`'s `saltB64` and `iter` so unlock runs PBKDF2 once instead of N times, **always generating a fresh 12-byte random `ivB64` on every write**. Readers MUST still honor per-document `saltB64`/`iter` if different (for resilience during mid-rotation reads).
- **Size guard:** Empty UTF-8 plaintext `""` produces `16` bytes (`24` Base64 chars, passing `>= 16`). Maximum `700000` Base64 chars ≈ `525000` raw bytes (`524984` plaintext bytes). Cap daily logs cleanly (e.g., max `1000` events/day or trim verbose optional notes past `~400 KB` raw UTF-8 JSON).

### 3.3 `users/{uid}/presence/{deviceId}` — **4 Required Keys + Optional Pair (6 Max)**
Allowed `deviceId`: regex `^[a-zA-Z0-9_-]{4,64}$`.  
**NO `kdf`, `iter`, `saltB64`, or `updatedAt` keys are allowed.**

| Field | Required? | Type | Rule / Constraint |
|---|---|---|---|
| `schemaVersion` | Required | `int` | `== 1` |
| `clientDevice` | Required | `string` | One of `"web"`, `"android"`, `"mac-menubar"`, `"mac-extension"` |
| `activeAt` | Required | `timestamp` | `== request.time` on create and update |
| `isActive` | Required | `bool` | `true` or `false` |
| `ivB64` | Optional pair | `string` | Base64, `12..32` chars (**MUST pair with `ciphertextB64`**) |
| `ciphertextB64` | Optional pair | `string` | Standard ASCII Base64, `16..4096` chars (**MUST pair with `ivB64`**) |

If the optional encrypted status is included, it MUST be encrypted with the `meta/profile`-derived key and AAD `vitalguard:v1:<uid>:presence:<deviceId>`, containing only minimal JSON (e.g., `{ "schemaVersion": 1, "activeAnchor": "wind_down", "label": "Wind-down", "updatedAtMs": ... }`) — never app names, URLs, or screenshots.

### 3.4 Firestore REST v1 Server Timestamp Commits
Firestore REST `PATCH` cannot send a `serverTimestamp()` literal inside `fields`. All REST writes MUST use `POST https://firestore.googleapis.com/v1/projects/{projectId}/databases/(default)/documents:commit` with `updateTransforms`:
- **`meta/profile` create:** `currentDocument: { exists: false }`, `updateTransforms` sets BOTH `createdAt` and `updatedAt` to `setToServerValue: "REQUEST_TIME"`.
- **`meta/profile` update:** `currentDocument: { exists: true }`, `updateMask.fieldPaths` lists ONLY the 6 mutable fields (`schemaVersion`, `kdf`, `iter`, `saltB64`, `verifierIvB64`, `verifierCiphertextB64`) so `createdAt` remains untouched, `updateTransforms` sets `updatedAt` to `"REQUEST_TIME"`.
- **`vault/{docId}` create/update:** omits `updatedAt` from `update.fields`, sets `updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]`.
- **`presence/{deviceId}` create/update:** omits `activeAt` from `update.fields`, sets `updateTransforms: [{ fieldPath: "activeAt", setToServerValue: "REQUEST_TIME" }]`.
- All integer fields in REST v1 JSON MUST serialize as decimal strings (`{ "integerValue": "210000" }`).

---

## 4. Offline Local Vault Format (`vitalguard-local-vault-v1`)

Used identically across IndexedDB (`web/`), `chrome.storage.local` (`mac-extension/`), Electron `userData/vault.json` (`mac-menubar/`), Android `filesDir/vitalguard_vault/` (`android/`), and exported `.vgb.json` backups:

```json
{
  "format": "vitalguard-local-vault-v1",
  "vaultUid": "local_7f3a9c12e4b8d102a51b3c4d",
  "cloudUid": null,
  "profile": {
    "schemaVersion": 1,
    "kdf": "PBKDF2-SHA256",
    "iter": 210000,
    "saltB64": "<24 chars>",
    "verifierIvB64": "<16 chars>",
    "verifierCiphertextB64": "<48 chars>",
    "createdAtMs": 1798538400000,
    "updatedAtMs": 1798538400000
  },
  "docs": {
    "state_current": {
      "docKey": "state_current",
      "envelope": {
        "schemaVersion": 1,
        "kdf": "PBKDF2-SHA256",
        "iter": 210000,
        "saltB64": "<24 chars>",
        "ivB64": "<16 chars>",
        "ciphertextB64": "<...>",
        "clientDevice": "web",
        "revision": 1
      },
      "localDirty": true,
      "syncedRevision": 0,
      "updatedAtMs": 1798538400000
    }
  }
}
```

**Cloud Upload Invariant:** Strip all local wrapper keys (`docKey`, `localDirty`, `syncedRevision`, `updatedAtMs`, `createdAtMs`, `format`, `vaultUid`, `cloudUid`). Send strictly the exact 8 (`meta/profile`) or 9 (`vault/{docId}`) cloud keys with `REQUEST_TIME` transforms.

**RAM-Only Key Rule:** Never persist the raw passphrase or exported AES key bytes to disk/IndexedDB/`localStorage`/`chrome.storage.sync`. Keep keys as non-extractable `CryptoKey` / zeroable byte arrays cleared on manual Lock, idle timeout, or system suspend.

---

## 5. Key Verification, Rotation & Conflict Resolution

### 5.1 Key Verification
1. Derive 256-bit key using `profile.saltB64` and `profile.iter`.
2. Decrypt `profile.verifierCiphertextB64` using `profile.verifierIvB64` and AAD `vitalguard:v1:<uid>:meta/profile:verifier`.
3. Succeed iff UTF-8 plaintext equals exact literal `"vitalguard:verify:v1"`.
4. On any GCM authentication failure, surface a generic `"Wrong passphrase"` message without disclosing internal metadata.

### 5.2 Passphrase Rotation / Iteration Upgrade
1. Verify current passphrase and derive `oldKey`.
2. Generate new random 16-byte `newSaltB64` and choose `newIter` in `[100000, 600000]` (default `210000`).
3. Derive `newKey` and encrypt fresh verifier under `newKey` + fresh `verifierIvB64` + `meta/profile:verifier` AAD.
4. Read all `users/{uid}/vault/*` docs (`state_current`, `rules_v1`, all `log_YYYY_MM_DD`), decrypt each with `oldKey` (honoring any per-doc `saltB64`/`iter` if different), re-encrypt with `newKey` + fresh 12-byte IVs + `newSaltB64` + `newIter` + `revision = prev + 1`.
5. **Firestore 500-op batch limit:**
   - If `vaultDocs.length <= 499`, commit all vault doc updates + `meta/profile` update (preserving immutable `createdAt`) in a single atomic `:commit` batch.
   - If `vaultDocs.length > 499`, commit vault docs in chunks of `<= 500` ops, keeping temporary dual-key state in RAM until the final chunk commits `meta/profile` (note: readers honor per-doc `saltB64`/`iter` so interrupted rotations remain recoverable!).
6. Refresh or remove optional encrypted status on `presence/{deviceId}`.

### 5.3 Multi-Device Conflict Merge & Revision Clamp
Because `firestore.rules` enforces `newRev >= remoteRev && newRev <= remoteRev + 1000`:
- Compute next revision with `nextRevision(localRev, remoteRev)`:
  - If `remoteRev` is absent/0: `Math.max(1, localRev || 1)`.
  - Otherwise: `remoteRev + 1` (clamped strictly inside `[remoteRev, remoteRev + 1000]`, even if an offline backlog incremented local state past `remoteRev + 1000`).
  - Same-revision (`newRev === remoteRev`) writes are permitted solely for idempotent offline retries of identical payloads.
- Merge decrypted payloads deterministically:
  - **`state_current`**:
    - Same `dateKey`: max of monotonic counters (`waterMl`, `steps`, `eyeCare.breaksCompleted`, `eyeCare.darkRoomWarnings`, `posture.standBreaks`, `skincare.lipBalmCount`, `sleep.firstPickupBlocked`), logical OR of daily completion booleans (`meals.*` except `lateNightLocked` taken from latest `updatedAtMs`, `workout.completedToday`, `skincare.{amDone,spfReapplied,postWorkoutWash,pmDone}`, `oral.*`, `sleep.windDownStarted`), earliest non-null `wakeCompletedAtMs`, latest `updatedAtMs` LWW for `streakDays`, `glowUpDay`, `workout.{lastCompletedDate,missedStreak,workoutId}`, `hair.*` (latest non-null ISO date), `posture.lastCheckResult`, `sleep.lastSleepAnchorHit`.
    - Different `dateKey`: higher `dateKey` wins (ties by `updatedAtMs`), preserving latest non-null `workout.lastCompletedDate` and `hair.*` dates.
  - **`rules_v1`**:
    - Per-rule `id` merge by latest `updatedAtMs` LWW, preserving soft-delete tombstones (`deleted: true`).
    - Arrays (`monitoredApps`, `monitoredDomains`, `quietHours`) and top-level preferences merged by latest `updatedAtMs` (or union if timestamps tie).
  - **`log_YYYY_MM_DD`**:
    - Union of `events` deduplicated by `eventId`, preferring the event with higher `tsMs` (or richer `recoveryFixId`/`note` if `tsMs` ties), sorted ascending by `tsMs` then `eventId`.

### 5.4 IST Calendar Date Rule
- Derive `log_YYYY_MM_DD` using the user's configured IANA timezone (**`"Asia/Kolkata"` IST default**), **never** `new Date().toISOString().slice(0, 10)` (UTC rolls over 5h30m late at `05:30 AM IST`).
- Always verify real calendar existence (e.g. reject `2026_02_31` and `2025_02_29`; allow `2024_02_29`).

---

## 6. Cross-Platform Golden Vectors

Canonical deterministic test vectors live in `shared/test-vectors.json` and are cross-verified across **Node 22 WebCrypto**, **Python `cryptography 50.0.2`**, and **OpenJDK 21 `javax.crypto`**:
1. `vec_state_current_210k` — Unicode `"₹0"` passphrase, `210000` iter, `state_current` AAD.
2. `vec_profile_verifier_210k` — Unicode `"₹0"` passphrase, `210000` iter, `meta/profile:verifier` AAD.
3. `vec_fast_log_100k` — ASCII passphrase, lower-bound `100000` iter, `log_2026_12_29` AAD.

Negative assertions required on every platform: 1-bit flip in ciphertext/tag, 1-bit flip in IV, swapped `docKey`, swapped `uid`, wrong passphrase, malformed/whitespace Base64 rejection, and empty plaintext `""` round-trip (16-byte / 24-Base64-char tag-only ciphertext).
