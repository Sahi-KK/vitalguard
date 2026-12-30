/**
 * VitalGuard URL & Distraction Classifier
 * Pure ES2022, zero external dependencies. Shared across web/, mac-extension/, and mac-menubar/.
 */

import { DEFAULT_TIMEZONE, getIstDayOfWeek, getIstMinutesOfDay, isTimeInWindow } from './istTime.mjs';

export const DEFAULT_ALLOW_YOUTUBE_PATHS = Object.freeze(['/feed/library', '/account', '/paid_memberships']);

const FOOD_DELIVERY_DOMAINS = Object.freeze(['swiggy.com', 'zomato.com']);
const QUICK_COMMERCE_DOMAINS = Object.freeze(['blinkit.com', 'zeptonow.com']);

/**
 * Strips leading "www." / "m." / "mobile." and lowercases hostname safely.
 * @param {string} hostname
 * @returns {string}
 */
export function normalizeHostname(hostname) {
  return String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(www|m|mobile)\./, '');
}

/**
 * Matches targetDomain against hostname (exact or subdomain).
 * @param {string} hostname
 * @param {string} targetDomain
 * @returns {boolean}
 */
function hostMatches(hostname, targetDomain) {
  const cleanHost = normalizeHostname(hostname);
  const cleanTarget = normalizeHostname(targetDomain);
  if (!cleanTarget) return false;
  return cleanHost === cleanTarget || cleanHost.endsWith(`.${cleanTarget}`);
}

/**
 * Returns true if the URL matches any entry in allowlist (exact host, host+path prefix, or substring).
 * @param {URL} parsedUrl
 * @param {string[]} allowlist
 * @returns {boolean}
 */
function matchesAllowlist(parsedUrl, allowlist) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return false;
  const full = `${normalizeHostname(parsedUrl.hostname)}${parsedUrl.pathname}${parsedUrl.search}`.toLowerCase();
  const fullWithProto = parsedUrl.href.toLowerCase();
  return allowlist.some((raw) => {
    const entry = String(raw || '').trim().toLowerCase();
    if (!entry) return false;
    return full.startsWith(entry) || full.includes(entry) || fullWithProto.startsWith(entry);
  });
}

/**
 * Checks whether a timestamp lies inside any configured quiet hour window.
 * @param {number} nowMin
 * @param {number} dayOfWeek
 * @param {Array<{ days?: number[], start: string, end: string }>} quietHours
 * @returns {boolean}
 */
function isInQuietHours(nowMin, dayOfWeek, quietHours) {
  if (!Array.isArray(quietHours)) return false;
  return quietHours.some((qh) => {
    if (!qh || typeof qh.start !== 'string' || typeof qh.end !== 'string') return false;
    const days = Array.isArray(qh.days) ? qh.days : [0, 1, 2, 3, 4, 5, 6];
    if (!days.includes(dayOfWeek)) return false;
    try {
      return isTimeInWindow(nowMin, qh.start, qh.end);
    } catch {
      return false;
    }
  });
}

/**
 * @param {Partial<{
 *   matched: boolean,
 *   category: string | null,
 *   pillar: string | null,
 *   templateId: string | null,
 *   severity: 'gentle' | 'firm' | 'strict' | null,
 *   pauseSeconds: number,
 *   reason: string,
 *   swapTags: string[],
 *   curfewActive: boolean,
 *   lateNightLock: boolean,
 *   inQuietHours: boolean,
 *   allowlisted: boolean,
 *   matchedRuleId: string | null,
 *   hostname: string | null
 * }>} partial
 */
function makeResult(partial = {}) {
  return {
    matched: Boolean(partial.matched),
    category: partial.category ?? null,
    pillar: partial.pillar ?? null,
    templateId: partial.templateId ?? null,
    severity: partial.severity ?? null,
    pauseSeconds: partial.pauseSeconds ?? 0,
    reason: partial.reason ?? '',
    swapTags: Array.isArray(partial.swapTags) ? partial.swapTags : [],
    curfewActive: Boolean(partial.curfewActive),
    lateNightLock: Boolean(partial.lateNightLock),
    inQuietHours: Boolean(partial.inQuietHours),
    allowlisted: Boolean(partial.allowlisted),
    matchedRuleId: partial.matchedRuleId ?? null,
    hostname: partial.hostname ?? null
  };
}

