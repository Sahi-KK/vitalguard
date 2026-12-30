/**
 * VitalGuard Pure Habit Engine (zero React/DOM imports, Node 22 erasable TS).
 * Covers all 10 habit pillars, IST daily rollover, hydration bonus targets,
 * missed-workout escalation ladder, skincare/hair/oral cadences, slip -> recovery,
 * and calm 90-day glow-up progression without toxic streak destruction.
 */

import {
  CATALOG,
  DEFAULT_TIMEZONE,
  MAX_DAILY_LOG_EVENTS,
  bytesToHex,
  createDefaultDailyLogPayload,
  createDefaultRulesPayload,
  createDefaultStatePayload,
  diffCalendarDays,
  getGlowUpDayAndPhase,
  getIstIsoDate,
  getRecoveryFix,
  isValidIsoDate,
  randomBytes
} from '../../../shared/lib/index.mjs';
import type {
  ClientDevice,
  DailyLogPayload,
  EventType,
  HabitEvent,
  PillarId,
  RecoveryFix,
  RulesPayload,
  Severity,
  StatePayload
} from '../../../shared/lib/index.mjs';

export const MAX_DAILY_LOG_JSON_BYTES = 400_000;
export const BONUS_WATER_POST_WORKOUT_ML = 500;
export const BONUS_WATER_POST_JUNK_ML = 500;
export const MAX_BONUS_WATER_ML = 1500;

export type PillarStatus = 'done' | 'in_progress' | 'due' | 'alert';

export interface HabitMutationResult {
  state: StatePayload;
  event: HabitEvent;
  recoveryFix: RecoveryFix | null;
  followUpHint: string | null;
}

export interface HairCadenceStatus {
  daysSinceWash: number | null;
  washEveryDays: number;
  washDue: boolean;
  daysSincePillowcase: number | null;
  pillowcaseEveryDays: number;
  pillowcaseDue: boolean;
}

export interface WorkoutEscalation {
  missedStreak: number;
  level: 'on_track' | 'day1_due' | 'day2_mini' | 'day3_strict';
  templateId: string;
  headline: string;
  message: string;
  recommendedWorkoutId: string;
  pauseSeconds: number;
}

export interface LogDerivedCounts {
  faceTouches: number;
  scalpTouches: number;
  breathingSessions: number;
  junkSlips: number;
  slipsLogged: number;
  recoveriesDone: number;
  pausesResisted: number;
  snoozes: number;
  lateNightSlips: number;
}

export interface PillarSummary {
  id: PillarId;
  name: string;
  shortName: string;
  accentToken: string;
  status: PillarStatus;
  progressText: string;
  progressRatio: number;
  detail: string;
  recoveryFixId: string;
}

export interface WeeklyGridCell {
  dateIso: string;
  weekdayLabel: string;
  completedPillars: number;
  totalTracked: number;
  intensity: 0 | 1 | 2 | 3;
  isToday: boolean;
}

function createEventId(prefix = 'ev'): string {
  const hex = bytesToHex(randomBytes(6));
  return `${prefix}_${hex}`;
}

export function createHabitEvent(params: {
  pillar: PillarId;
  type: EventType;
  trigger: string;
  nowMs: number;
  sourceDevice?: ClientDevice;
  severity?: Severity;
  note?: string;
  recoveryFixId?: string | null;
  metadata?: Record<string, unknown>;
}): HabitEvent {
  const safeNote =
    params.note !== undefined ? params.note.trim().slice(0, 500) : undefined;
  const ev: HabitEvent = {
    eventId: createEventId(params.type === 'slip_logged' ? 'slp' : 'evt'),
    tsMs: params.nowMs,
    pillar: params.pillar,
    type: params.type,
    trigger: params.trigger.trim().slice(0, 80) || 'manual',
    sourceDevice: params.sourceDevice ?? 'web',
    severity: params.severity ?? 'gentle'
  };
  if (safeNote !== undefined && safeNote.length > 0) ev.note = safeNote;
  if (params.recoveryFixId !== undefined) ev.recoveryFixId = params.recoveryFixId;
  if (params.metadata !== undefined) ev.metadata = params.metadata;
  return ev;
}

export function createInitialState(nowMs = Date.now(), timezone = DEFAULT_TIMEZONE): StatePayload {
  const dateIso = getIstIsoDate(nowMs, timezone);
  return createDefaultStatePayload(dateIso, nowMs);
}

export function createInitialRules(nowMs = Date.now()): RulesPayload {
  return createDefaultRulesPayload(nowMs);
}

export function createInitialDailyLog(
  dateIso?: string,
  timezone = DEFAULT_TIMEZONE,
  nowMs = Date.now()
): DailyLogPayload {
  return createDefaultDailyLogPayload(dateIso ?? getIstIsoDate(nowMs, timezone), timezone);
}

