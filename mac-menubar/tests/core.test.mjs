import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  EYE_INTERVAL_MS,
  HYDRATION_INTERVAL_MS,
  SIT_STRICT_MS,
  SIT_WARN_MS,
  applyQuickAction,
  buildNotificationPayload,
  computeHabitSummary,
  createQuietModeState,
  evaluateDueReminders,
  formatTrayTitle,
  getQuietModeRemainingMin,
  isQuietModeActive,
  isScheduledQuietHour,
  markReminderShown,
  recordSnooze,
  startQuietMode
} from '../src/core/anchorEngine.mjs';
import {
  buildLsappinfoFrontArgs,
  buildLsappinfoInfoArgs,
  createAppWatchlist,
  parseLsappinfoBundleId,
  parseLsappinfoFront,
  sanitizeTriggerForLog
} from '../src/core/appWatchlist.mjs';
import {
  createIdleState,
  handleLockScreen,
  handleResume,
  handleSuspend,
  handleUnlockScreen,
  markLocked,
  markUnlocked,
  resetEyeTimer,
  tickIdleState,
  updateIdleConfig
} from '../src/core/idleStateMachine.mjs';
import {
  assertValidIpcCall,
  isAllowedChannel,
  isAllowedSenderUrl,
  validateIpcPayload
} from '../src/core/ipcSchemas.mjs';
import {
  POSTURE_DISCLAIMER,
  calibrateBaseline,
  computeMeanLuminance,
  evaluatePostureCheck,
  extractUpperSilhouette,
  isValidBaseline
} from '../src/core/postureMath.mjs';
import {
  VaultClient,
  createFileVaultStorage,
  createMemoryVaultStorage
} from '../src/core/vaultClient.mjs';
import {
  base64ToBytes,
  buildAad,
  bytesToHex,
  createDefaultDailyLogPayload,
  createDefaultRulesPayload,
  createDefaultStatePayload,
  decryptBytes,
  deriveKey,
  deriveKeyBytes,
  encryptVaultDoc,
  fromFirestoreFields,
  toFirestoreFields,
  validateDailyLogPayload,
  validatePresenceDoc,
  validateProfileDoc,
  validateStatePayload,
  validateVaultDoc
} from '../src/vendor/lib/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper: convert IST wall time (YYYY-MM-DD HH:MM) to UTC epoch ms (+05:30 offset)
function istMs(isoDate, hhmm) {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const [h, min] = hhmm.split(':').map((n) => Number.parseInt(n, 10));
  return Date.UTC(y, m - 1, d, h - 5, min - 30, 0);
}

// Helper: synthesize RGBA buffer with background color and optional foreground rectangle
function makeRgbaFrame(width, height, bgRgb, rect = null) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let rgb = bgRgb;
      if (rect && x >= rect.x1 && x < rect.x2 && y >= rect.y1 && y < rect.y2) {
        rgb = rect.rgb;
      }
      const idx = (y * width + x) * 4;
      buf[idx] = rgb[0];
      buf[idx + 1] = rgb[1];
      buf[idx + 2] = rgb[2];
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

