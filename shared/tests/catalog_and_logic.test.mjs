import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CATALOG } from '../lib/catalogData.mjs';
import {
  getIstDateKey,
  getIstIsoDate,
  getIstLogDocId,
  getIstMinutesOfDay,
  formatIstTime12h,
  isTimeInWindow,
  isValidCalendarDateKey,
  getAnchorPhase,
  getGlowUpDayAndPhase
} from '../lib/istTime.mjs';
import { classifyUrl } from '../lib/urlClassifier.mjs';
import {
  ACTION_IDS,
  getCoachTemplate,
  getNotificationActions,
  getRecoveryFix,
  getSwapsForTags
} from '../lib/coachCopy.mjs';
import {
  nextRevision,
  mergeStatePayloads,
  mergeRulesPayloads,
  mergeDailyLogPayloads
} from '../lib/conflictMerge.mjs';
import {
  isSyncConfigured,
  toFirestoreValue,
  fromFirestoreValue,
  buildProfileCreateWrite,
  buildProfileUpdateWrite,
  buildVaultDocWrite,
  buildPresenceWrite,
  buildDocName,
  commitVaultDoc,
  listCollection,
  FirestoreRestError
} from '../lib/firestoreRest.mjs';
import { createDefaultStatePayload, createDefaultRulesPayload } from '../lib/localVault.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REQUIRED_TEMPLATES = [
  'eat_breakfast_missed', 'eat_delivery_intercept', 'eat_late_night_lock', 'eat_mindless_snack',
  'eat_fast_scroll_meal', 'eat_low_protein', 'hydration_due', 'hydration_bonus_post_workout',
  'hydration_bonus_post_junk', 'fitness_workout_due', 'fitness_missed_day2', 'fitness_missed_day3_escalate',
  'fitness_steps_low', 'posture_sit_60m', 'posture_sit_120m_strict', 'posture_slouch_check',
  'eye_20_20_20', 'eye_blink_dry', 'eye_dark_room', 'eye_too_close', 'skin_am', 'skin_spf_reapply',
  'skin_post_workout_wash', 'skin_pm', 'skin_stop_touching', 'skin_lip_balm', 'hair_wash_due',
  'hair_pillowcase_due', 'hair_stop_touching', 'oral_am', 'oral_night_strict', 'oral_floss',
  'sleep_wake_mission', 'sleep_first_pickup_guard', 'sleep_wind_down_2315', 'sleep_doomscroll_lock',
  'stress_breathing_reset'
];

test('catalog.json matches catalogData.mjs and contains all required VitalGuard content', () => {
  const diskCatalog = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'catalog.json'), 'utf8')
  );
  assert.deepEqual(CATALOG, diskCatalog);

  assert.equal(CATALOG.pillars.length, 10);
  assert.equal(CATALOG.swaps.length, 10);
  assert.equal(CATALOG.workouts.length, 4);
  for (const w of CATALOG.workouts) {
    assert.ok(w.warmup.length >= 1, `${w.id} needs warmup`);
    assert.ok(w.main.exercises.length >= 1, `${w.id} needs main exercises`);
    assert.ok(w.cooldown.length >= 1, `${w.id} needs cooldown`);
  }

  assert.ok(CATALOG.skincare.profiles.oily_acne_prone);
  assert.ok(CATALOG.skincare.profiles.combo_normal);
  assert.match(CATALOG.skincare.disclaimer, /not medical/i);
  assert.equal(CATALOG.stressFocus.breathingProtocols.length, 3);
  assert.equal(CATALOG.stressFocus.grounding.steps.length, 5);
  assert.equal(CATALOG.anchors.phases90Day.length, 3);

  assert.deepEqual(
    CATALOG.notificationActions.map((a) => a.id),
    [...ACTION_IDS]
  );

  assert.ok(Object.keys(CATALOG.coachTemplates).length >= 37);
  for (const id of REQUIRED_TEMPLATES) {
    const resolved = getCoachTemplate(id, { app: 'Swiggy', glowUpDay: 5, waterMl: 500, steps: 2200 });
    assert.equal(resolved.id, id);
    assert.ok(!resolved.title.includes('{'), `unreplaced token in ${id}.title: ${resolved.title}`);
    assert.ok(!resolved.body.includes('{'), `unreplaced token in ${id}.body: ${resolved.body}`);
    assert.ok(resolved.recoveryFix && resolved.recoveryFix.steps.length >= 1);
    const acts = getNotificationActions(id);
    assert.ok(acts.length >= 2);
    for (const a of acts) {
      assert.ok(ACTION_IDS.includes(a.id));
    }
  }

  assert.ok(getRecoveryFix('eating_snacking'));
  assert.ok(getRecoveryFix('sleep_doomscroll_lock'));
  assert.ok(getSwapsForTags(['swiggy', 'burger']).length >= 1);
  assert.ok(getSwapsForTags([], { lateNightSafeOnly: true, limit: 5 }).every((s) => s.lateNightSafe));
});

