/**
 * VitalGuard Pure IST Anchor Scheduler (zero React/DOM imports, Node 22 erasable TS).
 * Evaluates daily IST anchors, 20-20-20 screen breaks, 60m/120m sit breaks, water intervals,
 * afternoon SPF reapply, night brush curfew, quiet/class mode suppression & auto-resume.
 */

import {
  DEFAULT_TIMEZONE,
  formatHHMM12h,
  getCoachTemplate,
  getAnchorPhase,
  getIstDayOfWeek,
  getIstIsoDate,
  getIstMinutesOfDay,
  isTimeInWindow,
  parseHHMM
} from '../../../shared/lib/index.mjs';
import type {
  AnchorPhaseInfo,
  DailyLogPayload,
  ResolvedCoachTemplate,
  RulesPayload,
  StatePayload
} from '../../../shared/lib/index.mjs';
import {
  computeWaterTarget,
  getHairCadenceStatus,
  getMissedWorkoutEscalation
} from './habitEngine.ts';

export interface QuietModeState {
  active: boolean;
  untilMs: number | null;
  reason: string;
}

export interface ScheduledAlert {
  templateId: string;
  resolved: ResolvedCoachTemplate;
  priority: number;
  bypassesQuiet: boolean;
  suppressedByQuiet: boolean;
  reasonTag: string;
}

export interface AnchorRailItem {
  id: string;
  timeHHMM: string;
  timeLabel: string;
  title: string;
  subtitle: string;
  status: 'past' | 'current' | 'upcoming';
}

export interface ScheduleEvaluation {
  nowMin: number;
  todayIso: string;
  phase: AnchorPhaseInfo;
  isNightDimSuggested: boolean;
  quietActive: boolean;
  quietUntilMs: number | null;
  quietReason: string;
  activeAlerts: ScheduledAlert[];
  rightNow: ScheduledAlert | null;
  anchorRail: AnchorRailItem[];
  timers: {
    nextEyeBreakSec: number;
    nextSitBreakSec: number;
    nextWaterNudgeSec: number;
    nextStrictSitSec: number;
  };
}

export interface ScheduleContext {
  state: StatePayload;
  rules: RulesPayload;
  log: DailyLogPayload | null;
  nowMs: number;
  lastWaterMs: number | null;
  lastEyeBreakMs: number | null;
  lastSitBreakMs: number | null;
  snoozedUntilById?: Record<string, number>;
  snoozeCountById?: Record<string, number>;
  quietMode?: QuietModeState;
  continuousScreenMin?: number;
  continuousSitMin?: number;
  ambientDarkRoom?: boolean;
}

export const WATER_INTERVAL_MS = 90 * 60_000;
export const EYE_BREAK_INTERVAL_MS = 20 * 60_000;
export const SIT_SOFT_INTERVAL_MS = 60 * 60_000;
export const SIT_STRICT_INTERVAL_MS = 120 * 60_000;
export const SNOOZE_DURATION_MS = 10 * 60_000;

export function createDefaultQuietMode(): QuietModeState {
  return { active: false, untilMs: null, reason: '' };
}

export function shouldAutoResumeQuiet(quietMode: QuietModeState | undefined, nowMs: number): boolean {
  if (!quietMode || !quietMode.active) return false;
  if (quietMode.untilMs === null) return false;
  return nowMs >= quietMode.untilMs;
}

export function isInQuietMode(
  quietMode: QuietModeState | undefined,
  rules: RulesPayload,
  nowMs: number
): { active: boolean; untilMs: number | null; reason: string } {
  if (quietMode && quietMode.active) {
    if (quietMode.untilMs === null || nowMs < quietMode.untilMs) {
      return {
        active: true,
        untilMs: quietMode.untilMs,
        reason: quietMode.reason || 'Class / Focus Quiet Mode'
      };
    }
  }

  const tz = rules.anchors.timezone || DEFAULT_TIMEZONE;
  const nowMin = getIstMinutesOfDay(nowMs, tz);
  const dow = getIstDayOfWeek(nowMs, tz);

  for (const win of rules.quietHours) {
    const matchesDay = win.days.length === 0 || win.days.includes(dow);
    if (matchesDay && isTimeInWindow(nowMin, win.start, win.end)) {
      return {
        active: true,
        untilMs: null,
        reason: win.label || `Scheduled quiet (${formatHHMM12h(win.start)}–${formatHHMM12h(win.end)})`
      };
    }
  }
  return { active: false, untilMs: null, reason: '' };
}