test('anchorEngine: evaluates IST phases, wake mission, breakfast, post-9 PM lock, wind-down, oral night strict', () => {
  const rules = createDefaultRulesPayload(istMs('2026-12-29', '08:05'));
  const state = createDefaultStatePayload('2026-12-29', istMs('2026-12-29', '08:05'));

  // 08:05 IST -> wake mission + first pickup guard + AM oral
  const morning = evaluateDueReminders({
    nowMs: istMs('2026-12-29', '08:05'),
    state,
    rules,
    idleState: { timersPaused: false, eyeActiveMs: 0, sitActiveMs: 0, hydrationActiveMs: 0 }
  });
  assert.equal(morning.phase, 'wake_morning');
  assert.ok(morning.dueReminders.some((r) => r.templateId === 'sleep_wake_mission'));
  assert.ok(morning.dueReminders.some((r) => r.templateId === 'sleep_first_pickup_guard'));
  assert.ok(morning.dueReminders.some((r) => r.templateId === 'oral_am'));

  // 10:15 IST -> breakfast overdue
  const brunch = evaluateDueReminders({
    nowMs: istMs('2026-12-29', '10:15'),
    state: { ...state, sleep: { ...state.sleep, wakeCompletedAtMs: istMs('2026-12-29', '08:06') } },
    rules,
    idleState: { timersPaused: false, eyeActiveMs: EYE_INTERVAL_MS, sitActiveMs: SIT_WARN_MS, hydrationActiveMs: HYDRATION_INTERVAL_MS }
  });
  assert.ok(brunch.dueReminders.some((r) => r.templateId === 'eat_breakfast_missed'));
  assert.ok(brunch.dueReminders.some((r) => r.templateId === 'eye_20_20_20'));
  assert.ok(brunch.dueReminders.some((r) => r.templateId === 'posture_sit_60m'));
  assert.ok(brunch.dueReminders.some((r) => r.templateId === 'hydration_due'));

  // 14:00 IST -> afternoon SPF reapply + 120m strict sit streak
  const midday = evaluateDueReminders({
    nowMs: istMs('2026-12-29', '14:00'),
    state,
    rules,
    idleState: { timersPaused: false, eyeActiveMs: 0, sitActiveMs: SIT_STRICT_MS, hydrationActiveMs: 0 }
  });
  assert.equal(midday.phase, 'midday_spf');
  assert.ok(midday.dueReminders.some((r) => r.templateId === 'skin_spf_reapply'));
  assert.ok(midday.dueReminders.some((r) => r.templateId === 'posture_sit_120m_strict'));

  // 21:30 IST -> post-9 PM eating lock + PM skincare
  const late = evaluateDueReminders({
    nowMs: istMs('2026-12-29', '21:30'),
    state,
    rules,
    idleState: { timersPaused: false, eyeActiveMs: 0, sitActiveMs: 0, hydrationActiveMs: 0 }
  });
  assert.equal(late.isLateNightEatingLock, true);
  assert.ok(late.dueReminders.some((r) => r.templateId === 'eat_late_night_lock'));
  assert.ok(late.dueReminders.some((r) => r.templateId === 'skin_pm'));

  // 23:20 IST -> wind-down + strict night brushing
  const windDown = evaluateDueReminders({
    nowMs: istMs('2026-12-29', '23:20'),
    state,
    rules,
    idleState: { timersPaused: false, eyeActiveMs: 0, sitActiveMs: 0, hydrationActiveMs: 0 }
  });
  assert.equal(windDown.phase, 'wind_down');
  assert.equal(windDown.isCurfew, true);
  assert.ok(windDown.dueReminders.some((r) => r.templateId === 'sleep_wind_down_2315'));
  assert.ok(windDown.dueReminders.some((r) => r.templateId === 'oral_night_strict'));
});

