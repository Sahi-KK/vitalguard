# Chrome Web Store Listing — VitalGuard — Private Habit & Focus Guardian

> Last Updated: 2026-12-29
> Note: This extension is designed first for ₹0 unpacked local installation in Chrome, Brave, and Arc. This file also serves as the complete Chrome Web Store submission & privacy reference if you choose to publish it.

## Store Listing

**Extension Name** [REQUIRED]
VitalGuard — Private Habit & Focus Guardian

**Short Description** [REQUIRED]
Private ₹0 habit coach: 60s pause on food delivery & short-form feeds, 20-20-20 eye breaks, encrypted local log.

**Detailed Description** [REQUIRED]
VitalGuard helps you stay consistent with daily eating, screen-break, posture, hydration, and sleep routines while keeping every piece of personal activity strictly on your device.

Key features:
60-second reflection pause on Swiggy, Zomato, Instagram Reels/Feed, and YouTube Shorts with three concrete low-cost Indian meal swaps or calming reset steps.
Late-night eating lock past your configured window (default 9:00 PM IST) and sleep curfew reminders (default 11:15 PM IST).
Visibility-aware countdown so backgrounding a distraction tab pauses the timer instead of skipping reflection.
Educational / Class 30-minute allowlist for legitimate lectures and study pages without unlocking Shorts.
Instant zero-guilt recovery fixes whenever you choose to log a 10-minute slip unlock.
Automatic 20-20-20 eye break reminders with a soft on-page break prompt, posture stand checks every 60 minutes, and hydration nudges every 90 minutes.
Smart Quiet Mode (30m, 60m, or 90m) and idle awareness so eye, posture, and water alerts automatically pause during classes, meetings, or away time.
End-to-end encrypted local vault protected by your own passphrase, optional "Pause event details when locked" privacy mode, encrypted backup export (.vgb.json), and instant full data wipe.
Optional, off-by-default cloud sync to your own free-tier Firebase Spark database so you control your own encrypted backups.

How to use it:
Install unpacked (zero fee) via chrome://extensions with Developer Mode enabled, then open the toolbar popup to view your IST daily anchor schedule, log water, start a 60-second breathing reset, or enable Quiet Mode. Open Settings to customize your eating and sleep windows, add custom distraction domains, create your passphrase-protected vault, or opt into all-sites eye-break overlays.

Privacy and permissions:
VitalGuard contains zero analytics, zero ads, and zero tracking scripts. Raw browsing history and URLs never leave your Mac. Background habit events are wrapped on-device until you unlock your vault, and you can revoke optional permissions or wipe all data anytime.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Helps users interrupt impulsive food-delivery and short-form video habits with timed reflection pauses, eye/posture/hydration break reminders, and an encrypted local habit log.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Toolbar Icons | 16×16, 32×32, 48×48 PNG | ✅ Ready | `icons/icon-16.png`, `icons/icon-32.png`, `icons/icon-48.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | 🟡 Generate from Playwright captures | Pause overlay on food-delivery page |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | 🟡 Generate from Playwright captures | Popup IST anchor dashboard & Quiet Mode |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | 🟡 Generate from Playwright captures | Settings, Custom Rules & Encrypted Log |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | |

### Screenshot Notes
Screenshots should demonstrate: (1) the 60-second pause overlay showing low-cost Indian swaps and the disabled bypass countdown, (2) the warm Daylight popup with water/resisted/eye/slip counters and 30/60/90m Quiet Mode, and (3) the Settings page showing scoped permissions, custom rules, and passphrase-locked log preview.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores user anchor times, custom domain rules, daily habit counters, Quiet Mode timers, the device-local wrapped event queue, and the user's passphrase-encrypted local vault strictly in `chrome.storage.local` and ephemeral `chrome.storage.session` (never `chrome.storage.sync`). |
| `alarms` | permissions | Schedules reliable background reminders for 20-20-20 eye breaks (20m), posture stand checks (60m), hydration nudges (90m), sleep wind-down checks (5m), Quiet Mode expiry, and temporary allowlist cleanup. |
| `notifications` | permissions | Delivers actionable desktop habit reminders (`Done`, `Water First`, `Snooze 10m`, `60s Reset`) using the bundled extension icon when reminders trigger. |
| `tabs` | permissions | Reads the active tab's URL to match configured distraction sites and IST curfew rules, sends pause/dimmer prompts to the matching tab, and safely closes the tab when the user clicks "Close this tab & recover". URLs are evaluated locally and never uploaded. |
| `idle` | permissions | Detects when the user is idle (2+ minutes) or their screen is locked so eye-break, posture, and hydration reminders pause automatically while away. |
| `scripting` | optional_permissions | Requested ONLY if the user explicitly clicks "Enable on-page 20-20-20 dimmer on all sites" in Settings. Allows injecting the soft eye-break reminder overlay onto the active non-guarded tab when an eye break fires. Not requested at install. |
| `*://*.swiggy.com/*` | host_permissions | Displays the 60-second reflection pause and healthy Indian meal swap card on Swiggy food-delivery pages (and Instamart only if opted in). |
| `*://*.zomato.com/*` | host_permissions | Displays the 60-second reflection pause and healthy Indian meal swap card on Zomato food-delivery pages. |
| `*://*.instagram.com/*` | host_permissions | Displays the reflection pause on Instagram Reels and feed while respecting the user's setting to keep Direct messages accessible outside sleep curfew. |
| `*://*.youtube.com/*` | host_permissions | Displays the reflection pause on YouTube Shorts and during sleep curfew, while preserving access to educational videos via the 30-minute allowlist button. |
| `https://*/*`, `http://*/*` | optional_host_permissions | Requested ONLY on explicit user opt-in in Settings for the optional all-sites 20-20-20 eye-break dimmer overlay. Never requested at install. |
| `https://identitytoolkit.googleapis.com/*` | optional_host_permissions | Requested ONLY when the user opts into Firebase Spark cloud sync in Settings and clicks Sign In/Sign Up to authenticate their personal zero-cost account. |
| `https://securetoken.googleapis.com/*` | optional_host_permissions | Requested ONLY for optional Firebase Spark sync token refresh. |
| `https://firestore.googleapis.com/*` | optional_host_permissions | Requested ONLY for optional Firebase Spark sync to read/write client-side AES-256-GCM encrypted vault envelopes. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data (transmitted to the developer or third parties)?** **No** by default. All data stays local on the user's browser profile. If the user manually configures their own Firebase Spark project, only end-to-end encrypted ciphertext envelopes (derived from their local passphrase) and minimal non-identifying sync metadata are sent to their own database.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | Only email if user opts into their own Firebase Auth | Only to user's own Firebase Auth if configured | Personal cloud sync sign-in | No |
| Health / habit counters & logs | Yes (local only) | Only encrypted ciphertext if user enables Spark sync | Daily eating, hydration, eye, posture, and sleep habit tracking | No |
| Financial info | No | No | N/A | No |
| Authentication info | Passphrase kept in page RAM only (never stored) | Never | Local AES-256-GCM key derivation | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history (full URLs) | No (never stored or logged) | Never | Local hostname-only rule matching in memory | No |
| User activity (habit button taps & pause outcomes) | Yes (local wrapped queue / E2EE vault) | Only encrypted ciphertext if user enables Spark sync | Progress tracking & recovery fixes | No |
| Website content | No | No | Extension injects its own isolated overlay without reading page text | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes
- [x] Zero analytics, advertising, or crash-reporting telemetry SDKs