function cloneState(state: StatePayload): StatePayload {
  return {
    schemaVersion: 1,
    dateKey: state.dateKey,
    streakDays: state.streakDays,
    glowUpDay: state.glowUpDay,
    waterMl: state.waterMl,
    steps: state.steps,
    meals: { ...state.meals },
    workout: { ...state.workout },
    skincare: { ...state.skincare },
    hair: { ...state.hair },
    oral: { ...state.oral },
    sleep: { ...state.sleep },
    eyeCare: { ...state.eyeCare },
    posture: { ...state.posture },
    updatedAtMs: state.updatedAtMs
  };
}

/**
 * Counts completed pillars for a day state (used for calm consistency tracking).
 */
export function countCorePillarsHit(state: StatePayload, rules: RulesPayload): number {
  let hit = 0;
  if (state.meals.breakfast || (state.meals.lunch && state.meals.dinner)) hit += 1;
  if (state.waterMl >= Math.min(1500, Math.round(rules.waterTargetMl * 0.6))) hit += 1;
  if (state.workout.completedToday || state.steps >= Math.round(rules.stepsTarget * 0.6)) hit += 1;
  if (state.posture.standBreaks >= 2) hit += 1;
  if (state.eyeCare.breaksCompleted >= 2) hit += 1;
  if (state.skincare.amDone || state.skincare.pmDone) hit += 1;
  if (state.hair.lastWashDate !== null && state.hair.lastPillowcaseDate !== null) hit += 1;
  if (state.oral.amBrush || state.oral.pmBrush) hit += 1;
  if (state.sleep.wakeCompletedAtMs !== null || state.sleep.windDownStarted) hit += 1;
  return hit;
}

/**
 * Rolls state forward when IST calendar day changes without destroying historical cadence fields.
 * Calm consistency rule: streak increments if previous day had >= 3 pillars hit; missing 1 day
 * holds gentle grace instead of punishing back to zero on the first slip.
 */
export function ensureCurrentDayState(
  state: StatePayload,
  rules: RulesPayload,
  nowMs = Date.now()
): { state: StatePayload; rolledOver: boolean; previousDateKey: string | null } {
  const tz = rules.anchors.timezone || DEFAULT_TIMEZONE;
  const todayIso = getIstIsoDate(nowMs, tz);
  if (state.dateKey === todayIso) {
    return { state, rolledOver: false, previousDateKey: null };
  }

  let dayDiff = 1;
  if (isValidIsoDate(state.dateKey) && isValidIsoDate(todayIso)) {
    dayDiff = diffCalendarDays(state.dateKey, todayIso);
  }
  if (dayDiff < 0) {
    // Clock jumped backward; do not corrupt state.
    return { state, rolledOver: false, previousDateKey: null };
  }

  const prevHitCount = countCorePillarsHit(state, rules);
  const nextGlowUpDay = Math.max(1, state.glowUpDay + dayDiff);

  let nextMissedStreak = state.workout.missedStreak;
  if (!state.workout.completedToday) {
    nextMissedStreak += dayDiff;
  } else if (dayDiff > 1) {
    nextMissedStreak = dayDiff - 1;
  } else {
    nextMissedStreak = 0;
  }

  // Calm consistency: 1-day grace keeps momentum steady instead of toxic cliff resets.
  let nextStreakDays = state.streakDays;
  if (dayDiff === 1 && prevHitCount >= 3) {
    nextStreakDays += 1;
  } else if (dayDiff >= 3) {
    nextStreakDays = Math.max(0, state.streakDays - 1);
  }

  const fresh = createDefaultStatePayload(todayIso, nowMs);
  fresh.streakDays = nextStreakDays;
  fresh.glowUpDay = nextGlowUpDay;
  fresh.workout.missedStreak = Math.max(0, nextMissedStreak);
  fresh.workout.lastCompletedDate = state.workout.lastCompletedDate;
  fresh.workout.workoutId = state.workout.workoutId;
  fresh.hair.lastWashDate = state.hair.lastWashDate;
  fresh.hair.lastPillowcaseDate = state.hair.lastPillowcaseDate;
  fresh.sleep.lastSleepAnchorHit = state.sleep.lastSleepAnchorHit;
  fresh.posture.lastCheckResult = state.posture.lastCheckResult;
  fresh.updatedAtMs = nowMs;

  return { state: fresh, rolledOver: true, previousDateKey: state.dateKey };
}

export function getGlowUpInfo(state: StatePayload): {
  glowUpDay: number;
  phaseId: string;
  phaseLabel: string;
  progressRatio: number;
} {
  const safeDay = Math.max(1, state.glowUpDay);
  const anchorStart = '2026-01-01';
  const clampedOffset = Math.min(safeDay - 1, 360);
  const syntheticDate = new Date(Date.UTC(2026, 0, 1 + clampedOffset));
  const syntheticIso = syntheticDate.toISOString().slice(0, 10);
  const info = getGlowUpDayAndPhase(anchorStart, syntheticIso);
  return {
    glowUpDay: safeDay,
    phaseId: info.phaseId,
    phaseLabel: info.phaseLabel,
    progressRatio: Math.min(1, safeDay / 90)
  };
}

