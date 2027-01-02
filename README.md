# VitalGuard

**100% Free (`₹0` / `$0` Forever) · Privacy-First · Zero-Snooping E2EE Personal Fitness & Habit Guardian**

VitalGuard helps you lock in your daily rhythm, eating habits, fitness, posture, eye care, skin/hair/oral routines, sleep curfew, and stress resets across **Web PWA**, **MacBook Chrome/Brave/Arc Extension (MV3)**, **MacBook Menu-Bar App (Electron)**, and **Native Android App (Kotlin + Jetpack Compose + Material 3)** — with **zero subscriptions, zero ads, zero analytics, zero cloud requirement**, and **client-side AES-256-GCM end-to-end encryption** when you opt into cloud sync.

### Live App & Quick Downloads (`initial-vitalguard` branch, ₹0 Forever)

| Platform | Where to Get It | Status |
|---|---|---|
| **Web App / PWA** | **https://sahi-kk.github.io/vitalguard/** *(GitHub Pages, HTTPS, zero Vercel/Blob)* | Live & auto-deployed via `web-ci.yml` |
| **MacBook Browser Extension (MV3)** | **Actions → `Web, Shared & MV3 Extension CI` → `mac-extension-unpacked`** *(Load unpacked in Chrome/Brave/Arc)* | Verified (25/25 MV3 + live Chromium E2E) |
| **Native Android App (`.apk`)** | **Actions → `Android APK & E2EE Tests` → `vitalguard-android-debug-apk`** *(sideload directly)* | Verified on real Android 34 emulator (`android-emulator-test.yml`, 0 crashes / 0 ANRs) |
| **MacBook Menu-Bar App (`.dmg` / `.zip`)** | **Actions → `Mac Menu-Bar Release (Unsigned ₹0)` → `vitalguard-mac-menubar-arm64`** | Unsigned ad-hoc arm64 build (`macos-latest`) |
| **Optional Cloud Sync (₹0)** | Firebase Spark Plan (`firebase.json` + `firestore.rules`) | Wired via zero-SDK REST v1; offline encrypted by default |

---

## 1. Overview & 10-Pillar Glow-Up Blueprint

VitalGuard uses a **firm accountability coach** tone built around three levers:
1. **Detailed actionable notifications** (why it matters + consequence + exact next step) with **5 standard actions**: `Done`, `60s Pause`, `Water First`, `Log Slip -> Fix`, and `Snooze 10m` (max 2 snoozes; disabled on hard curfews & strict night brushing).
2. **60-second friction pause** before slip-ups (food delivery cravings, late-night ordering, Reels/YouTube doomscrolling).
3. **Zero-guilt instant recovery fixes** if you slip (e.g., `+500 ml water + 10-min walk + protein next meal`, never "ruined day" spirals).

### Daily Anchor Schedule (`Asia/Kolkata` — IST Default)

| Anchor | Default Time | Guard / Behavior |
|---|---|---|
| **Wake anchor** | `8:00 AM` | Anti-snooze wake mission (`7:50–8:45 AM`) + morning first-pickup-in-bed guard (`7:30–8:30 AM`) |
| **Eating window** | `9:00 AM – 9:00 PM` | Anti-skip breakfast prompt at `10:00 AM` (escalates `11:00 AM`), late-night craving lock past `9:00 PM` (hard lock past `10:00 PM`) |
| **SPF reapply** | `1:30 PM – 2:30 PM` | Afternoon/outdoor broad-spectrum SPF 50 reapply cue |
| **Wind-down** | `11:15 PM` | Dim/blue-light curfew + Reels/YouTube/doomscrolling block + strict night brushing reminder |
| **Sleep anchor** | `12:00 AM` | Bedtime consistency band (`11:30 PM – 12:30 AM`) + streak credit when lights-out & phone down |
| **Daytime context** | Classes / Meetings + Screen Work | Configurable quiet hours for lectures/calls |
| **90-day arc** | All-around glow-up | Days 1–30: Lock the Rhythm · Days 31–60: Consistency Over Intensity · Days 61–90: Compound Glow-Up |

