# Project: VitalGuard

**Mission:** A 100% free (`₹0`/`$0` forever), privacy-first, zero-snooping, end-to-end encrypted (E2EE) personal fitness & habit guardian spanning Web PWA, MacBook Browser Extension (MV3), MacBook Menu-Bar App (Electron), and Native Android App (Kotlin + Jetpack Compose + Material 3).

**Authoritative Requirements:** `/home/antigravity/.agents/teamwork/ORIGINAL_REQUEST.md`  
**Security Rules (READ-ONLY — external author, do NOT overwrite):** `/home/antigravity/vitalguard/firestore.rules`

---

## Architecture

- **Offline-First E2EE Core:** Every platform operates 100% locally with encrypted storage out of the box (no Firebase account, no Google Cloud connection, no credit card required). Cloud sync via **Firebase Spark Plan** (Standard edition `(default)` Firestore + Hosting, NO Blaze/Cloud Functions/Storage/App Hosting) is strictly opt-in and uses a **zero-SDK typed Auth + Firestore REST v1 client** to avoid analytics/ad transitive bloat and `google-services.json` build crashes.
- **Zero-Snooping Guarantee:** Raw telemetry (app usage lists, active bundle IDs, URLs, screen unlock timestamps, ambient lux readings, step deltas, optional camera posture/distance frames) stays strictly in device memory / local encrypted storage. Zero analytics, zero ad SDKs, zero external font/CDN requests, zero camera image/video storage or upload.
- **Single Source of Truth (`shared/`):** Canonical 10-pillar catalog, anchor defaults, ₹0 Indian swaps, 4 beginner bodyweight workouts, skincare/hair/oral/sleep/breathing routines, coach notification templates, `E2EE_SPEC.md`, verified golden test vectors, and zero-dependency ESM modules (`*.mjs` + `*.d.ts`). Synced into platform vendor/asset folders via `scripts/sync_shared.mjs` (because MV3 unpacked extensions, Electron packaging, and Android APKs cannot import outside their root).
- **Offline Build & Verification Realism:** This VM has no outbound DNS (`registry.npmjs.org` / Maven unreachable) and empty npm/Gradle caches, so:
  - `shared/`, `mac-extension/`, and `mac-menubar/src/core/` run & test 100% offline via Node `v22.23.5` (`node --test`, `crypto.subtle`).
  - `mac-extension/` (unpacked MV3) and `mac-menubar/src/renderer/` (with stubbed IPC bridge) render & E2E-test live offline via Python `playwright 1.65.2` + `/opt/ms-playwright/chromium-1255`.
  - Real PNG icons for all 4 platforms are generated offline via Python `Pillow 13.0.0` (`scripts/generate_icons.py`).
  - `web/` ships the full **React + Vite + TypeScript + Vanilla CSS** PWA (no silent drop of React/Vite/TS); `web/src/core/` uses erasable TS tested offline in Node 22 (`node --test`), `.ts`/`.tsx` syntax is validated offline via `@babel/parser`, and full `vite build` runs in `.github/workflows/web-ci.yml` (or locally once npm is reachable).
  - `android/` ships the full **Kotlin + Jetpack Compose + Material 3** Gradle `8.8` / AGP `8.6.1` / Kotlin `2.0.21` / `compileSdk 35` / `minSdk 26` project; pure-Kotlin crypto/schema/engine code (kept syntax-compatible with Kotlin `1.9.22` AND `2.0.21`) compiles & executes real JUnit 4 tests offline via Gradle's bundled `kotlin-compiler-embeddable-1.9.22.jar` + `junit-4.13.2.jar`, XML resources validate via `aapt2`, and full APK assembly runs in `.github/workflows/android-apk.yml`.
  - 3-way E2EE oracle testing verifies `Node 22 WebCrypto` ↔ `Python cryptography 50.0.2` ↔ `OpenJDK 21 / Kotlin JVM javax.crypto`.

---

## Visual Design System (Anti-Cliché Warm Tactile Daylight + Dim Mode)

