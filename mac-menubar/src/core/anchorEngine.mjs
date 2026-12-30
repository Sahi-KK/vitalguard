/**
 * VitalGuard MacBook Menu-Bar Pure Anchor & Reminder Engine
 * Zero electron imports. Evaluates IST schedules, 10 habit pillars, quiet mode,
 * 20-20-20 eye timer, 60m/120m sit streak, hydration, skin/hair/oral/sleep cues.
 */

import {
  CATALOG,
  DEFAULT_TIMEZONE,
  diffCalendarDays,
  formatIstTime12h,
  getAnchorPhase,
  getCoachTemplate,
  getGlowUpDayAndPhase,
  getIstDayOfWeek,
  getIstIsoDate,
  getIstMinutesOfDay,
  getRecoveryFix,
  isTimeInWindow,
  parseHHMM
} from '../vendor/lib/index.mjs';

export const DEFAULT_ANCHORS = Object.freeze({
  wake: CATALOG.anchors?.wake ?? '08:00',
  eatStart: CATALOG.anchors?.eatStart ?? '09:00',
  eatEnd: CATALOG.anchors?.eatEnd ?? '21:00',
  windDown: CATALOG.anchors?.windDown ?? '23:15',
  sleep: CATALOG.anchors?.sleep ?? '00:00',
  timezone: CATALOG.anchors?.timezone ?? DEFAULT_TIMEZONE
});

export const QUIET_PRESETS_MIN = Object.freeze([30, 60, 90]);
export const EYE_INTERVAL_MS = 20 * 60_000;
export const SIT_WARN_MS = 60 * 60_000;
export const SIT_STRICT_MS = 120 * 60_000;
export const HYDRATION_INTERVAL_MS = 90 * 60_000;
export const SNOOZE_DURATION_MS = 10 * 60_000;

const DEFAULT_COOLDOWN_MS = 30 * 60_000;

/**
 * Returns an inactive class/meeting quiet mode record.
 */
export function createQuietModeState() {
  return {
    active: false,
    untilMs: null,
    startedAtMs: null,
    label: 'Class / Meeting'
  };
}

/**
 * Starts quiet mode for `durationMin` minutes (clamped 1..240). Passing 0 clears it.
 * @param {number} nowMs
 * @param {number} durationMin
 * @param {string} [label='Class / Meeting']
 */
export function startQuietMode(nowMs, durationMin, label = 'Class / Meeting') {
  const safeMin = Math.round(Number(durationMin));
  if (!Number.isFinite(safeMin) || safeMin <= 0) {
    return createQuietModeState();
  }
  const clamped = Math.min(240, safeMin);
  return {
    active: true,
    startedAtMs: nowMs,
    untilMs: nowMs + clamped * 60_000,
    label: String(label || 'Class / Meeting').slice(0, 40)
  };
}

/**
 * Checks whether manual quiet mode is still active at `nowMs`.
 * @param {{ active?: boolean, untilMs?: number | null } | null | undefined} quietState
 * @param {number} nowMs
 * @returns {boolean}
 */
export function isQuietModeActive(quietState, nowMs) {
  if (!quietState || !quietState.active) return false;
  if (quietState.untilMs === null || quietState.untilMs === undefined) return true;
  return Number.isFinite(quietState.untilMs) && nowMs < quietState.untilMs;
}

/**
 * Remaining whole minutes in manual quiet mode (0 when expired/inactive).
 * @param {{ active?: boolean, untilMs?: number | null } | null | undefined} quietState
 * @param {number} nowMs
 * @returns {number}
 */
export function getQuietModeRemainingMin(quietState, nowMs) {
  if (!isQuietModeActive(quietState, nowMs) || quietState.untilMs === null) return 0;
  return Math.max(1, Math.ceil((quietState.untilMs - nowMs) / 60_000));
}

/**
 * Checks whether `nowMs` falls inside any configured recurring quietHours window.
 * @param {number} nowMs
 * @param {{ anchors?: { timezone?: string }, quietHours?: Array<{ days: number[], start: string, end: string }> }} rules
 * @returns {boolean}
 */