test('IST date rollover and midnight wraparound window logic', () => {
  // 2026-12-28T18:29:00Z == 2026-12-28 23:59 IST
  const beforeMidnightIst = Date.parse('2026-12-28T18:29:00Z');
  assert.equal(getIstDateKey(beforeMidnightIst), '2026_12_28');
  assert.equal(getIstIsoDate(beforeMidnightIst), '2026-12-28');
  assert.equal(getIstLogDocId(beforeMidnightIst), 'log_2026_12_28');
  assert.equal(getIstMinutesOfDay(beforeMidnightIst), 23 * 60 + 59);
  assert.equal(formatIstTime12h(beforeMidnightIst), '11:59 PM IST');

  // 2026-12-28T18:30:00Z == 2026-12-29 00:00 IST (must NOT output 24:00!)
  const exactMidnightIst = Date.parse('2026-12-28T18:30:00Z');
  assert.equal(getIstDateKey(exactMidnightIst), '2026_12_29');
  assert.equal(getIstMinutesOfDay(exactMidnightIst), 0);
  assert.equal(formatIstTime12h(exactMidnightIst), '12:00 AM IST');

  // 2026-12-29T00:01:00Z == 2026-12-29 05:31 IST
  const earlyIst = Date.parse('2026-12-29T00:01:00Z');
  assert.equal(getIstDateKey(earlyIst), '2026_12_29');
  assert.equal(getIstMinutesOfDay(earlyIst), 5 * 60 + 31);

  // Midnight wrap window 23:15 - 07:30
  assert.equal(isTimeInWindow(23 * 60 + 14, '23:15', '07:30'), false);
  assert.equal(isTimeInWindow(23 * 60 + 15, '23:15', '07:30'), true);
  assert.equal(isTimeInWindow(0, '23:15', '07:30'), true);
  assert.equal(isTimeInWindow(7 * 60 + 29, '23:15', '07:30'), true);
  assert.equal(isTimeInWindow(7 * 60 + 30, '23:15', '07:30'), false);

  assert.equal(isValidCalendarDateKey('2024_02_29'), true);
  assert.equal(isValidCalendarDateKey('2026_02_29'), false);
  assert.equal(isValidCalendarDateKey('2026_02_31'), false);

  assert.equal(getAnchorPhase(23 * 60 + 30).phase, 'wind_down');
  assert.equal(getAnchorPhase(23 * 60 + 30).isCurfew, true);
  assert.equal(getAnchorPhase(14 * 60).isSpfReapplyWindow, true);
  assert.equal(getAnchorPhase(14 * 60).isEatingWindow, true);

  assert.equal(getGlowUpDayAndPhase('2026-12-01', '2026-12-30').phaseId, 'phase_rhythm');
  assert.equal(getGlowUpDayAndPhase('2026-12-01', '2026-12-31').glowUpDay, 31);
  assert.equal(getGlowUpDayAndPhase('2026-12-01', '2026-12-31').phaseId, 'phase_consistency');
  assert.equal(getGlowUpDayAndPhase('2026-10-01', '2026-12-29').phaseId, 'phase_glow_up');
});