Shared across `web/`, `mac-extension/`, `mac-menubar/`, and mirrored in Material 3 tokens for `android/`:
- **Rejects:** dark-purple generic SaaS dashboards, glowing borders, pulsing headline pills, gradient text, icon-stuffed bento grids, particle/grid backgrounds, 3+ nested rounded cards.
- **Light (Daylight default):** Canvas `hsl(38, 33%, 97%)` (warm oat), Surface `hsl(36, 30%, 99%)` (soft parchment), Recessed `hsl(35, 22%, 93%)` (sand), Ink `hsl(28, 18%, 14%)` (espresso charcoal), Muted `hsl(28, 10%, 40%)`, Primary **botanical sage** `hsl(152, 32%, 28%)`, Caution/Coach **terracotta amber** `hsl(22, 68%, 44%)`, Hydration/Eye **calm slate-teal** `hsl(196, 38%, 34%)`, Curfew/Slip **soft clay-red** `hsl(6, 56%, 43%)`.
- **Dark / Dim Mode** (`light | dark | system`, soft wind-down prompt after `11:15 PM IST`): Canvas `hsl(28, 14%, 10%)`, Surface `hsl(28, 12%, 14%)`, Ink `hsl(38, 25%, 92%)`, Sage `hsl(150, 28%, 58%)`, Amber `hsl(28, 62%, 62%)`.
- **Typography (Zero External CDN):** System sans stack (`ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`) + `font-variant-numeric: tabular-nums` on clocks, timers, streaks, and counters.
- **Accessibility:** Semantic landmarks, single `<h1>` per view, `44×44px` min touch targets, `:focus-visible` outlines, `prefers-reduced-motion`, `aria-live="polite"` timers, native `<dialog>` / closed Shadow DOM focus handling, zero `innerHTML`/`dangerouslySetInnerHTML`.

---

