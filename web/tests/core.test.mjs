import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CATALOG,
  decryptVaultDoc,
  encryptVaultDoc,
  fromFirestoreFields,
  getIstIsoDate,
  mergeRulesPayloads,
  validateDailyLogPayload,
  validatePresenceDoc,
  validateProfileDoc,
  validateRulesPayload,
  validateStatePayload,
  validateVaultDoc
} from '../../shared/lib/index.mjs';
import {
  appendDailyEvent,
  buildWeeklyGrid,
  completeRecoveryFix,
  completeWakeMission,
  completeWorkout,
  computeCountsFromLog,
  computeWaterTarget,
  createInitialDailyLog,
  createInitialRules,
  createInitialState,
  ensureCurrentDayState,
  getGlowUpInfo,
  getHairCadenceStatus,
  getMissedWorkoutEscalation,
  getPillarSummaries,
  incrementLipBalm,
  logFaceTouchSlip,
  logSlipWithRecovery,
  logWater,
  markHairWashDone,
  markPillowcaseChanged,
  recordBreathingReset,
  recordDarkRoomWarning,
  recordEyeBreak,
  recordFirstPickupBlocked,
  recordSleepAnchorHit,
  recordStandBreak,
  startWindDown,
  toggleMeal,
  toggleOralStep,
  toggleSkincareStep,
  updateSteps
} from '../src/core/habitEngine.ts';
import {
  evaluateActiveNudges,
  shouldAutoResumeQuiet,
  snoozeNudge
} from '../src/core/scheduler.ts';
import {
  attemptOverride,
  chooseSafeExit,
  chooseWaterFirst,
  confirmSlip,
  createPauseState,
  dismissCancelPrompt,
  getRemainingSeconds,
  markPauseRecovered,
  requestCancelDuringPause,
  setPauseVisibility,
  tickPause
} from '../src/core/pauseMachine.ts';
import {
  addCustomRule,
  listActiveRules,
  listDeletedTombstones,
  matchCustomRules,
  softDeleteCustomRule,
  toggleCustomRule,
  updateCustomRule
} from '../src/core/customRules.ts';
import { VaultStore, createInMemoryVaultStorage } from '../src/core/vaultStore.ts';

// 2026-12-29T05:00:00Z = 10:30 AM IST on 2026-12-29
const MS_2026_12_29_1030_IST = Date.parse('2026-12-29T05:00:00Z');
// 2026-12-28T20:00:00Z = 01:30 AM IST on 2026-12-29 (IST rollover edge!)
const MS_2026_12_29_0130_IST = Date.parse('2026-12-28T20:00:00Z');
// 2026-12-29T08:30:00Z = 14:00 IST (SPF reapply window)
const MS_2026_12_29_1400_IST = Date.parse('2026-12-29T08:30:00Z');
// 2026-12-29T16:00:00Z = 21:30 IST (late-night eating lock)
const MS_2026_12_29_2130_IST = Date.parse('2026-12-29T16:00:00Z');
// 2026-12-29T18:00:00Z = 23:30 IST (wind-down + strict night brush + dim mode suggestion)
const MS_2026_12_29_2330_IST = Date.parse('2026-12-29T18:00:00Z');