test('URL classifier covers Swiggy/Zomato, IG Reels vs Direct, YT Shorts vs watch, curfew, quick-commerce, and custom rules', () => {
  // 13:00 IST (2026-12-29T07:30:00Z) — daytime inside eating window
  const dayMs = Date.parse('2026-12-29T07:30:00Z');
  // 23:30 IST (2026-12-29T18:00:00Z) — late-night & sleep curfew
  const nightMs = Date.parse('2026-12-29T18:00:00Z');

  const swiggyDay = classifyUrl('https://www.swiggy.com/checkout', dayMs);
  assert.equal(swiggyDay.matched, true);
  assert.equal(swiggyDay.category, 'food_delivery_checkout');
  assert.equal(swiggyDay.severity, 'strict');
  assert.equal(swiggyDay.pauseSeconds, 60);

  const zomatoNight = classifyUrl('https://www.zomato.com/order', nightMs);
  assert.equal(zomatoNight.matched, true);
  assert.equal(zomatoNight.category, 'food_delivery_late_night');
  assert.equal(zomatoNight.templateId, 'eat_late_night_lock');
  assert.equal(zomatoNight.lateNightLock, true);

  const igReelsDay = classifyUrl('https://www.instagram.com/reels/abc123/', dayMs);
  assert.equal(igReelsDay.matched, true);
  assert.equal(igReelsDay.category, 'short_form_reels');
  assert.equal(igReelsDay.pauseSeconds, 60);

  const igDirectDay = classifyUrl('https://www.instagram.com/direct/inbox/', dayMs);
  assert.equal(igDirectDay.matched, false);
  assert.equal(igDirectDay.allowlisted, true);

  const igDirectNight = classifyUrl('https://www.instagram.com/direct/inbox/', nightMs);
  assert.equal(igDirectNight.matched, true);
  assert.equal(igDirectNight.curfewActive, true);

  const ytShorts = classifyUrl('https://www.youtube.com/shorts/xyz', dayMs);
  assert.equal(ytShorts.matched, true);
  assert.equal(ytShorts.category, 'short_form_shorts');

  const ytWatchDay = classifyUrl('https://www.youtube.com/watch?v=lecture123', dayMs);
  assert.equal(ytWatchDay.matched, false);

  const ytWatchNight = classifyUrl('https://www.youtube.com/watch?v=random', nightMs);
  assert.equal(ytWatchNight.matched, true);
  assert.equal(ytWatchNight.category, 'curfew_youtube');

  // Educational allowlist bypasses curfew
  const ytEdu = classifyUrl('https://www.youtube.com/watch?v=lecture123', nightMs, {
    educationalAllowlist: ['youtube.com/watch?v=lecture123']
  });
  assert.equal(ytEdu.matched, false);
  assert.equal(ytEdu.allowlisted, true);

  // Quick-commerce off by default, active when enabled
  assert.equal(classifyUrl('https://blinkit.com/', dayMs).matched, false);
  assert.equal(classifyUrl('https://blinkit.com/', dayMs, { enableQuickCommerce: true }).matched, true);

  // Custom rule priority
  const rules = createDefaultRulesPayload(dayMs);
  rules.customRules.push({
    id: 'rule_reddit_block',
    title: 'Pause Reddit during study',
    pillar: 'stress_focus',
    triggerType: 'domain_visit',
    schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '22:00' },
    matchTargets: ['reddit.com'],
    intervalMin: null,
    pauseSeconds: 45,
    cooldownMin: 15,
    severity: 'firm',
    promptMessage: 'Back to class notes first.',
    recoveryFix: 'Do 1 physiological sigh.',
    enabled: true,
    updatedAtMs: dayMs,
    deleted: false
  });
  const customHit = classifyUrl('https://old.reddit.com/r/memes', dayMs, rules);
  assert.equal(customHit.matched, true);
  assert.equal(customHit.matchedRuleId, 'rule_reddit_block');
  assert.equal(customHit.pauseSeconds, 45);

  // Invalid / chrome URL ignored
  assert.equal(classifyUrl('chrome://extensions', dayMs).matched, false);
});

