/**
 * VitalGuard IST (Asia/Kolkata) Date, Window & Anchor Helpers
 * Zero external dependencies, pure ES2022.
 */

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const WEEKDAY_INDEX = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

const DATE_KEY_RE = /^([0-9]{4})_([0-9]{2})_([0-9]{2})$/;
const ISO_DATE_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const HHMM_RE = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

/**
 * Extracts calendar and 24-hour clock components in the given IANA timezone.
 * Uses hourCycle: 'h23' so midnight is always 00 (never 24).
 * @param {number | Date} [input=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 */
export function getDatePartsInTz(input = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid date/timestamp passed to getDatePartsInTz.');
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const map = Object.create(null);
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const year = Number.parseInt(map.year, 10);
  const month = Number.parseInt(map.month, 10);
  const day = Number.parseInt(map.day, 10);
  const rawHour = Number.parseInt(map.hour, 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.parseInt(map.minute, 10);
  const second = Number.parseInt(map.second, 10);
  const dayOfWeek = WEEKDAY_INDEX[map.weekday] ?? 0;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek,
    yearStr: String(year).padStart(4, '0'),
    monthStr: String(month).padStart(2, '0'),
    dayStr: String(day).padStart(2, '0')
  };
}

/**
 * Returns YYYY_MM_DD in IST (or supplied timezone) for Firestore log_YYYY_MM_DD IDs.
 * @param {number | Date} [ms=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 * @returns {string}
 */
export function getIstDateKey(ms = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const p = getDatePartsInTz(ms, timezone);
  return `${p.yearStr}_${p.monthStr}_${p.dayStr}`;
}

/**
 * Returns YYYY-MM-DD in IST (or supplied timezone).
 * @param {number | Date} [ms=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 * @returns {string}
 */
export function getIstIsoDate(ms = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const p = getDatePartsInTz(ms, timezone);
  return `${p.yearStr}-${p.monthStr}-${p.dayStr}`;
}

/**
 * Returns log_YYYY_MM_DD Firestore vault doc ID in IST (or supplied timezone).
 * @param {number | Date} [ms=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 * @returns {string}
 */
export function getIstLogDocId(ms = Date.now(), timezone = DEFAULT_TIMEZONE) {
  return `log_${getIstDateKey(ms, timezone)}`;
}

/**
 * Returns minutes since local midnight (0..1439) in IST (or supplied timezone).
 * @param {number | Date} [ms=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 * @returns {number}
 */
export function getIstMinutesOfDay(ms = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const p = getDatePartsInTz(ms, timezone);
  return p.hour * 60 + p.minute;
}

/**
 * Returns 0 (Sun) .. 6 (Sat) in IST (or supplied timezone).
 * @param {number | Date} [ms=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 * @returns {number}
 */
export function getIstDayOfWeek(ms = Date.now(), timezone = DEFAULT_TIMEZONE) {
  return getDatePartsInTz(ms, timezone).dayOfWeek;
}

/**
 * Formats timestamp as "8:00 AM IST" / "11:15 PM IST".
 * @param {number | Date} [ms=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 * @param {boolean} [includeTzLabel=true]
 * @returns {string}
 */
export function formatIstTime12h(ms = Date.now(), timezone = DEFAULT_TIMEZONE, includeTzLabel = true) {
  const p = getDatePartsInTz(ms, timezone);
  const period = p.hour >= 12 ? 'PM' : 'AM';
  const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const minStr = String(p.minute).padStart(2, '0');
  const suffix = includeTzLabel && timezone === DEFAULT_TIMEZONE ? ' IST' : '';
  return `${hour12}:${minStr} ${period}${suffix}`;
}

/**
 * Converts "HH:MM" (24h) string to minutes since midnight (0..1439).
 * @param {string} hhmm
 * @returns {number}
 */
export function parseHHMM(hhmm) {
  if (typeof hhmm !== 'string') {
    throw new RangeError(`Expected HH:MM string, got ${typeof hhmm}.`);
  }
  const match = HHMM_RE.exec(hhmm.trim());
  if (!match) {
    throw new RangeError(`Invalid HH:MM time string: "${hhmm}".`);
  }
  return Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10);
}

/**
 * Formats "HH:MM" (24h) as "9:00 PM".
 * @param {string} hhmm
 * @returns {string}
 */
export function formatHHMM12h(hhmm) {
  const mins = parseHHMM(hhmm);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

/**
 * Checks whether a calendar date tuple is genuinely valid (handles leap years, rejects Feb 31).
 * @param {number} year
 * @param {number} month - 1..12
 * @param {number} day - 1..31
 * @returns {boolean}
 */
function isRealDate(year, month, day) {
  if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Validates YYYY_MM_DD represents a real Gregorian calendar date.
 * @param {string} dateKey
 * @returns {boolean}
 */
export function isValidCalendarDateKey(dateKey) {
  if (typeof dateKey !== 'string') return false;
  const match = DATE_KEY_RE.exec(dateKey);
  if (!match) return false;
  return isRealDate(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10)
  );
}

/**
 * Validates YYYY-MM-DD represents a real Gregorian calendar date.
 * @param {string} isoDate
 * @returns {boolean}
 */
export function isValidIsoDate(isoDate) {
  if (typeof isoDate !== 'string') return false;
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) return false;
  return isRealDate(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10)
  );
}

/**
 * @param {string} dateKey
 * @returns {string}
 */
export function dateKeyToIso(dateKey) {
  if (!isValidCalendarDateKey(dateKey)) {
    throw new RangeError(`Invalid calendar dateKey: ${String(dateKey)}`);
  }
  return dateKey.replaceAll('_', '-');
}