/**
 * Extracts event-backed counters strictly from the daily log so state_current stays schema-pure.
 */
export function computeCountsFromLog(log: DailyLogPayload | null): LogDerivedCounts {
  const counts: LogDerivedCounts = {
    faceTouches: 0,
    scalpTouches: 0,
    breathingSessions: 0,
    junkSlips: 0,
    slipsLogged: 0,
    recoveriesDone: 0,
    pausesResisted: 0,
    snoozes: 0,
    lateNightSlips: 0
  };
  if (!log) return counts;
  for (const ev of log.events) {
    if (ev.type === 'slip_logged') {
      counts.slipsLogged += 1;
      const trig = ev.trigger.toLowerCase();
      if (ev.pillar === 'face_skin_lip' && (trig.includes('touch') || trig.includes('pick') || trig.includes('chin'))) {
        counts.faceTouches += 1;
      }
      if (ev.pillar === 'hair_scalp' && (trig.includes('touch') || trig.includes('scalp') || trig.includes('hair'))) {
        counts.scalpTouches += 1;
      }
      if (
        ev.pillar === 'eating_snacking' &&
        (trig.includes('junk') ||
          trig.includes('swiggy') ||
          trig.includes('zomato') ||
          trig.includes('delivery') ||
          trig.includes('street') ||
          trig.includes('snack'))
      ) {
        counts.junkSlips += 1;
      }
      if (trig.includes('late_night')) {
        counts.lateNightSlips += 1;
      }
    } else if (ev.type === 'recovery_done') {
      counts.recoveriesDone += 1;
    } else if (ev.type === 'pause_resisted') {
      counts.pausesResisted += 1;
    } else if (ev.type === 'snoozed') {
      counts.snoozes += 1;
    } else if (ev.type === 'habit_done' && ev.pillar === 'stress_focus' && ev.trigger.startsWith('breath_')) {
      counts.breathingSessions += 1;
    }
  }
  return counts;
}

/**
 * Dynamic daily water target: base target + 500 ml post-workout + 500 ml post-junk (capped at +1500 ml bonus).
 */
export function computeWaterTarget(
  state: StatePayload,
  rules: RulesPayload,
  log: DailyLogPayload | null
): {
  baseMl: number;
  workoutBonusMl: number;
  junkBonusMl: number;
  totalMl: number;
} {
  const counts = computeCountsFromLog(log);
  const workoutBonusMl = state.workout.completedToday ? BONUS_WATER_POST_WORKOUT_ML : 0;
  const rawJunkBonus = counts.junkSlips > 0 ? BONUS_WATER_POST_JUNK_ML * Math.min(2, counts.junkSlips) : 0;
  const cappedBonus = Math.min(MAX_BONUS_WATER_ML, workoutBonusMl + rawJunkBonus);
  const actualJunkBonus = Math.max(0, cappedBonus - workoutBonusMl);
  return {
    baseMl: rules.waterTargetMl,
    workoutBonusMl,
    junkBonusMl: actualJunkBonus,
    totalMl: rules.waterTargetMl + cappedBonus
  };
}

export function appendDailyEvent(log: DailyLogPayload, event: HabitEvent): DailyLogPayload {
  const events = [...log.events, event];
  let trimmed = events.length > MAX_DAILY_LOG_EVENTS ? events.slice(events.length - MAX_DAILY_LOG_EVENTS) : events;
  let next: DailyLogPayload = {
    schemaVersion: 1,
    date: log.date,
    timezone: log.timezone || DEFAULT_TIMEZONE,
    events: trimmed
  };
  const encoder = new TextEncoder();
  if (encoder.encode(JSON.stringify(next)).byteLength > MAX_DAILY_LOG_JSON_BYTES) {
    // Drop verbose optional notes from oldest entries first, then trim oldest events if still huge.
    trimmed = trimmed.map((item, idx) =>
      idx < trimmed.length - 50 && item.note ? { ...item, note: item.note.slice(0, 60) } : item
    );
    next = { ...next, events: trimmed };
    while (
      trimmed.length > 50 &&
      encoder.encode(JSON.stringify({ ...next, events: trimmed })).byteLength > MAX_DAILY_LOG_JSON_BYTES
    ) {
      trimmed = trimmed.slice(25);
    }
    next = { ...next, events: trimmed };
  }
  return next;
}