## Feature Inventory (Every Requirement Assigned a Milestone)

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Daily anchor schedule (IST) | 8:00 AM wake (anti-snooze + first-pickup guard), 9:00 AM–9:00 PM eating window (anti-skip breakfast + post-9 PM lock), 11:15 PM wind-down / 12:00 AM sleep curfew, class/meeting quiet mode, 90-day glow-up arc | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §1 |
| 2 | Eating & Snacking pillar | Breakfast skip/delay, Swiggy/Zomato/street food/junk, mindless snacking, late-night lock past 9–10 PM, eating too fast/scrolling during meal, low protein/veg, 10 ₹0 Indian swaps | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 3 | Hydration pillar | Hours without water nudge, +250/+500 ml quick log, bonus water after workouts & salty/junk food | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 4 | Fitness & Mobility pillar | 4 beginner no-equipment home bodyweight workouts (warm-up + main + cool-down + 7-min mini reset), daily steps, missed-workout escalation ladder | M1, M2, M5 | ORIGINAL_REQUEST §2 |
| 5 | Posture & Breaks pillar | Sitting 2+ h continuous stand/stretch watchdog, slouching/"tech neck" prompts, desk mobility fixes | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 6 | Eye Care & Screen pillar | 20-20-20 breaks (alarm + dimmer), dry-eyes blink cue, dark-room screen warning, super-close screen warning | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 7 | Face, Skin & Lip Care pillar | `oily_acne_prone` & `combo_normal`: AM (cleanser→lightweight non-comedogenic moisturizer→SPF 50 + afternoon reapply), post-workout/return wash, PM (cleanser→optional treatment→moisturizer→lip balm), hands-off-face/chin/picking counter, lip-balm prompt | M1, M2, M4, M5 | ORIGINAL_REQUEST §2 |
| 8 | Hair & Scalp pillar | Configurable hair wash cadence, weekly pillowcase-change reminder, stop touching scalp/hair | M1, M2, M4, M5 | ORIGINAL_REQUEST §2 |
| 9 | Oral Hygiene pillar | AM & strict PM brushing (2-min timer), tongue cleaning, flossing | M1, M2, M4, M5 | ORIGINAL_REQUEST §2 |
| 10 | Sleep & Phone pillar | Anti-snooze wake mission, morning first-pickup-in-bed guard, Reels/YouTube/doomscrolling curfew, inconsistent sleep times, brightness/blue-light curfew | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 11 | Stress & Focus pillar | Box (4-4-4-4), Physiological Sigh, 4-7-8 breathing player & 2-min mental resets | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 12 | Firm coach + 60s pause + recovery fixes | Detailed notifications (why + consequence + action), 60s friction pause (visibility-aware), zero-guilt instant recovery fixes, 5 standard actions (`Done`, `60s Pause`, `Water First`, `Log Slip -> Fix`, `Snooze 10m`) | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §2 |
| 13 | Custom rule builder & sync | Create/edit/delete/toggle custom rules (`rules_v1`) consumed by web, extension, menu-bar, android | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §3 |
| 14 | E2EE zero-snooping spec & crypto | PBKDF2-SHA256 (`210000` iter, 16B random salt) → AES-256-GCM (12B random IV, 128-bit tag appended, AAD `"vitalguard:v1:" + uid + ":" + docKey`), verifier, rotation, conflict merge, golden vectors | M1, M2, M3, M4, M5 | ORIGINAL_REQUEST §4 |
| 15 | Offline-first + Spark REST sync | Works offline with zero config; plug-and-play Auth + Firestore REST v1 (`:commit` `REQUEST_TIME` transforms), strict alignment to `firestore.rules`, encrypted export/wipe | M1, M2, M3, M4, M5, M6 | ORIGINAL_REQUEST §3–4 |
| 16 | Web App / PWA (`web/`) | React + Vite + TS + Vanilla CSS responsive desktop/mobile, IndexedDB vault, manifest + SW + real PNG icons, browser notifications | M2 | ORIGINAL_REQUEST §3 |
| 17 | Mac MV3 Extension (`mac-extension/`) | Chrome/Brave/Arc unpacked, scoped `host_permissions` (Swiggy/Zomato/IG/YT), optional all-sites 20-20-20 dimmer & Spark sync, SPA URL watcher, closed Shadow DOM 60s pause, `chrome.storage.local` encrypted queue, real PNG icons 16/32/48/128 | M3 | ORIGINAL_REQUEST §3 |
| 18 | Mac Menu-Bar App (`mac-menubar/`) | Electron tray/menu-bar (`contextIsolation`, `sandbox`), Template PNG icons, `powerMonitor` idle/sleep auto-lock, safe `execFile` `lsappinfo` watchdog, tap-to-run zero-storage camera posture/luma heuristic check, native detailed notifications, click-through 20-20-20 dimmer | M4 | ORIGINAL_REQUEST §3 |
| 19 | Native Android App (`android/`) | Kotlin + Compose + Material 3, UsageStats watchdog, 20-20-20 & `TYPE_LIGHT` dark-room watchdog, step/accel inactivity sensor, wake/sleep pickup detector, optional tap-to-run camera posture/distance check (no storage), `BiometricPrompt` + Keystore-wrapped PIN lock, 5-action notifications, specialUse FGS, `allowBackup=false`, offline-safe REST sync | M5 | ORIGINAL_REQUEST §3 |
| 20 | Real PNG icons generator | Pillow `13.0.0` 4× supersampled sage shield/leaf icons for `web/`, `mac-extension/`, `mac-menubar/` (incl. monochrome Template PNGs), and `android/` launcher mipmaps | M1 | ORIGINAL_REQUEST §3, §5 |
| 21 | Spark config, CI/CD & ₹0 docs | `firebase.json` (Hosting + Firestore only), `firestore.indexes.json`, `.firebaserc.example`, `web/.env.example`, `.github/workflows/{web-ci,android-apk,mac-menubar-release}.yml`, complete ₹0 `README.md`, `firestore.rules` untouched & verified | M6 | ORIGINAL_REQUEST §3–5 |
| 22 | E2E verification, adversarial checks & audit | 3-way E2EE oracle, Playwright Chromium live tests for `mac-extension/` + `mac-menubar/` renderer, Node 22 tests for `shared/`/`web/core/`/`mac-extension/`/`mac-menubar/`, Kotlin JUnit 4 + `aapt2` check for `android/`, static schema/security review, whole-project Forensic Audit | M7 | Project Pattern |