test('habitEngine: all 10 pillars, schema compliance, water bonuses & cadences', () => {
  const rules = createInitialRules(MS_2026_12_29_1030_IST);
  let state = createInitialState(MS_2026_12_29_1030_IST);
  let log = createInitialDailyLog(state.dateKey, 'Asia/Kolkata', MS_2026_12_29_1030_IST);

  assert.equal(validateRulesPayload(rules).valid, true);
  assert.equal(validateStatePayload(state).valid, true);
  assert.equal(validateDailyLogPayload(log).valid, true);

  // Water +250 / +500
  let res = logWater(state, 250, MS_2026_12_29_1030_IST);
  state = res.state;
  log = appendDailyEvent(log, res.event);
  res = logWater(state, 500, MS_2026_12_29_1030_IST + 60_000);
  state = res.state;
  log = appendDailyEvent(log, res.event);
  assert.equal(state.waterMl, 750);

  // Complete workout -> +500 ml bonus target + resets missedStreak
  state.workout.missedStreak = 2;
  res = completeWorkout(state, 'workout_full_body_a', MS_2026_12_29_1030_IST + 120_000);
  state = res.state;
  log = appendDailyEvent(log, res.event);
  assert.equal(state.workout.completedToday, true);
  assert.equal(state.workout.missedStreak, 0);
  assert.equal(computeWaterTarget(state, rules, log).workoutBonusMl, 500);

  // Junk slip -> +500 ml bonus water target + recovery fix
  const slipRes = logSlipWithRecovery(
    state,
    log,
    'eating_snacking',
    'swiggy_junk_slip',
    'Ordered burger',
    MS_2026_12_29_1030_IST + 180_000
  );
  state = slipRes.state;
  log = slipRes.log;
  assert.ok(slipRes.recoveryFix);
  assert.equal(computeWaterTarget(state, rules, log).junkBonusMl, 500);
  assert.equal(computeWaterTarget(state, rules, log).totalMl, 3500);

  const recRes = completeRecoveryFix(
    state,
    log,
    slipRes.recoveryFix.id,
    'eating_snacking',
    MS_2026_12_29_1030_IST + 240_000
  );
  state = recRes.state;
  log = recRes.log;

  // Steps, meals, skincare, lip balm, face touch, hair, oral, sleep, eye, posture, breathing
  res = updateSteps(state, 4200, 'add', MS_2026_12_29_1030_IST);
  state = res.state;
  log = appendDailyEvent(log, res.event);
  assert.equal(state.steps, 4200);

  state = toggleMeal(state, 'breakfast', true, MS_2026_12_29_1030_IST).state;
  state = toggleMeal(state, 'lateNightLocked', true, MS_2026_12_29_1030_IST).state;
  assert.equal(state.meals.breakfast, true);
  assert.equal(state.meals.lateNightLocked, true);

  state = toggleSkincareStep(state, 'amDone', true, MS_2026_12_29_1030_IST).state;
  state = toggleSkincareStep(state, 'spfReapplied', true, MS_2026_12_29_1030_IST).state;
  state = toggleSkincareStep(state, 'postWorkoutWash', true, MS_2026_12_29_1030_IST).state;
  state = toggleSkincareStep(state, 'pmDone', true, MS_2026_12_29_1030_IST).state;
  state = incrementLipBalm(state, MS_2026_12_29_1030_IST).state;
  assert.equal(state.skincare.lipBalmCount, 1);

  const touchRes = logFaceTouchSlip(state, 'chin_lean', MS_2026_12_29_1030_IST);
  state = touchRes.state;
  log = appendDailyEvent(log, touchRes.event);
  assert.equal(touchRes.recoveryFix?.id, 'fix_hands_off_rinse');

  state = markHairWashDone(state, MS_2026_12_29_1030_IST).state;
  state = markPillowcaseChanged(state, MS_2026_12_29_1030_IST).state;
  const hairNow = getHairCadenceStatus(state, rules, '2026-12-29');
  assert.equal(hairNow.washDue, false);
  assert.equal(hairNow.pillowcaseDue, false);
  const hair3dLater = getHairCadenceStatus(state, rules, '2027-01-01');
  assert.equal(hair3dLater.washDue, true);
  assert.equal(hair3dLater.pillowcaseDue, false);
  const hair7dLater = getHairCadenceStatus(state, rules, '2027-01-05');
  assert.equal(hair7dLater.pillowcaseDue, true);

  state = toggleOralStep(state, 'amBrush', true, MS_2026_12_29_1030_IST).state;
  state = toggleOralStep(state, 'tongueClean', true, MS_2026_12_29_1030_IST).state;
  state = toggleOralStep(state, 'pmBrush', true, MS_2026_12_29_1030_IST).state;
  state = toggleOralStep(state, 'floss', true, MS_2026_12_29_1030_IST).state;

  state = completeWakeMission(state, MS_2026_12_29_1030_IST).state;
  state = recordFirstPickupBlocked(state, MS_2026_12_29_1030_IST).state;
  state = startWindDown(state, MS_2026_12_29_1030_IST).state;
  state = recordSleepAnchorHit(state, true, MS_2026_12_29_1030_IST).state;

  state = recordEyeBreak(state, MS_2026_12_29_1030_IST).state;
  const darkRes = recordDarkRoomWarning(state, MS_2026_12_29_1030_IST);
  state = darkRes.state;
  log = appendDailyEvent(log, darkRes.event);
  state = recordStandBreak(state, MS_2026_12_29_1030_IST).state;

  const breathRes = recordBreathingReset(state, 'box_4444', MS_2026_12_29_1030_IST);
  state = breathRes.state;
  log = appendDailyEvent(log, breathRes.event);

  assert.equal(validateStatePayload(state).valid, true);
  assert.equal(validateDailyLogPayload(log).valid, true);

  const counts = computeCountsFromLog(log);
  assert.equal(counts.faceTouches, 1);
  assert.equal(counts.junkSlips, 1);
  assert.equal(counts.recoveriesDone, 1);
  assert.equal(counts.breathingSessions, 1);

  const summaries = getPillarSummaries(state, rules, log, state.dateKey);
  assert.equal(summaries.length, 10);
  const grid = buildWeeklyGrid({ [state.dateKey]: log }, state, rules, state.dateKey);
  assert.equal(grid.length, 7);
  assert.equal(grid[6].isToday, true);
  assert.ok(grid[6].completedPillars >= 6);
});