export function logWater(
  state: StatePayload,
  amountMl: number,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web',
  trigger = 'quick_water'
): HabitMutationResult {
  const safeDelta = Math.max(50, Math.min(2000, Math.round(amountMl)));
  const next = cloneState(state);
  next.waterMl = Math.min(20_000, next.waterMl + safeDelta);
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'hydration',
      type: 'habit_done',
      trigger,
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `+${safeDelta} ml water (${next.waterMl} ml today)`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function updateSteps(
  state: StatePayload,
  stepsValue: number,
  mode: 'add' | 'set',
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  const rounded = Math.max(0, Math.round(stepsValue));
  next.steps = Math.min(200_000, mode === 'add' ? next.steps + rounded : rounded);
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'fitness_mobility',
      type: 'habit_done',
      trigger: 'steps_logged',
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Steps updated to ${next.steps.toLocaleString('en-IN')}`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function toggleMeal(
  state: StatePayload,
  meal: 'breakfast' | 'lunch' | 'dinner' | 'lateNightLocked',
  value: boolean,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.meals[meal] = value;
  next.updatedAtMs = nowMs;
  const labelMap: Record<typeof meal, string> = {
    breakfast: 'Breakfast logged',
    lunch: 'Lunch logged',
    dinner: 'Dinner logged',
    lateNightLocked: value ? 'Kitchen locked for the night' : 'Kitchen lock lifted'
  };
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'eating_snacking',
      type: value ? 'habit_done' : 'nudge_shown',
      trigger: `meal_${meal}`,
      nowMs,
      sourceDevice,
      severity: meal === 'lateNightLocked' ? 'firm' : 'gentle',
      note: labelMap[meal]
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function getNextRecommendedWorkoutId(currentId: string): string {
  const fullWorkouts = CATALOG.workouts.filter((w: Record<string, unknown>) => w.id !== 'workout_mini_7min');
  if (fullWorkouts.length === 0) return 'workout_full_body_a';
  const idx = fullWorkouts.findIndex((w: Record<string, unknown>) => w.id === currentId);
  const nextIdx = idx < 0 ? 0 : (idx + 1) % fullWorkouts.length;
  return String(fullWorkouts[nextIdx].id);
}

export function completeWorkout(
  state: StatePayload,
  workoutId: string,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.workout.completedToday = true;
  next.workout.lastCompletedDate = next.dateKey;
  next.workout.missedStreak = 0;
  next.workout.workoutId = workoutId || next.workout.workoutId;
  next.updatedAtMs = nowMs;
  const workoutMeta = CATALOG.workouts.find((w: Record<string, unknown>) => w.id === workoutId);
  const workoutName = workoutMeta ? String(workoutMeta.name) : workoutId;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'fitness_mobility',
      type: 'habit_done',
      trigger: `workout_${workoutId}`,
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Completed ${workoutName}`
    }),
    recoveryFix: null,
    followUpHint: 'Drink +500 ml bonus water and wash sweat off your face within 20 minutes.'
  };
}

export function getMissedWorkoutEscalation(state: StatePayload): WorkoutEscalation {
  if (state.workout.completedToday) {
    return {
      missedStreak: 0,
      level: 'on_track',
      templateId: 'fitness_workout_due',
      headline: 'Workout Complete Today',
      message: 'Session locked in. Grab +500 ml bonus water and complete your post-workout sweat wash.',
      recommendedWorkoutId: getNextRecommendedWorkoutId(state.workout.workoutId),
      pauseSeconds: 0
    };
  }
  const missed = Math.max(0, state.workout.missedStreak);
  if (missed >= 3) {
    return {
      missedStreak: missed,
      level: 'day3_strict',
      templateId: 'fitness_missed_day3_escalate',
      headline: `Day ${missed} Missed — Hard Reset`,
      message: 'Three straight missed sessions is drift, not rest. Do the 7-minute desk reset beside your bed right now.',
      recommendedWorkoutId: 'workout_mini_7min',
      pauseSeconds: 60
    };
  }
  if (missed === 2) {
    return {
      missedStreak: missed,
      level: 'day2_mini',
      templateId: 'fitness_missed_day2',
      headline: 'Day 2 Missed — Never Stack Two Zeros',
      message: 'Do the Zero-Excuses 7-Min Desk Reset today to protect momentum without burnout.',
      recommendedWorkoutId: 'workout_mini_7min',
      pauseSeconds: 60
    };
  }
  return {
    missedStreak: missed,
    level: 'day1_due',
    templateId: 'fitness_workout_due',
    headline: missed === 1 ? 'Day 1 Ready — Keep Rhythm Steady' : 'Today’s Bodyweight Session Ready',
    message: 'No equipment needed. Complete your beginner session (or swap to the 7-min minimum if short on time).',
    recommendedWorkoutId: state.workout.workoutId || 'workout_full_body_a',
    pauseSeconds: 0
  };
}

