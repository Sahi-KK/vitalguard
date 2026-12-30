/**
 * VitalGuard Deterministic Multi-Device Conflict Merge & Revision Clamp
 * Aligned strictly to firestore.rules isValidRevisionUpdate() (prev <= next <= prev + 1000).
 * Zero external dependencies, pure ES2022.
 */

export const MAX_REVISION_JUMP = 1_000;
export const MAX_SAFE_REVISION = 9_007_199_254_740_991;
export const MAX_DAILY_LOG_EVENTS = 1_000;

/**
 * Computes the next safe Firestore vault revision respecting [remoteRev, remoteRev + 1000].
 * @param {number | null | undefined} localRev
 * @param {number | null | undefined} remoteRev
 * @returns {number}
 */
export function nextRevision(localRev, remoteRev) {
  const safeRemote =
    Number.isSafeInteger(remoteRev) && remoteRev >= 1 ? remoteRev : 0;
  const safeLocal =
    Number.isSafeInteger(localRev) && localRev >= 1 ? localRev : 0;

  if (safeRemote === 0) {
    return Math.min(MAX_SAFE_REVISION, Math.max(1, safeLocal + 1));
  }
  const desired = Math.max(safeRemote + 1, safeLocal + 1);
  const clamped = Math.min(desired, safeRemote + MAX_REVISION_JUMP);
  return Math.min(MAX_SAFE_REVISION, Math.max(safeRemote, clamped));
}

/**
 * Picks the lexicographically newer non-null ISO date string (YYYY-MM-DD).
 * @param {string | null | undefined} a
 * @param {string | null | undefined} b
 * @returns {string | null}
 */
function latestIsoDate(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return a >= b ? a : b;
}

/**
 * Returns the minimum non-null finite timestamp.
 * @param {number | null | undefined} a
 * @param {number | null | undefined} b
 * @returns {number | null}
 */
function earliestTimestamp(a, b) {
  const aOk = typeof a === 'number' && Number.isFinite(a);
  const bOk = typeof b === 'number' && Number.isFinite(b);
  if (aOk && bOk) return Math.min(a, b);
  if (aOk) return a;
  if (bOk) return b;
  return null;
}

/**
 * Deterministic, commutative merge for decrypted state_current payloads.
 * @param {any} local
 * @param {any} remote
 */