test('conflict merge idempotency, deduplication, soft-deletes, and +1000 revision clamp', () => {
  assert.equal(nextRevision(0, 0), 1);
  assert.equal(nextRevision(5, 3), 6);
  assert.equal(nextRevision(5000, 10), 1010); // clamped strictly to remote + 1000!
  assert.equal(nextRevision(2, 10), 11);

  const sA = createDefaultStatePayload('2026-12-29', 1000);
  sA.waterMl = 750;
  sA.skincare.amDone = true;
  sA.steps = 3000;

  const sB = createDefaultStatePayload('2026-12-29', 2000);
  sB.waterMl = 500;
  sB.skincare.pmDone = true;
  sB.steps = 5200;
  sB.meals.lateNightLocked = true;

  const mergedAB = mergeStatePayloads(sA, sB);
  const mergedBA = mergeStatePayloads(sB, sA);
  assert.deepEqual(mergedAB, mergedBA); // commutative!
  assert.equal(mergedAB.waterMl, 750);
  assert.equal(mergedAB.steps, 5200);
  assert.equal(mergedAB.skincare.amDone, true);
  assert.equal(mergedAB.skincare.pmDone, true);
  assert.equal(mergedAB.meals.lateNightLocked, true);
  // Idempotent
  assert.deepEqual(mergeStatePayloads(mergedAB, mergedAB), mergedAB);

  const r1 = createDefaultRulesPayload(100);
  r1.customRules = [{ id: 'r1', title: 'A', pillar: 'hydration', triggerType: 'manual', schedule: null, matchTargets: [], intervalMin: null, pauseSeconds: 0, cooldownMin: 0, severity: 'gentle', promptMessage: '', recoveryFix: '', enabled: true, updatedAtMs: 100, deleted: false }];
  const r2 = createDefaultRulesPayload(200);
  r2.customRules = [{ ...r1.customRules[0], updatedAtMs: 200, deleted: true }];
  const rm = mergeRulesPayloads(r1, r2);
  assert.equal(rm.customRules.length, 1);
  assert.equal(rm.customRules[0].deleted, true);

  const logA = {
    schemaVersion: 1,
    date: '2026-12-29',
    timezone: 'Asia/Kolkata',
    events: [
      { eventId: 'ev_2', tsMs: 200, pillar: 'hydration', type: 'habit_done', trigger: 'manual', sourceDevice: 'web', severity: 'gentle' },
      { eventId: 'ev_1', tsMs: 100, pillar: 'eating_snacking', type: 'pause_resisted', trigger: 'swiggy_open', sourceDevice: 'mac-extension', severity: 'firm' }
    ]
  };
  const logB = {
    schemaVersion: 1,
    date: '2026-12-29',
    timezone: 'Asia/Kolkata',
    events: [
      { eventId: 'ev_1', tsMs: 100, pillar: 'eating_snacking', type: 'pause_resisted', trigger: 'swiggy_open', sourceDevice: 'mac-extension', severity: 'firm', note: 'Had roasted chana instead' },
      { eventId: 'ev_3', tsMs: 300, pillar: 'eye_care_screen', type: 'habit_done', trigger: 'screen_20m', sourceDevice: 'android', severity: 'gentle' }
    ]
  };
  const mergedLog = mergeDailyLogPayloads(logA, logB);
  assert.deepEqual(mergedLog.events.map((e) => e.eventId), ['ev_1', 'ev_2', 'ev_3']);
  assert.equal(mergedLog.events[0].note, 'Had roasted chana instead');
});