export function isScheduledQuietHour(nowMs, rules) {
  const tz = rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const list = Array.isArray(rules?.quietHours) ? rules.quietHours : [];
  if (list.length === 0) return false;
  const day = getIstDayOfWeek(nowMs, tz);
  const nowMin = getIstMinutesOfDay(nowMs, tz);
  return list.some((window) => {
    if (!window || !Array.isArray(window.days) || !window.days.includes(day)) return false;
    try {
      return isTimeInWindow(nowMin, window.start, window.end);
    } catch {
      return false;
    }
  });
}

/**
 * Computes calm completion summary across all 10 habit pillars.
 * @param {any} state
 * @param {any} rules
 * @param {number} [nowMs=Date.now()]
 * @param {{ events?: Array<{ pillar?: string, type?: string }> } | null} [todayLog=null]
 */
export function computeHabitSummary(state, rules, nowMs = Date.now(), todayLog = null) {
  const tz = rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const todayIso = getIstIsoDate(nowMs, tz);
  const waterTargetMl = Number.isInteger(rules?.waterTargetMl) ? rules.waterTargetMl : 2500;
  const stepsTarget = Number.isInteger(rules?.stepsTarget) ? rules.stepsTarget : 8000;
  const hairCadence = Number.isInteger(rules?.hairWashEveryDays) ? rules.hairWashEveryDays : 3;
  const pillowCadence = Number.isInteger(rules?.pillowcaseEveryDays) ? rules.pillowcaseEveryDays : 7;

  const daysSinceWash =
    state?.hair?.lastWashDate ? diffCalendarDays(state.hair.lastWashDate, todayIso) : hairCadence;
  const daysSincePillow =
    state?.hair?.lastPillowcaseDate ? diffCalendarDays(state.hair.lastPillowcaseDate, todayIso) : pillowCadence;

  const stressDone =
    Boolean(state?.stressFocusDoneToday) ||
    Boolean(
      Array.isArray(todayLog?.events) &&
        todayLog.events.some(
          (ev) => ev?.pillar === 'stress_focus' && (ev.type === 'recovery_done' || ev.type === 'habit_done')
        )
    );

  const pillarStatuses = {
    eating_snacking: Boolean(state?.meals?.breakfast && (state?.meals?.lunch || state?.meals?.dinner)),
    hydration: (state?.waterMl ?? 0) >= waterTargetMl,
    fitness_mobility: Boolean(state?.workout?.completedToday) || (state?.steps ?? 0) >= stepsTarget,
    posture_breaks: (state?.posture?.standBreaks ?? 0) >= 2,
    eye_care_screen: (state?.eyeCare?.breaksCompleted ?? 0) >= 3,
    face_skin_lip: Boolean(state?.skincare?.amDone && state?.skincare?.pmDone),
    hair_scalp: daysSinceWash < hairCadence && daysSincePillow < pillowCadence,
    oral_hygiene: Boolean(state?.oral?.amBrush && state?.oral?.pmBrush),
    sleep_phone: Boolean(state?.sleep?.wakeCompletedAtMs !== null) && Boolean(state?.sleep?.windDownStarted),
    stress_focus: stressDone
  };

  const completedCount = Object.values(pillarStatuses).filter(Boolean).length;
  const waterMl = Math.max(0, state?.waterMl ?? 0);
  const waterPct = Math.min(100, Math.round((waterMl / Math.max(1, waterTargetMl)) * 100));

  const glowUpStartIso = rules?.glowUpStartDate ?? todayIso;
  const glowUp = getGlowUpDayAndPhase(glowUpStartIso, todayIso);

  return {
    completedCount,
    totalPillars: 10,
    pillarStatuses,
    waterMl,
    waterTargetMl,
    waterPct,
    steps: Math.max(0, state?.steps ?? 0),
    stepsTarget,
    daysSinceWash,
    daysSincePillow,
    hairWashDue: daysSinceWash >= hairCadence,
    pillowcaseDue: daysSincePillow >= pillowCadence,
    glowUpDay: state?.glowUpDay ?? glowUp.glowUpDay,
    glowUpPhaseLabel: glowUp.phaseLabel
  };
}