test('anchorEngine: quiet mode, scheduled quiet hours, privacy title, notification redaction, quick actions', () => {
  const now = istMs('2026-12-29', '11:00');
  const rules = createDefaultRulesPayload(now);
  rules.quietHours = [{ days: [2], start: '10:30', end: '12:00' }]; // 2026-12-29 is Tuesday (2)
  assert.equal(isScheduledQuietHour(now, rules), true);

  const state = createDefaultStatePayload('2026-12-29', now);
  const quiet = startQuietMode(now, 30, 'Math lecture');
  assert.equal(isQuietModeActive(quiet, now + 5 * 60_000), true);
  assert.equal(getQuietModeRemainingMin(quiet, now + 5 * 60_000), 25);
  assert.equal(isQuietModeActive(quiet, now + 31 * 60_000), false);

  const evalQuiet = evaluateDueReminders({
    nowMs: now,
    state,
    rules,
    idleState: { timersPaused: false, eyeActiveMs: EYE_INTERVAL_MS, sitActiveMs: SIT_STRICT_MS, hydrationActiveMs: 0 },
    quietState: quiet
  });
  assert.equal(evalQuiet.quietActive, true);
  assert.equal(evalQuiet.dueReminders.length, 0);
  assert.ok(evalQuiet.suppressedCount > 0);

  // Privacy-safe tray title
  const summary = { completedCount: 7, totalPillars: 10 };
  assert.equal(formatTrayTitle(summary, 14, { privacyHideTitle: false }), '7/10 · 14m');
  assert.equal(formatTrayTitle(summary, 14, { privacyHideTitle: true }), '');
  assert.equal(formatTrayTitle(summary, 14, { locked: true }), '');

  // Notification lock-screen redaction
  const redacted = buildNotificationPayload(
    { templateId: 'oral_night_strict', pillar: 'oral_hygiene', title: 'Brush now', body: 'Private detail' },
    { privacyHideDetails: true, locked: true }
  );
  assert.equal(redacted.redacted, true);
  assert.equal(redacted.title, 'VitalGuard reminder ready');
  assert.ok(!redacted.body.includes('Private'));

  // Quick actions + breathing updates stress_focus pillar count cleanly
  const log = createDefaultDailyLogPayload('2026-12-29');
  const res1 = applyQuickAction(state, log, { action: 'water_250' }, now);
  assert.equal(res1.state.waterMl, 250);
  assert.equal(res1.resetTimer, 'hydration');
  const res2 = applyQuickAction(res1.state, res1.dailyLog, { action: 'breathing_done', trigger: 'physiological_sigh' }, now);
  assert.equal(validateStatePayload(res2.state).valid, true);
  assert.equal(validateDailyLogPayload(res2.dailyLog).valid, true);

  const sumBefore = computeHabitSummary(state, createDefaultRulesPayload(now), now, log);
  const sumAfter = computeHabitSummary(res2.state, createDefaultRulesPayload(now), now, res2.dailyLog);
  assert.equal(sumBefore.pillarStatuses.stress_focus, false);
  assert.equal(sumAfter.pillarStatuses.stress_focus, true);
  assert.equal(sumAfter.completedCount, sumBefore.completedCount + 1);

  // Cooldown & maxSnooze enforcement
  const book1 = markReminderShown({}, 'eye_20_20_20', now);
  const s1 = recordSnooze(book1, 'eye_20_20_20', now, 2);
  const s2 = recordSnooze(s1.book, 'eye_20_20_20', now, 2);
  const s3 = recordSnooze(s2.book, 'eye_20_20_20', now, 2);
  assert.equal(s1.allowed, true);
  assert.equal(s2.allowed, true);
  assert.equal(s3.allowed, false);
  assert.equal(recordSnooze({}, 'sleep_doomscroll_lock', now, 0).allowed, false);

  // Hair & pillowcase overdue cues
  const staleHairState = { ...state, hair: { lastWashDate: '2026-12-20', lastPillowcaseDate: '2026-12-01' } };
  const hairEval = evaluateDueReminders({
    nowMs: istMs('2026-12-29', '19:30'),
    state: staleHairState,
    rules: createDefaultRulesPayload(now),
    idleState: { timersPaused: false, eyeActiveMs: 0, sitActiveMs: 0, hydrationActiveMs: 0 }
  });
  assert.ok(hairEval.dueReminders.some((r) => r.templateId === 'hair_wash_due'));
  assert.ok(hairEval.dueReminders.some((r) => r.templateId === 'hair_pillowcase_due'));
  assert.equal(isQuietModeActive(createQuietModeState(), now), false);
});