/**
 * @param {string} isoDate
 * @returns {string}
 */
export function isoToDateKey(isoDate) {
  if (!isValidIsoDate(isoDate)) {
    throw new RangeError(`Invalid calendar ISO date: ${String(isoDate)}`);
  }
  return isoDate.replaceAll('-', '_');
}

/**
 * Signed difference in calendar days (toIso - fromIso).
 * @param {string} fromIso
 * @param {string} toIso
 * @returns {number}
 */
export function diffCalendarDays(fromIso, toIso) {
  if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso)) {
    throw new RangeError('diffCalendarDays requires valid YYYY-MM-DD calendar dates.');
  }
  const [fy, fm, fd] = fromIso.split('-').map((n) => Number.parseInt(n, 10));
  const [ty, tm, td] = toIso.split('-').map((n) => Number.parseInt(n, 10));
  const msPerDay = 86_400_000;
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / msPerDay);
}

/**
 * Checks if `nowMin` (0..1439) falls in [startHHMM, endHHMM), supporting midnight wraparound
 * (e.g. "23:15" to "07:30"). Equal start/end represents a full 24-hour window.
 * @param {number} nowMin
 * @param {string} startHHMM
 * @param {string} endHHMM
 * @returns {boolean}
 */
export function isTimeInWindow(nowMin, startHHMM, endHHMM) {
  if (!Number.isFinite(nowMin) || nowMin < 0 || nowMin >= 1440) {
    throw new RangeError('nowMin must be a finite number in [0, 1440).');
  }
  const start = parseHHMM(startHHMM);
  const end = parseHHMM(endHHMM);
  if (start === end) return true;
  if (start < end) {
    return nowMin >= start && nowMin < end;
  }
  // Midnight wraparound (e.g. 23:15 -> 07:30)
  return nowMin >= start || nowMin < end;
}

/**
 * Determines the current daily anchor phase for UI, coach tone, and curfew guards.
 * @param {number} nowMin - minutes since local midnight (0..1439)
 * @param {{ wake?: string, eatStart?: string, eatEnd?: string, windDown?: string, sleep?: string }} [anchors]
 */
export function getAnchorPhase(nowMin, anchors = {}) {
  const wake = anchors.wake ?? '08:00';
  const eatStart = anchors.eatStart ?? '09:00';
  const eatEnd = anchors.eatEnd ?? '21:00';
  const windDown = anchors.windDown ?? '23:15';
  const sleep = anchors.sleep ?? '00:00';

  const wakeMin = parseHHMM(wake);
  const firstPickupEnd = (() => {
    const end = (wakeMin + 30) % 1440;
    return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  })();
  const firstPickupStart = (() => {
    const start = (wakeMin - 30 + 1440) % 1440;
    return `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`;
  })();

  const isCurfew = isTimeInWindow(nowMin, windDown, '07:30');
  const isEatingWindow = isTimeInWindow(nowMin, eatStart, eatEnd);
  const isLateNightEatingLock = !isEatingWindow;

  let phase = 'daytime_focus';
  let label = 'Daytime Focus & Eating Window';

  if (isTimeInWindow(nowMin, windDown, sleep) || (sleep === '00:00' && isTimeInWindow(nowMin, windDown, '23:59'))) {
    phase = 'wind_down';
    label = 'Wind-Down & Digital Curfew';
  } else if (isTimeInWindow(nowMin, sleep, firstPickupStart)) {
    phase = 'sleep_curfew';
    label = 'Sleep Curfew';
  } else if (isTimeInWindow(nowMin, firstPickupStart, eatStart)) {
    phase = 'wake_morning';
    label = 'Morning Wake Mission';
  } else if (isTimeInWindow(nowMin, eatEnd, windDown)) {
    phase = 'evening_lock';
    label = 'Kitchen Closed · Evening Unwind';
  } else if (isTimeInWindow(nowMin, eatStart, '11:00')) {
    phase = 'morning_fuel';
    label = 'Breakfast & Morning Routine';
  } else if (isTimeInWindow(nowMin, '13:30', '14:30')) {
    phase = 'midday_spf';
    label = 'Midday Reset & SPF Reapply';
  }

  return {
    phase,
    label,
    isCurfew,
    isEatingWindow,
    isLateNightEatingLock,
    isFirstPickupGuard: isTimeInWindow(nowMin, firstPickupStart, firstPickupEnd),
    isSpfReapplyWindow: isTimeInWindow(nowMin, '13:30', '14:30'),
    isBreakfastOverdueWindow: isTimeInWindow(nowMin, '10:00', '12:00')
  };
}

/**
 * Computes current day number (1..90+) and 90-day glow-up phase metadata.
 * @param {string} startDateIso - YYYY-MM-DD in IST
 * @param {string} todayIso - YYYY-MM-DD in IST
 */
export function getGlowUpDayAndPhase(startDateIso, todayIso) {
  const delta = diffCalendarDays(startDateIso, todayIso);
  const glowUpDay = Math.max(1, delta + 1);
  if (glowUpDay <= 30) {
    return { glowUpDay, phaseId: 'phase_rhythm', phaseLabel: 'Days 1–30: Lock the Rhythm' };
  }
  if (glowUpDay <= 60) {
    return { glowUpDay, phaseId: 'phase_consistency', phaseLabel: 'Days 31–60: Consistency Over Intensity' };
  }
  return { glowUpDay, phaseId: 'phase_glow_up', phaseLabel: 'Days 61–90: Compound Glow-Up' };
}