export function buildAnchorRail(nowMin: number, rules: RulesPayload, state: StatePayload): AnchorRailItem[] {
  const { wake, eatStart, eatEnd, windDown, sleep } = rules.anchors;
  const raw: Array<{ id: string; timeHHMM: string; endHHMM: string; title: string; subtitle: string; done?: boolean }> = [
    {
      id: 'wake',
      timeHHMM: wake,
      endHHMM: eatStart,
      title: 'Wake Mission',
      subtitle: 'Light + water before phone',
      done: state.sleep.wakeCompletedAtMs !== null
    },
    {
      id: 'eat_start',
      timeHHMM: eatStart,
      endHHMM: '11:30',
      title: 'Eating Opens',
      subtitle: 'Breakfast + AM skin + oral',
      done: state.meals.breakfast
    },
    {
      id: 'spf_reapply',
      timeHHMM: '13:30',
      endHHMM: '14:30',
      title: 'SPF 50 Reapply',
      subtitle: 'If outdoors or sunlit window',
      done: state.skincare.spfReapplied
    },
    {
      id: 'eat_end',
      timeHHMM: eatEnd,
      endHHMM: windDown,
      title: 'Kitchen Lock',
      subtitle: 'No late-night cravings/orders',
      done: state.meals.lateNightLocked
    },
    {
      id: 'wind_down',
      timeHHMM: windDown,
      endHHMM: sleep === '00:00' ? '23:59' : sleep,
      title: 'Wind-Down',
      subtitle: 'Dim mode + PM skin + night brush',
      done: state.sleep.windDownStarted && state.oral.pmBrush
    },
    {
      id: 'sleep',
      timeHHMM: sleep,
      endHHMM: wake,
      title: 'Lights Out',
      subtitle: 'Phone away · 8h target',
      done: state.sleep.lastSleepAnchorHit === state.dateKey
    }
  ];

  return raw.map((item) => {
    const startMin = parseHHMM(item.timeHHMM);
    const inWin = isTimeInWindow(nowMin, item.timeHHMM, item.endHHMM);
    let status: 'past' | 'current' | 'upcoming' = 'upcoming';
    if (inWin) {
      status = 'current';
    } else if (item.id === 'sleep') {
      status = nowMin < parseHHMM(wake) ? 'current' : 'upcoming';
    } else if (nowMin >= startMin && !(item.timeHHMM === '00:00')) {
      status = 'past';
    }
    return {
      id: item.id,
      timeHHMM: item.timeHHMM,
      timeLabel: formatHHMM12h(item.timeHHMM),
      title: item.title,
      subtitle: item.done ? `${item.subtitle} · Done` : item.subtitle,
      status
    };
  });
}

function isSnoozed(id: string, snoozedUntilById: Record<string, number> | undefined, nowMs: number): boolean {
  const until = snoozedUntilById?.[id];
  return typeof until === 'number' && until > nowMs;
}

export function snoozeNudge(params: {
  templateId: string;
  snoozedUntilById: Record<string, number>;
  snoozeCountById: Record<string, number>;
  nowMs: number;
}): {
  allowed: boolean;
  reason: string;
  snoozedUntilById: Record<string, number>;
  snoozeCountById: Record<string, number>;
} {
  const tpl = getCoachTemplate(params.templateId);
  if (!tpl.allowSnooze || tpl.maxSnoozes <= 0) {
    return {
      allowed: false,
      reason: 'Strict curfews and non-negotiable anchors cannot be snoozed.',
      snoozedUntilById: params.snoozedUntilById,
      snoozeCountById: params.snoozeCountById
    };
  }
  const used = params.snoozeCountById[params.templateId] ?? 0;
  if (used >= tpl.maxSnoozes) {
    return {
      allowed: false,
      reason: `Max ${tpl.maxSnoozes} snooze${tpl.maxSnoozes === 1 ? '' : 's'} reached for this nudge.`,
      snoozedUntilById: params.snoozedUntilById,
      snoozeCountById: params.snoozeCountById
    };
  }
  return {
    allowed: true,
    reason: 'Snoozed for 10 minutes.',
    snoozedUntilById: {
      ...params.snoozedUntilById,
      [params.templateId]: params.nowMs + SNOOZE_DURATION_MS
    },
    snoozeCountById: {
      ...params.snoozeCountById,
      [params.templateId]: used + 1
    }
  };
}