---

## Milestones

| # | Name | Exclusive Write Scope | Dependencies | Status |
|---|------|-----------------------|--------------|--------|
| M1 | Shared Core, E2EE Spec, Golden Vectors & Icon/Sync Tooling | `shared/`, `scripts/`, generated icons & synced vendor/assets | none (`firestore.rules` read-only) | DONE (21/21 Node, Python+Java21 E2EE oracles, 22 PNGs verified, sync --check clean) |
| M2 | Web App / PWA (`web/`) | `web/` (preserve `web/public/icons/`) | M1 | DONE (35 files, 6/6 Node core tests, 27 TS/TSX @babel/parser OK, ESLint 0) |
| M3 | Mac MV3 Extension (`mac-extension/`) | `mac-extension/` (preserve `icons/` & `src/vendor/`) | M1 | IN_PROGRESS |
| M4 | Mac Menu-Bar App (`mac-menubar/`) | `mac-menubar/` (preserve `assets/` & `src/vendor/`) | M1 | DONE (7/7 Node, static_security OK, ESLint 0, 6 Playwright screenshots verified) |
| M5 | Native Android App (`android/`) | `android/` (preserve `mipmap-*/`, `assets/catalog.json`, `test/resources/test-vectors.json`) | M1 | DONE (46 files, K2JVMCompiler 0 err, JUnit 4 12/12 OK, aapt2 compile+link OK) |
| M6 | Firebase Spark Config, CI Workflows & README | `firebase.json`, `firestore.indexes.json`, `.firebaserc.example`, `.gitignore`, `.github/workflows/`, `README.md` (NEVER touch `firestore.rules`!) | M1 (aligned with M2–M5 paths) | DONE (JSON/YAML/bash-n/Spark checks clean, firestore.rules sha256 unchanged) |
| M7 | Final Integration, E2E Test Suite, Adversarial Verification & Whole-Project Forensic Audit | Test-only probes in temp dirs; metadata in `.agents/teamwork/` (fix workers get targeted ownership if defects found) | M2, M3, M4, M5, M6 | PLANNED |

---

## Interface Contracts

### 1. Canonical Firestore Schema (Aligned STRICTLY to `/home/antigravity/vitalguard/firestore.rules`)
- **NO parent `/users/{uid}` document** (default deny).
- **KDF literal:** `"PBKDF2-SHA256"` (exact string required by `firestore.rules:139` — NOT `"PBKDF2-HMAC-SHA256"`).
- **Base64:** Standard RFC 4648 with `=` padding, zero whitespace/newlines (chunked Uint8Array loop in JS, `java.util.Base64.getEncoder().encodeToString` or `android.util.Base64.NO_WRAP` in Kotlin).
- **GCM layout:** `ciphertext || tag16` concatenated as one byte array (`ciphertextB64`). NO separate `tagB64` field.
- **AAD format:** UTF-8 bytes of `"vitalguard:v1:" + uid + ":" + docKey`:
  - `users/{uid}/meta/profile` verifier → `docKey = "meta/profile:verifier"` (plaintext `"vitalguard:verify:v1"`)
  - `users/{uid}/vault/state_current` → `docKey = "state_current"`
  - `users/{uid}/vault/rules_v1` → `docKey = "rules_v1"`
  - `users/{uid}/vault/log_YYYY_MM_DD` → `docKey = "log_YYYY_MM_DD"` (`Asia/Kolkata` IST calendar date, underscores, real date check!)
  - `users/{uid}/presence/{deviceId}` optional encrypted payload → `docKey = "presence:" + deviceId`
