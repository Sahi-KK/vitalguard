/**
 * VitalGuard Idle, Sleep, Lock-Screen & Auto-Lock State Machine
 * Zero electron imports. Pauses 20-20-20 & posture timers after 2 min idle so waking
 * never fires stale break nags; auto-locks vault key after configured timeout (default 15 min).
 */

export const DEFAULT_PAUSE_AFTER_IDLE_SEC = 120; // 2 minutes
export const DEFAULT_AUTO_LOCK_MINUTES = 15;
export const MAX_TICK_STEP_MS = 60_000;

/**
 * @param {{ pauseAfterIdleSec?: number, autoLockMinutes?: number, nowMs?: number }} [config]
 */
export function createIdleState(config = {}) {
  const pauseAfterIdleSec =
    Number.isInteger(config.pauseAfterIdleSec) && config.pauseAfterIdleSec >= 10
      ? config.pauseAfterIdleSec
      : DEFAULT_PAUSE_AFTER_IDLE_SEC;
  const autoLockMinutes = clampAutoLockMinutes(config.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
  const nowMs = Number.isFinite(config.nowMs) ? config.nowMs : Date.now();

  return {
    locked: true,
    lockReason: 'startup',
    suspended: false,
    screenLocked: false,
    timersPaused: true,
    pauseAfterIdleSec,
    autoLockMinutes,
    autoLockAfterIdleSec: autoLockMinutes * 60,
    eyeActiveMs: 0,
    sitActiveMs: 0,
    hydrationActiveMs: 0,
    lastTickMs: nowMs,
    lastIdleSec: 0,
    idlePauseStartedMs: null
  };
}

/**
 * @param {number} minutes
 * @returns {number}
 */
export function clampAutoLockMinutes(minutes) {
  const n = Math.round(Number(minutes));
  if (!Number.isFinite(n)) return DEFAULT_AUTO_LOCK_MINUTES;
  return Math.max(1, Math.min(120, n));
}

/**
 * Updates configurable idle timeout settings without leaking unlocked state.
 */
export function updateIdleConfig(state, { autoLockMinutes, pauseAfterIdleSec } = {}) {
  const nextAutoMin =
    autoLockMinutes !== undefined ? clampAutoLockMinutes(autoLockMinutes) : state.autoLockMinutes;
  const nextPauseSec =
    pauseAfterIdleSec !== undefined && Number.isInteger(pauseAfterIdleSec) && pauseAfterIdleSec >= 10
      ? pauseAfterIdleSec
      : state.pauseAfterIdleSec;
  return {
    ...state,
    autoLockMinutes: nextAutoMin,
    autoLockAfterIdleSec: nextAutoMin * 60,
    pauseAfterIdleSec: nextPauseSec
  };
}

/**
 * Transitions to unlocked state. Resets stale eye/sit accumulators so unlocking after a
 * long break never fires outdated break nags.
 */
export function markUnlocked(state, nowMs = Date.now()) {
  const awayLong =
    state.suspended ||
    state.screenLocked ||
    state.lockReason === 'idle_timeout' ||
    state.lockReason === 'suspend' ||
    state.lockReason === 'lock_screen';
  return {
    ...state,
    locked: false,
    lockReason: null,
    suspended: false,
    screenLocked: false,
    timersPaused: false,
    eyeActiveMs: awayLong ? 0 : state.eyeActiveMs,
    sitActiveMs: awayLong ? 0 : state.sitActiveMs,
    hydrationActiveMs: awayLong ? 0 : state.hydrationActiveMs,
    lastTickMs: nowMs,
    lastIdleSec: 0,
    idlePauseStartedMs: null
  };
}

/**
 * Locks vault immediately and pauses active timers.
 * @param {any} state
 * @param {number} [nowMs=Date.now()]
 * @param {'manual' | 'idle_timeout' | 'suspend' | 'lock_screen' | 'wipe'} [reason='manual']
 */
export function markLocked(state, nowMs = Date.now(), reason = 'manual') {
  return {
    state: {
      ...state,
      locked: true,
      lockReason: reason,
      timersPaused: true,
      lastTickMs: nowMs
    },
    shouldDropKey: true,
    shouldNotifyPresenceInactive: true,
    reason
  };
}

/**
 * Handles OS `suspend` event: immediately drop RAM key, lock, pause timers.
 */
export function handleSuspend(state, nowMs = Date.now()) {
  const res = markLocked(state, nowMs, 'suspend');
  return {
    ...res,
    state: {
      ...res.state,
      suspended: true,
      timersPaused: true
    }
  };
}

/**
 * Handles OS `resume` event: stays locked for security and zeroes stale break timers.
 */
export function handleResume(state, nowMs = Date.now()) {
  return {
    ...state,
    locked: true,
    suspended: false,
    timersPaused: true,
    eyeActiveMs: 0,
    sitActiveMs: 0,
    hydrationActiveMs: 0,
    lastTickMs: nowMs,
    idlePauseStartedMs: null
  };
}

/**
 * Handles OS `lock-screen` event: immediately drop RAM key, lock, pause timers.
 */
export function handleLockScreen(state, nowMs = Date.now()) {
  const res = markLocked(state, nowMs, 'lock_screen');
  return {
    ...res,
    state: {
      ...res.state,
      screenLocked: true,
      timersPaused: true
    }
  };
}

/**
 * Handles OS `unlock-screen` event: vault remains locked until user enters passphrase;
 * clears stale break accumulators if screen was locked long enough.
 */
export function handleUnlockScreen(state, nowMs = Date.now()) {
  const awayMs = Math.max(0, nowMs - (state.lastTickMs ?? nowMs));
  const resetBreaks = awayMs >= state.pauseAfterIdleSec * 1000;
  return {
    ...state,
    locked: true,
    screenLocked: false,
    timersPaused: true,
    eyeActiveMs: resetBreaks ? 0 : state.eyeActiveMs,
    sitActiveMs: resetBreaks ? 0 : state.sitActiveMs,
    lastTickMs: nowMs
  };
}

/**
 * Advances active-time accumulators based on system idle seconds.
 * Clamps elapsed dt to prevent clock jumps or laptop lid sleep spikes.
 *
 * @param {any} state
 * @param {{ nowMs: number, systemIdleSec: number, quietModeActive?: boolean }} input
 */
export function tickIdleState(state, { nowMs, systemIdleSec }) {
  const safeIdleSec = Math.max(0, Number.isFinite(systemIdleSec) ? systemIdleSec : 0);
  const rawDt = nowMs - (state.lastTickMs ?? nowMs);
  const dtMs = Math.max(0, Math.min(rawDt, MAX_TICK_STEP_MS));

  if (state.locked || state.suspended || state.screenLocked) {
    return {
      state: {
        ...state,
        timersPaused: true,
        lastTickMs: nowMs,
        lastIdleSec: safeIdleSec
      },
      shouldDropKey: false,
      shouldNotifyPresenceInactive: false,
      resumedFromIdle: false,
      reason: null
    };
  }

  // Auto-lock takes priority over idle pause
  if (safeIdleSec >= state.autoLockAfterIdleSec) {
    const lockedRes = markLocked(state, nowMs, 'idle_timeout');
    return {
      state: {
        ...lockedRes.state,
        eyeActiveMs: 0,
        sitActiveMs: 0,
        lastIdleSec: safeIdleSec
      },
      shouldDropKey: true,
      shouldNotifyPresenceInactive: true,
      resumedFromIdle: false,
      reason: 'idle_timeout'
    };
  }

  // Pause 20-20-20 & posture timers after pauseAfterIdleSec (default 2 min)
  if (safeIdleSec >= state.pauseAfterIdleSec) {
    return {
      state: {
        ...state,
        timersPaused: true,
        idlePauseStartedMs: state.idlePauseStartedMs ?? nowMs,
        lastTickMs: nowMs,
        lastIdleSec: safeIdleSec
      },
      shouldDropKey: false,
      shouldNotifyPresenceInactive: false,
      resumedFromIdle: false,
      reason: null
    };
  }

  // Returning from an idle pause >= 2 min: reset stale eye break (and sit break if >= 3 min idle)
  const resumedFromIdle = state.timersPaused && !state.locked && state.lastIdleSec >= state.pauseAfterIdleSec;
  const eyeActiveMs = resumedFromIdle ? 0 : state.eyeActiveMs + dtMs;
  const sitActiveMs = resumedFromIdle && state.lastIdleSec >= 180 ? 0 : state.sitActiveMs + dtMs;
  const hydrationActiveMs = state.hydrationActiveMs + dtMs;

  return {
    state: {
      ...state,
      timersPaused: false,
      idlePauseStartedMs: null,
      eyeActiveMs,
      sitActiveMs,
      hydrationActiveMs,
      lastTickMs: nowMs,
      lastIdleSec: safeIdleSec
    },
    shouldDropKey: false,
    shouldNotifyPresenceInactive: false,
    resumedFromIdle,
    reason: null
  };
}

export function resetEyeTimer(state) {
  return { ...state, eyeActiveMs: 0 };
}

export function resetSitTimer(state) {
  return { ...state, sitActiveMs: 0 };
}

export function resetHydrationTimer(state) {
  return { ...state, hydrationActiveMs: 0 };
}