test('habitEngine: IST rollover, calm streak grace & missed-workout escalation ladder', () => {
  const rules = createInitialRules(MS_2026_12_29_1030_IST);
  // 2026-12-28T20:00:00Z is ALREADY 2026-12-29 in IST
  assert.equal(getIstIsoDate(MS_2026_12_29_0130_IST, 'Asia/Kolkata'), '2026-12-29');

  const yesterday = createInitialState(Date.parse('2026-12-28T06:00:00Z'));
  yesterday.dateKey = '2026-12-28';
  yesterday.waterMl = 2500;
  yesterday.meals.breakfast = true;
  yesterday.oral.amBrush = true;
  yesterday.workout.completedToday = false;
  yesterday.workout.missedStreak = 1;
  yesterday.hair.lastWashDate = '2026-12-27';
  yesterday.streakDays = 5;

  const rolled = ensureCurrentDayState(yesterday, rules, MS_2026_12_29_0130_IST);
  assert.equal(rolled.rolledOver, true);
  assert.equal(rolled.state.dateKey, '2026-12-29');
  assert.equal(rolled.state.streakDays, 6);
  assert.equal(rolled.state.glowUpDay, 2);
  assert.equal(rolled.state.hair.lastWashDate, '2026-12-27');
  assert.equal(rolled.state.workout.missedStreak, 2);

  // Day 2 escalation
  assert.equal(getMissedWorkoutEscalation(rolled.state).level, 'day2_mini');
  assert.equal(getMissedWorkoutEscalation(rolled.state).recommendedWorkoutId, 'workout_mini_7min');

  // Day 3+ escalation
  rolled.state.workout.missedStreak = 3;
  assert.equal(getMissedWorkoutEscalation(rolled.state).level, 'day3_strict');
  assert.equal(getMissedWorkoutEscalation(rolled.state).pauseSeconds, 60);

  // Glow-up phase bounds
  assert.equal(getGlowUpInfo({ ...rolled.state, glowUpDay: 15 }).phaseId, 'phase_rhythm');
  assert.equal(getGlowUpInfo({ ...rolled.state, glowUpDay: 45 }).phaseId, 'phase_consistency');
  assert.equal(getGlowUpInfo({ ...rolled.state, glowUpDay: 75 }).phaseId, 'phase_glow_up');
  assert.equal(CATALOG.workouts.length, 4);
});