test('appWatchlist: safe lsappinfo parsing, injection rejection, strict RAM-only raw bundle privacy', () => {
  assert.deepEqual([...buildLsappinfoFrontArgs()], ['front']);
  assert.equal(parseLsappinfoFront('ASN:0x0-0x1c01c:'), '0x0-0x1c01c');
  assert.equal(parseLsappinfoFront(''), null);
  assert.equal(parseLsappinfoFront('garbage; rm -rf /'), null);

  assert.deepEqual([...buildLsappinfoInfoArgs('0x0-0x1c01c')], ['info', '-only', 'bundleid', '0x0-0x1c01c']);
  assert.throws(() => buildLsappinfoInfoArgs('0x0-0x1c01c;whoami'));
  assert.throws(() => buildLsappinfoInfoArgs('--exec'));

  assert.equal(parseLsappinfoBundleId('"CFBundleIdentifier"="com.google.Chrome"'), 'com.google.Chrome');
  assert.equal(parseLsappinfoBundleId('LSBundleIdentifier="company.thebrowser.Browser"'), 'company.thebrowser.Browser');
  assert.equal(parseLsappinfoBundleId('"bundleID"="com.evil..traversal"'), null);

  const wd = createAppWatchlist();
  const triggers = wd.recordActiveApp({
    bundleId: 'com.google.Chrome',
    tsMs: 1000,
    isCurfew: true,
    sitContinuousMs: 125 * 60_000,
    quietMode: false,
    customAppRules: [
      {
        id: 'rule_block',
        pillar: 'stress_focus',
        severity: 'firm',
        triggerType: 'app_open',
        matchTargets: ['com.google.chrome'],
        enabled: true,
        deleted: false
      }
    ]
  });

  // Output triggers NEVER contain raw bundleId!
  const serialized = JSON.stringify({ triggers, watchlist: wd, agg: wd.getAggregatedTriggers() });
  assert.ok(!serialized.includes('com.google.chrome'));
  assert.ok(!serialized.includes('Chrome'));
  assert.ok(triggers.some((t) => t.triggerCode === 'sit_streak_120m'));
  assert.ok(triggers.some((t) => t.triggerCode === 'late_night_active'));
  assert.ok(triggers.some((t) => t.triggerCode === 'custom_app_rule'));
  assert.equal(wd.getSampleCount(), 1);
  wd.clear();
  assert.equal(wd.getSampleCount(), 0);
  assert.deepEqual(wd.getAggregatedTriggers(), {});

  assert.equal(sanitizeTriggerForLog({ triggerCode: 'com.google.Chrome' }), null);
});

test('idleStateMachine: pauses at 2m idle, resets stale breaks on wake, auto-locks at 15m default and on suspend/lock-screen', () => {
  const t0 = 1_000_000;
  let s = createIdleState({ autoLockMinutes: 15, pauseAfterIdleSec: 120, nowMs: t0 });
  assert.equal(s.locked, true);
  assert.equal(s.autoLockAfterIdleSec, 900);

  s = markUnlocked(s, t0);
  assert.equal(s.locked, false);
  assert.equal(s.timersPaused, false);

  // Active 60s ticks accumulate eye/sit/hydration time
  let r = tickIdleState(s, { nowMs: t0 + 60_000, systemIdleSec: 5 });
  s = r.state;
  assert.equal(s.eyeActiveMs, 60_000);
  assert.equal(s.sitActiveMs, 60_000);

  // Idle >= 120s pauses timers without advancing break accumulators
  r = tickIdleState(s, { nowMs: t0 + 180_000, systemIdleSec: 130 });
  s = r.state;
  assert.equal(s.timersPaused, true);
  assert.equal(s.eyeActiveMs, 60_000);

  // Returning from 2+ min idle resets eyeActiveMs so waking never fires stale 20-20-20 nag
  r = tickIdleState(s, { nowMs: t0 + 210_000, systemIdleSec: 1 });
  s = r.state;
  assert.equal(r.resumedFromIdle, true);
  assert.equal(s.timersPaused, false);
  assert.equal(s.eyeActiveMs, 0);

  // Idle >= 900s auto-locks vault key
  r = tickIdleState(s, { nowMs: t0 + 1_100_000, systemIdleSec: 905 });
  s = r.state;
  assert.equal(r.shouldDropKey, true);
  assert.equal(r.shouldNotifyPresenceInactive, true);
  assert.equal(r.reason, 'idle_timeout');
  assert.equal(s.locked, true);

  // Custom auto-lock timeout
  s = updateIdleConfig(markUnlocked(s, t0 + 1_200_000), { autoLockMinutes: 5 });
  assert.equal(s.autoLockAfterIdleSec, 300);

  // Suspend -> immediately drops key, resume stays locked with zeroed break timers
  const susp = handleSuspend(s, t0 + 1_260_000);
  assert.equal(susp.shouldDropKey, true);
  assert.equal(susp.state.locked, true);
  assert.equal(susp.state.suspended, true);
  const resumed = handleResume(susp.state, t0 + 5_000_000);
  assert.equal(resumed.locked, true);
  assert.equal(resumed.eyeActiveMs, 0);

  // Lock-screen -> immediately drops key; unlock-screen keeps vault locked
  const lck = handleLockScreen(markUnlocked(resumed, t0 + 5_100_000), t0 + 5_160_000);
  assert.equal(lck.shouldDropKey, true);
  assert.equal(lck.state.screenLocked, true);
  const ulck = handleUnlockScreen(lck.state, t0 + 5_400_000);
  assert.equal(ulck.locked, true);
  assert.equal(ulck.screenLocked, false);

  assert.equal(resetEyeTimer({ ...ulck, eyeActiveMs: 1000 }).eyeActiveMs, 0);
  assert.equal(markLocked(ulck, t0, 'manual').reason, 'manual');
});