/**
 * Formats the menu-bar title cleanly, obeying privacy mode (empty string = icon-only).
 * @param {{ completedCount: number, totalPillars: number }} summary
 * @param {number} nextEyeBreakMin
 * @param {{ privacyHideTitle?: boolean, locked?: boolean, quietRemainingMin?: number }} [options]
 * @returns {string}
 */
export function formatTrayTitle(summary, nextEyeBreakMin, options = {}) {
  if (options.privacyHideTitle || options.locked) {
    return '';
  }
  const done = Number.isInteger(summary?.completedCount) ? summary.completedCount : 0;
  const total = Number.isInteger(summary?.totalPillars) ? summary.totalPillars : 10;
  if (options.quietRemainingMin && options.quietRemainingMin > 0) {
    return `Q ${options.quietRemainingMin}m · ${done}/${total}`;
  }
  const eyeMins = Math.max(0, Math.ceil(Number.isFinite(nextEyeBreakMin) ? nextEyeBreakMin : 20));
  return `${done}/${total} · ${eyeMins}m`;
}

/**
 * Returns remaining whole minutes until the next break milestone.
 * @param {number} elapsedMs
 * @param {number} intervalMs
 * @returns {number}
 */
export function remainingMinutes(elapsedMs, intervalMs) {
  const safeElapsed = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  const remainMs = Math.max(0, intervalMs - safeElapsed);
  return Math.ceil(remainMs / 60_000);
}

/**
 * Checks cooldown and snooze guard for a template ID.
 */
function isSuppressedByTiming(templateId, nowMs, reminderBook, cooldownMs = DEFAULT_COOLDOWN_MS) {
  const entry = reminderBook?.[templateId];
  if (!entry) return false;
  if (Number.isFinite(entry.snoozedUntilMs) && nowMs < entry.snoozedUntilMs) return true;
  if (Number.isFinite(entry.lastShownMs) && nowMs - entry.lastShownMs < cooldownMs) return true;
  return false;
}

/**
 * Evaluates all IST anchors, timers, skincare/hair/oral cadences, and active custom rules.
 * Pure function: does not mutate inputs.
 *
 * @param {{
 *   nowMs: number,
 *   state: any,
 *   rules: any,
 *   idleState: {
 *     timersPaused?: boolean,
 *     eyeActiveMs?: number,
 *     sitActiveMs?: number,
 *     hydrationActiveMs?: number
 *   },
 *   quietState?: { active?: boolean, untilMs?: number | null },
 *   reminderBook?: Record<string, { lastShownMs?: number, snoozedUntilMs?: number, snoozeCount?: number }>,
 *   pendingTriggers?: Array<{ triggerCode: string, pillar: string, severity: string, templateId: string, tsMs: number }>
 * }} ctx
 */