export function mergeStatePayloads(local, remote) {
  if (!local) return structuredCloneSafe(remote);
  if (!remote) return structuredCloneSafe(local);

  const localTs = Number.isFinite(local.updatedAtMs) ? local.updatedAtMs : 0;
  const remoteTs = Number.isFinite(remote.updatedAtMs) ? remote.updatedAtMs : 0;
  const localWinsLww = localTs > remoteTs || (localTs === remoteTs && String(local.dateKey ?? '') >= String(remote.dateKey ?? ''));
  const newer = localWinsLww ? local : remote;
  const older = localWinsLww ? remote : local;

  const sameDay = local.dateKey === remote.dateKey;
  if (!sameDay) {
    const dayWinner = String(local.dateKey ?? '') > String(remote.dateKey ?? '') ? local : remote;
    const out = structuredCloneSafe(dayWinner);
    out.hair = {
      lastWashDate: latestIsoDate(local.hair?.lastWashDate, remote.hair?.lastWashDate),
      lastPillowcaseDate: latestIsoDate(local.hair?.lastPillowcaseDate, remote.hair?.lastPillowcaseDate)
    };
    out.workout = {
      ...(out.workout ?? {}),
      lastCompletedDate: latestIsoDate(local.workout?.lastCompletedDate, remote.workout?.lastCompletedDate)
    };
    out.updatedAtMs = Math.max(localTs, remoteTs);
    return out;
  }

  return {
    schemaVersion: 1,
    dateKey: local.dateKey,
    streakDays: newer.streakDays ?? older.streakDays ?? 0,
    glowUpDay: Math.max(local.glowUpDay ?? 1, remote.glowUpDay ?? 1),
    waterMl: Math.max(local.waterMl ?? 0, remote.waterMl ?? 0),
    steps: Math.max(local.steps ?? 0, remote.steps ?? 0),
    meals: {
      breakfast: Boolean(local.meals?.breakfast || remote.meals?.breakfast),
      lunch: Boolean(local.meals?.lunch || remote.meals?.lunch),
      dinner: Boolean(local.meals?.dinner || remote.meals?.dinner),
      lateNightLocked: Boolean(newer.meals?.lateNightLocked)
    },
    workout: {
      completedToday: Boolean(local.workout?.completedToday || remote.workout?.completedToday),
      lastCompletedDate: latestIsoDate(local.workout?.lastCompletedDate, remote.workout?.lastCompletedDate),
      missedStreak: (local.workout?.completedToday || remote.workout?.completedToday)
        ? 0
        : Math.max(0, newer.workout?.missedStreak ?? 0),
      workoutId: newer.workout?.workoutId ?? older.workout?.workoutId ?? 'workout_full_body_a'
    },
    skincare: {
      amDone: Boolean(local.skincare?.amDone || remote.skincare?.amDone),
      spfReapplied: Boolean(local.skincare?.spfReapplied || remote.skincare?.spfReapplied),
      postWorkoutWash: Boolean(local.skincare?.postWorkoutWash || remote.skincare?.postWorkoutWash),
      pmDone: Boolean(local.skincare?.pmDone || remote.skincare?.pmDone),
      lipBalmCount: Math.max(local.skincare?.lipBalmCount ?? 0, remote.skincare?.lipBalmCount ?? 0)
    },
    hair: {
      lastWashDate: latestIsoDate(local.hair?.lastWashDate, remote.hair?.lastWashDate),
      lastPillowcaseDate: latestIsoDate(local.hair?.lastPillowcaseDate, remote.hair?.lastPillowcaseDate)
    },
    oral: {
      amBrush: Boolean(local.oral?.amBrush || remote.oral?.amBrush),
      tongueClean: Boolean(local.oral?.tongueClean || remote.oral?.tongueClean),
      pmBrush: Boolean(local.oral?.pmBrush || remote.oral?.pmBrush),
      floss: Boolean(local.oral?.floss || remote.oral?.floss)
    },
    sleep: {
      wakeCompletedAtMs: earliestTimestamp(local.sleep?.wakeCompletedAtMs, remote.sleep?.wakeCompletedAtMs),
      firstPickupBlocked: Math.max(local.sleep?.firstPickupBlocked ?? 0, remote.sleep?.firstPickupBlocked ?? 0),
      windDownStarted: Boolean(local.sleep?.windDownStarted || remote.sleep?.windDownStarted),
      lastSleepAnchorHit:
        typeof local.sleep?.lastSleepAnchorHit === 'string' || typeof remote.sleep?.lastSleepAnchorHit === 'string'
          ? latestIsoDate(
              typeof local.sleep?.lastSleepAnchorHit === 'string' ? local.sleep.lastSleepAnchorHit : null,
              typeof remote.sleep?.lastSleepAnchorHit === 'string' ? remote.sleep.lastSleepAnchorHit : null
            )
          : (newer.sleep?.lastSleepAnchorHit ?? older.sleep?.lastSleepAnchorHit ?? null)
    },
    eyeCare: {
      breaksCompleted: Math.max(local.eyeCare?.breaksCompleted ?? 0, remote.eyeCare?.breaksCompleted ?? 0),
      darkRoomWarnings: Math.max(local.eyeCare?.darkRoomWarnings ?? 0, remote.eyeCare?.darkRoomWarnings ?? 0)
    },
    posture: {
      standBreaks: Math.max(local.posture?.standBreaks ?? 0, remote.posture?.standBreaks ?? 0),
      lastCheckResult: newer.posture?.lastCheckResult ?? older.posture?.lastCheckResult ?? null
    },
    updatedAtMs: Math.max(localTs, remoteTs)
  };
}