test('scheduler: IST anchor windows, dim mode suggestion, quiet suppression & snooze caps', () => {
  const rules = createInitialRules(MS_2026_12_29_1030_IST);
  const state = createInitialState(MS_2026_12_29_1030_IST);
  const log = createInitialDailyLog(state.dateKey);

  // 10:30 AM breakfast overdue + 20-20-20 + 120m sit break
  const morningEval = evaluateActiveNudges({
    state,
    rules,
    log,
    nowMs: MS_2026_12_29_1030_IST,
    lastWaterMs: MS_2026_12_29_1030_IST - 100 * 60_000,
    lastEyeBreakMs: MS_2026_12_29_1030_IST - 25 * 60_000,
    lastSitBreakMs: MS_2026_12_29_1030_IST - 125 * 60_000,
    quietMode: { active: true, untilMs: MS_2026_12_29_1030_IST + 30 * 60_000, reason: 'Class' }
  });
  assert.equal(morningEval.quietActive, true);
  assert.ok(morningEval.activeAlerts.some((a) => a.templateId === 'eat_breakfast_missed' && a.suppressedByQuiet));
  assert.ok(morningEval.activeAlerts.some((a) => a.templateId === 'eye_20_20_20'));
  assert.ok(morningEval.activeAlerts.some((a) => a.templateId === 'posture_sit_120m_strict'));
  assert.ok(morningEval.activeAlerts.some((a) => a.templateId === 'hydration_due'));
  assert.equal(shouldAutoResumeQuiet({ active: true, untilMs: MS_2026_12_29_1030_IST - 1, reason: 'Class' }, MS_2026_12_29_1030_IST), true);

  // 14:00 SPF reapply
  const spfEval = evaluateActiveNudges({
    state,
    rules,
    log,
    nowMs: MS_2026_12_29_1400_IST,
    lastWaterMs: MS_2026_12_29_1400_IST,
    lastEyeBreakMs: MS_2026_12_29_1400_IST,
    lastSitBreakMs: MS_2026_12_29_1400_IST
  });
  assert.ok(spfEval.activeAlerts.some((a) => a.templateId === 'skin_spf_reapply'));

  // 21:30 late-night kitchen lock
  const lateEval = evaluateActiveNudges({
    state,
    rules,
    log,
    nowMs: MS_2026_12_29_2130_IST,
    lastWaterMs: MS_2026_12_29_2130_IST,
    lastEyeBreakMs: MS_2026_12_29_2130_IST,
    lastSitBreakMs: MS_2026_12_29_2130_IST
  });
  assert.ok(lateEval.activeAlerts.some((a) => a.templateId === 'eat_late_night_lock' && a.bypassesQuiet));

  // 23:30 wind-down, strict night brush, dim suggestion even during quiet mode
  const nightEval = evaluateActiveNudges({
    state,
    rules,
    log,
    nowMs: MS_2026_12_29_2330_IST,
    lastWaterMs: MS_2026_12_29_2330_IST,
    lastEyeBreakMs: MS_2026_12_29_2330_IST,
    lastSitBreakMs: MS_2026_12_29_2330_IST,
    quietMode: { active: true, untilMs: MS_2026_12_29_2330_IST + 60_000, reason: 'Late study' }
  });
  assert.equal(nightEval.isNightDimSuggested, true);
  assert.equal(nightEval.rightNow?.templateId, 'oral_night_strict');

  // Strict night brush refuses snooze; hydration allows up to maxSnoozes (2)
  const denyStrict = snoozeNudge({
    templateId: 'oral_night_strict',
    snoozedUntilById: {},
    snoozeCountById: {},
    nowMs: MS_2026_12_29_2330_IST
  });
  assert.equal(denyStrict.allowed, false);

  const s1 = snoozeNudge({
    templateId: 'hydration_due',
    snoozedUntilById: {},
    snoozeCountById: {},
    nowMs: MS_2026_12_29_1030_IST
  });
  assert.equal(s1.allowed, true);
  const s2 = snoozeNudge({
    templateId: 'hydration_due',
    snoozedUntilById: s1.snoozedUntilById,
    snoozeCountById: s1.snoozeCountById,
    nowMs: MS_2026_12_29_1030_IST
  });
  assert.equal(s2.allowed, true);
  const s3 = snoozeNudge({
    templateId: 'hydration_due',
    snoozedUntilById: s2.snoozedUntilById,
    snoozeCountById: s2.snoozeCountById,
    nowMs: MS_2026_12_29_1030_IST
  });
  assert.equal(s3.allowed, false);
});