export function evaluateDueReminders(ctx) {
  const {
    nowMs,
    state,
    rules,
    todayLog = null,
    idleState = {},
    quietState = createQuietModeState(),
    reminderBook = {},
    pendingTriggers = []
  } = ctx;

  const anchors = { ...DEFAULT_ANCHORS, ...(rules?.anchors ?? {}) };
  const tz = anchors.timezone || DEFAULT_TIMEZONE;
  const nowMin = getIstMinutesOfDay(nowMs, tz);
  const dayOfWeek = getIstDayOfWeek(nowMs, tz);
  const timeLabel = formatIstTime12h(nowMs, tz);
  const phaseInfo = getAnchorPhase(nowMin, anchors);
  const summary = computeHabitSummary(state, rules, nowMs, todayLog);

  const manualQuiet = isQuietModeActive(quietState, nowMs);
  const quietRemainingMin = manualQuiet ? getQuietModeRemainingMin(quietState, nowMs) : 0;
  const scheduledQuiet = isScheduledQuietHour(nowMs, rules);
  const quietActive = manualQuiet || scheduledQuiet;
  const timersPaused = Boolean(idleState.timersPaused);

  const eyeActiveMs = Math.max(0, idleState.eyeActiveMs ?? 0);
  const sitActiveMs = Math.max(0, idleState.sitActiveMs ?? 0);
  const hydrationActiveMs = Math.max(0, idleState.hydrationActiveMs ?? 0);
  const nextEyeBreakMin = remainingMinutes(eyeActiveMs, EYE_INTERVAL_MS);
  const nextSitBreakMin = remainingMinutes(sitActiveMs, SIT_WARN_MS);

  const due = [];
  const pushTemplate = (templateId, reasonCode, cooldownMs = DEFAULT_COOLDOWN_MS, extraVars = {}) => {
    if (isSuppressedByTiming(templateId, nowMs, reminderBook, cooldownMs)) return;
    const vars = {
      timeLabel,
      waterMl: summary.waterMl,
      waterTargetMl: summary.waterTargetMl,
      steps: summary.steps,
      stepsTarget: summary.stepsTarget,
      glowUpDay: summary.glowUpDay,
      daysSinceWash: summary.daysSinceWash,
      daysSincePillowcase: summary.daysSincePillow,
      ...extraVars
    };
    const coach = getCoachTemplate(templateId, vars);
    due.push({
      reasonCode,
      templateId,
      pillar: coach.pillar,
      severity: coach.severity,
      title: coach.title,
      body: coach.body,
      why: coach.why,
      consequence: coach.consequence,
      actions: coach.actions,
      actionDescriptors: coach.actionDescriptors,
      allowSnooze: coach.allowSnooze,
      maxSnoozes: coach.maxSnoozes,
      recoveryFix: coach.recoveryFix,
      pauseSeconds: coach.pauseSeconds,
      swapTags: coach.swapTags
    });
  };

  // Strict watchdog triggers coming from appWatchlist (already stripped of raw bundle IDs)
  for (const trg of pendingTriggers) {
    if (trg?.templateId && CATALOG.coachTemplates?.[trg.templateId]) {
      pushTemplate(trg.templateId, trg.triggerCode, 15 * 60_000);
    }
  }

  // Morning wake mission & first-pickup-in-bed guard
  if (phaseInfo.phase === 'wake_morning' && state?.sleep?.wakeCompletedAtMs === null) {
    pushTemplate('sleep_wake_mission', 'wake_mission_due', 10 * 60_000);
  }
  if (phaseInfo.isFirstPickupGuard && state?.sleep?.wakeCompletedAtMs === null) {
    pushTemplate('sleep_first_pickup_guard', 'first_pickup_guard', 15 * 60_000);
  }

  // Eating window / breakfast anti-skip / post-9 PM lock
  if (phaseInfo.isBreakfastOverdueWindow && !state?.meals?.breakfast) {
    pushTemplate('eat_breakfast_missed', 'breakfast_overdue', 30 * 60_000);
  }
  const lateNightHardMin = parseHHMM(CATALOG.anchors?.lateNightHardCurfew ?? '22:00');
  const eatEndMin = parseHHMM(anchors.eatEnd);
  if (
    phaseInfo.isLateNightEatingLock &&
    (nowMin >= eatEndMin || nowMin < parseHHMM('04:00')) &&
    !state?.meals?.lateNightLocked
  ) {
    pushTemplate(
      'eat_late_night_lock',
      nowMin >= lateNightHardMin || nowMin < parseHHMM('04:00') ? 'late_night_hard_lock' : 'eating_window_closed',
      60 * 60_000
    );
  }

  // Sleep wind-down (11:15 PM) & curfew (12:00 AM)
  if (phaseInfo.phase === 'wind_down' && !state?.sleep?.windDownStarted) {
    pushTemplate('sleep_wind_down_2315', 'wind_down_due', 20 * 60_000);
  } else if (phaseInfo.phase === 'sleep_curfew' && nowMin < parseHHMM('03:30')) {
    pushTemplate('sleep_doomscroll_lock', 'sleep_curfew_active', 20 * 60_000);
  }

  // Oral hygiene AM & strict PM night brushing
  if ((phaseInfo.phase === 'wake_morning' || phaseInfo.phase === 'morning_fuel') && !state?.oral?.amBrush) {
    pushTemplate('oral_am', 'oral_am_due', 45 * 60_000);
  }
  const strictOralStart = parseHHMM('22:30');
  if (!state?.oral?.pmBrush && (phaseInfo.phase === 'wind_down' || nowMin >= strictOralStart || nowMin < parseHHMM('02:30'))) {
    pushTemplate('oral_night_strict', 'oral_night_strict_due', 20 * 60_000);
  }

  // AM/PM Skincare & afternoon SPF reapply
  if ((phaseInfo.phase === 'morning_fuel' || (phaseInfo.phase === 'wake_morning' && state?.oral?.amBrush)) && !state?.skincare?.amDone) {
    pushTemplate('skin_am', 'skin_am_due', 60 * 60_000);
  }
  if (phaseInfo.isSpfReapplyWindow && !state?.skincare?.spfReapplied) {
    pushTemplate('skin_spf_reapply', 'skin_spf_reapply_due', 60 * 60_000);
  }
  if ((phaseInfo.phase === 'evening_lock' || phaseInfo.phase === 'wind_down') && !state?.skincare?.pmDone) {
    pushTemplate('skin_pm', 'skin_pm_due', 60 * 60_000);
  }

  // Hair wash & weekly pillowcase cadence (morning or evening 7:00 PM–11:30 PM IST check)
  const isEveningCareWindow =
    phaseInfo.phase === 'evening_lock' || isTimeInWindow(nowMin, '19:00', '23:30');
  if (summary.hairWashDue && (phaseInfo.phase === 'morning_fuel' || isEveningCareWindow)) {
    pushTemplate('hair_wash_due', 'hair_wash_due', 4 * 60 * 60_000);
  }
  if (summary.pillowcaseDue && (phaseInfo.phase === 'morning_fuel' || isEveningCareWindow)) {
    pushTemplate('hair_pillowcase_due', 'hair_pillowcase_due', 6 * 60 * 60_000);
  }

  // Active screen/desk timers (NEVER fire when paused by idle/sleep!)
  if (!timersPaused) {
    if (eyeActiveMs >= EYE_INTERVAL_MS) {
      pushTemplate('eye_20_20_20', 'eye_break_20m', 18 * 60_000);
    }
    if (sitActiveMs >= SIT_STRICT_MS) {
      pushTemplate('posture_sit_120m_strict', 'sit_streak_120m', 20 * 60_000);
    } else if (sitActiveMs >= SIT_WARN_MS) {
      pushTemplate('posture_sit_60m', 'sit_streak_60m', 30 * 60_000);
    }
    if (hydrationActiveMs >= HYDRATION_INTERVAL_MS && summary.waterMl < summary.waterTargetMl) {
      pushTemplate('hydration_due', 'hydration_interval_90m', 45 * 60_000);
    }
  }

  // Custom rules_v1 time-window / interval rules (syncs seamlessly across devices!)
  const customRules = Array.isArray(rules?.customRules) ? rules.customRules : [];
  for (const rule of customRules) {
    if (!rule || rule.deleted || !rule.enabled) continue;
    if (rule.triggerType !== 'time_window' || !rule.schedule) continue;
    if (!Array.isArray(rule.schedule.days) || !rule.schedule.days.includes(dayOfWeek)) continue;
    let inWindow = false;
    try {
      inWindow = isTimeInWindow(nowMin, rule.schedule.start, rule.schedule.end);
    } catch {
      inWindow = false;
    }
    if (!inWindow) continue;
    const ruleCooldownMs = Math.max(5, rule.cooldownMin ?? 60) * 60_000;
    const syntheticId = `custom:${rule.id}`;
    if (!isSuppressedByTiming(syntheticId, nowMs, reminderBook, ruleCooldownMs)) {
      due.push({
        reasonCode: 'custom_rule',
        templateId: syntheticId,
        pillar: rule.pillar,
        severity: rule.severity,
        title: rule.title,
        body: rule.promptMessage || 'Check your custom VitalGuard rule.',
        why: 'User-configured rule inside rules_v1.',
        consequence: 'Staying consistent locks in your 90-day rhythm.',
        actions: ['DONE', 'SNOOZE_10M'],
        actionDescriptors: [
          { id: 'DONE', label: 'Done' },
          { id: 'SNOOZE_10M', label: 'Snooze 10m' }
        ],
        allowSnooze: rule.severity !== 'strict',
        maxSnoozes: rule.severity === 'strict' ? 0 : 2,
        recoveryFix: { id: 'custom_fix', title: 'Recovery Fix', action: rule.recoveryFix || 'Reset and move forward.' },
        pauseSeconds: rule.pauseSeconds ?? 0,
        swapTags: []
      });
    }
  }

  // Quiet mode suppresses non-critical popup delivery while keeping computed status for popover.
  const deliverable = quietActive ? [] : due;
  const severityRank = { strict: 3, firm: 2, gentle: 1 };
  deliverable.sort((a, b) => (severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0));

  return {
    nowMs,
    timeLabel,
    phase: phaseInfo.phase,
    phaseLabel: phaseInfo.label,
    isCurfew: phaseInfo.isCurfew,
    isEatingWindow: phaseInfo.isEatingWindow,
    isLateNightEatingLock: phaseInfo.isLateNightEatingLock,
    quietActive,
    quietRemainingMin,
    timersPaused,
    nextEyeBreakMin,
    nextSitBreakMin,
    summary,
    dueReminders: deliverable,
    suppressedCount: quietActive ? due.length : 0
  };
}

