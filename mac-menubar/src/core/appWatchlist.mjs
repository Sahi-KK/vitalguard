/**
 * VitalGuard Safe Active-App Watchlist & lsappinfo Parser
 * Zero electron imports. Zero shell interpolation.
 * Privacy guarantee: raw bundle IDs live strictly inside private RAM ring buffers
 * and are NEVER emitted to encrypted logs, JSON exports, or cloud sync.
 */

import { CATALOG } from '../vendor/lib/index.mjs';

export const LSAPPINFO_BIN = '/usr/bin/lsappinfo';

export const DEFAULT_MACOS_CURFEW_BUNDLES = Object.freeze([
  ...(CATALOG.monitoredDefaults?.macosCurfewBundles ?? [
    'com.google.Chrome',
    'company.thebrowser.Browser',
    'com.brave.Browser',
    'com.apple.Safari',
    'com.netflix.Netflix'
  ])
]);

export const DEFAULT_ENTERTAINMENT_BUNDLES = Object.freeze([
  'com.netflix.Netflix',
  'com.amazon.aiv.AIVApp',
  'com.apple.TV',
  'org.videolan.vlc',
  'com.valvesoftware.steam',
  'com.discord.discord'
]);

const ASN_RE = /\b(0x[0-9a-fA-F]{1,16}-0x[0-9a-fA-F]{1,16})\b/;
const STRICT_ASN_RE = /^0x[0-9a-fA-F]{1,16}-0x[0-9a-fA-F]{1,16}$/;
const BUNDLE_KEY_RE = /"(?:CFBundleIdentifier|LSBundleIdentifier|bundleID|bundleid)"\s*=\s*"([A-Za-z0-9._-]{2,128})"/i;
const BUNDLE_UNQUOTED_RE = /\b(?:CFBundleIdentifier|LSBundleIdentifier|bundleID|bundleid)\s*=\s*"?([A-Za-z0-9._-]{2,128})"?/i;
const SAFE_BUNDLE_RE = /^[A-Za-z0-9._-]{2,128}$/;

const ALLOWED_TRIGGER_CODES = Object.freeze(new Set([
  'late_night_active',
  'curfew_entertainment_active',
  'sit_streak_60m',
  'sit_streak_120m',
  'custom_app_rule'
]));

/**
 * Returns fixed argv for `lsappinfo front`.
 * @returns {readonly ['front']}
 */
export function buildLsappinfoFrontArgs() {
  return Object.freeze(['front']);
}

/**
 * Validates ASN token and returns fixed argv for `lsappinfo info -only bundleid <asn>`.
 * Throws on any unexpected token so command argument injection is impossible.
 * @param {string} asn
 * @returns {readonly string[]}
 */
export function buildLsappinfoInfoArgs(asn) {
  if (typeof asn !== 'string' || !STRICT_ASN_RE.test(asn)) {
    throw new RangeError('Invalid lsappinfo ASN token.');
  }
  return Object.freeze(['info', '-only', 'bundleid', asn]);
}

/**
 * Safely parses stdout from `lsappinfo front` (e.g. `ASN:0x0-0x1c01c:`).
 * @param {string} stdout
 * @returns {string | null}
 */
export function parseLsappinfoFront(stdout) {
  if (typeof stdout !== 'string' || stdout.length === 0 || stdout.length > 4096) {
    return null;
  }
  const match = ASN_RE.exec(stdout);
  if (!match) return null;
  const asn = match[1];
  return STRICT_ASN_RE.test(asn) ? asn : null;
}

/**
 * Safely parses stdout from `lsappinfo info -only bundleid <asn>`.
 * @param {string} stdout
 * @returns {string | null}
 */
export function parseLsappinfoBundleId(stdout) {
  if (typeof stdout !== 'string' || stdout.length === 0 || stdout.length > 8192) {
    return null;
  }
  const match = BUNDLE_KEY_RE.exec(stdout) ?? BUNDLE_UNQUOTED_RE.exec(stdout);
  if (!match) return null;
  const candidate = match[1];
  if (!SAFE_BUNDLE_RE.test(candidate) || candidate.includes('..')) return null;
  return candidate;
}

/**
 * Strips any unexpected fields from a trigger record so raw bundle IDs can NEVER leak to logs.
 * @param {{ triggerCode?: string, pillar?: string, severity?: string, templateId?: string, tsMs?: number }} record
 */
export function sanitizeTriggerForLog(record) {
  if (!record || typeof record !== 'object') return null;
  if (!ALLOWED_TRIGGER_CODES.has(record.triggerCode)) return null;
  const pillar = ['sleep_phone', 'posture_breaks', 'eating_snacking', 'stress_focus', 'eye_care_screen'].includes(record.pillar)
    ? record.pillar
    : 'sleep_phone';
  const severity = ['gentle', 'firm', 'strict'].includes(record.severity) ? record.severity : 'firm';
  return {
    triggerCode: record.triggerCode,
    pillar,
    severity,
    templateId: typeof record.templateId === 'string' && /^[a-z0-9_]{3,64}$/.test(record.templateId)
      ? record.templateId
      : 'sleep_doomscroll_lock',
    tsMs: Number.isFinite(record.tsMs) ? record.tsMs : Date.now()
  };
}