test('postureMath: dark vs bright luma, exact 3-float calibration, too-close and slouching warnings, zero pixels leaked', () => {
  const w = 64;
  const h = 48;

  const darkFrame = makeRgbaFrame(w, h, [18, 18, 22]);
  const darkLuma = computeMeanLuminance(darkFrame, w, h);
  assert.equal(darkLuma.isDarkRoom, true);
  assert.equal(darkLuma.darknessLevel, 'dark');

  const brightWall = [215, 212, 205];
  const neutralFrame = makeRgbaFrame(w, h, brightWall, { x1: 22, x2: 42, y1: 10, y2: 34, rgb: [90, 68, 56] });
  const brightLuma = computeMeanLuminance(neutralFrame, w, h);
  assert.equal(brightLuma.isDarkRoom, false);
  assert.equal(brightLuma.darknessLevel, 'ok');

  const sil = extractUpperSilhouette(neutralFrame, w, h);
  assert.equal(sil.detected, true);
  const baseline = calibrateBaseline(sil, 1798538400000);
  assert.deepEqual(Object.keys(baseline).sort(), ['baselineCenterY', 'baselineWidthRatio', 'calibratedAt']);
  assert.equal(isValidBaseline(baseline), true);
  assert.equal(isValidBaseline({ ...baseline, image: 'nope' }), false);

  // Calibrated centered check -> ok
  const okCheck = evaluatePostureCheck(neutralFrame, w, h, baseline, 1798538405000);
  assert.equal(okCheck.status, 'ok');
  assert.deepEqual(okCheck.warnings, []);
  assert.equal(okCheck.disclaimer, POSTURE_DISCLAIMER);
  assert.equal('rgba' in okCheck, false);

  // Much wider silhouette -> too_close warning
  const closeFrame = makeRgbaFrame(w, h, brightWall, { x1: 10, x2: 54, y1: 10, y2: 34, rgb: [90, 68, 56] });
  const closeCheck = evaluatePostureCheck(closeFrame, w, h, baseline, 1798538410000);
  assert.equal(closeCheck.status, 'warning');
  assert.ok(closeCheck.warnings.includes('too_close'));

  // Lower silhouette centroid -> slouching warning
  const slouchFrame = makeRgbaFrame(w, h, brightWall, { x1: 22, x2: 42, y1: 18, y2: 42, rgb: [90, 68, 56] });
  const slouchCheck = evaluatePostureCheck(slouchFrame, w, h, baseline, 1798538415000);
  assert.equal(slouchCheck.status, 'warning');
  assert.ok(slouchCheck.warnings.includes('slouching'));

  // Dark room check -> dark_room warning
  const darkRes = evaluatePostureCheck(darkFrame, w, h, baseline, 1798538420000);
  assert.ok(darkRes.warnings.includes('dark_room'));
});