/**
 * Formats a native notification payload while obeying lock-screen privacy toggle.
 * @param {any} reminder
 * @param {{ privacyHideDetails?: boolean, locked?: boolean }} [options]
 */
export function buildNotificationPayload(reminder, options = {}) {
  if (options.privacyHideDetails && options.locked) {
    return {
      templateId: reminder?.templateId ?? 'generic',
      pillar: reminder?.pillar ?? 'stress_focus',
      title: 'VitalGuard reminder ready',
      body: 'Unlock your menu-bar popover to view details.',
      actions: [],
      allowSnooze: false,
      severity: 'gentle',
      recoveryFix: null,
      redacted: true
    };
  }

  const actions = Array.isArray(reminder?.actions) ? reminder.actions : ['DONE', 'SNOOZE_10M'];
  const macActions = [];
  if (actions.includes('DONE')) macActions.push({ id: 'DONE', text: 'Done' });
  if (reminder?.allowSnooze && actions.includes('SNOOZE_10M')) macActions.push({ id: 'SNOOZE_10M', text: 'Snooze 10m' });
  macActions.push({ id: 'RECOVERY_FIX', text: 'Recovery Fix' });

  return {
    templateId: reminder?.templateId ?? 'generic',
    pillar: reminder?.pillar ?? 'stress_focus',
    title: String(reminder?.title ?? 'VitalGuard check-in').slice(0, 120),
    body: String(reminder?.body ?? 'Check your active habit anchor.').slice(0, 280),
    actions: macActions.slice(0, 3),
    allowSnooze: Boolean(reminder?.allowSnooze),
    severity: reminder?.severity ?? 'firm',
    recoveryFix: reminder?.recoveryFix ?? getRecoveryFix(reminder?.pillar),
    redacted: false
  };
}