export function toggleSkincareStep(
  state: StatePayload,
  step: 'amDone' | 'spfReapplied' | 'postWorkoutWash' | 'pmDone',
  value: boolean,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.skincare[step] = value;
  next.updatedAtMs = nowMs;
  const labels: Record<typeof step, string> = {
    amDone: 'AM skincare routine',
    spfReapplied: 'Afternoon SPF 50 reapply',
    postWorkoutWash: 'Post-workout sweat wash',
    pmDone: 'PM skincare routine'
  };
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'face_skin_lip',
      type: value ? 'habit_done' : 'nudge_shown',
      trigger: `skin_${step}`,
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `${labels[step]} ${value ? 'completed' : 'unchecked'}`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function incrementLipBalm(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.skincare.lipBalmCount += 1;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'face_skin_lip',
      type: 'habit_done',
      trigger: 'skin_lip_balm',
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Lip balm applied (#${next.skincare.lipBalmCount} today)`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function logFaceTouchSlip(
  state: StatePayload,
  kind: 'face_touch' | 'chin_lean' | 'skin_pick' | 'lip_pick' = 'face_touch',
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.updatedAtMs = nowMs;
  const fix = getRecoveryFix('face_skin_lip');
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'face_skin_lip',
      type: 'slip_logged',
      trigger: kind,
      nowMs,
      sourceDevice,
      severity: 'firm',
      note: 'Hands caught on face/lips — wash hands & splash lukewarm water.',
      recoveryFixId: fix?.id ?? 'fix_hands_off_rinse'
    }),
    recoveryFix: fix,
    followUpHint: fix ? fix.steps.join(' ') : null
  };
}

export function markHairWashDone(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web',
  timezone = DEFAULT_TIMEZONE
): HabitMutationResult {
  const next = cloneState(state);
  next.hair.lastWashDate = getIstIsoDate(nowMs, timezone);
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'hair_scalp',
      type: 'habit_done',
      trigger: 'hair_wash_done',
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Hair washed on ${next.hair.lastWashDate}`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function markPillowcaseChanged(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web',
  timezone = DEFAULT_TIMEZONE
): HabitMutationResult {
  const next = cloneState(state);
  next.hair.lastPillowcaseDate = getIstIsoDate(nowMs, timezone);
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'hair_scalp',
      type: 'habit_done',
      trigger: 'hair_pillowcase_changed',
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Fresh pillowcase swapped on ${next.hair.lastPillowcaseDate}`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function getHairCadenceStatus(
  state: StatePayload,
  rules: RulesPayload,
  todayIso: string
): HairCadenceStatus {
  const daysSinceWash =
    state.hair.lastWashDate && isValidIsoDate(state.hair.lastWashDate) && isValidIsoDate(todayIso)
      ? Math.max(0, diffCalendarDays(state.hair.lastWashDate, todayIso))
      : null;
  const daysSincePillowcase =
    state.hair.lastPillowcaseDate && isValidIsoDate(state.hair.lastPillowcaseDate) && isValidIsoDate(todayIso)
      ? Math.max(0, diffCalendarDays(state.hair.lastPillowcaseDate, todayIso))
      : null;
  return {
    daysSinceWash,
    washEveryDays: rules.hairWashEveryDays,
    washDue: daysSinceWash === null || daysSinceWash >= rules.hairWashEveryDays,
    daysSincePillowcase,
    pillowcaseEveryDays: rules.pillowcaseEveryDays,
    pillowcaseDue: daysSincePillowcase === null || daysSincePillowcase >= rules.pillowcaseEveryDays
  };
}

export function toggleOralStep(
  state: StatePayload,
  step: 'amBrush' | 'tongueClean' | 'pmBrush' | 'floss',
  value: boolean,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.oral[step] = value;
  next.updatedAtMs = nowMs;
  const labels: Record<typeof step, string> = {
    amBrush: 'Morning brush (2 min)',
    tongueClean: 'Tongue cleaning',
    pmBrush: 'Strict night brush (2 min)',
    floss: 'Evening flossing'
  };
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'oral_hygiene',
      type: value ? 'habit_done' : 'nudge_shown',
      trigger: `oral_${step}`,
      nowMs,
      sourceDevice,
      severity: step === 'pmBrush' ? 'strict' : 'gentle',
      note: `${labels[step]} ${value ? 'done' : 'unchecked'}`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function completeWakeMission(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.sleep.wakeCompletedAtMs = nowMs;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'sleep_phone',
      type: 'habit_done',
      trigger: 'sleep_wake_mission',
      nowMs,
      sourceDevice,
      severity: 'strict',
      note: 'Anti-snooze wake mission completed.'
    }),
    recoveryFix: null,
    followUpHint: 'Open bright light and drink 1 glass of water before opening feeds.'
  };
}