- **Exact allowed keys:**
  - `users/{uid}/meta/profile` (**8 exact keys**): `schemaVersion` (`1`), `kdf` (`"PBKDF2-SHA256"`), `iter` (`100000..600000`, default `210000`), `saltB64` (`16..64`), `verifierIvB64` (`12..32`), `verifierCiphertextB64` (`16..256`), `createdAt` (`REQUEST_TIME`, immutable on update), `updatedAt` (`REQUEST_TIME`).
  - `users/{uid}/vault/{docId}` (**9 exact keys**): `schemaVersion` (`1`), `kdf` (`"PBKDF2-SHA256"`), `iter` (`100000..600000`), `saltB64` (`16..64`), `ivB64` (`12..32`), `ciphertextB64` (`16..700000`), `clientDevice` (`"web" | "android" | "mac-menubar" | "mac-extension"`), `revision` (int `1..9007199254740991`, update `>= prev && <= prev + 1000`), `updatedAt` (`REQUEST_TIME`).
  - `users/{uid}/presence/{deviceId}` (`deviceId` `^[a-zA-Z0-9_-]{4,64}$`; **4 required keys**): `schemaVersion` (`1`), `clientDevice`, `activeAt` (`REQUEST_TIME`), `isActive` (`bool`); **optional pair (both-or-neither)**: `ivB64` (`12..32`), `ciphertextB64` (`16..4096`). NO `kdf`/`iter`/`saltB64`/`updatedAt` keys!
- **Firestore REST v1 server timestamps:** All writes use `POST :commit` with `updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]` (plus `createdAt` on `meta/profile` create with `currentDocument: { exists: false }`; `activeAt` on `presence`).
- **Offline `localUid`:** `"local_" + randomHex(12)`. Re-encrypt all docs under real Firebase `uid` AAD upon linking cloud account.
- **Golden Test Vectors (`shared/test-vectors.json`):**
  1. `vec_state_current_210k` (`"correct-horse-battery-staple-₹0"`, `uid_test_0001`, `state_current`, `210000` iter)
  2. `vec_profile_verifier_210k` (`"correct-horse-battery-staple-₹0"`, `uid_test_0001`, `meta/profile:verifier`, `210000` iter)
  3. `vec_fast_log_100k` (`"test-pass-ascii"`, `uid_test_0002`, `log_2026_12_29`, `100000` iter)
  + negative tamper cases (bit flip in ciphertext/IV, wrong `docKey`, wrong `uid`, wrong passphrase) + empty plaintext round-trip.

### 2. Shared Modules (`shared/lib/*.mjs` + `*.d.ts`)
- `crypto.mjs`: `deriveKey`, `encryptBytes`, `decryptBytes`, `encryptJson`, `decryptJson`, `createProfileEnvelope`, `verifyPassphrase`, `encryptVaultDoc`, `decryptVaultDoc`, `encryptPresenceStatus`, `buildAad`, `bytesToBase64`, `base64ToBytes`, `randomBytes`, `generateLocalUid`, `KDF_ID`, `DEFAULT_ITER`, `SCHEMA_VERSION`, `VERIFIER_PLAINTEXT`.
- `schemas.mjs`: runtime validators mirroring `firestore.rules` EXACTLY (`validateProfileDoc`, `validateVaultDoc`, `validatePresenceDoc`, `validateVaultDocId`, `validatePresenceDeviceId`, `validateClientDevice`, `validateCustomRule`, `validateStatePayload`, `validateRulesPayload`, `validateDailyLogPayload`, `assertExactKeys`).
- `istTime.mjs`: `getIstDateKey(ms)` (`YYYY_MM_DD`), `getIstIsoDate(ms)` (`YYYY-MM-DD`), `getIstMinutesOfDay(ms)`, `formatIstTime12h(ms)`, `isValidCalendarDateKey(dateKey)`, `isTimeInWindow(nowMin, startHHMM, endHHMM)` (handles midnight wraparound e.g. `23:15–07:30`!), `getAnchorPhase(nowMin, anchors)`.
- `urlClassifier.mjs`: `classifyUrl(urlString, nowMs, rules)` returning `{ matched, category, pillar, severity, pauseSeconds, reason, swapTags, curfewActive, allowlisted }`.
- `coachCopy.mjs`: `getCoachTemplate(templateId, context)`, `getNotificationActions(templateId)`, `getRecoveryFix(pillarOrTrigger)`.
- `conflictMerge.mjs`: `mergeStatePayloads(local, remote)`, `mergeRulesPayloads(local, remote)`, `mergeDailyLogPayloads(local, remote)`, `nextRevision(localRev, remoteRev)`.
- `firestoreRest.mjs`: zero-SDK Auth + Firestore REST v1 client (`signUp`, `signInWithPassword`, `refreshIdToken`, `getDoc`, `listCollection`, `commitProfileCreate`, `commitProfileUpdate`, `commitVaultDoc`, `commitPresence`, `deleteDoc`, `isSyncConfigured`).
- `localVault.mjs`: canonical local encrypted vault wrapper (`createEmptyLocalVault`, `stripLocalWrapperForCloud`, `prepareExportBackup`, `validateImportBackup`).