/**
 * Records a snooze decision in reminderBook respecting maxSnoozes (never lets strict curfews snooze endlessly).
 */
export function recordSnooze(reminderBook, templateId, nowMs, maxSnoozes = 2) {
  const prev = reminderBook?.[templateId] ?? { snoozeCount: 0, lastShownMs: 0, snoozedUntilMs: 0 };
  if (maxSnoozes <= 0 || (prev.snoozeCount ?? 0) >= maxSnoozes) {
    return { allowed: false, book: reminderBook };
  }
  return {
    allowed: true,
    book: {
      ...reminderBook,
      [templateId]: {
        ...prev,
        snoozeCount: (prev.snoozeCount ?? 0) + 1,
        snoozedUntilMs: nowMs + SNOOZE_DURATION_MS
      }
    }
  };
}

/**
 * Records that a reminder notification was displayed so cooldowns prevent spamming.
 */
export function markReminderShown(reminderBook, templateId, nowMs) {
  const prev = reminderBook?.[templateId] ?? { snoozeCount: 0, lastShownMs: 0, snoozedUntilMs: 0 };
  return {
    ...reminderBook,
    [templateId]: {
      ...prev,
      lastShownMs: nowMs
    }
  };
}

function makeEventId(prefix, nowMs) {
  const rand = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  return `${prefix}_${nowMs}_${rand}`.slice(0, 80);
}

