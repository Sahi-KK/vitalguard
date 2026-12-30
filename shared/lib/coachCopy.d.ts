import type { PillarId, Severity } from './schemas.d.ts';

export type NotificationActionId = 'DONE' | 'PAUSE_60S' | 'WATER_FIRST' | 'LOG_SLIP_FIX' | 'SNOOZE_10M';

export interface NotificationActionDescriptor {
  id: NotificationActionId;
  label: string;
  description: string;
}

export interface RecoveryFix {
  id: string;
  pillar: PillarId;
  title: string;
  steps: string[];
}

export interface SwapEntry {
  id: string;
  title: string;
  cravingTags: string[];
  orderBetterSwap: string;
  quickHomeSwap: string;
  estimatedHomeCostInr: number;
  proteinTip: string;
  avoidReason: string;
  lateNightSafe: boolean;
}

export interface ResolvedCoachTemplate {
  id: string;
  pillar: PillarId;
  title: string;
  body: string;
  why: string;
  consequence: string;
  channel: 'urgent_curfew' | 'habit_nudges' | 'hydration_eye';
  severity: Severity;
  pauseSeconds: number;
  allowSnooze: boolean;
  maxSnoozes: number;
  actions: NotificationActionId[];
  actionDescriptors: NotificationActionDescriptor[];
  recoveryFixId: string;
  recoveryFix: RecoveryFix | null;
  swapTags: string[];
}

export const ACTION_IDS: readonly NotificationActionId[];

export function getCatalog(): Record<string, any>;
export function getPillarMeta(pillarId: string, catalog?: Record<string, any>): Record<string, any> | null;
export function getRecoveryFix(pillarOrTrigger: string, catalog?: Record<string, any>): RecoveryFix | null;
export function getNotificationActions(
  templateId: string,
  catalog?: Record<string, any>
): NotificationActionDescriptor[];
export function getSwapsForTags(
  tags?: string[],
  options?: { lateNightSafeOnly?: boolean; limit?: number },
  catalog?: Record<string, any>
): SwapEntry[];
export function getCoachTemplate(
  templateId: string,
  context?: Record<string, string | number>,
  catalog?: Record<string, any>
): ResolvedCoachTemplate;