/**
 * Classifies a browser URL against VitalGuard defaults, IST anchor windows, allowlists, and custom rules.
 * @param {string} urlString
 * @param {number} [nowMs=Date.now()]
 * @param {{
 *   anchors?: { eatStart?: string, eatEnd?: string, windDown?: string, wake?: string, timezone?: string },
 *   monitoredDomains?: string[],
 *   enableQuickCommerce?: boolean,
 *   allowInstagramDirect?: boolean,
 *   educationalAllowlist?: string[],
 *   allowlistExceptions?: string[],
 *   quietHours?: Array<{ days?: number[], start: string, end: string }>,
 *   customRules?: Array<any>
 * }} [rules={}]
 */
export function classifyUrl(urlString, nowMs = Date.now(), rules = {}) {
  if (typeof urlString !== 'string' || urlString.trim().length === 0) {
    return makeResult();
  }
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return makeResult();
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return makeResult();
  }

  const hostname = normalizeHostname(parsed.hostname);
  const path = parsed.pathname.toLowerCase();
  const anchors = rules.anchors ?? {};
  const tz = anchors.timezone ?? DEFAULT_TIMEZONE;
  const eatStart = anchors.eatStart ?? '09:00';
  const eatEnd = anchors.eatEnd ?? '21:00';
  const windDown = anchors.windDown ?? '23:15';
  const curfewEnd = '07:30';

  const nowMin = getIstMinutesOfDay(nowMs, tz);
  const dayOfWeek = getIstDayOfWeek(nowMs, tz);
  const curfewActive = isTimeInWindow(nowMin, windDown, curfewEnd);
  const lateNightLock = !isTimeInWindow(nowMin, eatStart, eatEnd);
  const inQuietHours = isInQuietHours(nowMin, dayOfWeek, rules.quietHours ?? []);

  // Combined user allowlists (educational channels/URLs + temporary session exceptions)
  const combinedAllowlist = [
    ...(Array.isArray(rules.educationalAllowlist) ? rules.educationalAllowlist : []),
    ...(Array.isArray(rules.allowlistExceptions) ? rules.allowlistExceptions : [])
  ];
  if (matchesAllowlist(parsed, combinedAllowlist)) {
    return makeResult({
      matched: false,
      allowlisted: true,
      curfewActive,
      lateNightLock,
      inQuietHours,
      hostname,
      reason: 'Matched user educational/session allowlist.'
    });
  }

  const monitoredSet = new Set(
    Array.isArray(rules.monitoredDomains)
      ? rules.monitoredDomains.map((d) => normalizeHostname(d))
      : ['swiggy.com', 'zomato.com', 'instagram.com', 'youtube.com']
  );
  const quickCommerceEnabled =
    Boolean(rules.enableQuickCommerce) ||
    QUICK_COMMERCE_DOMAINS.some((d) => monitoredSet.has(d));

  // 1. Custom domain_visit rules take priority when enabled and active in schedule
  if (Array.isArray(rules.customRules)) {
    for (const rule of rules.customRules) {
      if (!rule || rule.deleted || !rule.enabled || rule.triggerType !== 'domain_visit') continue;
      if (rule.schedule) {
        const days = Array.isArray(rule.schedule.days) ? rule.schedule.days : [0, 1, 2, 3, 4, 5, 6];
        if (!days.includes(dayOfWeek)) continue;
        try {
          if (!isTimeInWindow(nowMin, rule.schedule.start, rule.schedule.end)) continue;
        } catch {
          continue;
        }
      }
      const targets = Array.isArray(rule.matchTargets) ? rule.matchTargets : [];
      const fullLower = `${hostname}${path}${parsed.search.toLowerCase()}`;
      const hit = targets.some((t) => {
        const norm = String(t || '').trim().toLowerCase();
        if (!norm) return false;
        return hostMatches(hostname, norm) || fullLower.includes(norm);
      });
      if (hit) {
        return makeResult({
          matched: true,
          category: 'custom_domain_rule',
          pillar: rule.pillar ?? 'stress_focus',
          templateId: null,
          severity: rule.severity ?? 'firm',
          pauseSeconds: Number.isInteger(rule.pauseSeconds) ? rule.pauseSeconds : 60,
          reason: rule.promptMessage || `Custom rule triggered: ${rule.title}`,
          swapTags: [],
          curfewActive,
          lateNightLock,
          inQuietHours,
          matchedRuleId: rule.id ?? null,
          hostname
        });
      }
    }
  }

  // 2. Food delivery (Swiggy & Zomato)
  if (FOOD_DELIVERY_DOMAINS.some((d) => hostMatches(hostname, d) && monitoredSet.has(d))) {
    const isSwiggy = hostMatches(hostname, 'swiggy.com');
    const isInstamart = isSwiggy && path.startsWith('/instamart');
    if (isInstamart && !quickCommerceEnabled) {
      return makeResult({
        matched: false,
        curfewActive,
        lateNightLock,
        inQuietHours,
        hostname,
        reason: 'Swiggy Instamart monitoring is optional and currently disabled.'
      });
    }
    const isCheckout = /\/(checkout|cart|order|delivery|restaurants|search)/.test(path);
    const appLabel = isSwiggy ? (isInstamart ? 'Swiggy Instamart' : 'Swiggy') : 'Zomato';
    if (lateNightLock) {
      return makeResult({
        matched: true,
        category: 'food_delivery_late_night',
        pillar: 'eating_snacking',
        templateId: 'eat_late_night_lock',
        severity: 'strict',
        pauseSeconds: 60,
        reason: `Eating window closed (${eatEnd} IST). Step away from ${appLabel} or grab plain water.`,
        swapTags: ['late_night', 'sweet', 'swiggy', 'zomato'],
        curfewActive,
        lateNightLock,
        inQuietHours,
        hostname
      });
    }
    return makeResult({
      matched: true,
      category: isCheckout ? 'food_delivery_checkout' : 'food_delivery',
      pillar: 'eating_snacking',
      templateId: 'eat_delivery_intercept',
      severity: isCheckout ? 'strict' : 'firm',
      pauseSeconds: 60,
      reason: `60s pause before ordering on ${appLabel}. Drink water and check the ₹0 home swap first.`,
      swapTags: ['swiggy', 'zomato', 'junk', isSwiggy ? 'burger' : 'pizza'],
      curfewActive,
      lateNightLock,
      inQuietHours,
      hostname
    });
  }

  // 3. Optional Quick-Commerce (Blinkit / Zepto)
  if (quickCommerceEnabled && QUICK_COMMERCE_DOMAINS.some((d) => hostMatches(hostname, d))) {
    const appLabel = hostMatches(hostname, 'blinkit.com') ? 'Blinkit' : 'Zepto';
    return makeResult({
      matched: true,
      category: lateNightLock ? 'quick_commerce_late_night' : 'quick_commerce',
      pillar: 'eating_snacking',
      templateId: lateNightLock ? 'eat_late_night_lock' : 'eat_mindless_snack',
      severity: lateNightLock ? 'strict' : 'firm',
      pauseSeconds: 60,
      reason: lateNightLock
        ? `Eating window closed. Pause 60s before late-night snack ordering on ${appLabel}.`
        : `60s snack check on ${appLabel}: groceries or impulse junk?`,
      swapTags: lateNightLock ? ['late_night', 'chips'] : ['chips', 'desk_snack'],
      curfewActive,
      lateNightLock,
      inQuietHours,
      hostname
    });
  }

  // 4. Instagram (Reels/Feed vs Direct messages allow option)
  if (hostMatches(hostname, 'instagram.com') && monitoredSet.has('instagram.com')) {
    const allowDirect = rules.allowInstagramDirect !== false;
    if (path.startsWith('/direct')) {
      if (allowDirect && !curfewActive) {
        return makeResult({
          matched: false,
          allowlisted: true,
          curfewActive,
          lateNightLock,
          inQuietHours,
          hostname,
          reason: 'Instagram Direct messages allowed outside sleep curfew.'
        });
      }
      if (curfewActive) {
        return makeResult({
          matched: true,
          category: 'curfew_social',
          pillar: 'sleep_phone',
          templateId: 'sleep_doomscroll_lock',
          severity: 'strict',
          pauseSeconds: 60,
          reason: `Sleep curfew active (${windDown}–${curfewEnd} IST). Wrap up Instagram messages for tomorrow.`,
          swapTags: ['late_night'],
          curfewActive,
          lateNightLock,
          inQuietHours,
          hostname
        });
      }
    }
    const isReels = path.startsWith('/reels') || path.startsWith('/reel/') || path === '/reel';
    if (isReels) {
      return makeResult({
        matched: true,
        category: curfewActive ? 'curfew_reels' : 'short_form_reels',
        pillar: 'sleep_phone',
        templateId: 'sleep_doomscroll_lock',
        severity: curfewActive ? 'strict' : 'firm',
        pauseSeconds: 60,
        reason: curfewActive
          ? 'Sleep curfew: Instagram Reels break deep sleep recovery.'
          : '60s friction pause before Instagram Reels loop.',
        swapTags: curfewActive ? ['late_night'] : [],
        curfewActive,
        lateNightLock,
        inQuietHours,
        hostname
      });
    }
    return makeResult({
      matched: true,
      category: curfewActive ? 'curfew_social' : 'social_feed',
      pillar: 'sleep_phone',
      templateId: curfewActive ? 'sleep_doomscroll_lock' : 'stress_breathing_reset',
      severity: curfewActive ? 'strict' : 'gentle',
      pauseSeconds: curfewActive ? 60 : 30,
      reason: curfewActive
        ? 'Sleep curfew active — close Instagram feed and wind down.'
        : 'Intentional check: are you replying to something specific or scrolling out of habit?',
      swapTags: curfewActive ? ['late_night'] : [],
      curfewActive,
      lateNightLock,
      inQuietHours,
      hostname
    });
  }

  // 5. YouTube (Shorts always flagged; watch/home gated by curfew or allowlist)
  if (
    (hostMatches(hostname, 'youtube.com') || hostMatches(hostname, 'youtu.be')) &&
    monitoredSet.has('youtube.com')
  ) {
    const isShorts = hostMatches(hostname, 'youtube.com') && path.startsWith('/shorts');
    if (isShorts) {
      return makeResult({
        matched: true,
        category: curfewActive ? 'curfew_shorts' : 'short_form_shorts',
        pillar: 'sleep_phone',
        templateId: 'sleep_doomscroll_lock',
        severity: curfewActive ? 'strict' : 'firm',
        pauseSeconds: 60,
        reason: curfewActive
          ? 'Sleep curfew: YouTube Shorts hijack bedtime.'
          : '60s friction pause before YouTube Shorts loop.',
        swapTags: curfewActive ? ['late_night'] : [],
        curfewActive,
        lateNightLock,
        inQuietHours,
        hostname
      });
    }
    if (DEFAULT_ALLOW_YOUTUBE_PATHS.some((p) => path.startsWith(p)) && !curfewActive) {
      return makeResult({
        matched: false,
        allowlisted: true,
        curfewActive,
        lateNightLock,
        inQuietHours,
        hostname,
        reason: 'Utility YouTube page allowed outside curfew.'
      });
    }
    if (curfewActive) {
      return makeResult({
        matched: true,
        category: 'curfew_youtube',
        pillar: 'sleep_phone',
        templateId: 'sleep_doomscroll_lock',
        severity: 'strict',
        pauseSeconds: 60,
        reason: `Sleep curfew active (${windDown}–${curfewEnd} IST). Stop YouTube playback and start wind-down.`,
        swapTags: ['late_night'],
        curfewActive,
        lateNightLock,
        inQuietHours,
        hostname
      });
    }
    return makeResult({
      matched: false,
      curfewActive,
      lateNightLock,
      inQuietHours,
      hostname,
      reason: 'Regular YouTube watch allowed outside curfew (use 20-20-20 & eating guards).'
    });
  }

  return makeResult({
    matched: false,
    curfewActive,
    lateNightLock,
    inQuietHours,
    hostname
  });
}