> **India-friendly defaults:** All calendar date keys (`log_YYYY_MM_DD`) use `Asia/Kolkata` IST (never UTC, which rolls over 5h30m late at `5:30 AM IST`). Food-delivery interception & 10 curated healthy swaps target **Swiggy**, **Zomato**, street food, Maggi, chai/cold drinks, and late-night cravings with `₹0` extra or lower-cost home/order-better options (`shared/catalog.json`).

### All 10 Habit Pillars

| # | Pillar | What VitalGuard Tracks & Nudges | Built-In Tools / Recovery |
|---|---|---|---|
| 1 | **Eating & Snacking** (`eating_snacking`) | Skipped breakfast, Swiggy/Zomato/junk orders, mindless snacking, late-night eating past `9–10 PM`, scrolling/fast eating, low protein/veg | 60s pause, 10 Indian swaps, water + 10-min walk fix |
| 2 | **Hydration** (`hydration`) | 90–120 min dry spells, morning water, post-workout / post-junk deficit | `+250 ml` / `+500 ml` quick logs, bonus hydration |
| 3 | **Fitness & Mobility** (`fitness_mobility`) | Missed workouts, low daily steps (`<4,000` mid-day / `<8,000` target), consecutive skip escalation (Day 1 → Day 2 7-min min → Day 3 reset) | 4 no-equipment beginner home bodyweight workouts (Full-Body A 25m, Posture/Upper/Core B 22m, Mobility/Legs C 20m, Zero-Excuses 7-min Desk Reset) with warm-up & cool-down |
| 4 | **Posture & Breaks** (`posture_breaks`) | Sitting 2+ h straight (gentle at 60m, firm at 120m), slouching / tech-neck | 2-min desk mobility + optional tap-to-run camera check |
| 5 | **Eye Care & Screen** (`eye_care_screen`) | 20-20-20 screen breaks, forgetting to blink / dry eyes, dark-room screen warning (`lux < 15`), super-close viewing | 20s dimmer overlay, blink 10× cue, lighting/distance check |
| 6 | **Face, Skin & Lip Care** (`face_skin_lip`) | AM routine (cleanser → lightweight non-comedogenic moisturizer → SPF 50 + afternoon reapply), post-workout/return wash, PM routine (cleanser → optional treatment → moisturizer → lip balm), face touching / chin resting / skin picking | Full **`oily_acne_prone`** & **`combo_normal`** routines (no medical prescription claims), lip-balm & hands-off-face counter |
| 7 | **Hair & Scalp** (`hair_scalp`) | Irregular hair wash cadence (default every 2–3 days, configurable), weekly pillowcase change (7 days), touching/scratching scalp | Cadence timers & pillowcase reminder |
| 8 | **Oral Hygiene** (`oral_hygiene`) | Morning brushing, **strict night brushing** (`11:15 PM – 12:30 AM`), tongue cleaning, evening flossing | 2-min brush timer + 60s minimum fallback |
| 9 | **Sleep & Phone** (`sleep_phone`) | Snoozing past `8:00 AM`, first-pickup-in-bed guard, Reels/YouTube/doomscrolling curfew (`11:15 PM – 7:30 AM`), bedtime drift, brightness/blue-light curfew | Anti-snooze wake mission, phone-down check, 4-7-8 cue |
| 10 | **Stress & Focus** (`stress_focus`) | Stress/anxiety spikes, overwhelm, late-night rumination, mindless tab switching | Guided Box (`4-4-4-4`), Physiological Sigh, `4-7-8` wind-down, 5-4-3-2-1 grounding |

---

## 2. `₹0` Forever Cost Breakdown

| Component | How It Ships | Recurring / Store Cost |
|---|---|---|
| **Web App / PWA Hosting** | Firebase Hosting (**Spark Plan**, no credit card) | **`₹0 / $0`** |
| **Cloud Authentication** | Firebase Auth Spark Plan (Email/Password + Google) | **`₹0 / $0`** |
| **Encrypted Cloud Sync** | Cloud Firestore **Standard edition** `(default)` DB (1 GiB storage, 50K reads/day, 20K writes/day, 20K deletes/day — single user uses `<2%`) | **`₹0 / $0`** |
| **Chrome / Brave / Arc Extension** | Manifest V3 **Load unpacked** locally (skips $5 Chrome Web Store fee) | **`₹0 / $0`** |
| **Android App** | GitHub Actions `ubuntu-latest` APK artifact, sideloaded directly (skips $25 Play Store fee) | **`₹0 / $0`** |
| **MacBook Menu-Bar App** | GitHub Actions `macos-latest` unsigned ad-hoc `.dmg` / `.zip` (skips $99/yr Apple Developer fee) | **`₹0 / $0`** |
| **Offline-Only Mode** | IndexedDB / `chrome.storage.local` / Electron `userData` / Android `filesDir` | **`₹0 / $0`** |

