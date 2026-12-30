/**
 * VitalGuard Coach Copy, Template Interpolation & Recovery Fix Lookup
 * Zero external dependencies, pure ES2022. Reads canonical data from catalogData.mjs
 * (byte-verified against shared/catalog.json by scripts/sync_shared.mjs).
 */

import { CATALOG } from './catalogData.mjs';
import { formatHHMM12h, formatIstTime12h } from './istTime.mjs';

export const ACTION_IDS = Object.freeze([
  'DONE',
  'PAUSE_60S',
  'WATER_FIRST',
  'LOG_SLIP_FIX',
  'SNOOZE_10M'
]);

/**
 * Returns the canonical catalog object.
 * @returns {typeof CATALOG}
 */
export function getCatalog() {
  return CATALOG;
}

/**
 * @param {string} str
 * @param {Record<string, string | number>} vars
 * @returns {string}
 */
function interpolate(str, vars) {
  return String(str).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    return match;
  });
}

/**
 * Looks up pillar metadata by ID.
 * @param {string} pillarId
 * @param {any} [catalog=CATALOG]
 */
export function getPillarMeta(pillarId, catalog = CATALOG) {
  return (catalog.pillars ?? []).find((p) => p.id === pillarId) ?? null;
}

/**
 * Resolves a recovery fix by recoveryFixId, templateId, or pillarId.
 * @param {string} pillarOrTrigger
 * @param {any} [catalog=CATALOG]
 */
export function getRecoveryFix(pillarOrTrigger, catalog = CATALOG) {
  if (!pillarOrTrigger) return null;
  const fixes = catalog.recoveryFixes ?? {};
  if (Object.prototype.hasOwnProperty.call(fixes, pillarOrTrigger)) {
    return fixes[pillarOrTrigger];
  }
  const tpl = catalog.coachTemplates?.[pillarOrTrigger];
  if (tpl && tpl.recoveryFixId && fixes[tpl.recoveryFixId]) {
    return fixes[tpl.recoveryFixId];
  }
  const pillar = getPillarMeta(pillarOrTrigger, catalog);
  if (pillar && pillar.recoveryFixId && fixes[pillar.recoveryFixId]) {
    return fixes[pillar.recoveryFixId];
  }
  return fixes.fix_sigh_one_task ?? null;
}

/**
 * Looks up standard action descriptors for a coach template.
 * @param {string} templateId
 * @param {any} [catalog=CATALOG]
 */
export function getNotificationActions(templateId, catalog = CATALOG) {
  const tpl = catalog.coachTemplates?.[templateId];
  const allActions = Array.isArray(catalog.notificationActions) ? catalog.notificationActions : [];
  const byId = new Map(allActions.map((a) => [a.id, a]));
  const ids = tpl && Array.isArray(tpl.actions) ? tpl.actions : ['DONE', 'SNOOZE_10M'];
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * Filters healthy Swiggy/Zomato swaps matching any provided craving tag.
 * @param {string[]} [tags=[]]
 * @param {{ lateNightSafeOnly?: boolean, limit?: number }} [options={}]
 * @param {any} [catalog=CATALOG]
 */
export function getSwapsForTags(tags = [], options = {}, catalog = CATALOG) {
  const allSwaps = Array.isArray(catalog.swaps) ? catalog.swaps : [];
  const normTags = new Set(tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean));
  let candidates = allSwaps;
  if (options.lateNightSafeOnly) {
    candidates = candidates.filter((s) => Boolean(s.lateNightSafe));
  }
  if (normTags.size > 0) {
    const scored = candidates
      .map((swap) => {
        const overlap = (swap.cravingTags ?? []).filter((tag) =>
          normTags.has(String(tag).toLowerCase())
        ).length;
        return { swap, overlap };
      })
      .filter((entry) => entry.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap);
    if (scored.length > 0) {
      candidates = scored.map((entry) => entry.swap);
    }
  }
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 3;
  return candidates.slice(0, limit);
}

/**
 * Returns interpolated firm coach notification copy + recovery fix + standard action descriptors.
 * @param {string} templateId
 * @param {Record<string, string | number>} [context={}]
 * @param {any} [catalog=CATALOG]
 */
export function getCoachTemplate(templateId, context = {}, catalog = CATALOG) {
  const tpl = catalog.coachTemplates?.[templateId];
  if (!tpl) {
    throw new RangeError(`Unknown coach templateId: "${String(templateId)}".`);
  }
  const anchors = catalog.anchors ?? {};
  const defaults = {
    app: 'this app',
    timeLabel: formatIstTime12h(Date.now(), anchors.timezone ?? 'Asia/Kolkata'),
    eatEnd: formatHHMM12h(anchors.eatEnd ?? '21:00'),
    windDown: formatHHMM12h(anchors.windDown ?? '23:15'),
    waterMl: 0,
    waterTargetMl: anchors.waterTargetMl ?? 2500,
    workoutName: catalog.workouts?.[0]?.name ?? 'Full-Body Foundation',
    glowUpDay: 1,
    steps: 0,
    stepsTarget: anchors.stepsTarget ?? 8000,
    daysSinceWash: anchors.hairWashEveryDays ?? 3,
    daysSincePillowcase: anchors.pillowcaseEveryDays ?? 7
  };
  const vars = { ...defaults, ...context };
  const fix = getRecoveryFix(tpl.recoveryFixId ?? tpl.pillar, catalog);
  const actions = getNotificationActions(templateId, catalog);
  return {
    id: tpl.id,
    pillar: tpl.pillar,
    title: interpolate(tpl.title, vars),
    body: interpolate(tpl.body, vars),
    why: tpl.why,
    consequence: tpl.consequence,
    channel: tpl.channel,
    severity: tpl.severity,
    pauseSeconds: tpl.pauseSeconds,
    allowSnooze: Boolean(tpl.allowSnooze),
    maxSnoozes: tpl.maxSnoozes ?? 0,
    actions: [...(tpl.actions ?? [])],
    actionDescriptors: actions,
    recoveryFixId: tpl.recoveryFixId,
    recoveryFix: fix,
    swapTags: [...(tpl.swapTags ?? [])]
  };
}