export function recordFirstPickupBlocked(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.sleep.firstPickupBlocked += 1;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'sleep_phone',
      type: 'pause_resisted',
      trigger: 'sleep_first_pickup_guard',
      nowMs,
      sourceDevice,
      severity: 'firm',
      note: `Morning phone impulse blocked (#${next.sleep.firstPickupBlocked})`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function startWindDown(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.sleep.windDownStarted = true;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'sleep_phone',
      type: 'habit_done',
      trigger: 'sleep_wind_down_2315',
      nowMs,
      sourceDevice,
      severity: 'firm',
      note: 'Wind-down & dim mode started.'
    }),
    recoveryFix: null,
    followUpHint: 'Run PM skincare, strict night brush + floss, then target lights out.'
  };
}

export function recordSleepAnchorHit(
  state: StatePayload,
  hit: boolean,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.sleep.lastSleepAnchorHit = hit ? next.dateKey : false;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'sleep_phone',
      type: hit ? 'habit_done' : 'slip_logged',
      trigger: 'sleep_anchor_hit',
      nowMs,
      sourceDevice,
      severity: 'firm',
      note: hit ? 'Sleep curfew anchor hit on time.' : 'Bedtime drifted past anchor window.',
      recoveryFixId: hit ? null : 'fix_phone_down_478'
    }),
    recoveryFix: hit ? null : getRecoveryFix('sleep_phone'),
    followUpHint: null
  };
}

export function recordEyeBreak(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.eyeCare.breaksCompleted += 1;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'eye_care_screen',
      type: 'habit_done',
      trigger: 'eye_20_20_20',
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `20-20-20 eye break completed (#${next.eyeCare.breaksCompleted})`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function recordDarkRoomWarning(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.eyeCare.darkRoomWarnings += 1;
  next.updatedAtMs = nowMs;
  const fix = getRecoveryFix('eye_care_screen');
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'eye_care_screen',
      type: 'slip_logged',
      trigger: 'eye_dark_room',
      nowMs,
      sourceDevice,
      severity: 'firm',
      note: 'Dark-room or super-close screen usage flagged.',
      recoveryFixId: fix?.id ?? 'fix_eye_reset'
    }),
    recoveryFix: fix,
    followUpHint: null
  };
}

export function recordStandBreak(
  state: StatePayload,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web',
  checkResult = 'upright_reset'
): HabitMutationResult {
  const next = cloneState(state);
  next.posture.standBreaks += 1;
  next.posture.lastCheckResult = checkResult;
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'posture_breaks',
      type: 'habit_done',
      trigger: 'posture_stand_break',
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Stand & posture reset #${next.posture.standBreaks}`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function recordBreathingReset(
  state: StatePayload,
  protocolId: string,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): HabitMutationResult {
  const next = cloneState(state);
  next.updatedAtMs = nowMs;
  return {
    state: next,
    event: createHabitEvent({
      pillar: 'stress_focus',
      type: 'habit_done',
      trigger: `breath_${protocolId}`,
      nowMs,
      sourceDevice,
      severity: 'gentle',
      note: `Completed ${protocolId} reset.`
    }),
    recoveryFix: null,
    followUpHint: null
  };
}

export function logSlipWithRecovery(
  state: StatePayload,
  log: DailyLogPayload,
  pillar: PillarId,
  trigger: string,
  note: string,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): { state: StatePayload; log: DailyLogPayload; recoveryFix: RecoveryFix | null; followUpHint: string | null } {
  const next = cloneState(state);
  next.updatedAtMs = nowMs;
  const fix = getRecoveryFix(trigger) ?? getRecoveryFix(pillar);
  const event = createHabitEvent({
    pillar,
    type: 'slip_logged',
    trigger,
    nowMs,
    sourceDevice,
    severity: pillar === 'oral_hygiene' || pillar === 'sleep_phone' ? 'strict' : 'firm',
    note,
    recoveryFixId: fix?.id ?? null
  });
  const nextLog = appendDailyEvent(log, event);
  const isJunk =
    pillar === 'eating_snacking' &&
    /junk|swiggy|zomato|delivery|street|snack/i.test(trigger);
  return {
    state: next,
    log: nextLog,
    recoveryFix: fix,
    followUpHint: isJunk ? 'Water target raised +500 ml to help flush extra sodium. Zero guilt — run the recovery fix.' : null
  };
}

export function completeRecoveryFix(
  state: StatePayload,
  log: DailyLogPayload,
  recoveryFixId: string,
  pillar: PillarId,
  nowMs = Date.now(),
  sourceDevice: ClientDevice = 'web'
): { state: StatePayload; log: DailyLogPayload } {
  const next = cloneState(state);
  next.updatedAtMs = nowMs;
  const ev = createHabitEvent({
    pillar,
    type: 'recovery_done',
    trigger: recoveryFixId,
    nowMs,
    sourceDevice,
    severity: 'gentle',
    recoveryFixId,
    note: `Completed recovery fix: ${recoveryFixId}`
  });
  return { state: next, log: appendDailyEvent(log, ev) };
}