/**
 * Applies a user quick action immutably to `state` and `dailyLog`, producing schema-valid objects.
 * @param {any} state
 * @param {any} dailyLog
 * @param {{ action: string, pillar?: string, trigger?: string, note?: string, amountMl?: number }} input
 * @param {number} [nowMs=Date.now()]
 * @param {'mac-menubar' | 'web' | 'android' | 'mac-extension'} [sourceDevice='mac-menubar']
 */
export function applyQuickAction(state, dailyLog, input, nowMs = Date.now(), sourceDevice = 'mac-menubar') {
  const nextState = structuredClone(state);
  const nextLog = structuredClone(dailyLog);
  const tz = nextLog?.timezone ?? DEFAULT_TIMEZONE;
  const todayIso = getIstIsoDate(nowMs, tz);
  nextState.updatedAtMs = nowMs;

  const pushEvent = (pillar, type, trigger, severity = 'gentle', note = undefined) => {
    const ev = {
      eventId: makeEventId(type, nowMs),
      tsMs: nowMs,
      pillar,
      type,
      trigger: String(trigger).slice(0, 64),
      sourceDevice,
      severity
    };
    if (note && String(note).trim().length > 0) {
      ev.note = String(note).trim().slice(0, 240);
    }
    if (!Array.isArray(nextLog.events)) nextLog.events = [];
    nextLog.events.push(ev);
    if (nextLog.events.length > 1000) {
      nextLog.events = nextLog.events.slice(nextLog.events.length - 1000);
    }
  };

  let recoveryFix = null;
  let resetTimer = null;

  switch (input.action) {
    case 'water_250':
    case 'water_500': {
      const add = input.action === 'water_500' ? 500 : (input.amountMl ?? 250);
      nextState.waterMl = Math.min(20_000, (nextState.waterMl ?? 0) + add);
      pushEvent('hydration', 'habit_done', input.action, 'gentle', `+${add} ml water`);
      resetTimer = 'hydration';
      break;
    }
    case 'hands_off_face':
      pushEvent('face_skin_lip', 'pause_resisted', 'hands_off_face', 'firm', input.note);
      recoveryFix = getRecoveryFix('face_skin_lip');
      break;
    case 'hands_off_scalp':
      pushEvent('hair_scalp', 'pause_resisted', 'hands_off_scalp', 'gentle', input.note);
      recoveryFix = getRecoveryFix('hair_scalp');
      break;
    case 'lip_balm':
      nextState.skincare.lipBalmCount = (nextState.skincare.lipBalmCount ?? 0) + 1;
      pushEvent('face_skin_lip', 'habit_done', 'lip_balm', 'gentle');
      break;
    case 'eye_break_done':
      nextState.eyeCare.breaksCompleted = (nextState.eyeCare.breaksCompleted ?? 0) + 1;
      pushEvent('eye_care_screen', 'habit_done', 'eye_20_20_20', 'gentle');
      resetTimer = 'eye';
      break;
    case 'stand_break_done':
      nextState.posture.standBreaks = (nextState.posture.standBreaks ?? 0) + 1;
      pushEvent('posture_breaks', 'habit_done', 'stand_stretch_break', 'gentle');
      resetTimer = 'sit';
      break;
    case 'meal_breakfast':
      nextState.meals.breakfast = true;
      pushEvent('eating_snacking', 'habit_done', 'meal_breakfast', 'gentle');
      break;
    case 'meal_lunch':
      nextState.meals.lunch = true;
      pushEvent('eating_snacking', 'habit_done', 'meal_lunch', 'gentle');
      break;
    case 'meal_dinner':
      nextState.meals.dinner = true;
      pushEvent('eating_snacking', 'habit_done', 'meal_dinner', 'gentle');
      break;
    case 'toggle_late_night_lock':
      nextState.meals.lateNightLocked = !nextState.meals.lateNightLocked;
      pushEvent('eating_snacking', 'habit_done', 'late_night_lock_toggle', 'firm');
      break;
    case 'skin_am':
      nextState.skincare.amDone = true;
      pushEvent('face_skin_lip', 'habit_done', 'skin_am', 'gentle');
      break;
    case 'skin_spf':
      nextState.skincare.spfReapplied = true;
      pushEvent('face_skin_lip', 'habit_done', 'skin_spf_reapply', 'gentle');
      break;
    case 'skin_post_workout':
      nextState.skincare.postWorkoutWash = true;
      pushEvent('face_skin_lip', 'habit_done', 'skin_post_workout', 'gentle');
      break;
    case 'skin_pm':
      nextState.skincare.pmDone = true;
      pushEvent('face_skin_lip', 'habit_done', 'skin_pm', 'gentle');
      break;
    case 'oral_am':
      nextState.oral.amBrush = true;
      pushEvent('oral_hygiene', 'habit_done', 'oral_am', 'gentle');
      break;
    case 'oral_tongue':
      nextState.oral.tongueClean = true;
      pushEvent('oral_hygiene', 'habit_done', 'oral_tongue', 'gentle');
      break;
    case 'oral_pm':
      nextState.oral.pmBrush = true;
      pushEvent('oral_hygiene', 'habit_done', 'oral_pm_strict', 'strict');
      break;
    case 'oral_floss':
      nextState.oral.floss = true;
      pushEvent('oral_hygiene', 'habit_done', 'oral_floss', 'gentle');
      break;
    case 'hair_wash':
      nextState.hair.lastWashDate = todayIso;
      pushEvent('hair_scalp', 'habit_done', 'hair_wash', 'gentle');
      break;
    case 'hair_pillowcase':
      nextState.hair.lastPillowcaseDate = todayIso;
      pushEvent('hair_scalp', 'habit_done', 'hair_pillowcase', 'gentle');
      break;
    case 'wake_mission_done':
      if (nextState.sleep.wakeCompletedAtMs === null) {
        nextState.sleep.wakeCompletedAtMs = nowMs;
      }
      pushEvent('sleep_phone', 'habit_done', 'wake_mission_done', 'firm');
      break;
    case 'wind_down_start':
      nextState.sleep.windDownStarted = true;
      pushEvent('sleep_phone', 'habit_done', 'wind_down_started', 'firm');
      break;
    case 'workout_done':
      nextState.workout.completedToday = true;
      nextState.workout.lastCompletedDate = todayIso;
      nextState.workout.missedStreak = 0;
      pushEvent('fitness_mobility', 'habit_done', 'workout_done', 'firm');
      break;
    case 'breathing_done':
      pushEvent('stress_focus', 'recovery_done', input.trigger || 'breathing_reset', 'gentle', input.note);
      break;
    case 'log_slip': {
      const pillar = input.pillar || 'eating_snacking';
      pushEvent(pillar, 'slip_logged', input.trigger || 'manual_slip', 'firm', input.note);
      recoveryFix = getRecoveryFix(pillar);
      break;
    }
    case 'recovery_done': {
      const pillar = input.pillar || 'stress_focus';
      pushEvent(pillar, 'recovery_done', input.trigger || 'recovery_fix_done', 'gentle', input.note);
      break;
    }
    default:
      throw new RangeError(`Unsupported quick action: ${String(input.action)}`);
  }

  return { state: nextState, dailyLog: nextLog, recoveryFix, resetTimer };
}