> **GitHub Actions Free-Tier Caveat (Private Repos):**
> Public repositories get **unlimited** free GitHub Actions minutes. Private repositories receive **2,000 free Linux-equivalent min/month**, and `macos-latest` consumes minutes at a **10× multiplier** (~200 macOS min/month max). To keep your bill at `₹0`, `.github/workflows/mac-menubar-release.yml` runs **only** on manual `workflow_dispatch` or `mac-v*` tags — never on every push.

---

## 3. Architecture & Zero-Snooping Security Summary

Full normative specification: **[`shared/E2EE_SPEC.md`](shared/E2EE_SPEC.md)** · Security rules (source of truth): **[`firestore.rules`](firestore.rules)**

### Monorepo Layout

```text
vitalguard/
├── firestore.rules                # Strict owner-only Firestore rules (read-only contract)
├── firebase.json                  # Spark-only config: Hosting + Standard Firestore + emulators
├── firestore.indexes.json         # Empty composite indexes (+ optional ciphertextB64 note)
├── .firebaserc.example            # Template with placeholder project ID
├── shared/                        # Single source of truth: E2EE_SPEC.md, catalog.json, vectors, lib/
├── scripts/                       # generate_icons.py (Pillow PNGs), sync_shared.mjs
├── web/                           # React + Vite + TypeScript + Vanilla CSS PWA
├── mac-extension/                 # Zero-dep Chrome/Brave/Arc MV3 extension (unpacked)
├── mac-menubar/                   # Electron tray/menu-bar app (unsigned arm64 .dmg/.zip)
├── android/                       # Kotlin + Jetpack Compose + Material 3 Gradle 8.8 app
└── .github/workflows/             # web-ci.yml, android-apk.yml, mac-menubar-release.yml
```

### What Stays Local vs. What Leaves the Device

| Data Category | Leaves Device? | Protection |
|---|---|---|
| Raw Android `UsageStats` app lists & foreground timestamps | **NEVER** | RAM / local-only |
| Active macOS bundle IDs & browser URL history | **NEVER** | RAM / local-only |
| Screen unlock timestamps, ambient lux readings, raw step/accel streams | **NEVER** | RAM / local-only |
| Optional camera posture/distance frames | **NEVER** | Processed in RAM only, immediately discarded; zero disk/cloud storage |
| Habit labels, email, timezone, notes, custom rules | **NEVER** in plaintext | Encrypted inside `ciphertextB64` |
| `state_current`, `rules_v1`, `log_YYYY_MM_DD` | Only if Spark sync enabled | `AES-256-GCM` ciphertext + 16-byte tag + bound AAD |
| Crypto envelope metadata (`schemaVersion`, `kdf`, `iter`, `saltB64`, IVs, `clientDevice`, `revision`, server timestamps) | Only if Spark sync enabled | Minimum fields required by `firestore.rules` |
| Device heartbeat (`presence/{deviceId}`) | Only if Spark sync enabled | `isActive` bool + server `activeAt` + optional tiny encrypted status |

Zero analytics SDKs, zero ad SDKs, zero external font/CDN requests, zero crash telemetry, and `android:allowBackup="false"` apply across all 4 clients. Cloud sync uses a **zero-SDK Auth + Firestore REST v1 client** (`shared/lib/firestoreRest.mjs` & Android `HttpURLConnection`) with strict `Content-Security-Policy` headers in `firebase.json` — no `google-services.json` required.

### Cryptographic Design