test('pauseMachine: visibility pause, clamped tick delta, escape intercept, safe/water/slip->recovery', () => {
  let m = createPauseState({
    trigger: 'swiggy_urge',
    pillar: 'eating_snacking',
    durationSec: 60,
    nowMs: 1_000,
    visible: true
  });
  assert.equal(getRemainingSeconds(m), 60);
  assert.equal(attemptOverride(m, 1_500).allowed, false);
  assert.equal(confirmSlip(m, { mode: 'override_after_pause', nowMs: 1_500 }).allowed, false);

  // Huge sleep jump must clamp to MAX_SINGLE_TICK_DELTA_MS (2000 ms), preventing cheat!
  m = tickPause(m, 120_000);
  assert.equal(m.elapsedMs, 2_000);
  assert.equal(m.overrideUnlocked, false);

  // Hide tab -> timer pauses cleanly
  m = setPauseVisibility(m, false, 121_000);
  assert.equal(m.phase, 'paused_hidden');
  const frozenElapsed = m.elapsedMs;
  m = tickPause(m, 150_000);
  assert.equal(m.elapsedMs, frozenElapsed);

  // Escape press during pause triggers confirmation prompt
  m = requestCancelDuringPause(m);
  assert.equal(m.escapeConfirmRequested, true);
  m = dismissCancelPrompt(m);
  assert.equal(m.escapeConfirmRequested, false);

  // Safe exit & water-first branches
  assert.equal(chooseSafeExit(m).phase, 'exited_safe');
  assert.equal(chooseWaterFirst(m).phase, 'water_first');

  // Resume visibility and legitimately advance 1s steps until full 60s completes
  m = setPauseVisibility(m, true, 200_000);
  let t = 200_000;
  for (let i = 0; i < 60 && !m.overrideUnlocked; i += 1) {
    t += 1_000;
    m = tickPause(m, t);
  }
  assert.equal(m.overrideUnlocked, true);
  assert.equal(getRemainingSeconds(m), 0);
  assert.equal(attemptOverride(m, t).allowed, true);
  const slipped = confirmSlip(m, { mode: 'override_after_pause', note: 'Hungry', nowMs: t });
  assert.equal(slipped.allowed, true);
  assert.equal(slipped.machine.phase, 'slipped');
  assert.equal(markPauseRecovered(slipped.machine).phase, 'recovered');
});

test('customRules: CRUD, validation, soft-delete tombstones & midnight-wrap matching', () => {
  let rules = createInitialRules(MS_2026_12_29_2130_IST);
  const bad = addCustomRule(rules, {
    title: '',
    pillar: 'eating_snacking',
    triggerType: 'domain_visit',
    promptMessage: 'x',
    recoveryFix: 'y'
  });
  assert.equal(bad.rule, null);
  assert.ok(bad.errors.length > 0);

  const added = addCustomRule(
    rules,
    {
      title: 'Block late Blinkit snacks',
      pillar: 'eating_snacking',
      triggerType: 'domain_visit',
      matchTargets: ['blinkit.com', 'zeptonow.com'],
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: '21:00', end: '07:30' },
      pauseSeconds: 60,
      cooldownMin: 30,
      severity: 'strict',
      promptMessage: 'Kitchen is closed.',
      recoveryFix: 'Drink water & sleep.'
    },
    1000
  );
  assert.ok(added.rule);
  rules = added.rules;
  assert.equal(listActiveRules(rules).length, 1);

  // Matches at 21:30 IST, does not match at 14:00 IST
  const hitNight = matchCustomRules(rules, {
    nowMs: MS_2026_12_29_2130_IST,
    triggerType: 'domain_visit',
    target: 'https://blinkit.com/prn/chips'
  });
  assert.equal(hitNight.length, 1);
  const missDay = matchCustomRules(rules, {
    nowMs: MS_2026_12_29_1400_IST,
    triggerType: 'domain_visit',
    target: 'https://blinkit.com/prn/chips'
  });
  assert.equal(missDay.length, 0);

  // Toggle & update
  rules = toggleCustomRule(rules, added.rule.id, false, 1500);
  assert.equal(matchCustomRules(rules, { nowMs: MS_2026_12_29_2130_IST, triggerType: 'domain_visit', target: 'blinkit.com' }).length, 0);
  const updated = updateCustomRule(rules, added.rule.id, { enabled: true, title: 'Updated Blinkit Guard' }, 2000);
  assert.equal(updated.rule?.title, 'Updated Blinkit Guard');
  rules = updated.rules;

  // Soft delete preserves tombstone for multi-device merge
  const staleRemote = JSON.parse(JSON.stringify(rules));
  const afterDelete = softDeleteCustomRule(rules, added.rule.id, 3000);
  assert.equal(listActiveRules(afterDelete).length, 0);
  assert.equal(listDeletedTombstones(afterDelete).length, 1);

  const merged = mergeRulesPayloads(afterDelete, staleRemote);
  assert.equal(listActiveRules(merged).length, 0);
  assert.equal(listDeletedTombstones(merged).length, 1);
});