## Privacy Policy

**Privacy Policy URL** [REQUIRED if published to CWS]
Host the policy below at a public URL (for example, GitHub Pages in your repository).

```
Privacy Policy for VitalGuard — Private Habit & Focus Guardian

Last updated: 2026-12-29

1. Local-First, Zero-Snooping Design
VitalGuard processes all URL rule checks strictly inside your browser to show timed
reflection pauses on sites you guard (default: Swiggy, Zomato, Instagram, YouTube).
VitalGuard never reads webpage text, never records browsing history, and never uploads
URLs, site paths, query strings, or active tab lists to any server.

2. Local Storage & Two-Tier Encryption
Settings, daily counters (water, resisted urges, slips, eye breaks), Quiet Mode state,
and custom rules are stored in chrome.storage.local (never chrome.storage.sync).
Background habit events are wrapped on-device using a local AES-256-GCM key until you
unlock your passphrase vault, at which point events are re-encrypted into your
PBKDF2-SHA256 (210,000 iterations) + AES-256-GCM vault. Enabling "Pause event details
when locked" redacts hostnames and notes even before local wrapping.
Your passphrase is never written to disk or synced anywhere. There is no password reset
or server-side recovery key.

3. Optional Cloud Sync (Bring Your Own Firebase Spark Project)
Cloud sync is completely off by default. If you explicitly configure your own Firebase
API key, Project ID, and grant optional Firebase host permissions, VitalGuard sends only
AES-256-GCM encrypted vault envelopes, minimal schema metadata required by Firestore
security rules, and an optional encrypted anchor status heartbeat directly to your own
Firebase project. No data is sent to the VitalGuard author.

4. Third-Party Services & Telemetry
VitalGuard uses zero analytics, zero advertising SDKs, zero remote fonts, and zero
remotely hosted scripts.

5. Data Retention, Export & Deletion
Data remains in your browser until you overwrite or delete it. You can export an
encrypted .vgb.json backup or permanently wipe all local VitalGuard data anytime from
Settings -> Wipe All Local Data. Uninstalling the extension removes all extension storage.

6. Changes & Contact
Updates to this policy will be documented in CHROMEWEBSTORE.md alongside extension
releases. Privacy inquiries: [Insert maintainer email / repository issues URL].
```

## Distribution

**Visibility**: Unlisted / Local Unpacked (₹0)
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
[Insert your name]

**Contact Email** [REQUIRED]
[Insert your email]

**Support URL / Email** [RECOMMENDED]
[Insert GitHub repository Issues URL]

**Homepage URL** [RECOMMENDED]
[Insert GitHub repository URL]

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-29 | Initial MV3 release: scoped Swiggy/Zomato/IG/YT guards, closed Shadow DOM 60s visibility-aware pause, 3 Indian swaps, recovery fix card, 20-20-20 eye dimmer, idle/Quiet Mode gating, device-local wrapped queue + passphrase E2EE vault, optional all-sites dimmer & Spark REST sync. | Draft |

## Review Notes

### Known Issues / Limitations
- Unpacked local installation requires zero developer fee and enables full functionality immediately.
- Cloud sync requires the user to deploy `firestore.rules` to their own free Firebase Spark project and grant optional Firebase host permissions.
- Exclude `tests/`, `scripts/`, `CHROMEWEBSTORE.md`, and any hidden files if packaging a `.zip` for Chrome Web Store upload.