test('Firestore REST :commit builder shape, value serialization, pagination, and offline handling', async () => {
  assert.equal(isSyncConfigured(null), false);
  assert.equal(isSyncConfigured({ apiKey: 'AIzaTest', projectId: 'vitalguard-demo' }), true);
  assert.throws(() => buildDocName('vitalguard-demo', 'users/u1'), { code: 'forbidden_path' });
  assert.throws(() => buildDocName('vitalguard-demo', 'users/u1/vault/../meta/profile'), { code: 'forbidden_path' });

  // Value round-trip (integers encode as decimal strings!)
  assert.deepEqual(toFirestoreValue(210000), { integerValue: '210000' });
  assert.equal(fromFirestoreValue({ integerValue: '210000' }), 210000);
  assert.deepEqual(toFirestoreValue(3.5), { doubleValue: 3.5 });
  assert.deepEqual(toFirestoreValue(true), { booleanValue: true });
  assert.deepEqual(toFirestoreValue(null), { nullValue: null });
  assert.deepEqual(fromFirestoreValue(toFirestoreValue({ a: [1, 'x', false] })), { a: [1, 'x', false] });

  const profileEnv = {
    schemaVersion: 1,
    kdf: 'PBKDF2-SHA256',
    iter: 210_000,
    saltB64: 'AAECAwQFBgcICQoLDA0ODw==',
    verifierIvB64: 'EBESExQVFhcYGRob',
    verifierCiphertextB64: 'eC9o3SnzIAWLu7Hps8zpuQmJHy6tda9AUTO3ZxeDAB2EqXbV'
  };
  const createW = buildProfileCreateWrite('vg-proj', 'u1', profileEnv);
  assert.deepEqual(createW.currentDocument, { exists: false });
  assert.equal(createW.updateTransforms.length, 2);
  assert.equal(createW.update.fields.createdAt, undefined);
  assert.equal(createW.update.fields.updatedAt, undefined);
  assert.deepEqual(createW.update.fields.iter, { integerValue: '210000' });

  const updateW = buildProfileUpdateWrite('vg-proj', 'u1', profileEnv);
  assert.deepEqual(updateW.currentDocument, { exists: true });
  assert.equal(updateW.updateMask.fieldPaths.includes('createdAt'), false);
  assert.deepEqual(updateW.updateTransforms, [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]);

  const vaultEnv = {
    schemaVersion: 1,
    kdf: 'PBKDF2-SHA256',
    iter: 210_000,
    saltB64: 'AAECAwQFBgcICQoLDA0ODw==',
    ivB64: 'EBESExQVFhcYGRob',
    ciphertextB64: '2R/BAAq4mUA+0ZqzyV0l6cVVHDHiX67g6YQR38+pzd8QBmvt0nx8Qfs/AdOuUb+jAORH0XsCGwwlosttbTNa0XHp6XOBWbLWF5u8MoaGYKsfij3pGeYOtdycpjRzF++C2JU=',
    clientDevice: 'web',
    revision: 2
  };
  const vaultW = buildVaultDocWrite('vg-proj', 'u1', 'state_current', vaultEnv, { previousRevision: 1 });
  assert.equal(
    vaultW.update.name,
    'projects/vg-proj/databases/(default)/documents/users/u1/vault/state_current'
  );
  assert.deepEqual(vaultW.updateTransforms, [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]);

  const presW = buildPresenceWrite('vg-proj', 'u1', 'mac_01', {
    schemaVersion: 1,
    clientDevice: 'mac-menubar',
    isActive: true
  });
  assert.deepEqual(presW.updateTransforms, [{ fieldPath: 'activeAt', setToServerValue: 'REQUEST_TIME' }]);

  // Mocked fetch verification for commitVaultDoc
  let capturedUrl = '';
  let capturedBody = null;
  let capturedAuth = '';
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedAuth = init.headers.Authorization;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ commitTime: '2026-12-29T10:00:00Z', writeResults: [{}] })
    };
  };
  const res = await commitVaultDoc({
    projectId: 'vg-proj',
    idToken: 'tok123',
    uid: 'u1',
    docId: 'state_current',
    vaultEnvelope: vaultEnv,
    previousRevision: 1,
    fetchImpl: mockFetch
  });
  assert.equal(capturedUrl, 'https://firestore.googleapis.com/v1/projects/vg-proj/databases/(default)/documents:commit');
  assert.equal(capturedAuth, 'Bearer tok123');
  assert.equal(capturedBody.writes.length, 1);
  assert.equal(res.commitTimes[0], '2026-12-29T10:00:00Z');

  // Mocked offline error handling
  await assert.rejects(
    commitVaultDoc({
      projectId: 'vg-proj',
      idToken: 'tok123',
      uid: 'u1',
      docId: 'state_current',
      vaultEnvelope: vaultEnv,
      fetchImpl: async () => { throw new TypeError('getaddrinfo EAI_AGAIN'); }
    }),
    (err) => err instanceof FirestoreRestError && err.code === 'network_offline' && err.retryable === true
  );

  // Forbidden listCollection on /meta
  await assert.rejects(
    listCollection({
      projectId: 'vg-proj',
      idToken: 'tok123',
      collectionPath: 'users/u1/meta',
      fetchImpl: mockFetch
    }),
    { code: 'forbidden_path' }
  );
});