---

## Code Layout

```
/home/antigravity/vitalguard/
├── firestore.rules                # READ-ONLY (authored externally)
├── firebase.json                  # Spark-only: Hosting + Firestore (+ emulators)
├── firestore.indexes.json         # Empty composite indexes (+ optional ciphertextB64 note)
├── .firebaserc.example            # Placeholder project ID template
├── .gitignore                     # Exclude node_modules, dist, .env, *.jks, *.apk, *.dmg
├── PROJECT.md                     # This document
├── TEST_INFRA.md                  # E2E & verification strategy
├── README.md                      # Complete ₹0 setup guide
├── .github/workflows/
│   ├── web-ci.yml                 # Web PWA build/tests + shared + MV3 checks + optional deploy
│   ├── android-apk.yml            # Free Android APK build + E2EE JUnit tests
│   └── mac-menubar-release.yml    # Free unsigned macOS .dmg/.zip (tag/dispatch only!)
├── scripts/
│   ├── generate_icons.py          # Pillow 13.0.0 generator for all 4 platforms
│   └── sync_shared.mjs            # Copies shared/{catalog.json,test-vectors.json,lib/*.mjs} -> vendor/assets
├── shared/
│   ├── E2EE_SPEC.md
│   ├── catalog.json
│   ├── test-vectors.json
│   ├── lib/                       # *.mjs + *.d.ts (zero external deps)
│   └── tests/                     # node --test + Python oracle check
├── web/                           # React + Vite + TS + Vanilla CSS PWA
│   ├── package.json, vite.config.ts, tsconfig.json, index.html, .env.example
│   ├── public/{manifest.webmanifest,sw.js,icons/}
│   ├── src/{main.tsx,App.tsx,index.css,core/,storage/,hooks/,components/,views/}
│   └── tests/                     # node --test on core/ + babel JSX/TS parse check
├── mac-extension/                 # Zero-dep bundler-free Chrome/Brave/Arc MV3 extension
│   ├── manifest.json, CHROMEWEBSTORE.md
│   ├── icons/{icon-16,icon-32,icon-48,icon-128}.png
│   ├── scripts/validate_mv3.mjs
│   ├── src/{vendor/,core/,background/,content/,popup/,options/}
│   └── tests/                     # node --test + Playwright Chromium E2E
├── mac-menubar/                   # Zero-runtime-dep Electron tray/menu-bar app
│   ├── package.json, electron-builder.yml
│   ├── assets/{icon.png,trayTemplate.png,trayTemplate@2x.png,trayColor.png}
│   ├── src/{vendor/,core/,main/,renderer/}
│   └── tests/                     # node --test on core/ + renderer smoke check
└── android/                       # Kotlin + Jetpack Compose + Material 3 Gradle 8.8 project
    ├── settings.gradle.kts, build.gradle.kts, gradle.properties
    └── app/
        ├── build.gradle.kts, proguard-rules.pro
        └── src/
            ├── main/{AndroidManifest.xml,assets/catalog.json,res/,java/com/vitalguard/app/}
            └── test/{resources/test-vectors.json,java/com/vitalguard/app/}
```