export function evaluateActiveNudges(ctx: ScheduleContext): ScheduleEvaluation {
  const tz = ctx.rules.anchors.timezone || DEFAULT_TIMEZONE;
  const nowMin = getIstMinutesOfDay(ctx.nowMs, tz);
  const todayIso = getIstIsoDate(ctx.nowMs, tz);
  const phase = getAnchorPhase(nowMin, ctx.rules.anchors);
  const quiet = isInQuietMode(ctx.quietMode, ctx.rules, ctx.nowMs);
  const water = computeWaterTarget(ctx.state, ctx.rules, ctx.log);
  const hair = getHairCadenceStatus(ctx.state, ctx.rules, todayIso);
  const workoutEsc = getMissedWorkoutEscalation(ctx.state);

  const isNightDimSuggested = isTimeInWindow(nowMin, ctx.rules.anchors.windDown, '06:00');
  const alerts: ScheduledAlert[] = [];

  const pushAlert = (
    templateId: string,
    priority: number,
    bypassesQuiet: boolean,
    reasonTag: string,
    templateCtx: Record<string, string | number> = {}
  ): void => {
    if (isSnoozed(templateId, ctx.snoozedUntilById, ctx.nowMs)) return;
    const resolved = getCoachTemplate(templateId, {
      timeLabel: formatHHMM12h(
        `${String(Math.floor(nowMin / 60)).padStart(2, '0')}:${String(nowMin % 60).padStart(2, '0')}`
      ),
      eatEnd: formatHHMM12h(ctx.rules.anchors.eatEnd),
      windDown: formatHHMM12h(ctx.rules.anchors.windDown),
      waterMl: ctx.state.waterMl,
      waterTargetMl: water.totalMl,
      steps: ctx.state.steps,
      stepsTarget: ctx.rules.stepsTarget,
      glowUpDay: ctx.state.glowUpDay,
      daysSinceWash: hair.daysSinceWash ?? ctx.rules.hairWashEveryDays,
      daysSincePillowcase: hair.daysSincePillowcase ?? ctx.rules.pillowcaseEveryDays,
      app: 'food/scroll feed',
      workoutName: ctx.state.workout.workoutId,
      ...templateCtx
    });
    alerts.push({
      templateId,
      resolved,
      priority,
      bypassesQuiet,
      suppressedByQuiet: quiet.active && !bypassesQuiet,
      reasonTag
    });
  };

  // Wake mission & first-pickup-in-bed guard
  if (phase.isFirstPickupGuard && ctx.state.sleep.wakeCompletedAtMs === null) {
    pushAlert('sleep_wake_mission', 98, true, 'wake_anchor');
  }

  // Wind-down & night brush strict curfew (23:15+)
  if (isTimeInWindow(nowMin, ctx.rules.anchors.windDown, '04:00')) {
    if (!ctx.state.oral.pmBrush) {
      pushAlert('oral_night_strict', 100, true, 'oral_curfew');
    }
    if (!ctx.state.sleep.windDownStarted) {
      pushAlert('sleep_wind_down_2315', 94, true, 'wind_down_curfew');
    }
    if (!ctx.state.skincare.pmDone) {
      pushAlert('skin_pm', 82, false, 'pm_skin');
    }
  }

  // Late-night eating lock (past eatEnd, e.g. 21:00–04:00)
  if (phase.isLateNightEatingLock && isTimeInWindow(nowMin, ctx.rules.anchors.eatEnd, '04:00') && !ctx.state.meals.lateNightLocked) {
    pushAlert('eat_late_night_lock', 90, true, 'kitchen_lock');
  }

  // Breakfast overdue guard (10:00–12:00 IST)
  if (phase.isBreakfastOverdueWindow && !ctx.state.meals.breakfast) {
    pushAlert('eat_breakfast_missed', 85, false, 'breakfast_due');
  }

  // Afternoon SPF reapply window (13:30–14:30 IST)
  if (phase.isSpfReapplyWindow && !ctx.state.skincare.spfReapplied) {
    pushAlert('skin_spf_reapply', 78, false, 'spf_window');
  }

  // Morning skincare & oral routines during waking morning
  if (isTimeInWindow(nowMin, ctx.rules.anchors.wake, '12:30')) {
    if (!ctx.state.oral.amBrush) pushAlert('oral_am', 70, false, 'oral_am');
    if (!ctx.state.skincare.amDone) pushAlert('skin_am', 72, false, 'skin_am');
  }

  // Post-workout face wash nudge
  if (ctx.state.workout.completedToday && !ctx.state.skincare.postWorkoutWash) {
    pushAlert('skin_post_workout_wash', 80, false, 'post_workout_skin');
  }

  // Dark-room screen warning
  if (ctx.ambientDarkRoom) {
    pushAlert('eye_dark_room', 92, true, 'dark_room');
  }

  // Continuous screen 20-20-20 break timer
  const eyeElapsedMs =
    ctx.continuousScreenMin !== undefined
      ? ctx.continuousScreenMin * 60_000
      : ctx.lastEyeBreakMs !== null
        ? Math.max(0, ctx.nowMs - ctx.lastEyeBreakMs)
        : 0;
  if (eyeElapsedMs >= EYE_BREAK_INTERVAL_MS && !phase.phase.includes('sleep')) {
    pushAlert('eye_20_20_20', 74, false, 'eye_timer');
  }

  // Continuous sit break watchdogs (60m gentle, 120m strict)
  const sitElapsedMs =
    ctx.continuousSitMin !== undefined
      ? ctx.continuousSitMin * 60_000
      : ctx.lastSitBreakMs !== null
        ? Math.max(0, ctx.nowMs - ctx.lastSitBreakMs)
        : 0;
  if (sitElapsedMs >= SIT_STRICT_INTERVAL_MS) {
    pushAlert('posture_sit_120m_strict', 86, false, 'sit_120m');
  } else if (sitElapsedMs >= SIT_SOFT_INTERVAL_MS) {
    pushAlert('posture_sit_60m', 60, false, 'sit_60m');
  }

  // Water interval nudge
  const waterElapsedMs =
    ctx.lastWaterMs !== null ? Math.max(0, ctx.nowMs - ctx.lastWaterMs) : 0;
  if (
    waterElapsedMs >= WATER_INTERVAL_MS &&
    ctx.state.waterMl < water.totalMl &&
    isTimeInWindow(nowMin, ctx.rules.anchors.wake, ctx.rules.anchors.windDown)
  ) {
    pushAlert('hydration_due', 68, false, 'water_interval');
  }

  // Missed workout escalation
  if (!ctx.state.workout.completedToday && isTimeInWindow(nowMin, '16:00', ctx.rules.anchors.windDown)) {
    if (workoutEsc.level === 'day3_strict') {
      pushAlert('fitness_missed_day3_escalate', 88, true, 'missed_day3');
    } else if (workoutEsc.level === 'day2_mini') {
      pushAlert('fitness_missed_day2', 76, false, 'missed_day2');
    } else {
      pushAlert('fitness_workout_due', 55, false, 'workout_due');
    }
  }

  // Hair & pillowcase cadences (gentle evening check)
  if (isTimeInWindow(nowMin, '18:00', ctx.rules.anchors.windDown)) {
    if (hair.pillowcaseDue) pushAlert('hair_pillowcase_due', 52, false, 'pillowcase_due');
    else if (hair.washDue) pushAlert('hair_wash_due', 50, false, 'hair_wash_due');
  }

  alerts.sort((a, b) => b.priority - a.priority);

  const visibleAlerts = alerts.filter((a) => !a.suppressedByQuiet);
  const rightNow = visibleAlerts[0] ?? null;

  return {
    nowMin,
    todayIso,
    phase,
    isNightDimSuggested,
    quietActive: quiet.active,
    quietUntilMs: quiet.untilMs,
    quietReason: quiet.reason,
    activeAlerts: alerts,
    rightNow,
    anchorRail: buildAnchorRail(nowMin, ctx.rules, ctx.state),
    timers: {
      nextEyeBreakSec: Math.max(0, Math.ceil((EYE_BREAK_INTERVAL_MS - eyeElapsedMs) / 1000)),
      nextSitBreakSec: Math.max(0, Math.ceil((SIT_SOFT_INTERVAL_MS - sitElapsedMs) / 1000)),
      nextStrictSitSec: Math.max(0, Math.ceil((SIT_STRICT_INTERVAL_MS - sitElapsedMs) / 1000)),
      nextWaterNudgeSec: Math.max(0, Math.ceil((WATER_INTERVAL_MS - waterElapsedMs) / 1000))
    }
  };
}