/**
 * Deterministic merge for rules_v1 with per-rule updatedAtMs LWW and tombstone preservation.
 * @param {any} local
 * @param {any} remote
 */
export function mergeRulesPayloads(local, remote) {
  if (!local) return structuredCloneSafe(remote);
  if (!remote) return structuredCloneSafe(local);

  const localTs = Number.isFinite(local.updatedAtMs) ? local.updatedAtMs : 0;
  const remoteTs = Number.isFinite(remote.updatedAtMs) ? remote.updatedAtMs : 0;
  const newer = localTs >= remoteTs ? local : remote;
  const older = localTs >= remoteTs ? remote : local;

  const rulesById = new Map();
  for (const rule of [...(older.customRules ?? []), ...(newer.customRules ?? [])]) {
    if (!rule || !rule.id) continue;
    const prev = rulesById.get(rule.id);
    if (!prev) {
      rulesById.set(rule.id, structuredCloneSafe(rule));
      continue;
    }
    const rTs = Number.isFinite(rule.updatedAtMs) ? rule.updatedAtMs : 0;
    const pTs = Number.isFinite(prev.updatedAtMs) ? prev.updatedAtMs : 0;
    if (rTs > pTs) {
      rulesById.set(rule.id, structuredCloneSafe(rule));
    } else if (rTs === pTs && rule.deleted && !prev.deleted) {
      // Soft-delete tombstone wins exact timestamp tie
      rulesById.set(rule.id, structuredCloneSafe(rule));
    }
  }

  const mergedCustomRules = Array.from(rulesById.values()).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  );

  const out = structuredCloneSafe(newer);
  out.schemaVersion = 1;
  out.customRules = mergedCustomRules;
  out.updatedAtMs = Math.max(localTs, remoteTs);
  return out;
}

/**
 * Deterministic union merge for log_YYYY_MM_DD payloads deduplicated by eventId.
 * @param {any} local
 * @param {any} remote
 * @param {number} [maxEvents=MAX_DAILY_LOG_EVENTS]
 */
export function mergeDailyLogPayloads(local, remote, maxEvents = MAX_DAILY_LOG_EVENTS) {
  if (!local) return structuredCloneSafe(remote);
  if (!remote) return structuredCloneSafe(local);

  const byId = new Map();
  const candidates = [...(remote.events ?? []), ...(local.events ?? [])];
  for (const ev of candidates) {
    if (!ev || !ev.eventId) continue;
    const prev = byId.get(ev.eventId);
    if (!prev) {
      byId.set(ev.eventId, structuredCloneSafe(ev));
      continue;
    }
    const eTs = Number.isFinite(ev.tsMs) ? ev.tsMs : 0;
    const pTs = Number.isFinite(prev.tsMs) ? prev.tsMs : 0;
    if (eTs > pTs) {
      byId.set(ev.eventId, structuredCloneSafe(ev));
    } else if (eTs === pTs) {
      const eRichness = (ev.note ? ev.note.length : 0) + (ev.recoveryFixId ? 10 : 0);
      const pRichness = (prev.note ? prev.note.length : 0) + (prev.recoveryFixId ? 10 : 0);
      if (eRichness > pRichness) {
        byId.set(ev.eventId, structuredCloneSafe(ev));
      }
    }
  }

  let events = Array.from(byId.values()).sort((a, b) => {
    const dt = (a.tsMs ?? 0) - (b.tsMs ?? 0);
    if (dt !== 0) return dt;
    return String(a.eventId) < String(b.eventId) ? -1 : String(a.eventId) > String(b.eventId) ? 1 : 0;
  });

  if (events.length > maxEvents) {
    events = events.slice(events.length - maxEvents);
  }

  return {
    schemaVersion: 1,
    date: local.date ?? remote.date,
    timezone: local.timezone ?? remote.timezone ?? 'Asia/Kolkata',
    events
  };
}

/**
 * @template T
 * @param {T} val
 * @returns {T}
 */
function structuredCloneSafe(val) {
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(val);
  }
  return JSON.parse(JSON.stringify(val));
}