- **KDF:** `PBKDF2-HMAC-SHA256` (serialized as `"kdf": "PBKDF2-SHA256"`), default **`210000`** iterations (`100000..600000`), 16-byte random salt, exact UTF-8 passphrase bytes (no trimming or normalization; Unicode like `₹` preserved).
- **Cipher:** `AES-256-GCM`, fresh 12-byte random IV on **every write**, 128-bit (16-byte) tag appended (`ciphertext || tag16`, standard padded RFC 4648 Base64, zero newlines).
- **AAD Binding:** UTF-8 bytes of `"vitalguard:v1:" + uid + ":" + docKey` — prevents swapping ciphertexts across users, document slots, or days. Offline vaults generate `"local_" + randomHex(12)` and re-encrypt under real Firebase `uid` AAD when linked.
- **Keys live in RAM only:** Never persisted to disk, `localStorage`, IndexedDB, or `chrome.storage.sync`; cleared on manual Lock, idle timeout, or system suspend.

> **⚠️ Forgotten Passphrase = Permanently Unrecoverable Data**
> There is **no** server-side password reset, recovery key escrow, or backdoor. If you forget your VitalGuard passphrase, neither you nor Firebase can decrypt your local or cloud vault — you will have to erase and start fresh. Store your passphrase safely (e.g., offline paper or password manager).

### Encrypted Backup & Full Wipe

- **Export / Import (`.vgb.json`):** Uses the canonical `vitalguard-local-vault-v1` encrypted format — safe to keep on Google Drive or USB at `₹0` because every payload stays encrypted.
- **Erase All Data:** `firestore.rules` permits owner `delete` on `meta/profile`, `vault/{docId}`, and `presence/{deviceId}`, enabling a full local + cloud wipe anytime.

### Exact `firestore.rules` Schema Summary

There is **no parent `/users/{uid}` document** (default deny everywhere else). Listing `/users` or `/users/{uid}/meta` is denied.

| Firestore Path | Allowed Doc IDs | Key Contract (Strict Allowlist) |
|---|---|---|
| `users/{uid}/meta/profile` | literal `profile` | **Exact 8 keys:** `schemaVersion` (`1`), `kdf` (`"PBKDF2-SHA256"`), `iter` (`100000..600000`), `saltB64`, `verifierIvB64`, `verifierCiphertextB64`, `createdAt` (`request.time`, immutable on update), `updatedAt` (`request.time`) |
| `users/{uid}/vault/{docId}` | `state_current`, `rules_v1`, `^log_[0-9]{4}_[0-9]{2}_[0-9]{2}$` | **Exact 9 keys:** `schemaVersion` (`1`), `kdf` (`"PBKDF2-SHA256"`), `iter`, `saltB64`, `ivB64`, `ciphertextB64` (`16..700000`), `clientDevice` (`web` \| `android` \| `mac-menubar` \| `mac-extension`), `revision` (`1..9007199254740991`, update `>= prev && <= prev + 1000`), `updatedAt` (`request.time`) |
| `users/{uid}/presence/{deviceId}` | `^[a-zA-Z0-9_-]{4,64}$` | **4 required keys:** `schemaVersion` (`1`), `clientDevice`, `activeAt` (`request.time`), `isActive` (`bool`) · **Optional pair (both-or-neither):** `ivB64`, `ciphertextB64` (`16..4096`). No `kdf`/`iter`/`saltB64`/`updatedAt` |

All REST writes use `POST :commit` with `updateTransforms: [{ fieldPath: "...", setToServerValue: "REQUEST_TIME" }]`.

---

## 4. Quickstart — Offline-First (No Cloud Setup Needed)

Every VitalGuard app works **100% locally out of the box** — no Firebase account, no Google Cloud setup, no credit card.

### A. Web App / PWA (`web/`)

```bash
cd web
npm install
npm run dev          # local Vite dev server
# Production build:
npm run build        # outputs web/dist/ (installable PWA)
```

Leave `web/.env.local` empty (or omit it) to stay strictly offline with local encrypted IndexedDB storage.

### B. MacBook Browser Extension — Chrome / Brave / Arc (`mac-extension/`)