/**
 * Creates a privacy-preserving active-app watchlist matcher.
 * Raw bundle IDs are stored strictly in private closure memory and cleared on lock/suspend.
 * @param {{ curfewBundles?: string[], entertainmentBundles?: string[], maxSamples?: number }} [options]
 */
export function createAppWatchlist(options = {}) {
  const maxSamples = Number.isInteger(options.maxSamples) && options.maxSamples > 0 ? options.maxSamples : 20;
  const baseCurfew = new Set(
    (options.curfewBundles ?? DEFAULT_MACOS_CURFEW_BUNDLES).map((b) => String(b).toLowerCase())
  );
  const baseEntertainment = new Set(
    (options.entertainmentBundles ?? DEFAULT_ENTERTAINMENT_BUNDLES).map((b) => String(b).toLowerCase())
  );

  // Strictly private RAM-only ring buffer — never exposed or serialized!
  let recentSamples = [];
  let triggerCounts = Object.create(null);

  const incrementTrigger = (code) => {
    triggerCounts[code] = (triggerCounts[code] ?? 0) + 1;
  };

  return {
    /**
     * Evaluates an active bundle sample (or null on non-macOS idle-only fallback) and returns
     * ONLY non-identifying trigger records.
     * @param {{
     *   bundleId: string | null,
     *   tsMs: number,
     *   isCurfew: boolean,
     *   sitContinuousMs: number,
     *   quietMode?: boolean,
     *   customAppRules?: Array<{ id: string, pillar: string, severity: string, matchTargets: string[], enabled: boolean, deleted: boolean, triggerType: string }>
     * }} sample
     */
    recordActiveApp(sample) {
      const tsMs = Number.isFinite(sample?.tsMs) ? sample.tsMs : Date.now();
      const rawBundle =
        typeof sample?.bundleId === 'string' && SAFE_BUNDLE_RE.test(sample.bundleId)
          ? sample.bundleId.toLowerCase()
          : null;

      if (rawBundle) {
        recentSamples.push({ bundleId: rawBundle, tsMs });
        if (recentSamples.length > maxSamples) {
          recentSamples = recentSamples.slice(recentSamples.length - maxSamples);
        }
      }

      const triggers = [];

      // Continuous sit streak works even without bundleId (Linux/headless fallback!)
      if (sample?.sitContinuousMs >= 120 * 60_000) {
        const t = sanitizeTriggerForLog({
          triggerCode: 'sit_streak_120m',
          pillar: 'posture_breaks',
          severity: 'strict',
          templateId: 'posture_sit_120m_strict',
          tsMs
        });
        if (t) {
          incrementTrigger(t.triggerCode);
          triggers.push(t);
        }
      } else if (sample?.sitContinuousMs >= 60 * 60_000) {
        const t = sanitizeTriggerForLog({
          triggerCode: 'sit_streak_60m',
          pillar: 'posture_breaks',
          severity: 'firm',
          templateId: 'posture_sit_60m',
          tsMs
        });
        if (t) {
          incrementTrigger(t.triggerCode);
          triggers.push(t);
        }
      }

      if (rawBundle && !sample?.quietMode) {
        if (sample?.isCurfew && (baseCurfew.has(rawBundle) || baseEntertainment.has(rawBundle))) {
          const isEnt = baseEntertainment.has(rawBundle);
          const t = sanitizeTriggerForLog({
            triggerCode: isEnt ? 'curfew_entertainment_active' : 'late_night_active',
            pillar: 'sleep_phone',
            severity: 'strict',
            templateId: 'sleep_doomscroll_lock',
            tsMs
          });
          if (t) {
            incrementTrigger(t.triggerCode);
            triggers.push(t);
          }
        }

        const customRules = Array.isArray(sample?.customAppRules) ? sample.customAppRules : [];
        const matchedCustom = customRules.some((rule) => {
          if (!rule || rule.deleted || !rule.enabled || rule.triggerType !== 'app_open') return false;
          return Array.isArray(rule.matchTargets) &&
            rule.matchTargets.some((target) => String(target).trim().toLowerCase() === rawBundle);
        });
        if (matchedCustom) {
          const t = sanitizeTriggerForLog({
            triggerCode: 'custom_app_rule',
            pillar: 'stress_focus',
            severity: 'firm',
            templateId: 'sleep_doomscroll_lock',
            tsMs
          });
          if (t) {
            incrementTrigger(t.triggerCode);
            triggers.push(t);
          }
        }
      }

      return triggers;
    },

    /**
     * Returns only aggregated non-identifying trigger counts (zero bundle IDs).
     */
    getAggregatedTriggers() {
      return { ...triggerCounts };
    },

    /**
     * Returns count of RAM-only samples without exposing any bundle identifier.
     */
    getSampleCount() {
      return recentSamples.length;
    },

    /**
     * Clears private RAM buffer and aggregated counters (called on lock/suspend/wipe).
     */
    clear() {
      recentSamples.fill({ bundleId: '', tsMs: 0 });
      recentSamples = [];
      triggerCounts = Object.create(null);
    },

    /**
     * Prevents accidental JSON serialization from leaking raw bundle IDs.
     */
    toJSON() {
      return {
        sampleCount: recentSamples.length,
        aggregatedTriggers: { ...triggerCounts },
        rawBundleIdsExported: false
      };
    }
  };
}