export function getPillarSummaries(
  state: StatePayload,
  rules: RulesPayload,
  log: DailyLogPayload | null,
  todayIso = state.dateKey
): PillarSummary[] {
  const counts = computeCountsFromLog(log);
  const water = computeWaterTarget(state, rules, log);
  const hair = getHairCadenceStatus(state, rules, todayIso);
  const workoutEsc = getMissedWorkoutEscalation(state);

  const mealDoneCount = Number(state.meals.breakfast) + Number(state.meals.lunch) + Number(state.meals.dinner);
  const skinDoneCount =
    Number(state.skincare.amDone) +
    Number(state.skincare.spfReapplied) +
    Number(state.skincare.postWorkoutWash) +
    Number(state.skincare.pmDone);
  const oralDoneCount =
    Number(state.oral.amBrush) +
    Number(state.oral.tongueClean) +
    Number(state.oral.pmBrush) +
    Number(state.oral.floss);
  const sleepDoneCount =
    Number(state.sleep.wakeCompletedAtMs !== null) +
    Number(state.sleep.windDownStarted) +
    Number(state.sleep.lastSleepAnchorHit === state.dateKey);

  const statusFromRatio = (ratio: number, alert = false): PillarStatus => {
    if (alert) return 'alert';
    if (ratio >= 1) return 'done';
    if (ratio > 0) return 'in_progress';
    return 'due';
  };

  const summaries: PillarSummary[] = [
    {
      id: 'eating_snacking',
      name: 'Eating & Snacking',
      shortName: 'Eating',
      accentToken: 'amber',
      status: statusFromRatio(mealDoneCount / 3, counts.lateNightSlips > 0),
      progressText: `${mealDoneCount}/3 meals`,
      progressRatio: Math.min(1, mealDoneCount / 3),
      detail: state.meals.lateNightLocked
        ? 'Kitchen locked for the night'
        : `${counts.junkSlips} junk/delivery slip${counts.junkSlips === 1 ? '' : 's'} logged`,
      recoveryFixId: 'fix_water_walk_protein'
    },
    {
      id: 'hydration',
      name: 'Hydration',
      shortName: 'Water',
      accentToken: 'teal',
      status: statusFromRatio(state.waterMl / Math.max(1, water.totalMl)),
      progressText: `${state.waterMl} / ${water.totalMl} ml`,
      progressRatio: Math.min(1, state.waterMl / Math.max(1, water.totalMl)),
      detail:
        water.totalMl > water.baseMl
          ? `Includes +${water.totalMl - water.baseMl} ml bonus target`
          : 'Sip every 60–90 minutes',
      recoveryFixId: 'fix_two_glasses_bottle'
    },
    {
      id: 'fitness_mobility',
      name: 'Fitness & Mobility',
      shortName: 'Fitness',
      accentToken: 'sage',
      status: state.workout.completedToday
        ? 'done'
        : workoutEsc.level === 'day3_strict'
          ? 'alert'
          : state.steps > 0
            ? 'in_progress'
            : 'due',
      progressText: state.workout.completedToday
        ? 'Workout done'
        : `${state.steps.toLocaleString('en-IN')} / ${rules.stepsTarget.toLocaleString('en-IN')} steps`,
      progressRatio: state.workout.completedToday
        ? 1
        : Math.min(0.95, state.steps / Math.max(1, rules.stepsTarget)),
      detail: workoutEsc.headline,
      recoveryFixId: 'fix_mini_7min'
    },
    {
      id: 'posture_breaks',
      name: 'Posture & Breaks',
      shortName: 'Posture',
      accentToken: 'sage',
      status: statusFromRatio(state.posture.standBreaks / 4),
      progressText: `${state.posture.standBreaks}/4 stand breaks`,
      progressRatio: Math.min(1, state.posture.standBreaks / 4),
      detail: 'Reset before sitting hits 2 hours',
      recoveryFixId: 'fix_desk_mobility'
    },
    {
      id: 'eye_care_screen',
      name: 'Eye Care & Screen',
      shortName: 'Eyes',
      accentToken: 'teal',
      status: statusFromRatio(state.eyeCare.breaksCompleted / 4, state.eyeCare.darkRoomWarnings > 0 && state.eyeCare.breaksCompleted === 0),
      progressText: `${state.eyeCare.breaksCompleted} breaks · ${state.eyeCare.darkRoomWarnings} dark`,
      progressRatio: Math.min(1, state.eyeCare.breaksCompleted / 4),
      detail: '20-20-20 rule + warm room light',
      recoveryFixId: 'fix_eye_reset'
    },
    {
      id: 'face_skin_lip',
      name: 'Face, Skin & Lip Care',
      shortName: 'Skin',
      accentToken: 'amber',
      status: statusFromRatio(skinDoneCount / 4, counts.faceTouches >= 3),
      progressText: `${skinDoneCount}/4 steps · ${state.skincare.lipBalmCount} balm`,
      progressRatio: Math.min(1, skinDoneCount / 4),
      detail: `${counts.faceTouches} face-touch slip${counts.faceTouches === 1 ? '' : 's'}`,
      recoveryFixId: 'fix_hands_off_rinse'
    },
    {
      id: 'hair_scalp',
      name: 'Hair & Scalp',
      shortName: 'Hair',
      accentToken: 'sage',
      status: !hair.washDue && !hair.pillowcaseDue ? 'done' : counts.scalpTouches >= 2 ? 'alert' : 'due',
      progressText: hair.washDue ? 'Wash due' : 'Cadence OK',
      progressRatio: (Number(!hair.washDue) + Number(!hair.pillowcaseDue)) / 2,
      detail: hair.pillowcaseDue
        ? 'Pillowcase swap due'
        : `Wash every ${rules.hairWashEveryDays}d · Pillow every ${rules.pillowcaseEveryDays}d`,
      recoveryFixId: 'fix_scalp_pillowcase'
    },
    {
      id: 'oral_hygiene',
      name: 'Oral Hygiene',
      shortName: 'Oral',
      accentToken: 'teal',
      status: statusFromRatio(oralDoneCount / 4),
      progressText: `${oralDoneCount}/4 oral steps`,
      progressRatio: Math.min(1, oralDoneCount / 4),
      detail: state.oral.pmBrush ? 'Strict night brush complete' : 'Night brush required before bed',
      recoveryFixId: 'fix_quick_brush_60s'
    },
    {
      id: 'sleep_phone',
      name: 'Sleep & Phone',
      shortName: 'Sleep',
      accentToken: 'clay',
      status: statusFromRatio(sleepDoneCount / 3),
      progressText: `${sleepDoneCount}/3 sleep anchors`,
      progressRatio: Math.min(1, sleepDoneCount / 3),
      detail: `${state.sleep.firstPickupBlocked} morning pickup${state.sleep.firstPickupBlocked === 1 ? '' : 's'} blocked`,
      recoveryFixId: 'fix_phone_down_478'
    },
    {
      id: 'stress_focus',
      name: 'Stress & Focus',
      shortName: 'Focus',
      accentToken: 'sage',
      status: statusFromRatio(counts.breathingSessions / 1),
      progressText: `${counts.breathingSessions} reset${counts.breathingSessions === 1 ? '' : 's'} today`,
      progressRatio: Math.min(1, counts.breathingSessions / 1),
      detail: `${counts.pausesResisted} urge${counts.pausesResisted === 1 ? '' : 's'} paused & resisted`,
      recoveryFixId: 'fix_sigh_one_task'
    }
  ];

  return summaries;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Builds a calm 7-day completion matrix ending on todayIso from real encrypted daily logs.
 * Uses soft intensity tiers (0..3) rather than binary pass/fail red streak shaming.
 */
export function buildWeeklyGrid(
  logsByIsoDate: Record<string, DailyLogPayload | undefined>,
  state: StatePayload,
  rules: RulesPayload,
  todayIso: string
): WeeklyGridCell[] {
  const safeIso = isValidIsoDate(todayIso) ? todayIso : state.dateKey;
  const [y, m, d] = safeIso.split('-').map((n) => Number.parseInt(n, 10));
  const cells: WeeklyGridCell[] = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(Date.UTC(y, m - 1, d - offset));
    const dateIso = dt.toISOString().slice(0, 10);
    const weekdayLabel = WEEKDAY_SHORT[dt.getUTCDay()] ?? 'Day';
    const isToday = offset === 0;

    let completedPillars = 0;
    if (isToday) {
      completedPillars = countCorePillarsHit(state, rules);
      const todayLog = logsByIsoDate[dateIso];
      if (todayLog && computeCountsFromLog(todayLog).breathingSessions > 0) {
        completedPillars = Math.min(10, completedPillars + 1);
      }
    } else {
      const log = logsByIsoDate[dateIso];
      if (log && log.events.length > 0) {
        const pillarsDone = new Set<string>();
        for (const ev of log.events) {
          if (ev.type === 'habit_done' || ev.type === 'recovery_done' || ev.type === 'pause_resisted') {
            pillarsDone.add(ev.pillar);
          }
        }
        completedPillars = pillarsDone.size;
      }
    }

    let intensity: 0 | 1 | 2 | 3 = 0;
    if (completedPillars >= 7) intensity = 3;
    else if (completedPillars >= 4) intensity = 2;
    else if (completedPillars >= 1) intensity = 1;

    cells.push({
      dateIso,
      weekdayLabel,
      completedPillars,
      totalTracked: 10,
      intensity,
      isToday
    });
  }
  return cells;
}