1. Either use the local `mac-extension/` folder directly **or** download and unzip the **`mac-extension-unpacked`** artifact from GitHub Actions (`web-ci.yml`).
2. Open `chrome://extensions` (Brave: `brave://extensions` · Arc: `arc://extensions`).
3. Toggle **Developer mode** ON (top right).
4. Click **Load unpacked** and select the `mac-extension/` folder containing `manifest.json`.
5. By default, host permissions are strictly scoped to `*://*.swiggy.com/*`, `*://*.zomato.com/*`, `*://*.instagram.com/*`, and `*://*.youtube.com/*`. Enable the optional all-sites 20-20-20 dimmer or optional Firebase Spark sync only if you want them from **Options**.

### C. MacBook Menu-Bar App (`mac-menubar/`)

**Option 1 — Run from source (dev):**
```bash
cd mac-menubar
npm install
npm start            # launches Electron tray / menu-bar app
```

**Option 2 — Install the free unsigned `.dmg` / `.zip` from GitHub Actions:**
1. Go to **Actions → Mac Menu-Bar Release (Unsigned ₹0) → Run workflow** (or push a tag like `git tag mac-v1.0.0 && git push origin mac-v1.0.0`).
2. Download the **`vitalguard-mac-menubar-arm64`** artifact (`mac-menubar/dist/*.dmg` and `*.zip`).
3. Open the `.dmg` and drag **`VitalGuard.app`** to `/Applications/`.
4. **Gatekeeper bypass (because we skip the `$99/yr` Apple notarization fee):**
   - **GUI:** `Right-click` (or Control-click) `VitalGuard.app` → **Open** → confirm **Open**.
   - **Terminal (one-time):**
     ```bash
     xattr -dr com.apple.quarantine /Applications/VitalGuard.app
     ```
   > Why this warning appears: macOS warns on unsigned ad-hoc apps not notarized by Apple. Because you build VitalGuard yourself via your own GitHub Actions workflow from this source tree, no third-party binary is involved.

### D. Native Android App (`android/`)

1. Push to `main` (or trigger **Actions → Android APK & E2EE Tests → Run workflow**).
2. Download the **`vitalguard-android-debug-apk`** artifact (30-day retention; builds cleanly with **zero keystore secrets**).
3. Transfer the `.apk` to your phone, allow **Install unknown apps** for your browser/Files app, and install **VitalGuard** (`com.vitalguard.app.debug`).

