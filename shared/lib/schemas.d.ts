import type { ClientDevice, ProfileEnvelope, VaultEnvelope } from './crypto.d.ts';

export type PillarId =
  | 'eating_snacking'
  | 'hydration'
  | 'fitness_mobility'
  | 'posture_breaks'
  | 'eye_care_screen'
  | 'face_skin_lip'
  | 'hair_scalp'
  | 'oral_hygiene'
  | 'sleep_phone'
  | 'stress_focus';

export type EventType =
  | 'nudge_shown'
  | 'pause_started'
  | 'pause_resisted'
  | 'slip_logged'
  | 'recovery_done'
  | 'habit_done'
  | 'snoozed';

export type RuleTriggerType = 'manual' | 'time_window' | 'app_open' | 'domain_visit' | 'idle_duration' | 'interval';
export type Severity = 'gentle' | 'firm' | 'strict';
export type SkinType = 'oily_acne_prone' | 'combo_normal';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface QuietHourWindow {
  days: number[];
  start: string;
  end: string;
  label?: string;
}

export interface CustomRule {
  id: string;
  title: string;
  pillar: PillarId;
  triggerType: RuleTriggerType;
  schedule: { days: number[]; start: string; end: string } | null;
  matchTargets: string[];
  intervalMin: number | null;
  pauseSeconds: number;
  cooldownMin: number;
  severity: Severity;
  promptMessage: string;
  recoveryFix: string;
  enabled: boolean;
  updatedAtMs: number;
  deleted: boolean;
}

export interface RulesPayload {
  schemaVersion: 1;
  anchors: {
    wake: string;
    eatStart: string;
    eatEnd: string;
    windDown: string;
    sleep: string;
    timezone: string;
  };
  skinType: SkinType;
  waterTargetMl: number;
  stepsTarget: number;
  hairWashEveryDays: number;
  pillowcaseEveryDays: number;
  quietHours: QuietHourWindow[];
  monitoredApps: string[];
  monitoredDomains: string[];
  customRules: CustomRule[];
  allowInstagramDirect?: boolean;
  enableQuickCommerce?: boolean;
  educationalAllowlist?: string[];
  updatedAtMs?: number;
}

export interface StatePayload {
  schemaVersion: 1;
  dateKey: string;
  streakDays: number;
  glowUpDay: number;
  waterMl: number;
  steps: number;
  meals: {
    breakfast: boolean;
    lunch: boolean;
    dinner: boolean;
    lateNightLocked: boolean;
  };
  workout: {
    completedToday: boolean;
    lastCompletedDate: string | null;
    missedStreak: number;
    workoutId: string;
  };
  skincare: {
    amDone: boolean;
    spfReapplied: boolean;
    postWorkoutWash: boolean;
    pmDone: boolean;
    lipBalmCount: number;
  };
  hair: {
    lastWashDate: string | null;
    lastPillowcaseDate: string | null;
  };
  oral: {
    amBrush: boolean;
    tongueClean: boolean;
    pmBrush: boolean;
    floss: boolean;
  };
  sleep: {
    wakeCompletedAtMs: number | null;
    firstPickupBlocked: number;
    windDownStarted: boolean;
    lastSleepAnchorHit: string | boolean | null;
  };
  eyeCare: {
    breaksCompleted: number;
    darkRoomWarnings: number;
  };
  posture: {
    standBreaks: number;
    lastCheckResult: string | null;
  };
  updatedAtMs: number;
}

export interface HabitEvent {
  eventId: string;
  tsMs: number;
  pillar: PillarId;
  type: EventType;
  trigger: string;
  sourceDevice: ClientDevice;
  severity: Severity;
  note?: string;
  recoveryFixId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface DailyLogPayload {
  schemaVersion: 1;
  date: string;
  timezone: string;
  events: HabitEvent[];
}

export interface PresenceDoc {
  schemaVersion: 1;
  clientDevice: ClientDevice;
  activeAt: unknown;
  isActive: boolean;
  ivB64?: string;
  ciphertextB64?: string;
}

export const SCHEMA_VERSION: 1;
export const KDF_ID: 'PBKDF2-SHA256';
export const MIN_ITER: 100000;
export const MAX_ITER: 600000;
export const MAX_SAFE_REVISION: 9007199254740991;
export const MAX_REVISION_JUMP: 1000;
export const VALID_CLIENT_DEVICES: readonly ClientDevice[];
export const VALID_SKIN_TYPES: readonly SkinType[];
export const VALID_PILLARS: readonly PillarId[];
export const VALID_EVENT_TYPES: readonly EventType[];
export const VALID_TRIGGER_TYPES: readonly RuleTriggerType[];
export const VALID_SEVERITIES: readonly Severity[];

export function assertExactKeys(obj: unknown, expectedKeys: readonly string[]): void;
export function isValidStandardBase64(value: unknown, minLen: number, maxLen: number): boolean;
export function isValidBase64FirestoreCompat(value: unknown, minLen: number, maxLen: number): boolean;
export function validateClientDevice(device: unknown): ValidationResult;
export function validateVaultDocId(docId: unknown): ValidationResult;
export function validatePresenceDeviceId(deviceId: unknown): ValidationResult;
export function validateProfileDoc(
  doc: unknown,
  options?: { requireTimestamps?: boolean }
): ValidationResult;
export function validateVaultDoc(
  doc: unknown,
  options?: { requireTimestamps?: boolean; previousRevision?: number; docId?: string }
): ValidationResult;
export function validatePresenceDoc(
  doc: unknown,
  options?: { requireTimestamps?: boolean; deviceId?: string }
): ValidationResult;
export function validateCustomRule(rule: unknown): ValidationResult;
export function validateStatePayload(payload: unknown): ValidationResult;
export function validateRulesPayload(payload: unknown): ValidationResult;
export function validateDailyLogPayload(payload: unknown): ValidationResult;
export function validatePresenceStatusPayload(payload: unknown): ValidationResult;

export type { ProfileEnvelope, VaultEnvelope };