test('ipcSchemas: allowlists valid calls, rejects forged channels/origins/proto pollution/oversized/media keys', () => {
  const expectedUrl = 'file:///Applications/VitalGuard.app/Contents/Resources/app.asar/src/renderer/index.html';
  assert.equal(isAllowedSenderUrl(expectedUrl, expectedUrl), true);
  assert.equal(isAllowedSenderUrl(`${expectedUrl}#settings`, expectedUrl), true);
  assert.equal(isAllowedSenderUrl('https://evil.example/index.html', expectedUrl), false);
  assert.equal(isAllowedSenderUrl('file:///etc/passwd', expectedUrl), false);
  assert.equal(isAllowedSenderUrl('file:///Applications/VitalGuard.app/../other/index.html', expectedUrl), false);

  assert.equal(isAllowedChannel('vault:unlock'), true);
  assert.equal(isAllowedChannel('shell:exec'), false);

  assert.equal(validateIpcPayload('vault:quickAction', { action: 'water_250' }).valid, true);
  assert.equal(validateIpcPayload('vault:quickAction', { action: 'drop_table' }).valid, false);
  assert.equal(validateIpcPayload('posture:saveCalibration', { baselineWidthRatio: 0.32, baselineCenterY: 0.45, calibratedAt: 1000 }).valid, true);
  assert.equal(validateIpcPayload('posture:saveCalibration', { baselineWidthRatio: 0.32, baselineCenterY: 0.45, calibratedAt: 1000, extra: 1 }).valid, false);
  assert.equal(validateIpcPayload('posture:recordCheckResult', { status: 'ok', isDarkRoom: false, warnings: [], checkedAt: 1000, dataUrl: 'data:image/png;base64,AAA' }).valid, false);

  // Oversized payload
  assert.equal(validateIpcPayload('vault:quickAction', { action: 'hands_off_face', note: 'x'.repeat(20_000) }).valid, false);

  // Prototype pollution key
  const evil = JSON.parse('{"action":"water_250","__proto__":{"polluted":true}}');
  assert.equal(validateIpcPayload('vault:quickAction', evil).valid, false);

  assert.throws(() => assertValidIpcCall('vault:getStatus', null, 'https://attacker.test', expectedUrl));
  assert.doesNotThrow(() => assertValidIpcCall('vault:getStatus', undefined, expectedUrl, expectedUrl));
});

