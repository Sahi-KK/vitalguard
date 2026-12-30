/**
 * VitalGuard MV3 Extension — Pure Extension Engine
 * Zero chrome.* APIs, zero DOM APIs. Pure ES2022 consuming vendor/lib/index.mjs.
 */

import {
  CATALOG,
  DEFAULT_TIMEZONE,
  classifyUrl,
  formatHHMM12h,
  formatIstTime12h,
  getAnchorPhase,
  getCoachTemplate,
  getGlowUpDayAndPhase,
  getIstDateKey,
  getIstIsoDate,
  getIstMinutesOfDay,
  getRecoveryFix,
  getSwapsForTags,
  normalizeHostname,
  validateCustomRule
} from '../vendor/lib/index.mjs';
import {
  CLIENT_DEVICE_ID,
  createEmptyDailyCounters
} from './storageKeys.js';

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EDU_ALLOW_MINUTES = 30;
const SLIP_UNLOCK_MINUTES = 10;

const RESTRICTED_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'chrome-search:',
  'chrome-untrusted:',
  'edge:',
  'brave:',
  'arc:',
  'about:',
  'view-source:',
  'devtools:',
  'data:',
  'blob:',
  'file:'
]);

/**
 * Generates a short random ASCII ID using WebCrypto.
 * @param {string} prefix
 * @returns {string}
 */