test('vaultStore: offline E2EE round-trip, cloud-link re-encryption, merge sync, rotation, backup & wipe', async () => {
  const storage = createInMemoryVaultStorage();
  const capturedCommits = [];
  const remoteDb = new Map(); // path -> { data, updateTime }

  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url);
    const body = init.body ? JSON.parse(init.body) : null;

    if (urlStr.includes('identitytoolkit.googleapis.com/v1/accounts:signUp')) {
      return new Response(
        JSON.stringify({ localId: 'firebase_uid_999', email: body.email, idToken: 'tok_1', refreshToken: 'ref_1', expiresIn: '3600' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (urlStr.includes(':commit')) {
      capturedCommits.push(body);
      for (const write of body.writes ?? []) {
        if (write.delete) {
          const rel = write.delete.split('/documents/')[1];
          assert.ok(!/^users\/[^/]+$/.test(rel), 'Must NEVER delete parent /users/{uid} doc');
          remoteDb.delete(rel);
          continue;
        }
        const rel = write.update.name.split('/documents/')[1];
        assert.ok(!/^users\/[^/]+$/.test(rel), 'Must NEVER write parent /users/{uid} doc');
        const fields = fromFirestoreFields(write.update.fields);
        const nowIso = new Date().toISOString();
        for (const tr of write.updateTransforms ?? []) {
          fields[tr.fieldPath] = nowIso;
        }
        // Validate exact firestore.rules schema!
        if (rel.endsWith('/meta/profile')) {
          const prev = remoteDb.get(rel);
          if (prev && write.updateMask) {
            fields.createdAt = prev.data.createdAt;
          }
          const check = validateProfileDoc(fields, { requireTimestamps: true });
          assert.equal(check.valid, true, `Profile rule violation: ${check.errors.join(' ')}`);
        } else if (rel.includes('/vault/')) {
          const prev = remoteDb.get(rel);
          const docId = rel.split('/').pop();
          const check = validateVaultDoc(fields, {
            requireTimestamps: true,
            docId,
            previousRevision: prev?.data.revision
          });
          assert.equal(check.valid, true, `Vault rule violation on ${docId}: ${check.errors.join(' ')}`);
        } else if (rel.includes('/presence/')) {
          const deviceId = rel.split('/').pop();
          const check = validatePresenceDoc(fields, { requireTimestamps: true, deviceId });
          assert.equal(check.valid, true, `Presence rule violation: ${check.errors.join(' ')}`);
        }
        remoteDb.set(rel, { data: fields, updateTime: nowIso });
      }
      return new Response(
        JSON.stringify({ commitTime: new Date().toISOString(), writeResults: (body.writes ?? []).map(() => ({})) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (urlStr.includes('/documents/users/')) {
      const afterDocs = urlStr.split('/documents/')[1].split('?')[0];
      if (afterDocs.endsWith('/vault')) {
        const docs = [];
        for (const [p, entry] of remoteDb.entries()) {
          if (p.startsWith(`${afterDocs}/`)) {
            const fieldsObj = {};
            for (const [k, v] of Object.entries(entry.data)) {
              if (typeof v === 'boolean') fieldsObj[k] = { booleanValue: v };
              else if (Number.isInteger(v)) fieldsObj[k] = { integerValue: String(v) };
              else if (k === 'updatedAt' || k === 'createdAt' || k === 'activeAt') fieldsObj[k] = { timestampValue: v };
              else fieldsObj[k] = { stringValue: String(v) };
            }
            docs.push({
              name: `projects/vg-spark-test/databases/(default)/documents/${p}`,
              fields: fieldsObj,
              createTime: entry.updateTime,
              updateTime: entry.updateTime
            });
          }
        }
        return new Response(JSON.stringify({ documents: docs }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const existing = remoteDb.get(afterDocs);
      if (!existing) {
        return new Response(JSON.stringify({ error: { message: 'NOT_FOUND' } }), { status: 404 });
      }
      return new Response(JSON.stringify({ name: afterDocs, fields: {} }), { status: 200 });
    }

    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  // Use 100_000 (minimum allowed by firestore.rules) so Node test runs briskly while staying rules-valid.
  const store = new VaultStore({
    storage,
    fetchImpl: mockFetch,
    defaultIter: 100_000,
    nowFn: () => MS_2026_12_29_1030_IST
  });

  const init = await store.initializeNewVault('correct-horse-₹0-pass');
  const rawStored = await storage.loadVault();
  assert.ok(rawStored?.vaultUid.startsWith('local_'));
  assert.equal(rawStored?.cloudUid, null);
  const rawJson = JSON.stringify(rawStored);
  assert.equal(rawJson.includes('correct-horse'), false, 'Passphrase must NEVER appear in stored vault');
  assert.equal(rawJson.includes('workout_full_body_a'), false, 'Plaintext state must NEVER appear in stored vault');

  // Lock clears RAM state, wrong passphrase rejected
  store.lock();
  assert.equal(store.getStatus().locked, true);
  assert.equal(store.getUnlockedData().state, null);
  const badUnlock = await store.unlock('wrong-pass');
  assert.equal(badUnlock.ok, false);

  const okUnlock = await store.unlock('correct-horse-₹0-pass');
  assert.equal(okUnlock.ok, true);

  // Mutate water & save locally
  const updatedState = logWater(init.state, 500, MS_2026_12_29_1030_IST).state;
  await store.saveState(updatedState);

  // Link cloud account (re-encrypts all docs from localUid -> real firebase_uid_999 AAD!)
  const linkStatus = await store.linkCloudAccount({
    sparkConfig: { apiKey: 'test-web-key', projectId: 'vg-spark-test' },
    email: 'me@example.com',
    password: 'firebase-login-pass',
    passphrase: 'correct-horse-₹0-pass',
    mode: 'sign_up'
  });
  assert.equal(linkStatus.cloudUid, 'firebase_uid_999');
  assert.equal(linkStatus.syncState, 'synced');
  assert.ok(remoteDb.has('users/firebase_uid_999/meta/profile'));
  assert.ok(remoteDb.has('users/firebase_uid_999/vault/state_current'));

  // Simulate another device pushing higher waterMl at revision 50 -> merge must clamp revision cleanly!
  const remoteStateEntry = remoteDb.get('users/firebase_uid_999/vault/state_current');
  const remoteStatePayload = await decryptVaultDoc({
    passphrase: 'correct-horse-₹0-pass',
    uid: 'firebase_uid_999',
    docKey: 'state_current',
    envelope: remoteStateEntry.data
  });
  remoteStatePayload.waterMl = 1750;
  remoteStatePayload.updatedAtMs = MS_2026_12_29_1030_IST + 10_000;
  const { verifyPassphrase } = await import('../../shared/lib/index.mjs');
  const androidVerify = await verifyPassphrase(
    'correct-horse-₹0-pass',
    'firebase_uid_999',
    remoteDb.get('users/firebase_uid_999/meta/profile').data
  );
  assert.equal(androidVerify.ok, true);
  const androidEnv = await encryptVaultDoc({
    key: androidVerify.key,
    uid: 'firebase_uid_999',
    docKey: 'state_current',
    payload: remoteStatePayload,
    saltB64: remoteStateEntry.data.saltB64,
    iter: remoteStateEntry.data.iter,
    clientDevice: 'android',
    revision: 50
  });
  remoteDb.set('users/firebase_uid_999/vault/state_current', {
    data: { ...androidEnv, updatedAt: new Date().toISOString() },
    updateTime: new Date().toISOString()
  });

  // Sign in cleanly via fresh mock handler on existing profile, verifying merge + revision clamp (50 -> 51)
  const mergedStore = new VaultStore({
    storage,
    fetchImpl: async (url, init = {}) => {
      if (String(url).includes('signInWithPassword')) {
        return new Response(
          JSON.stringify({ localId: 'firebase_uid_999', email: 'me@example.com', idToken: 'tok_2', refreshToken: 'ref_2', expiresIn: '3600' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('/meta/profile')) {
        const entry = remoteDb.get('users/firebase_uid_999/meta/profile');
        const fieldsObj = {};
        for (const [k, v] of Object.entries(entry.data)) {
          if (Number.isInteger(v)) fieldsObj[k] = { integerValue: String(v) };
          else if (k === 'updatedAt' || k === 'createdAt') fieldsObj[k] = { timestampValue: v };
          else fieldsObj[k] = { stringValue: String(v) };
        }
        return new Response(JSON.stringify({ name: 'users/firebase_uid_999/meta/profile', fields: fieldsObj }), { status: 200 });
      }
      return mockFetch(url, init);
    },
    defaultIter: 100_000,
    nowFn: () => MS_2026_12_29_1030_IST
  });
  await mergedStore.unlock('correct-horse-₹0-pass');
  await mergedStore.saveState(updateSteps(mergedStore.getUnlockedData().state, 3100, 'add', MS_2026_12_29_1030_IST).state);
  await mergedStore.linkCloudAccount({
    sparkConfig: { apiKey: 'test-web-key', projectId: 'vg-spark-test' },
    email: 'me@example.com',
    password: 'firebase-login-pass',
    passphrase: 'correct-horse-₹0-pass',
    mode: 'sign_in'
  });
  assert.equal(mergedStore.getUnlockedData().state.waterMl, 1750);
  assert.equal(mergedStore.getUnlockedData().state.steps, 3100);
  assert.equal(remoteDb.get('users/firebase_uid_999/vault/state_current').data.revision, 51);

  // Passphrase rotation
  await mergedStore.rotatePassphrase('correct-horse-₹0-pass', 'new-rotated-pass-₹0', 100_000);
  mergedStore.lock();
  assert.equal((await mergedStore.unlock('correct-horse-₹0-pass')).ok, false);
  assert.equal((await mergedStore.unlock('new-rotated-pass-₹0')).ok, true);

  // Export & import encrypted backup
  const exported = mergedStore.exportEncryptedBackup();
  assert.ok(exported.filename.endsWith('.vgb.json'));
  assert.equal(exported.json.includes('new-rotated-pass'), false);
  await assert.rejects(() => mergedStore.importEncryptedBackup(exported.json, 'bad-pass'));
  await mergedStore.importEncryptedBackup(exported.json, 'new-rotated-pass-₹0');

  // Signed-out includeCloud wipe must refuse honestly instead of silently skipping cloud delete
  mergedStore.lock();
  await assert.rejects(() => mergedStore.wipeAllData({ includeCloud: true }), /Sign in/i);

  // Re-unlock & sign in, then wipe all local + remote user docs (both device presence records + profile + vault)
  await mergedStore.unlock('new-rotated-pass-₹0');
  await mergedStore.linkCloudAccount({
    sparkConfig: { apiKey: 'test-web-key', projectId: 'vg-spark-test' },
    email: 'me@example.com',
    password: 'firebase-login-pass',
    passphrase: 'new-rotated-pass-₹0',
    mode: 'sign_in'
  });
  await mergedStore.wipeAllData({ includeCloud: true });
  assert.equal(await storage.loadVault(), null);
  const remainingPaths = Array.from(remoteDb.keys()).filter((p) => !p.includes('/presence/'));
  assert.deepEqual(remainingPaths, []);
  assert.equal(remoteDb.has(`users/firebase_uid_999/presence/${mergedStore.getStatus().deviceId}`), false);
  assert.ok(capturedCommits.length >= 5);
});
