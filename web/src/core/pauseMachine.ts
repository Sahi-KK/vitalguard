/**
 * VitalGuard Visibility-Aware 60-Second Friction Pause State Machine
 * Pure erasable TS (zero React/DOM imports, Node 22 testable).
 * Pauses countdown whenever visible === false and prevents override before full elapsed duration.
 */

import type { PillarId } from '../../../shared/lib/index.mjs';

export type PausePhase =
  | 'idle'
  | 'counting'
  | 'paused_hidden'
  | 'ready_override'
  | 'exited_safe'
  | 'water_first'
  | 'slipped'
  | 'recovered';

export interface PauseMachineState {
  phase: PausePhase;
  trigger: string;
  pillar: PillarId;
  durationMs: number;
  elapsedMs: number;
  lastTickMs: number | null;
  visible: boolean;
  overrideUnlocked: boolean;
  swapTags: string[];
  recoveryFixId: string;
  note: string;
  escapeConfirmRequested: boolean;
}

const MAX_SINGLE_TICK_DELTA_MS = 2_000;

export function createPauseState(params: {
  trigger: string;
  pillar: PillarId;
  durationSec?: number;
  swapTags?: string[];
  recoveryFixId?: string;
  nowMs?: number;
  visible?: boolean;
}): PauseMachineState {
  const safeSec = Math.max(5, Math.min(600, Math.round(params.durationSec ?? 60)));
  const visible = params.visible !== false;
  const nowMs = params.nowMs ?? Date.now();
  return {
    phase: visible ? 'counting' : 'paused_hidden',
    trigger: params.trigger,
    pillar: params.pillar,
    durationMs: safeSec * 1000,
    elapsedMs: 0,
    lastTickMs: visible ? nowMs : null,
    visible,
    overrideUnlocked: false,
    swapTags: params.swapTags ? [...params.swapTags] : ['swiggy', 'zomato', 'junk'],
    recoveryFixId: params.recoveryFixId ?? 'fix_water_walk_protein',
    note: '',
    escapeConfirmRequested: false
  };
}

export function tickPause(machine: PauseMachineState, nowMs: number): PauseMachineState {
  if (machine.phase !== 'counting' || !machine.visible) {
    return machine;
  }
  if (machine.lastTickMs === null) {
    return { ...machine, lastTickMs: nowMs };
  }
  const rawDelta = nowMs - machine.lastTickMs;
  if (rawDelta <= 0) {
    return machine;
  }
  // Clamp tick delta so system sleep or tab throttling jumps cannot bypass the pause.
  const delta = Math.min(rawDelta, MAX_SINGLE_TICK_DELTA_MS);
  const elapsedMs = Math.min(machine.durationMs, machine.elapsedMs + delta);
  const unlocked = elapsedMs >= machine.durationMs;
  return {
    ...machine,
    elapsedMs,
    lastTickMs: nowMs,
    overrideUnlocked: unlocked,
    phase: unlocked ? 'ready_override' : 'counting'
  };
}

export function setPauseVisibility(
  machine: PauseMachineState,
  visible: boolean,
  nowMs: number
): PauseMachineState {
  if (machine.visible === visible) return machine;
  if (
    machine.phase === 'exited_safe' ||
    machine.phase === 'water_first' ||
    machine.phase === 'slipped' ||
    machine.phase === 'recovered' ||
    machine.phase === 'idle'
  ) {
    return { ...machine, visible, lastTickMs: null };
  }

  if (!visible) {
    const flushed = machine.phase === 'counting' ? tickPause(machine, nowMs) : machine;
    if (flushed.overrideUnlocked) {
      return { ...flushed, visible: false, lastTickMs: null, phase: 'ready_override' };
    }
    return { ...flushed, visible: false, lastTickMs: null, phase: 'paused_hidden' };
  }

  if (machine.overrideUnlocked) {
    return { ...machine, visible: true, lastTickMs: null, phase: 'ready_override' };
  }
  return { ...machine, visible: true, lastTickMs: nowMs, phase: 'counting' };
}

export function getRemainingSeconds(machine: PauseMachineState): number {
  return Math.max(0, Math.ceil((machine.durationMs - machine.elapsedMs) / 1000));
}

export function getProgressRatio(machine: PauseMachineState): number {
  if (machine.durationMs <= 0) return 1;
  return Math.min(1, Math.max(0, machine.elapsedMs / machine.durationMs));
}

export function requestCancelDuringPause(machine: PauseMachineState): PauseMachineState {
  if (machine.phase === 'counting' || machine.phase === 'paused_hidden') {
    return { ...machine, escapeConfirmRequested: true };
  }
  return machine;
}

export function dismissCancelPrompt(machine: PauseMachineState): PauseMachineState {
  return { ...machine, escapeConfirmRequested: false };
}

export function attemptOverride(
  machine: PauseMachineState,
  nowMs: number
): { allowed: boolean; machine: PauseMachineState; reason: string } {
  const updated = tickPause(machine, nowMs);
  if (!updated.overrideUnlocked) {
    return {
      allowed: false,
      machine: updated,
      reason: `Wait ${getRemainingSeconds(updated)}s more before overriding.`
    };
  }
  return {
    allowed: true,
    machine: { ...updated, phase: 'ready_override', lastTickMs: null },
    reason: 'Pause finished. You may choose intentionally.'
  };
}

export function chooseSafeExit(machine: PauseMachineState): PauseMachineState {
  return { ...machine, phase: 'exited_safe', lastTickMs: null, escapeConfirmRequested: false };
}

export function chooseWaterFirst(machine: PauseMachineState): PauseMachineState {
  return { ...machine, phase: 'water_first', lastTickMs: null, escapeConfirmRequested: false };
}

export function confirmSlip(
  machine: PauseMachineState,
  options: { mode: 'override_after_pause' | 'already_slipped'; note?: string; nowMs: number }
): { allowed: boolean; machine: PauseMachineState; reason: string } {
  const updated = tickPause(machine, options.nowMs);
  if (options.mode === 'override_after_pause' && !updated.overrideUnlocked) {
    return {
      allowed: false,
      machine: updated,
      reason: `Override unlocks after the full countdown (${getRemainingSeconds(updated)}s left).`
    };
  }
  return {
    allowed: true,
    machine: {
      ...updated,
      phase: 'slipped',
      note: (options.note ?? '').trim().slice(0, 500),
      lastTickMs: null,
      escapeConfirmRequested: false
    },
    reason: 'Slip logged without guilt. Run the recovery fix below.'
  };
}

export function markPauseRecovered(machine: PauseMachineState): PauseMachineState {
  return { ...machine, phase: 'recovered', lastTickMs: null };
}