test('vaultClient: offline E2EE round-trip, golden vector interop, auto-lock RAM wipe, backup/wipe, and mocked Spark REST sync', async () => {
  // 1. Cross-check shared golden vector directly inside mac-menubar environment
  const vectorsJson = JSON.parse(
    await fs.readFile(path.resolve(__dirname, '../../shared/test-vectors.json'), 'utf8')
  );
  const vec = vectorsJson.vectors.find((v) => v.id === 'vec_fast_log_100k');
  const rawKeyBytes = await deriveKeyBytes(vec.passphrase, vec.saltB64, vec.iter);
  assert.equal(bytesToHex(rawKeyBytes), vec.derivedKeyHex);
  const cryptoKey = await deriveKey(vec.passphrase, vec.saltB64, vec.iter);
  const ptBytes = await decryptBytes(cryptoKey, vec.ciphertextB64, vec.ivB64, buildAad(vec.uid, vec.docKey));
  assert.equal(new TextDecoder().decode(ptBytes), vec.plaintext);

  // 2. Temp-dir file-injectable VaultClient round-trip
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vg-m4-'));
  try {
    const vaultFile = path.join(tmpDir, 'vault.json');
    const prefsFile = path.join(tmpDir, 'prefs.json');
    const client = new VaultClient({
      vaultStorage: createFileVaultStorage(vaultFile),
      prefsStorage: createFileVaultStorage(prefsFile),
      kdfIter: 100_000
    });
    await client.init();
    assert.equal(client.hasVault(), false);
    assert.equal(client.isUnlocked(), false);

    const created = await client.createVault('strong-passphrase-₹0', {
      skinType: 'combo_normal',
      nowMs: istMs('2026-12-29', '10:00')
    });
    assert.equal(created.rules.skinType, 'combo_normal');

    // Disk file contains NO plaintext passphrase!
    const rawDisk = await fs.readFile(vaultFile, 'utf8');
    assert.ok(!rawDisk.includes('strong-passphrase'));
    assert.ok(!rawDisk.includes('combo_normal'));

    // Add sanitized trigger code (never raw bundleId)
    await client.recordAggregatedTrigger({
      triggerCode: 'late_night_active',
      pillar: 'sleep_phone',
      severity: 'strict',
      templateId: 'sleep_doomscroll_lock',
      tsMs: istMs('2026-12-29', '23:30')
    }, istMs('2026-12-29', '23:30'));

    // Export backup before lock
    const backup = client.exportEncryptedBackup(istMs('2026-12-29', '23:30'));
    assert.ok(backup.filename.startsWith('vitalguard-backup-'));
    assert.ok(!backup.json.includes('strong-passphrase'));

    // Lock clears RAM key & snapshot access throws
    client.lock();
    assert.equal(client.isUnlocked(), false);
    assert.throws(() => client.getSnapshot());
    assert.equal(client.getPublicStatus().unlocked, false);

    // Wrong passphrase returns generic error
    const bad = await client.unlock('wrong-pass');
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'Wrong passphrase');

    // Re-open fresh instance from disk & unlock cleanly
    const client2 = new VaultClient({
      vaultStorage: createFileVaultStorage(vaultFile),
      prefsStorage: createFileVaultStorage(prefsFile),
      kdfIter: 100_000
    });
    await client2.init();
    const ok = await client2.unlock('strong-passphrase-₹0', istMs('2026-12-29', '23:35'));
    assert.equal(ok.ok, true);
    assert.equal(ok.snapshot.rules.skinType, 'combo_normal');
    assert.equal(ok.snapshot.todayLog.events.length, 1);
    assert.equal(ok.snapshot.todayLog.events[0].trigger, 'late_night_active');

    // Import backup into fresh client & wipeAll
    const client3 = new VaultClient({
      vaultStorage: createMemoryVaultStorage(),
      prefsStorage: createMemoryVaultStorage(),
      kdfIter: 100_000
    });
    await client3.importEncryptedBackup(backup.json);
    assert.equal(client3.hasVault(), true);
    assert.equal(client3.isUnlocked(), false);
    await client3.wipeAll();
    assert.equal(client3.hasVault(), false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 3. Mocked Spark REST sync: verifies localUid->cloudUid re-encryption, exact firestore.rules keys, conflict merge & presence
  const remoteDocs = new Map();
  const commitCalls = [];
  const cloudUid = 'uid_spark_12345';
  const projectId = 'vitalguard-test';
  const mockFetch = async (url, init = {}) => {
    if (String(url).includes('accounts:signInWithPassword')) {
      return new Response(
        JSON.stringify({ localId: cloudUid, email: 'user@example.com', idToken: 'tok_abc', refreshToken: 'ref_xyz', expiresIn: '3600' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (String(url).endsWith(':commit')) {
      const body = JSON.parse(init.body);
      commitCalls.push(body);
      for (const write of body.writes ?? []) {
        const docPath = write.update.name.split('/documents/')[1];
        const fields = fromFirestoreFields(write.update.fields);
        const transforms = (write.updateTransforms ?? []).map((t) => t.fieldPath);
        if (docPath.endsWith('/meta/profile')) {
          assert.ok(transforms.includes('createdAt') || write.updateMask);
          assert.ok(transforms.includes('updatedAt'));
          const full = { ...fields, createdAt: '2026-12-29T00:00:00Z', updatedAt: '2026-12-29T00:00:00Z' };
          assert.equal(validateProfileDoc(full).valid, true);
        } else if (docPath.includes('/vault/')) {
          assert.ok(transforms.includes('updatedAt'));
          const full = { ...fields, updatedAt: '2026-12-29T00:00:00Z' };
          assert.equal(validateVaultDoc(full).valid, true);
        } else if (docPath.includes('/presence/')) {
          assert.ok(transforms.includes('activeAt'));
          const full = { ...fields, activeAt: '2026-12-29T00:00:00Z' };
          assert.equal(validatePresenceDoc(full).valid, true);
        }
        remoteDocs.set(docPath, { fields: write.update.fields, name: write.update.name });
      }
      return new Response(JSON.stringify({ commitTime: '2026-12-29T05:00:00Z', writeResults: [] }), { status: 200 });
    }
    if (String(url).includes('/documents/users/')) {
      const docPath = String(url).split('/documents/')[1].split('?')[0];
      const existing = remoteDocs.get(docPath);
      if (!existing) return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
      return new Response(JSON.stringify({ name: existing.name, fields: existing.fields }), { status: 200 });
    }
    return new Response('{}', { status: 500 });
  };

  const syncClient = new VaultClient({
    vaultStorage: createMemoryVaultStorage(),
    prefsStorage: createMemoryVaultStorage(),
    fetchImpl: mockFetch,
    kdfIter: 100_000
  });
  await syncClient.init();
  assert.equal((await syncClient.syncNow()).state, 'offline_only');

  await syncClient.createVault('sync-pass-₹0', { nowMs: istMs('2026-12-29', '11:00') });
  await syncClient.configureSync({ enabled: true, apiKey: 'AIzaTestKey12345', projectId, email: 'user@example.com' });
  const signInStatus = await syncClient.signInCloud({ email: 'user@example.com', password: 'pw', nowMs: istMs('2026-12-29', '11:01') });
  assert.equal(signInStatus.state, 'ready');
  assert.equal(syncClient.getActiveUid(), cloudUid);

  // Seed remote state_current with higher waterMl (750) to verify real conflict merge!
  const backupJson = JSON.parse((await syncClient.exportEncryptedBackup()).json);
  const derived = await deriveKey('sync-pass-₹0', backupJson.profile.saltB64, backupJson.profile.iter);
  const remoteStatePayload = createDefaultStatePayload('2026-12-29', istMs('2026-12-29', '11:02'));
  remoteStatePayload.waterMl = 750;
  const remoteEnv = await encryptVaultDoc({
    key: derived,
    uid: cloudUid,
    docKey: 'state_current',
    payload: remoteStatePayload,
    saltB64: backupJson.profile.saltB64,
    iter: backupJson.profile.iter,
    clientDevice: 'android',
    revision: 5
  });
  remoteDocs.set(`users/${cloudUid}/vault/state_current`, {
    name: `projects/${projectId}/databases/(default)/documents/users/${cloudUid}/vault/state_current`,
    fields: toFirestoreFields(remoteEnv)
  });

  // Also bump local waterMl to 250 -> merge should take max (750) and revision 6!
  const snap = syncClient.getSnapshot();
  const localMod = applyQuickAction(snap.state, snap.todayLog, { action: 'water_250' }, istMs('2026-12-29', '11:03'));
  await syncClient.commitStateAndLog(localMod.state, localMod.dailyLog, istMs('2026-12-29', '11:03'));

  const syncRes = await syncClient.syncNow(istMs('2026-12-29', '11:05'));
  assert.equal(syncRes.state, 'conflict_merged');
  assert.equal(syncClient.getSnapshot().state.waterMl, 750);
  const uploadedState = fromFirestoreFields(remoteDocs.get(`users/${cloudUid}/vault/state_current`).fields);
  assert.equal(uploadedState.revision, 6);
  assert.equal(uploadedState.clientDevice, 'mac-menubar');

  // Presence active + inactive exact schema checks
  const pActive = await syncClient.sendPresence(true, { phase: 'daytime_focus', label: 'Focus' }, istMs('2026-12-29', '11:06'));
  assert.equal(pActive.sent, true);
  const pInactive = await syncClient.sendPresence(false, null, istMs('2026-12-29', '11:07'));
  assert.equal(pInactive.sent, true);
  assert.ok(commitCalls.length >= 6);
  // Sanity: base64ToBytes from vendor handles standard padded salt cleanly
  assert.equal(base64ToBytes(backupJson.profile.saltB64).length, 16);
});
