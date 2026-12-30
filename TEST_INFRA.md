# Test & Verification Infrastructure: VitalGuard

## Test Philosophy
- **Genuine, independent verification only.** No mocked-away crypto, no hardcoded test outputs, no unverified claims.
- **Offline-sandbox transparent reporting:** Document clearly what executed live in this VM (`node --test`, `crypto.subtle`, Python `cryptography 50.0.2`, Playwright `chromium-1255`, `eslint v10`, Kotlin `1.9.22` `K2JVMCompiler` + JUnit `4.13.2`, `aapt2`, `Pillow 13.0.0`, `jq`) vs. what requires network/GitHub Actions (`vite build`, `tsc`, `electron` binary launch, full AGP/Compose APK assembly, `firebase emulators:exec`).

## Verification Tiers
1. **Tier 1 — Cryptographic Interop & Security Rules Conformance**
   - 3-way E2EE oracle: Node 22 WebCrypto ↔ Python `cryptography` 50.0.2 ↔ OpenJDK 21 / Kotlin JVM `javax.crypto` across all 3 golden vectors in `shared/test-vectors.json` (including Unicode `₹0` passphrase, `210000` & `100000` iter).
   - Negative tamper suite: 1-bit flip in ciphertext/tag, 1-bit flip in IV, swapped `docKey`, swapped `uid`, wrong passphrase, whitespace/line-break Base64 rejection, empty plaintext round-trip.
   - `firestore.rules` contract validator: exact 8 keys (`meta/profile`), exact 9 keys (`vault/{docId}`), 4 required / 6 paired (`presence/{deviceId}`), `kdf === 'PBKDF2-SHA256'`, `log_YYYY_MM_DD` IST rollover (test `2026-12-29T00:01:00Z` vs `2026-12-28T20:00:00Z`!), `revision` clamp (`<= remote + 1000`), `REQUEST_TIME` `:commit` transform payload shape, parent `/users/{uid}` never written.
2. **Tier 2 — Pure-Logic Unit Suites (All 4 Platforms)**
   - `shared/tests/*.test.mjs` — catalog completeness (all 10 pillars, 10 Indian swaps, 4 workouts w/ warm-up & cool-down, both skin types, 5 notification actions), IST windows (midnight wrap `23:15–07:30`), URL classifier (Swiggy/Zomato/IG Reels vs DMs/YT Shorts vs allowlist), conflict merge, REST payloads.
   - `web/tests/*.test.mjs` — habit engine, anchor scheduler, craving 60s pause state machine (visibility pause), missed-workout escalation, skincare/hair/oral cadences, custom rule builder, encrypted IndexedDB adapter contract, idle auto-lock, plus `@babel/parser` parse check on all `.ts`/`.tsx` files.
   - `mac-extension/tests/*.test.mjs` — MV3 validator (`manifest_version: 3`, PNG dimensions via header, zero `eval`/`inline`/remote scripts, no `storage.sync`, no `chrome.windows.query`, scoped `host_permissions`), service worker alarms/idle/message handler tests with mocked `chrome.*`, URL SPA evaluation.
   - `mac-menubar/tests/*.test.mjs` — active-app watchlist matcher (zero shell interpolation check), `powerMonitor` idle/sleep auto-lock state machine, posture luminance/silhouette heuristic math, IPC schema validator (reject bad sender/payloads), ESLint check, `node --check` on `main.mjs` & `preload.cjs`.
   - `android/` Kotlin JUnit 4 suite (compiled offline via `/usr/share/gradle/lib/kotlin-compiler-embeddable-1.9.22.jar` + `junit-4.13.2.jar`) — `VitalGuardCryptoTest` (all 3 golden vectors + tamper cases), `VaultSchemasTest`, `IstTimeTest`, `HabitEngineTest`, plus `aapt2 compile` XML sanity check on `res/`.
3. **Tier 3 — Cross-Platform Sync & Integration Checks**
   - Byte-identical vendor/asset sync check (`scripts/sync_shared.mjs --check`).
   - Simulated full multi-device round-trip: `web` creates profile + encrypts `state_current` → `android` (Kotlin JVM) decrypts, logs water + slip, re-encrypts at `revision: 2` → `mac-extension` decrypts, adds event to `log_YYYY_MM_DD` → `mac-menubar` merges conflict cleanly and validates Firestore REST payload against `firestore.rules` ruleset.
   - `firebase.json` / `firestore.indexes.json` / `.github/workflows/*.yml` validation (Spark-only: zero `functions`/`storage`/`apphosting`/`enterprise` keys; zero `google-services` unconditional crash in Android Gradle; zero analytics/ad SDKs across all manifests/package.json!).
4. **Tier 4 — Live Browser E2E & Visual Rendering (`Playwright chromium-1255`)**
   - `mac-extension/`: load unpacked MV3 extension in full Chromium (`--load-extension` under `xvfb-run` or `--headless=new`), serve mock Swiggy/Zomato/Instagram Reels/YouTube Shorts pages on `127.0.0.1`, verify closed Shadow DOM 60s friction pause overlay renders, resists page CSS injection, blocks bypass button before 60s, logs slip & shows recovery fix, verify `popup.html` & `options.html` render with zero console errors, capture screenshots.
   - `mac-menubar/` renderer: serve `mac-menubar/src/renderer/` on `127.0.0.1` with stubbed `window.vitalGuard` bridge, verify unlock screen, today dashboard, 60s breathing/reset, settings, camera posture card (graceful denied-camera error), zero console errors, responsive popover bounds, capture screenshots.
5. **Tier 5 — Adversarial Checks & Whole-Project Forensic Audit**
   - Independent Reviewers (×2), Challengers (×2), and Forensic Auditor verify no hardcoded test outputs, no dummy/facade implementations, no unapproved external network/telemetry origins, no `firestore.rules` modifications, no stray secrets/tokens, no path leaks, and complete coverage of all 22 `PROJECT.md` features.

## Icon Asset Dimension Matrix
- `web/public/icons/`: `icon-192.png` (192×192), `icon-512.png` (512×512), `icon-maskable-512.png` (512×512), `apple-touch-icon.png` (180×180)
- `mac-extension/icons/`: `icon-16.png` (16×16), `icon-32.png` (32×32), `icon-48.png` (48×48), `icon-128.png` (128×128)
- `mac-menubar/assets/`: `icon.png` (512×512), `trayTemplate.png` (16×16 monochrome alpha), `trayTemplate@2x.png` (32×32 monochrome alpha), `trayColor.png` (32×32)
- `android/app/src/main/res/`: `mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png` (48, 72, 96, 144, 192) + `ic_launcher_round.png`
