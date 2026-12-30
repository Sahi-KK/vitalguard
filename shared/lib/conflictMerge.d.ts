import type { DailyLogPayload, RulesPayload, StatePayload } from './schemas.d.ts';

export const MAX_REVISION_JUMP: 1000;
export const MAX_SAFE_REVISION: 9007199254740991;
export const MAX_DAILY_LOG_EVENTS: 1000;

export function nextRevision(localRev: number | null | undefined, remoteRev: number | null | undefined): number;
export function mergeStatePayloads(local: StatePayload | null, remote: StatePayload | null): StatePayload;
export function mergeRulesPayloads(local: RulesPayload | null, remote: RulesPayload | null): RulesPayload;
export function mergeDailyLogPayloads(
  local: DailyLogPayload | null,
  remote: DailyLogPayload | null,
  maxEvents?: number
): DailyLogPayload;
