/**
 * VitalGuard MV3 Extension Unit & Mocked Service Worker Test Suite
 * Runs offline in Node 22 via: node --test mac-extension/tests/extension.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDefaultRulesPayload,
  decryptVaultDoc,
  getIstDateKey,
  validateDailyLogPayload,
  validateProfileDoc,
  validateVaultDoc
} from '../src/vendor/lib/index.mjs';
import {
  ALARM_NAMES,
  CLIENT_DEVICE_ID,
  STORAGE_KEYS
} from '../src/core/storageKeys.js';
import {
  buildHabitEvent,
  buildQuietModeState,
  buildStatusSnapshot,
  createCustomDomainRule,
  createTempException,
  evaluateTabUrl,
  incrementDailyCounter,
  isQuietModeActive,
  isRestrictedUrl,
  normalizeDomainPattern,
  pruneExpiredExceptions,
  rolloverCountersIfNeeded,
  shouldFirePeriodicNudge
} from '../src/core/extensionEngine.js';
import {
  checkImportBackup,
  createExtensionVault,
  decryptVaultDailyLogs,
  exportVaultBackup,
  generateOrImportWrapKey,
  reencryptEventsIntoVault,
  reencryptVaultForCloudUid,
  syncVaultWithSparkRest,
  unlockExtensionVault,
  unwrapQueueEvent,
  wrapQueueEvent
} from '../src/core/localQueueCrypto.js';

// IST helpers: 2026-12-29T08:30:00Z == 2026-12-29 14:00 IST (eating window open)
const MS_DAYTIME_IST = Date.parse('2026-12-29T08:30:00Z');
// 2026-12-29T16:30:00Z == 2026-12-29 22:00 IST (late-night eating lock active, pre-curfew)
const MS_LATE_EAT_IST = Date.parse('2026-12-29T16:30:00Z');
// 2026-12-29T18:15:00Z == 2026-12-29 23:45 IST (sleep curfew active!)
const MS_CURFEW_IST = Date.parse('2026-12-29T18:15:00Z');

// =========================================================================
// 1. extensionEngine.js tests
// =========================================================================

test('extensionEngine: domain normalization and custom domain rule creation', () => {
  assert.equal(normalizeDomainPattern('https://www.Reddit.com/r/popular?x=1'), 'reddit.com');
  assert.equal(normalizeDomainPattern('*.twitter.com/home'), 'twitter.com');
  assert.equal(normalizeDomainPattern('not a domain'), null);
  assert.equal(normalizeDomainPattern('localhost'), null);

  const rule = createCustomDomainRule({
    title: 'Reddit Guard',
    domain: 'https://m.reddit.com/r/all',
    pillar: 'stress_focus',
    pauseSeconds: 45,
    nowMs: MS_DAYTIME_IST
  });
  assert.equal(rule.matchTargets[0], 'reddit.com');
  assert.equal(rule.pauseSeconds, 45);
  assert.equal(rule.triggerType, 'domain_visit');
  assert.equal(rule.enabled, true);
  assert.equal(rule.deleted, false);
});

test('extensionEngine: URL evaluation for Swiggy, Zomato, Instamart, IG Reels vs DMs, YT Shorts vs Watch', () => {
  const baseRules = createDefaultRulesPayload(MS_DAYTIME_IST);

  // Swiggy daytime -> 60s pause + 3 Indian swaps
  const swiggyDay = evaluateTabUrl({
    urlString: 'https://www.swiggy.com/restaurants/burger-king',
    nowMs: MS_DAYTIME_IST,
    rules: baseRules
  });
  assert.equal(swiggyDay.shouldPause, true);
  assert.equal(swiggyDay.overlayPayload.pauseSeconds, 60);
  assert.equal(swiggyDay.overlayPayload.swaps.length, 3);
  assert.equal(swiggyDay.overlayPayload.canUseEduAllowlist, false);

  // Swiggy Instamart disabled by default
  const instamartOff = evaluateTabUrl({
    urlString: 'https://www.swiggy.com/instamart',
    nowMs: MS_DAYTIME_IST,
    rules: baseRules
  });
  assert.equal(instamartOff.shouldPause, false);

  // Swiggy Instamart enabled via quick commerce toggle
  const instamartOn = evaluateTabUrl({
    urlString: 'https://www.swiggy.com/instamart',
    nowMs: MS_DAYTIME_IST,
    rules: { ...baseRules, enableQuickCommerce: true }
  });
  assert.equal(instamartOn.shouldPause, true);

  // Zomato late-night (10:00 PM IST) -> strict late-night lock + 3 swaps
  const zomatoLate = evaluateTabUrl({
    urlString: 'https://www.zomato.com/checkout',
    nowMs: MS_LATE_EAT_IST,
    rules: baseRules
  });
  assert.equal(zomatoLate.shouldPause, true);
  assert.equal(zomatoLate.overlayPayload.severity, 'strict');
  assert.equal(zomatoLate.overlayPayload.badgeLabel, 'Late-Night Eating Lock');
  assert.equal(zomatoLate.overlayPayload.swaps.length, 3);

  // IG Reels daytime -> paused
  const igReels = evaluateTabUrl({
    urlString: 'https://www.instagram.com/reels/abc123/',
    nowMs: MS_DAYTIME_IST,
    rules: baseRules
  });
  assert.equal(igReels.shouldPause, true);

  // IG DMs daytime allowed when allowInstagramDirect = true
  const igDmDay = evaluateTabUrl({
    urlString: 'https://www.instagram.com/direct/inbox/',
    nowMs: MS_DAYTIME_IST,
    rules: { ...baseRules, allowInstagramDirect: true }
  });
  assert.equal(igDmDay.shouldPause, false);
  assert.equal(igDmDay.classification.allowlisted, true);

  // IG DMs during sleep curfew (11:45 PM IST) -> locked
  const igDmCurfew = evaluateTabUrl({
    urlString: 'https://www.instagram.com/direct/inbox/',
    nowMs: MS_CURFEW_IST,
    rules: { ...baseRules, allowInstagramDirect: true }
  });
  assert.equal(igDmCurfew.shouldPause, true);
  assert.equal(igDmCurfew.overlayPayload.severity, 'strict');

  // YT Shorts daytime -> paused
  const ytShorts = evaluateTabUrl({
    urlString: 'https://www.youtube.com/shorts/xyz789',
    nowMs: MS_DAYTIME_IST,
    rules: baseRules
  });
  assert.equal(ytShorts.shouldPause, true);

  // YT Watch daytime -> allowed; curfew -> paused
  const ytWatchDay = evaluateTabUrl({
    urlString: 'https://www.youtube.com/watch?v=lecture1',
    nowMs: MS_DAYTIME_IST,
    rules: baseRules
  });
  assert.equal(ytWatchDay.shouldPause, false);

  const ytWatchCurfew = evaluateTabUrl({
    urlString: 'https://www.youtube.com/watch?v=lecture1',
    nowMs: MS_CURFEW_IST,
    rules: baseRules
  });
  assert.equal(ytWatchCurfew.shouldPause, true);
  assert.equal(ytWatchCurfew.overlayPayload.canUseEduAllowlist, true);

  // Restricted URLs skipped
  assert.equal(isRestrictedUrl('chrome://extensions'), true);
  assert.equal(isRestrictedUrl('chrome-extension://abcdef/popup.html'), true);
  assert.equal(isRestrictedUrl('https://www.swiggy.com/'), false);
});

test('extensionEngine: 30m educational allowlist allows YT watch without unlocking Shorts, and expiry prunes cleanly', () => {
  const baseRules = createDefaultRulesPayload(MS_CURFEW_IST);
  const edu = createTempException({
    urlString: 'https://www.youtube.com/watch?v=cs50lecture',
    kind: 'edu_30m',
    nowMs: MS_CURFEW_IST
  });
  assert.equal(edu.pattern, 'youtube.com/watch');
  assert.equal(edu.expiresAtMs - MS_CURFEW_IST, 30 * 60_000);

  // Lecture allowed during 30m window
  const watchAllowed = evaluateTabUrl({
    urlString: 'https://www.youtube.com/watch?v=anotherLecture',
    nowMs: MS_CURFEW_IST + 10 * 60_000,
    rules: baseRules,
    tempExceptions: [edu]
  });
  assert.equal(watchAllowed.shouldPause, false);

  // Shorts STILL blocked!
  const shortsBlocked = evaluateTabUrl({
    urlString: 'https://www.youtube.com/shorts/doomscroll',
    nowMs: MS_CURFEW_IST + 10 * 60_000,
    rules: baseRules,
    tempExceptions: [edu]
  });
  assert.equal(shortsBlocked.shouldPause, true);

  // After 31m, allowlist expires and watch is guarded again during curfew
  const watchExpired = evaluateTabUrl({
    urlString: 'https://www.youtube.com/watch?v=cs50lecture',
    nowMs: MS_CURFEW_IST + 31 * 60_000,
    rules: baseRules,
    tempExceptions: [edu]
  });
  assert.equal(watchExpired.shouldPause, true);
  assert.equal(pruneExpiredExceptions([edu], MS_CURFEW_IST + 31 * 60_000).length, 0);
});

test('extensionEngine: IST rollover, quiet mode, periodic nudge gating, and locked redaction', () => {
  // UTC 2026-12-28T20:00:00Z is already 2026-12-29 01:30 IST!
  const istNewDay = Date.parse('2026-12-28T20:00:00Z');
  assert.equal(getIstDateKey(istNewDay), '2026_12_29');

  const oldCounters = {
    schemaVersion: 1,
    dateKey: '2026_12_28',
    waterMl: 1500,
    resistedUrges: 4,
    slips: 1,
    eyeBreaks: 6,
    postureBreaks: 2,
    updatedAtMs: istNewDay - 3_600_000
  };
  const rolled = rolloverCountersIfNeeded(oldCounters, istNewDay);
  assert.equal(rolled.dateKey, '2026_12_29');
  assert.equal(rolled.waterMl, 0);

  const bumped = incrementDailyCounter(rolled, 'waterMl', 250, istNewDay);
  assert.equal(bumped.waterMl, 250);

  // Quiet mode + idle gating
  const rules = createDefaultRulesPayload(MS_DAYTIME_IST);
  const quiet = buildQuietModeState(60, MS_DAYTIME_IST);
  assert.equal(isQuietModeActive(quiet, MS_DAYTIME_IST + 30 * 60_000), true);
  assert.equal(isQuietModeActive(quiet, MS_DAYTIME_IST + 61 * 60_000), false);

  assert.equal(
    shouldFirePeriodicNudge({ kind: 'eye_20_20_20', idleState: 'idle', quietMode: null, nudgeState: {}, rules, nowMs: MS_DAYTIME_IST }).fire,
    false
  );
  assert.equal(
    shouldFirePeriodicNudge({ kind: 'posture_60m', idleState: 'locked', quietMode: null, nudgeState: {}, rules, nowMs: MS_DAYTIME_IST }).fire,
    false
  );
  assert.equal(
    shouldFirePeriodicNudge({ kind: 'hydration_90m', idleState: 'active', quietMode: quiet, nudgeState: {}, rules, nowMs: MS_DAYTIME_IST }).fire,
    false
  );
  const eyeFire = shouldFirePeriodicNudge({
    kind: 'eye_20_20_20',
    idleState: 'active',
    quietMode: null,
    nudgeState: {},
    rules,
    nowMs: MS_DAYTIME_IST
  });
  assert.equal(eyeFire.fire, true);
  assert.equal(eyeFire.showDimmer, true);

  // Wind-down check triggers once per IST day during curfew
  const windDownFirst = shouldFirePeriodicNudge({
    kind: 'wind_down_check',
    idleState: 'active',
    quietMode: null,
    nudgeState: {},
    rules,
    nowMs: MS_CURFEW_IST
  });
  assert.equal(windDownFirst.fire, true);
  const windDownDup = shouldFirePeriodicNudge({
    kind: 'wind_down_check',
    idleState: 'active',
    quietMode: null,
    nudgeState: { lastWindDownAlertDateKey: getIstDateKey(MS_CURFEW_IST) },
    rules,
    nowMs: MS_CURFEW_IST
  });
  assert.equal(windDownDup.fire, false);

  // Redaction when locked + pauseDetailsWhenLocked = true
  const redacted = buildHabitEvent({
    pillar: 'eating_snacking',
    type: 'slip_logged',
    trigger: 'swiggy.com',
    note: 'Late burger craving',
    recoveryFixId: 'fix_water_walk_protein',
    pauseDetailsWhenLocked: true,
    vaultUnlocked: false,
    tsMs: MS_LATE_EAT_IST
  });
  assert.equal(redacted.trigger, 'guarded_event_redacted');
  assert.equal(redacted.recoveryFixId, undefined);
  assert.ok(!redacted.note.includes('burger'));

  const snap = buildStatusSnapshot({
    settings: { theme: 'light', glowUpStartIso: '2026-12-20', pauseDetailsWhenLocked: false },
    rules,
    counters: bumped,
    quietMode: quiet,
    tempExceptions: [],
    nudgeState: { idleState: 'active' },
    queueCount: 2,
    hasVault: true,
    vaultUnlocked: false,
    syncMeta: { configured: false },
    nowMs: MS_DAYTIME_IST
  });
  assert.equal(snap.glowUpDay, 10);
  assert.equal(snap.quietMode.active, true);
  assert.equal(snap.queueCount, 2);
});

// =========================================================================
// 2. localQueueCrypto.js tests (Tier 1 wrap + Tier 2 passphrase E2EE + Spark REST)
// =========================================================================

test('localQueueCrypto: device-local AES-256-GCM wrap/unwrap + tamper & AAD detection', async () => {
  const { key, jwk, created } = await generateOrImportWrapKey(null);
  assert.equal(created, true);
  assert.equal(jwk.kty, 'oct');

  const ev = buildHabitEvent({
    pillar: 'eating_snacking',
    type: 'pause_resisted',
    trigger: 'swiggy.com',
    note: 'Closed Swiggy and drank water.',
    tsMs: MS_DAYTIME_IST
  });
  const w1 = await wrapQueueEvent(key, ev);
  const w2 = await wrapQueueEvent(key, ev);
  assert.notEqual(w1.ivB64, w2.ivB64); // fresh random IV every write
  assert.ok(!w1.ciphertextB64.includes('swiggy'));

  // Re-import JWK simulating SW restart
  const { key: restoredKey, created: created2 } = await generateOrImportWrapKey(jwk);
  assert.equal(created2, false);
  const unwrapped = await unwrapQueueEvent(restoredKey, w1);
  assert.deepEqual(unwrapped, ev);

  // Wrong eventId AAD must fail authentication
  await assert.rejects(
    () => unwrapQueueEvent(restoredKey, { ...w1, id: 'evt_wrongid' }),
    /Decryption failed|Queue event ID mismatch/
  );

  // Flipped byte in ciphertext must fail authentication
  const flippedChar = w1.ciphertextB64[4] === 'A' ? 'B' : 'A';
  const tamperedCt = `${w1.ciphertextB64.slice(0, 4)}${flippedChar}${w1.ciphertextB64.slice(5)}`;
  await assert.rejects(() => unwrapQueueEvent(restoredKey, { ...w1, ciphertextB64: tamperedCt }));
});

test('localQueueCrypto: passphrase E2EE vault, queue re-encryption, export validation, cloudUid rebind & mocked Spark REST sync', async () => {
  const pass = 'vitalguard-test-pass-₹0';
  const rules = createDefaultRulesPayload(MS_DAYTIME_IST);
  // Use lower bound 100_000 iterations in unit test for speed while still valid per firestore.rules
  const { vault, key } = await createExtensionVault({
    passphrase: pass,
    rulesPayload: rules,
    iter: 100_000,
    nowMs: MS_DAYTIME_IST
  });
  assert.equal(validateProfileDoc(
    {
      schemaVersion: vault.profile.schemaVersion,
      kdf: vault.profile.kdf,
      iter: vault.profile.iter,
      saltB64: vault.profile.saltB64,
      verifierIvB64: vault.profile.verifierIvB64,
      verifierCiphertextB64: vault.profile.verifierCiphertextB64
    },
    { requireTimestamps: false }
  ).valid, true);

  // Wrong passphrase fails generically
  const badUnlock = await unlockExtensionVault('wrong-pass', vault);
  assert.equal(badUnlock.ok, false);
  assert.equal(badUnlock.error, 'Wrong passphrase');

  // Re-encrypt queued events into IST log_2026_12_29
  const ev = buildHabitEvent({
    pillar: 'hydration',
    type: 'habit_done',
    trigger: 'quick_water_250',
    note: 'Logged 250 ml',
    tsMs: MS_DAYTIME_IST
  });
  const drained = await reencryptEventsIntoVault({
    vault,
    key,
    events: [ev],
    nowMs: MS_DAYTIME_IST
  });
  assert.equal(drained.mergedEventCount, 1);
  assert.deepEqual(drained.touchedDocKeys, ['log_2026_12_29']);
  assert.equal(
    validateVaultDoc(drained.vault.docs.log_2026_12_29.envelope, {
      requireTimestamps: false,
      docId: 'log_2026_12_29'
    }).valid,
    true
  );

  const logs = await decryptVaultDailyLogs({ vault: drained.vault, key });
  assert.equal(logs.length, 1);
  assert.equal(validateDailyLogPayload(logs[0].payload).valid, true);
  assert.equal(logs[0].payload.events[0].eventId, ev.eventId);

  // Export backup validation
  const exported = exportVaultBackup(drained.vault, MS_DAYTIME_IST);
  assert.ok(exported.filename.endsWith('.vgb.json'));
  assert.ok(!exported.json.includes(pass));
  assert.equal(checkImportBackup(exported.json).valid, true);

  // Re-bind localUid -> real Firebase cloudUid
  const cloudUid = 'firebase_uid_42';
  const rebound = await reencryptVaultForCloudUid({
    vault: drained.vault,
    passphrase: pass,
    cloudUid,
    nowMs: MS_DAYTIME_IST
  });
  assert.equal(rebound.vault.cloudUid, cloudUid);
  const decCloudLog = await decryptVaultDoc({
    key: rebound.key,
    uid: cloudUid,
    docKey: 'log_2026_12_29',
    envelope: rebound.vault.docs.log_2026_12_29.envelope
  });
  assert.equal(decCloudLog.events[0].eventId, ev.eventId);

  // Mocked Spark REST :commit verification
  const recordedCommits = [];
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('accounts:signInWithPassword')) {
      return new Response(JSON.stringify({
        localId: cloudUid,
        email: 'user@example.com',
        idToken: 'fake-id-token',
        refreshToken: 'fake-refresh-token',
        expiresIn: '3600'
      }), { status: 200 });
    }
    if (init.method === 'GET' && u.includes('/meta/profile')) {
      return new Response('', { status: 404 });
    }
    if (init.method === 'GET' && u.includes('/vault?')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    if (u.includes(':commit')) {
      const parsed = JSON.parse(init.body);
      recordedCommits.push(...parsed.writes);
      return new Response(JSON.stringify({
        commitTime: '2026-12-29T08:30:00Z',
        writeResults: parsed.writes.map(() => ({ updateTime: '2026-12-29T08:30:00Z' }))
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const syncRes = await syncVaultWithSparkRest({
    syncConfig: { apiKey: 'AIzaTestKey', projectId: 'vg-spark-test' },
    credentials: { email: 'user@example.com', password: 'pw', mode: 'signin' },
    vault: drained.vault,
    passphrase: pass,
    deviceId: 'macext_unit01',
    nowMs: MS_DAYTIME_IST,
    fetchImpl: mockFetch
  });
  assert.equal(syncRes.ok, true);
  assert.ok(recordedCommits.some((w) => w.update?.name?.endsWith('/meta/profile')));
  assert.ok(recordedCommits.some((w) => w.update?.name?.endsWith('/vault/log_2026_12_29')));
  assert.ok(recordedCommits.some((w) => w.update?.name?.endsWith('/presence/macext_unit01')));

  // Verify every commit write uses REQUEST_TIME transform and exact clientDevice literal
  const profileWrite = recordedCommits.find((w) => w.update?.name?.endsWith('/meta/profile'));
  assert.equal(profileWrite.currentDocument.exists, false);
  assert.equal(profileWrite.update.fields.kdf.stringValue, 'PBKDF2-SHA256');
  assert.deepEqual(
    profileWrite.updateTransforms.map((t) => t.fieldPath).sort(),
    ['createdAt', 'updatedAt']
  );

  const logWrite = recordedCommits.find((w) => w.update?.name?.endsWith('/vault/log_2026_12_29'));
  assert.equal(logWrite.update.fields.clientDevice.stringValue, CLIENT_DEVICE_ID);
  assert.equal(logWrite.updateTransforms[0].setToServerValue, 'REQUEST_TIME');
  assert.equal(Object.keys(logWrite.update.fields).length, 8);

  const presenceWrite = recordedCommits.find((w) => w.update?.name?.endsWith('/presence/macext_unit01'));
  assert.equal(presenceWrite.updateTransforms[0].fieldPath, 'activeAt');
  assert.ok(!('kdf' in presenceWrite.update.fields));
  assert.ok(!('saltB64' in presenceWrite.update.fields));
});

// =========================================================================
// 3. Mocked chrome.* service-worker.js tests
// =========================================================================

function createMockChrome() {
  const localStore = {};
  const sessionStore = {};
  const alarms = new Map();
  const notifications = [];
  const clearedNotifications = [];
  const tabMessages = [];
  const removedTabs = [];
  const updatedTabs = [];
  let idleState = 'active';
  let badgeText = '';
  let badgeColor = '';
  let onMessageListener = null;
  let windowsTabs = [
    { id: 101, active: true, url: 'https://www.swiggy.com/restaurants/demo' },
    { id: 102, active: false, url: 'https://example.com/' }
  ];

  const chromeMock = {
    runtime: {
      id: 'vitalguard-test-ext-id',
      getURL: (p) => `chrome-extension://vitalguard-test-ext-id/${p}`,
      openOptionsPage: async () => {},
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn) => { onMessageListener = fn; } }
    },
    storage: {
      local: {
        get: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) if (k in localStore) out[k] = structuredClone(localStore[k]);
          return out;
        },
        set: async (items) => {
          for (const [k, v] of Object.entries(items)) localStore[k] = structuredClone(v);
        },
        clear: async () => {
          for (const k of Object.keys(localStore)) delete localStore[k];
        }
      },
      session: {
        get: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) if (k in sessionStore) out[k] = structuredClone(sessionStore[k]);
          return out;
        },
        set: async (items) => {
          for (const [k, v] of Object.entries(items)) sessionStore[k] = structuredClone(v);
        },
        clear: async () => {
          for (const k of Object.keys(sessionStore)) delete sessionStore[k];
        }
      }
    },
    alarms: {
      get: async (name) => alarms.get(name) ?? null,
      create: async (name, info) => { alarms.set(name, { name, ...info }); },
      clear: async (name) => alarms.delete(name),
      clearAll: async () => alarms.clear(),
      onAlarm: { addListener: () => {} }
    },
    notifications: {
      create: async (id, opts) => { notifications.push({ id, ...opts }); return id; },
      clear: async (id) => { clearedNotifications.push(id); return true; },
      onClicked: { addListener: () => {} },
      onButtonClicked: { addListener: () => {} }
    },
    tabs: {
      sendMessage: async (tabId, msg) => { tabMessages.push({ tabId, msg }); },
      get: async (tabId) => windowsTabs.find((t) => t.id === tabId) ?? null,
      remove: async (tabId) => { removedTabs.push(tabId); },
      update: async (tabId, info) => { updatedTabs.push({ tabId, info }); },
      onUpdated: { addListener: () => {} },
      onActivated: { addListener: () => {} }
    },
    windows: {
      getLastFocused: async () => ({ tabs: windowsTabs })
    },
    idle: {
      queryState: async () => idleState,
      onStateChanged: { addListener: () => {} }
    },
    action: {
      setBadgeText: async ({ text }) => { badgeText = text; },
      setBadgeBackgroundColor: async ({ color }) => { badgeColor = color; }
    },
    permissions: {
      contains: async () => false
    },
    scripting: {
      executeScript: async () => {}
    }
  };

  return {
    chromeMock,
    localStore,
    sessionStore,
    alarms,
    notifications,
    clearedNotifications,
    tabMessages,
    removedTabs,
    updatedTabs,
    setIdleState: (s) => { idleState = s; },
    setTabs: (t) => { windowsTabs = t; },
    getBadge: () => ({ badgeText, badgeColor }),
    getOnMessage: () => onMessageListener
  };
}

test('service-worker: alarms, idle pause, quiet mode, async return true, privileged guard, slip unlock, tab close, notifications', async () => {
  const mock = createMockChrome();
  globalThis.chrome = mock.chromeMock;

  const sw = await import('../src/background/service-worker.js');

  // 1. onInstalled creates all 5 periodic alarms and seeds defaults
  await sw.handleInstalled();
  assert.ok(mock.alarms.has(ALARM_NAMES.EYE_20_20_20));
  assert.ok(mock.alarms.has(ALARM_NAMES.POSTURE_60M));
  assert.ok(mock.alarms.has(ALARM_NAMES.HYDRATION_90M));
  assert.ok(mock.alarms.has(ALARM_NAMES.WIND_DOWN_CHECK));
  assert.ok(mock.alarms.has(ALARM_NAMES.PAUSE_EXPIRY_CLEANUP));
  assert.ok(mock.localStore[STORAGE_KEYS.SETTINGS]);
  assert.ok(mock.localStore[STORAGE_KEYS.RULES]);

  // 2. onMessage returns true synchronously for async response
  const onMsg = mock.getOnMessage();
  assert.equal(typeof onMsg, 'function');
  const asyncResp = await new Promise((resolve) => {
    const keptOpen = onMsg({ type: 'GET_STATUS' }, { id: mock.chromeMock.runtime.id }, resolve);
    assert.equal(keptOpen, true);
  });
  assert.equal(asyncResp.ok, true);
  assert.ok(asyncResp.status.anchors.eatWindowLabel.includes('9:00 AM'));

  // 3. Reject foreign sender.id
  const foreignRes = await sw.handleMessage({ type: 'GET_STATUS' }, { id: 'evil-ext-id' });
  assert.equal(foreignRes.ok, false);

  // 4. Reject content-script access to privileged queue/wipe messages
  const csQueueRes = await sw.handleMessage(
    { type: 'READ_UNWRAPPED_QUEUE' },
    { id: mock.chromeMock.runtime.id, tab: { id: 101 } }
  );
  assert.equal(csQueueRes.ok, false);
  const csWipeRes = await sw.handleMessage(
    { type: 'WIPE_EXTENSION_DATA' },
    { id: mock.chromeMock.runtime.id, tab: { id: 101 } }
  );
  assert.equal(csWipeRes.ok, false);

  // 5. Idle pauses eye/posture/water nudges
  mock.setIdleState('idle');
  const idleEye = await sw.handleAlarm({ name: ALARM_NAMES.EYE_20_20_20 });
  assert.equal(idleEye.fired, false);
  assert.equal(idleEye.reason, 'user_idle');
  assert.equal(mock.notifications.length, 0);

  // 6. Active fires eye notification (with real icon-128.png) + SHOW_DIMMER via getLastFocused
  mock.setIdleState('active');
  const activeEye = await sw.handleAlarm({ name: ALARM_NAMES.EYE_20_20_20 });
  assert.equal(activeEye.fired, true);
  assert.equal(mock.notifications.length, 1);
  assert.ok(mock.notifications[0].iconUrl.endsWith('/icons/icon-128.png'));
  assert.equal(mock.tabMessages.at(-1).msg.type, 'SHOW_DIMMER');

  // 7. Quiet Mode pauses periodic nudges & updates badge to 'Q'
  await sw.handleMessage({ type: 'SET_QUIET_MODE', minutes: 30 }, { id: mock.chromeMock.runtime.id });
  assert.equal(mock.getBadge().badgeText, 'Q');
  const quietHydration = await sw.handleAlarm({ name: ALARM_NAMES.HYDRATION_90M });
  assert.equal(quietHydration.fired, false);
  assert.equal(quietHydration.reason, 'quiet_mode_active');
  await sw.handleMessage({ type: 'SET_QUIET_MODE', minutes: 0 }, { id: mock.chromeMock.runtime.id });

  // 8. Notification button clicks (Water First + Snooze)
  await sw.handleNotificationButtonClicked('vg_water_123', 0);
  const statusAfterWater = await sw.handleMessage({ type: 'GET_STATUS' }, { id: mock.chromeMock.runtime.id });
  assert.equal(statusAfterWater.status.counters.waterMl, 250);
  assert.ok(mock.clearedNotifications.includes('vg_water_123'));

  // 9. Slip unlock blocks premature bypass & grants 10m exception + recovery fix after wait
  const earlyBypass = await sw.handleMessage(
    { type: 'GRANT_SLIP_UNLOCK', url: 'https://www.swiggy.com/', requiredSeconds: 60, waitedSeconds: 10 },
    { id: mock.chromeMock.runtime.id, tab: { id: 101, url: 'https://www.swiggy.com/' } }
  );
  assert.equal(earlyBypass.ok, false);

  const validBypass = await sw.handleMessage(
    { type: 'GRANT_SLIP_UNLOCK', url: 'https://www.swiggy.com/', requiredSeconds: 60, waitedSeconds: 60 },
    { id: mock.chromeMock.runtime.id, tab: { id: 101, url: 'https://www.swiggy.com/' } }
  );
  assert.equal(validBypass.ok, true);
  assert.ok(validBypass.recoveryFix?.steps?.length > 0);
  assert.equal(validBypass.exception.kind, 'slip_10m');

  // 10. CLOSE_THIS_TAB closes tab safely when multiple tabs exist, redirects when only tab
  const closeRes = await sw.handleMessage(
    { type: 'CLOSE_THIS_TAB', url: 'https://www.zomato.com/', pillar: 'eating_snacking', elapsedSeconds: 15 },
    { id: mock.chromeMock.runtime.id, tab: { id: 101, url: 'https://www.zomato.com/' } }
  );
  assert.equal(closeRes.closed, true);
  assert.ok(mock.removedTabs.includes(101));

  mock.setTabs([{ id: 202, active: true, url: 'https://www.instagram.com/reels/1/' }]);
  const redirectRes = await sw.handleMessage(
    { type: 'CLOSE_THIS_TAB', url: 'https://www.instagram.com/reels/1/', pillar: 'sleep_phone', elapsedSeconds: 5 },
    { id: mock.chromeMock.runtime.id, tab: { id: 202, url: 'https://www.instagram.com/reels/1/' } }
  );
  assert.equal(redirectRes.redirected, true);
  assert.equal(mock.updatedTabs.at(-1).info.url, 'about:blank');

  // 11. tabs.onUpdated triggers SHOW_PAUSE on SPA navigation to YT Shorts
  await sw.handleTabUpdated(
    303,
    { url: 'https://www.youtube.com/shorts/abc' },
    { id: 303, url: 'https://www.youtube.com/shorts/abc' }
  );
  assert.equal(mock.tabMessages.at(-1).msg.type, 'SHOW_PAUSE');

  // 12. Queued events are actually encrypted (no plaintext hostnames in storage!) & unwrap cleanly
  const rawQueue = mock.localStore[STORAGE_KEYS.ENC_EVENT_QUEUE];
  assert.ok(rawQueue.length >= 3);
  assert.ok(!JSON.stringify(rawQueue).includes('swiggy.com'));
  assert.ok(!JSON.stringify(rawQueue).includes('zomato.com'));
  const unwrappedQueue = await sw.handleMessage({ type: 'READ_UNWRAPPED_QUEUE' }, { id: mock.chromeMock.runtime.id });
  assert.equal(unwrappedQueue.ok, true);
  assert.equal(unwrappedQueue.events.length, rawQueue.length);

  // 13. idle.onStateChanged persists state
  await sw.handleIdleStateChanged('locked');
  assert.equal(mock.localStore[STORAGE_KEYS.NUDGE_STATE].idleState, 'locked');

  // 14. WIPE_EXTENSION_DATA resets storage cleanly
  const wipeRes = await sw.handleMessage({ type: 'WIPE_EXTENSION_DATA' }, { id: mock.chromeMock.runtime.id });
  assert.equal(wipeRes.ok, true);
  assert.equal(mock.localStore[STORAGE_KEYS.ENC_EVENT_QUEUE].length, 0);
});
