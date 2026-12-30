export const DEFAULT_TIMEZONE: 'Asia/Kolkata';

export interface TzDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number;
  yearStr: string;
  monthStr: string;
  dayStr: string;
}

export interface AnchorPhaseInfo {
  phase: 'sleep_curfew' | 'wake_morning' | 'morning_fuel' | 'daytime_focus' | 'midday_spf' | 'evening_lock' | 'wind_down';
  label: string;
  isCurfew: boolean;
  isEatingWindow: boolean;
  isLateNightEatingLock: boolean;
  isFirstPickupGuard: boolean;
  isSpfReapplyWindow: boolean;
  isBreakfastOverdueWindow: boolean;
}

export function getDatePartsInTz(input?: number | Date, timezone?: string): TzDateParts;
export function getIstDateKey(ms?: number | Date, timezone?: string): string;
export function getIstIsoDate(ms?: number | Date, timezone?: string): string;
export function getIstLogDocId(ms?: number | Date, timezone?: string): string;
export function getIstMinutesOfDay(ms?: number | Date, timezone?: string): number;
export function getIstDayOfWeek(ms?: number | Date, timezone?: string): number;
export function formatIstTime12h(ms?: number | Date, timezone?: string, includeTzLabel?: boolean): string;
export function parseHHMM(hhmm: string): number;
export function formatHHMM12h(hhmm: string): string;
export function isValidCalendarDateKey(dateKey: string): boolean;
export function isValidIsoDate(isoDate: string): boolean;
export function dateKeyToIso(dateKey: string): string;
export function isoToDateKey(isoDate: string): string;
export function diffCalendarDays(fromIso: string, toIso: string): number;
export function isTimeInWindow(nowMin: number, startHHMM: string, endHHMM: string): boolean;
export function getAnchorPhase(
  nowMin: number,
  anchors?: { wake?: string; eatStart?: string; eatEnd?: string; windDown?: string; sleep?: string }
): AnchorPhaseInfo;
export function getGlowUpDayAndPhase(
  startDateIso: string,
  todayIso: string
): { glowUpDay: number; phaseId: string; phaseLabel: string };