> **Optional self-signed release APK:** Never commit `.jks` / `.keystore` files. If you want a minified release APK signed with your own key, add GitHub repository secrets `ANDROID_KEYSTORE_B64` (base64 of your `.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. `.github/workflows/android-apk.yml` automatically signs & verifies via `apksigner`, uploads `vitalguard-android-release-apk`, and deletes the temp keystore in an `always()` cleanup step.

#### Optional Tap-to-Run Camera Check (Android & macOS)

The posture/distance check **never** runs in the background. It activates **only** when you explicitly tap the Posture Check button, inspects a live front-camera frame purely in RAM (luminance / face eye-distance proxy), immediately recycles/closes the frame buffer, and unbinds the camera as soon as you leave or tap Stop. **Zero images or videos are ever captured, saved to disk, or uploaded.**

#### Android Permissions & Indian OEM Battery Reliability Guide

Grant only what you want inside Android Settings / VitalGuard onboarding:
- **Usage Access** (`Settings → Special app access → Usage access`) — needed only for local Swiggy/Zomato/Instagram/YouTube watchdog. Package lists never leave the phone.
- **Notifications** (`POST_NOTIFICATIONS`, Android 13+) — enables detailed coach alerts with the 5 action buttons.
- **Physical Activity** (`ACTIVITY_RECOGNITION`) — step-counter inactivity tracking (gracefully falls back to accelerometer stillness).
- **Camera** (`CAMERA`) — requested **only** when you tap the optional Posture Check.

Indian Android skins aggressively kill background foreground services (`specialUse` watchdog). Apply the settings for your phone:

| OEM / Skin | Required Settings for Reliable Watchdog & Curfew Alerts |
|---|---|
| **Xiaomi / Redmi / POCO (MIUI / HyperOS)** | App Info → **Autostart**: ON · **Battery saver**: *No restrictions* · Recents view → long-press VitalGuard → **Lock** icon · **Pause app activity if unused**: OFF |
| **Samsung (OneUI)** | App Info → **Battery**: *Unrestricted* · Settings → Device care → **Background usage limits → Never sleeping apps** → add VitalGuard · Disable *Put unused apps to sleep* for VitalGuard |
| **OPPO / OnePlus (ColorOS / OxygenOS)** | App Info → **Battery usage**: allow *Foreground* & *Background activity* + *Auto-launch* ON · Recents → 3-dots → **Lock** · App Info → **Pause app activity if unused**: OFF |
| **Realme (Realme UI)** | App Info → **Battery usage**: allow *Background activity* + *Allow auto-launch* · Phone Manager → Privacy permissions → **Startup manager** → enable VitalGuard · Lock in Recents |
| **Vivo / iQOO (FuntouchOS)** | App Info → **Battery → Unrestricted** · Settings → Battery → **Background power consumption management** → High background power usage ON · iManager → **Autostart** ON · Lock in Recents |

---

## 5. Optional Plug-and-Play Firebase Spark Sync (`₹0`, No Credit Card)

Skip this entire section if you want offline-only mode. When you want encrypted cross-device sync:

1. **Create a Firebase Project** in the [Firebase Console](https://console.firebase.google.com/) and **stay on the Spark plan (`₹0`)**. Do **not** upgrade to Blaze (VitalGuard uses zero Cloud Functions, Storage, App Hosting, or Data Connect).
2. **Create Cloud Firestore (Standard Edition):**
   - Select **Standard edition** (NOT Enterprise!).
   - Database ID: **`(default)`**.
   - Recommended region for India / IST latency: **`asia-south1` (Mumbai)**.
3. **Enable Authentication Providers:**
   - **Email/Password**: enable (used by Web, MV3 Extension, Mac Menu-Bar, and Android REST sync — zero `google-services.json` required).
   - **Google Sign-In**: optional, for Web PWA convenience.
4. **Configure Authorized Domains** (*Authentication → Settings → Authorized domains*):
   - Add `localhost` and `<YOUR_FIREBASE_PROJECT_ID>.web.app` (**no `https://` prefix and no `:port`!**).
5. **Configure Local Templates (gitignored — never commit secrets):**
   ```bash
   cp .firebaserc.example .firebaserc
   cp web/.env.example web/.env.local
   ```
   - In `.firebaserc`, replace `YOUR_FIREBASE_PROJECT_ID`.
   - In `web/.env.local`, fill in:
     - `VITE_FIREBASE_API_KEY`
     - `VITE_FIREBASE_PROJECT_ID`
     - `VITE_FIREBASE_AUTH_DOMAIN`
   - On **Mac Extension**, **Mac Menu-Bar**, and **Android**, paste the same `{ "apiKey": "...", "projectId": "..." }` config into **Settings → Cloud Sync**.
   > Firebase Web API keys identify your project publicly; **privacy is enforced by client-side AES-256-GCM E2EE and `firestore.rules`**, never by hiding the project ID.
6. **Deploy Hosting + Firestore Rules & Indexes Non-Interactively:**
   ```bash
   # Use FIREBASE_TOKEN (or GOOGLE_APPLICATION_CREDENTIALS) on headless/CI hosts.
   # Never run interactive `firebase init` or commit tokens to git.
   export FIREBASE_TOKEN="your-ci-token"
   npm --prefix web run build
   npx -y firebase-tools@latest deploy \
     --only firestore,hosting \
     --non-interactive \
     --project "YOUR_FIREBASE_PROJECT_ID"
   ```
   - **Optional GitHub Actions Auto-Deploy (`web-ci.yml`):** Add repository **Secret** `FIREBASE_TOKEN` and repository **Variable** `FIREBASE_PROJECT_ID`. When either is omitted, the deploy job skips cleanly without failing CI.
7. **Local Emulator Suite (preconfigured in `firebase.json`):**
   Auth `:9099` · Firestore `:8080` · Hosting `:5000` · UI `:4000`:
   ```bash
   npx -y firebase-tools@latest emulators:start --non-interactive
   ```
8. **Optional Hardening — Require Verified Emails:**
   Once your Email/Password signup flow sends & confirms verification links, uncomment `request.auth.token.email_verified == true` inside `isOwner()` in [`firestore.rules`](firestore.rules) (lines 90–93) and redeploy `--only firestore:rules`.
9. **Optional Spark `1 GiB` Storage Optimization — Exempt `ciphertextB64` Index:**
   Large encrypted Base64 blobs are never queried/filtered, so automatic single-field indexing wastes Spark storage. To exempt them, add this override to `firestore.indexes.json` and deploy `--only firestore:indexes`:
   ```json
   {
     "indexes": [],
     "fieldOverrides": [
       {
         "collectionGroup": "vault",
         "fieldPath": "ciphertextB64",
         "indexes": []
       }
     ]
   }
   ```
10. **Why `firebase.json` Has No `functions`, `storage`, `auth`, or `enterprise` Keys:**
    Omitting Blaze-only products guarantees `₹0` billing safety; omitting a placeholder `auth` block avoids broken OAuth deploys; and `Content-Security-Policy` allows **only** `'self'`, Firebase Auth/Firestore APIs, and Google OAuth frames — zero analytics (`google-analytics.com`), zero ads, zero external font CDNs.

---

## 6. Local Verification & E2EE Golden Vectors

### Golden Cross-Platform Vectors (`shared/test-vectors.json`)

Every platform verifies byte-for-byte interoperability (derived 256-bit key hex, `ciphertext || tag16` Base64, decrypt, and negative tamper rejection) across:
1. `vec_state_current_210k` — Unicode `"correct-horse-battery-staple-₹0"` passphrase, `210000` iter, `state_current` AAD.
2. `vec_profile_verifier_210k` — Unicode `"₹0"` passphrase, `210000` iter, `meta/profile:verifier` AAD.
3. `vec_fast_log_100k` — ASCII passphrase, lower-bound `100000` iter, `log_2026_12_29` AAD.
+ negative cases (1-bit ciphertext/IV flip, swapped `docKey`, swapped `uid`, wrong passphrase, newline Base64 rejection, empty `""` plaintext round-trip).

### Verification Matrix (Offline vs. Network / GitHub Actions)

| Check | Command | Runs Offline? | CI Workflow |
|---|---|---|---|
| Shared asset/vendor sync | `node scripts/sync_shared.mjs --check` | Yes (Node 22) | All 3 workflows |
| Shared unit & WebCrypto vector tests | `node --test shared/tests/*.test.mjs` | Yes (Node 22) | `web-ci.yml` |
| Python `cryptography` E2EE oracle | `python3 shared/tests/oracle_e2ee.py` | Yes (if `cryptography` installed) | `web-ci.yml` |
| MV3 manifest/security validation | `node mac-extension/scripts/validate_mv3.mjs` | Yes (Node 22) | `web-ci.yml` |
| MV3 unit tests | `node --test mac-extension/tests/*.test.mjs` | Yes (Node 22) | `web-ci.yml` |
| Mac Menu-Bar core tests | `node --test mac-menubar/tests/*.test.mjs` | Yes (Node 22) | `web-ci.yml`, `mac-menubar-release.yml` |
| Web core unit & static checks | `cd web && npm run test:node && npm run check:static` | Yes (Node 22) | `web-ci.yml` (`npm test`) |
| Mac Menu-Bar renderer smoke | `python3 mac-menubar/tests/renderer_smoke.py` | Yes (Playwright Chromium) | Local / manual |
| Full Web PWA typecheck & build | `cd web && npm install && npx tsc --noEmit && npm test && npm run build` | Requires npm network | `web-ci.yml` |
| Android E2EE JUnit + debug APK | `cd android && gradle :app:testDebugUnitTest :app:assembleDebug` | Requires Maven network (pure Kotlin crypto/schema tests can run offline with bundled Kotlin compiler) | `android-apk.yml` |
| macOS unsigned `.dmg` / `.zip` | `cd mac-menubar && npm run build:mac` | Requires macOS + npm network | `mac-menubar-release.yml` |
| Firebase Hosting/Firestore deploy & emulator | `npx -y firebase-tools@latest ...` | Requires npm network + credentials | `web-ci.yml` (optional) |

---

## License & Privacy Notice

Personal wellness & habit-tracking software only — VitalGuard is **not** a medical device and makes no diagnostic or prescription claims (for acne treatments, eye symptoms, or injuries, consult a qualified doctor/dermatologist).