export function makeShortId(prefix = 'vg') {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

/**
 * Returns true if the URL is an internal/restricted browser page that cannot host content scripts.
 * @param {string} urlString
 * @returns {boolean}
 */
export function isRestrictedUrl(urlString) {
  if (typeof urlString !== 'string' || urlString.trim().length === 0) return true;
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return true;
  }
  if (RESTRICTED_PROTOCOLS.has(parsed.protocol)) return true;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const host = parsed.hostname.toLowerCase();
  if (host === 'chromewebstore.google.com') return true;
  if (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return true;
  return false;
}

/**
 * Extracts only the normalized hostname for privacy-safe local logs (never full URL or query params).
 * @param {string} urlString
 * @returns {string}
 */
export function safeDomainForLog(urlString) {
  if (typeof urlString !== 'string') return 'site';
  try {
    const parsed = new URL(urlString);
    return normalizeHostname(parsed.hostname) || 'site';
  } catch {
    return 'site';
  }
}

/**
 * Normalizes and validates a user-entered domain pattern.
 * @param {string} raw
 * @returns {string | null}
 */
export function normalizeDomainPattern(raw) {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (/^https?:\/\//.test(trimmed)) {
    try {
      trimmed = new URL(trimmed).hostname;
    } catch {
      return null;
    }
  } else {
    trimmed = trimmed.split('/')[0].split('?')[0].split('#')[0];
  }
  trimmed = normalizeHostname(trimmed.replace(/^\*\./, ''));
  if (!DOMAIN_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Builds a validated CustomRule object for a distraction domain.
 * @param {{
 *   title: string,
 *   domain: string,
 *   pillar?: string,
 *   severity?: 'gentle' | 'firm' | 'strict',
 *   pauseSeconds?: number,
 *   promptMessage?: string,
 *   recoveryFix?: string,
 *   schedule?: { days: number[], start: string, end: string } | null,
 *   nowMs?: number
 * }} input
 */
export function createCustomDomainRule(input) {
  const domain = normalizeDomainPattern(input.domain);
  if (!domain) {
    throw new RangeError('Please enter a valid domain such as example.com or reddit.com.');
  }
  const title = String(input.title || '').trim() || `Guard ${domain}`;
  const pauseSeconds = Number.isInteger(input.pauseSeconds)
    ? Math.max(0, Math.min(600, input.pauseSeconds))
    : 60;
  const severity = input.severity ?? 'firm';
  const pillar = input.pillar ?? 'stress_focus';
  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const defaultFix = getRecoveryFix(pillar, CATALOG)?.steps?.[0] ?? 'Drink water and return to your task.';

  const rule = {
    id: makeShortId('rule'),
    title: title.slice(0, 120),
    pillar,
    triggerType: 'domain_visit',
    schedule: input.schedule ?? null,
    matchTargets: [domain],
    intervalMin: null,
    pauseSeconds,
    cooldownMin: 10,
    severity,
    promptMessage: String(
      input.promptMessage || `60s pause before browsing ${domain}. Is this intentional right now?`
    ).slice(0, 400),
    recoveryFix: String(input.recoveryFix || defaultFix).slice(0, 400),
    enabled: true,
    updatedAtMs: nowMs,
    deleted: false
  };

  const check = validateCustomRule(rule);
  if (!check.valid) {
    throw new RangeError(`Invalid custom rule: ${check.errors.join(' ')}`);
  }
  return rule;
}

/**
 * Filters out expired temporary allowlist entries.
 * @param {Array<{ id: string, pattern: string, kind: string, expiresAtMs: number }>} list
 * @param {number} [nowMs=Date.now()]
 */
export function pruneExpiredExceptions(list, nowMs = Date.now()) {
  if (!Array.isArray(list)) return [];
  return list.filter(
    (entry) =>
      entry &&
      typeof entry.pattern === 'string' &&
      entry.pattern.length > 0 &&
      Number.isFinite(entry.expiresAtMs) &&
      entry.expiresAtMs > nowMs
  );
}

/**
 * Creates a temporary allowlist entry for either a 30-minute educational session or a 10-minute slip unlock.
 * Educational exceptions scope to host+path (keeping YouTube /shorts and IG /reels separate).
 * @param {{ urlString: string, kind: 'edu_30m' | 'slip_10m', durationMinutes?: number, nowMs?: number }} params
 */
export function createTempException({ urlString, kind, durationMinutes, nowMs = Date.now() }) {
  const parsed = new URL(urlString);
  const host = normalizeHostname(parsed.hostname);
  const path = parsed.pathname.toLowerCase();
  const isEdu = kind === 'edu_30m';
  const mins = Number.isFinite(durationMinutes) && durationMinutes > 0
    ? durationMinutes
    : (isEdu ? EDU_ALLOW_MINUTES : SLIP_UNLOCK_MINUTES);

  let pattern = host;
  if (isEdu) {
    // On YouTube watch/playlist/channel pages, allow only non-Shorts paths so /shorts stays guarded.
    if ((host === 'youtube.com' || host.endsWith('.youtube.com')) && path.startsWith('/watch')) {
      pattern = 'youtube.com/watch';
    } else if ((host === 'youtube.com' || host.endsWith('.youtube.com')) && path.startsWith('/playlist')) {
      pattern = 'youtube.com/playlist';
    } else if (path && path !== '/') {
      pattern = `${host}${path}`;
    }
  }

  return {
    id: makeShortId(isEdu ? 'edu' : 'slip'),
    host,
    pattern,
    kind,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + mins * 60_000
  };
}

/**
 * Returns true if Class/Meeting Quiet Mode is currently active.
 * @param {{ activeUntilMs?: number, label?: string } | null | undefined} quietMode
 * @param {number} [nowMs=Date.now()]
 * @returns {boolean}
 */
export function isQuietModeActive(quietMode, nowMs = Date.now()) {
  return Boolean(
    quietMode &&
    Number.isFinite(quietMode.activeUntilMs) &&
    quietMode.activeUntilMs > nowMs
  );
}

/**
 * Builds a Quiet Mode state object (or null when disabled).
 * @param {number} minutes
 * @param {number} [nowMs=Date.now()]
 * @param {string} [label='Class / Meeting Quiet Mode']
 */
export function buildQuietModeState(minutes, nowMs = Date.now(), label = 'Class / Meeting Quiet Mode') {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0) return null;
  const clamped = Math.min(240, Math.round(mins));
  return {
    activeUntilMs: nowMs + clamped * 60_000,
    durationMin: clamped,
    label
  };
}

/**
 * Rolls over daily counters strictly on the IST calendar boundary (Asia/Kolkata default).
 * @param {any} counters
 * @param {number} [nowMs=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 */
export function rolloverCountersIfNeeded(counters, nowMs = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const todayKey = getIstDateKey(nowMs, timezone);
  if (!counters || counters.dateKey !== todayKey) {
    return createEmptyDailyCounters(todayKey, nowMs);
  }
  return {
    schemaVersion: 1,
    dateKey: todayKey,
    waterMl: Math.max(0, Number(counters.waterMl) || 0),
    resistedUrges: Math.max(0, Number(counters.resistedUrges) || 0),
    slips: Math.max(0, Number(counters.slips) || 0),
    eyeBreaks: Math.max(0, Number(counters.eyeBreaks) || 0),
    postureBreaks: Math.max(0, Number(counters.postureBreaks) || 0),
    updatedAtMs: Number(counters.updatedAtMs) || nowMs
  };
}

/**
 * Increments a single daily counter safely after IST rollover.
 * @param {any} counters
 * @param {'waterMl' | 'resistedUrges' | 'slips' | 'eyeBreaks' | 'postureBreaks'} field
 * @param {number} amount
 * @param {number} [nowMs=Date.now()]
 * @param {string} [timezone=DEFAULT_TIMEZONE]
 */
export function incrementDailyCounter(counters, field, amount = 1, nowMs = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const next = rolloverCountersIfNeeded(counters, nowMs, timezone);
  const delta = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (field in next && typeof next[field] === 'number') {
    next[field] += delta;
  }
  next.updatedAtMs = nowMs;
  return next;
}

/**
 * Picks up to 3 concrete ₹0 Indian swaps (prioritizing late-night-safe items when eating window is closed).
 * @param {string[]} swapTags
 * @param {boolean} lateNightLock
 * @param {any} [catalog=CATALOG]
 */
export function pickPauseSwaps(swapTags, lateNightLock, catalog = CATALOG) {
  const tags = Array.isArray(swapTags) && swapTags.length > 0
    ? swapTags
    : (lateNightLock ? ['late_night', 'sweet', 'chips'] : ['swiggy', 'zomato', 'junk']);

  if (!lateNightLock) {
    return getSwapsForTags(tags, { limit: 3 }, catalog).map((s) => ({
      title: s.title,
      quickHomeSwap: s.quickHomeSwap,
      orderBetterSwap: s.orderBetterSwap,
      estimatedHomeCostInr: s.estimatedHomeCostInr ?? 0
    }));
  }

  const safeFirst = getSwapsForTags(tags, { lateNightSafeOnly: true, limit: 3 }, catalog);
  const out = safeFirst.map((s) => ({
    title: s.title,
    quickHomeSwap: s.quickHomeSwap,
    orderBetterSwap: s.orderBetterSwap,
    estimatedHomeCostInr: s.estimatedHomeCostInr ?? 0
  }));

  const fallbacks = [
    {
      title: 'Late-Night Zero-Calorie Reset',
      quickHomeSwap: 'Warm plain water or unsweetened jeera/saunf water + brush teeth to close the craving loop.',
      orderBetterSwap: 'Close the app and save the craving for your 9:00 AM breakfast window.',
      estimatedHomeCostInr: 0
    },
    {
      title: 'Chamomile / Warm Haldi Water + Pause',
      quickHomeSwap: 'Plain warm water with a pinch of ajwain or saunf (₹0) and 5 minutes away from screens.',
      orderBetterSwap: 'Skip late delivery — protect sleep quality and morning hunger signals.',
      estimatedHomeCostInr: 0
    },
    {
      title: 'Brush & Floss Signal',
      quickHomeSwap: 'Brush your teeth right now (₹0) to give your brain a clean kitchen-closed cue.',
      orderBetterSwap: 'Drink 300 ml water and go straight to wind-down mode.',
      estimatedHomeCostInr: 0
    }
  ];
  let fbIdx = 0;
  while (out.length < 3 && fbIdx < fallbacks.length) {
    out.push(fallbacks[fbIdx]);
    fbIdx += 1;
  }
  return out.slice(0, 3);
}

/**
 * Evaluates a tab URL against rules, IST anchor windows, temporary allowlists, and quiet mode.
 * Returns a complete UI-ready payload for guard.js (no catalog import needed in content script).
 * @param {{
 *   urlString: string,
 *   nowMs?: number,
 *   rules?: any,
 *   quietMode?: any,
 *   tempExceptions?: Array<any>,
 *   theme?: 'light' | 'dark' | 'system',
 *   catalog?: any
 * }} params
 */
export function evaluateTabUrl({
  urlString,
  nowMs = Date.now(),
  rules = {},
  quietMode = null,
  tempExceptions = [],
  theme = 'system',
  catalog = CATALOG
}) {
  if (isRestrictedUrl(urlString)) {
    return {
      shouldPause: false,
      isRestricted: true,
      classification: null,
      activeExceptions: pruneExpiredExceptions(tempExceptions, nowMs),
      overlayPayload: null
    };
  }

  const activeExceptions = pruneExpiredExceptions(tempExceptions, nowMs);
  const allowlistExceptions = activeExceptions.map((e) => e.pattern);
  const mergedRules = {
    ...rules,
    allowlistExceptions
  };

  const classification = classifyUrl(urlString, nowMs, mergedRules);
  const tz = rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const nowMin = getIstMinutesOfDay(nowMs, tz);
  const anchorPhase = getAnchorPhase(nowMin, rules?.anchors ?? {});
  const quietActive = isQuietModeActive(quietMode, nowMs);

  if (!classification.matched) {
    return {
      shouldPause: false,
      isRestricted: false,
      isQuietSuppressed: false,
      classification,
      activeExceptions,
      overlayPayload: null
    };
  }

  const tpl = classification.templateId
    ? getCoachTemplate(classification.templateId, {
        app: classification.hostname ?? 'this site',
        timeLabel: formatIstTime12h(nowMs, tz),
        eatEnd: formatHHMM12h(rules?.anchors?.eatEnd ?? '21:00'),
        windDown: formatHHMM12h(rules?.anchors?.windDown ?? '23:15')
      }, catalog)
    : null;

  const isFoodOrLateNight =
    classification.pillar === 'eating_snacking' ||
    classification.category?.includes('food') ||
    classification.category?.includes('quick_commerce');

  const swaps = isFoodOrLateNight
    ? pickPauseSwaps(classification.swapTags, classification.lateNightLock, catalog)
    : [];

  const resetTips = !isFoodOrLateNight
    ? [
        {
          title: 'Physiological Sigh (50s)',
          detail: 'Double inhale through your nose, then one long slow exhale through your mouth.'
        },
        {
          title: '20-20-20 + Posture Check',
          detail: 'Look 20 feet away, drop your shoulders, and blink slowly 10 times.'
        },
        {
          title: 'One Intentional Next Action',
          detail: 'Name one real task or step away for 2 minutes of water.'
        }
      ]
    : [];

  const recoveryFix = getRecoveryFix(
    classification.templateId ?? classification.pillar ?? 'fix_sigh_one_task',
    catalog
  );

  const badgeLabel = classification.lateNightLock && isFoodOrLateNight
    ? 'Late-Night Eating Lock'
    : classification.curfewActive
      ? 'Sleep Curfew Active'
      : classification.category === 'short_form_reels' || classification.category === 'short_form_shorts'
        ? 'Short-Form Loop Guard'
        : classification.category === 'custom_domain_rule'
          ? 'Custom Guard Rule'
          : isFoodOrLateNight
            ? 'Food Delivery Pause'
            : 'Intentional Check';

  const canUseEduAllowlist =
    classification.pillar !== 'eating_snacking' &&
    classification.category !== 'food_delivery' &&
    classification.category !== 'food_delivery_checkout' &&
    classification.category !== 'food_delivery_late_night' &&
    classification.category !== 'quick_commerce' &&
    classification.category !== 'quick_commerce_late_night';

  const pauseSeconds = Number.isInteger(classification.pauseSeconds) && classification.pauseSeconds > 0
    ? classification.pauseSeconds
    : 60;

  return {
    shouldPause: true,
    isRestricted: false,
    isQuietSuppressed: quietActive,
    classification,
    activeExceptions,
    overlayPayload: {
      urlHost: safeDomainForLog(urlString),
      category: classification.category,
      pillar: classification.pillar ?? 'stress_focus',
      severity: classification.severity ?? 'firm',
      badgeLabel,
      title: tpl?.title ?? 'Pause for 60 seconds first',
      reason: classification.reason || tpl?.body || 'Take one slow breath before continuing.',
      why: tpl?.why ?? 'A short pause breaks automatic impulse loops and returns control to your 90-day goal.',
      consequence: tpl?.consequence ?? '',
      pauseSeconds,
      swaps,
      resetTips,
      recoveryFix: recoveryFix
        ? {
            id: recoveryFix.id,
            title: recoveryFix.title,
            steps: Array.isArray(recoveryFix.steps) ? recoveryFix.steps : []
          }
        : null,
      canUseEduAllowlist,
      eduMinutes: EDU_ALLOW_MINUTES,
      slipMinutes: SLIP_UNLOCK_MINUTES,
      anchorLabel: anchorPhase.label,
      timeLabel: formatIstTime12h(nowMs, tz),
      theme: resolveEffectiveTheme(theme, nowMin, rules?.anchors?.windDown ?? '23:15')
    }
  };
}

/**
 * Resolves UI theme token ('light' | 'dark') without overriding explicit user choices.
 * @param {'light' | 'dark' | 'system'} themePref
 * @param {number} _nowMin
 * @param {string} _windDown
 * @returns {'light' | 'dark' | 'system'}
 */
export function resolveEffectiveTheme(themePref, _nowMin = 0, _windDown = '23:15') {
  if (themePref === 'light' || themePref === 'dark') return themePref;
  return 'system';
}

/**
 * Pure policy check for periodic alarms (eye 20-20-20, posture 60m, hydration 90m, sleep wind-down).
 * Strictly suppresses eye/posture/hydration nudges when idle, locked, or in Class/Meeting Quiet Mode.
 * @param {{
 *   kind: 'eye_20_20_20' | 'posture_60m' | 'hydration_90m' | 'wind_down_check',
 *   idleState: 'active' | 'idle' | 'locked',
 *   quietMode: any,
 *   nudgeState: any,
 *   rules: any,
 *   nowMs?: number,
 *   catalog?: any
 * }} params
 */
export function shouldFirePeriodicNudge({
  kind,
  idleState = 'active',
  quietMode = null,
  nudgeState = {},
  rules = {},
  nowMs = Date.now(),
  catalog = CATALOG
}) {
  const tz = rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const nowMin = getIstMinutesOfDay(nowMs, tz);
  const dateKey = getIstDateKey(nowMs, tz);
  const quietActive = isQuietModeActive(quietMode, nowMs);
  const isAway = idleState === 'idle' || idleState === 'locked';

  if (kind === 'wind_down_check') {
    const phase = getAnchorPhase(nowMin, rules?.anchors ?? {});
    if (!phase.isCurfew) {
      return { fire: false, reason: 'outside_wind_down_window', notification: null, showDimmer: false };
    }
    if (nudgeState?.lastWindDownAlertDateKey === dateKey) {
      return { fire: false, reason: 'already_notified_today', notification: null, showDimmer: false };
    }
    if (quietActive) {
      return { fire: false, reason: 'quiet_mode_active', notification: null, showDimmer: false };
    }
    const tpl = getCoachTemplate('sleep_wind_down_2315', {
      timeLabel: formatIstTime12h(nowMs, tz),
      windDown: formatHHMM12h(rules?.anchors?.windDown ?? '23:15')
    }, catalog);
    return {
      fire: true,
      reason: 'wind_down_curfew_started',
      dateKey,
      showDimmer: false,
      notification: {
        id: `vg_wind_down_${dateKey}`,
        kind: 'wind_down_check',
        templateId: tpl.id,
        title: tpl.title,
        message: `${tpl.body}\nWhy: ${tpl.why}`,
        buttons: [{ title: 'Done' }, { title: '60s Reset' }]
      }
    };
  }

  // Eye, posture, hydration nudges strictly pause when idle/locked or in Quiet Mode
  if (isAway) {
    return { fire: false, reason: `user_${idleState}`, notification: null, showDimmer: false };
  }
  if (quietActive) {
    return { fire: false, reason: 'quiet_mode_active', notification: null, showDimmer: false };
  }

  if (Number.isFinite(nudgeState?.snoozedUntilMs) && nudgeState.snoozedUntilMs > nowMs) {
    if (!nudgeState.snoozeKind || nudgeState.snoozeKind === kind || nudgeState.snoozeKind === 'all') {
      return { fire: false, reason: 'snoozed', notification: null, showDimmer: false };
    }
  }

  if (kind === 'eye_20_20_20') {
    const tpl = getCoachTemplate('eye_20_20_20', {
      timeLabel: formatIstTime12h(nowMs, tz)
    }, catalog);
    return {
      fire: true,
      reason: 'eye_interval_due',
      showDimmer: true,
      dimmerPayload: {
        title: '20-20-20 Eye Break',
        prompt: 'Look 20 feet away · 10 slow blinks · Relax shoulders',
        durationSeconds: 20,
        snoozeMinutes: 5
      },
      notification: {
        id: `vg_eye_${nowMs}`,
        kind: 'eye_20_20_20',
        templateId: tpl.id,
        title: tpl.title,
        message: `${tpl.body}\nWhy: ${tpl.why}`,
        buttons: [{ title: 'Done' }, { title: 'Snooze 10m' }]
      }
    };
  }

  if (kind === 'posture_60m') {
    const tpl = getCoachTemplate('posture_sit_60m', {
      timeLabel: formatIstTime12h(nowMs, tz)
    }, catalog);
    return {
      fire: true,
      reason: 'posture_interval_due',
      showDimmer: false,
      notification: {
        id: `vg_posture_${nowMs}`,
        kind: 'posture_60m',
        templateId: tpl.id,
        title: tpl.title,
        message: `${tpl.body}\nWhy: ${tpl.why}`,
        buttons: [{ title: 'Done' }, { title: 'Snooze 10m' }]
      }
    };
  }

  if (kind === 'hydration_90m') {
    const tpl = getCoachTemplate('hydration_due', {
      timeLabel: formatIstTime12h(nowMs, tz)
    }, catalog);
    return {
      fire: true,
      reason: 'hydration_interval_due',
      showDimmer: false,
      notification: {
        id: `vg_water_${nowMs}`,
        kind: 'hydration_90m',
        templateId: tpl.id,
        title: tpl.title,
        message: `${tpl.body}\nWhy: ${tpl.why}`,
        buttons: [{ title: 'Water First' }, { title: 'Snooze 10m' }]
      }
    };
  }

  return { fire: false, reason: 'unknown_kind', notification: null, showDimmer: false };
}

/**
 * Builds a canonical daily-log habit event matching schemas.mjs validateDailyLogPayload().
 * Honors "Pause event details when locked" by redacting domain/note details when vault is locked.
 * @param {{
 *   pillar: string,
 *   type: string,
 *   trigger: string,
 *   severity?: 'gentle' | 'firm' | 'strict',
 *   note?: string,
 *   recoveryFixId?: string,
 *   pausedSeconds?: number,
 *   tsMs?: number,
 *   pauseDetailsWhenLocked?: boolean,
 *   vaultUnlocked?: boolean
 * }} input
 */
export function buildHabitEvent(input) {
  const tsMs = Number.isFinite(input.tsMs) ? Math.round(input.tsMs) : Date.now();
  const redact = Boolean(input.pauseDetailsWhenLocked && !input.vaultUnlocked);

  /** @type {Record<string, any>} */
  const event = {
    eventId: makeShortId('evt'),
    tsMs,
    pillar: input.pillar,
    type: input.type,
    trigger: redact ? 'guarded_event_redacted' : String(input.trigger || 'extension_event').slice(0, 80),
    sourceDevice: CLIENT_DEVICE_ID,
    severity: input.severity ?? 'firm'
  };

  if (Number.isInteger(input.pausedSeconds) && input.pausedSeconds >= 0) {
    event.pausedSeconds = input.pausedSeconds;
  }
  if (input.recoveryFixId && !redact) {
    event.recoveryFixId = String(input.recoveryFixId).slice(0, 60);
  }
  if (input.note && !redact) {
    event.note = String(input.note).slice(0, 500);
  } else if (redact) {
    event.note = 'Details paused while vault is locked.';
  }
  return event;
}

/**
 * Builds a clean, UI-ready popup status snapshot from storage contents.
 * @param {{
 *   settings: any,
 *   rules: any,
 *   counters: any,
 *   quietMode: any,
 *   tempExceptions: any,
 *   nudgeState: any,
 *   queueCount: number,
 *   hasVault: boolean,
 *   vaultUnlocked: boolean,
 *   syncMeta: any,
 *   nowMs?: number
 * }} params
 */
export function buildStatusSnapshot({
  settings,
  rules,
  counters,
  quietMode,
  tempExceptions,
  nudgeState,
  queueCount,
  hasVault,
  vaultUnlocked,
  syncMeta,
  nowMs = Date.now()
}) {
  const tz = rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
  const nowMin = getIstMinutesOfDay(nowMs, tz);
  const todayIso = getIstIsoDate(nowMs, tz);
  const phase = getAnchorPhase(nowMin, rules?.anchors ?? {});
  const startIso = settings?.glowUpStartIso || todayIso;
  const glow = getGlowUpDayAndPhase(startIso, todayIso);
  const rolledCounters = rolloverCountersIfNeeded(counters, nowMs, tz);
  const activeExceptions = pruneExpiredExceptions(tempExceptions, nowMs);
  const quietActive = isQuietModeActive(quietMode, nowMs);

  return {
    nowMs,
    timeLabel: formatIstTime12h(nowMs, tz),
    dateKey: rolledCounters.dateKey,
    todayIso,
    timezone: tz,
    anchors: {
      wake: rules?.anchors?.wake ?? '08:00',
      eatStart: rules?.anchors?.eatStart ?? '09:00',
      eatEnd: rules?.anchors?.eatEnd ?? '21:00',
      windDown: rules?.anchors?.windDown ?? '23:15',
      sleep: rules?.anchors?.sleep ?? '00:00',
      eatWindowLabel: `${formatHHMM12h(rules?.anchors?.eatStart ?? '09:00')} – ${formatHHMM12h(rules?.anchors?.eatEnd ?? '21:00')}`,
      windDownLabel: formatHHMM12h(rules?.anchors?.windDown ?? '23:15')
    },
    phase,
    glowUpDay: glow.glowUpDay,
    glowUpPhaseLabel: glow.phaseLabel,
    counters: rolledCounters,
    waterTargetMl: rules?.waterTargetMl ?? 2500,
    quietMode: quietActive
      ? {
          active: true,
          activeUntilMs: quietMode.activeUntilMs,
          remainingMin: Math.max(1, Math.ceil((quietMode.activeUntilMs - nowMs) / 60_000)),
          durationMin: quietMode.durationMin ?? 30,
          label: quietMode.label ?? 'Class / Meeting Quiet Mode'
        }
      : { active: false, activeUntilMs: 0, remainingMin: 0, durationMin: 0, label: '' },
    activeExceptionCount: activeExceptions.length,
    idleState: nudgeState?.idleState ?? 'active',
    theme: settings?.theme ?? 'system',
    pauseDetailsWhenLocked: Boolean(settings?.pauseDetailsWhenLocked),
    allSitesDimmerEnabled: Boolean(settings?.allSitesDimmerEnabled),
    queueCount: Number.isInteger(queueCount) ? queueCount : 0,
    hasVault: Boolean(hasVault),
    vaultUnlocked: Boolean(vaultUnlocked),
    syncConfigured: Boolean(syncMeta?.configured),
    lastSyncedAtMs: syncMeta?.lastSyncedAtMs ?? 0,
    lastSyncStatus: syncMeta?.lastSyncStatus ?? 'local_only',
    breathingProtocols: (CATALOG.stressFocus?.breathingProtocols ?? []).slice(0, 2)
  };
}
