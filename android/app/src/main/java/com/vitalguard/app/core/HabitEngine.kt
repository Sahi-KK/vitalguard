package com.vitalguard.app.core

import java.util.UUID

/**
 * Pure-Kotlin 10-pillar Habit Engine & Deterministic Conflict Merge.
 * Strictly aligned to shared/lib/conflictMerge.mjs and firestore.rules (+1000 revision clamp).
 */
object HabitEngine {
    const val MAX_REVISION_JUMP: Long = 1_000L
    const val MAX_SAFE_REVISION: Long = 9_007_199_254_740_991L

    fun createInitialState(
        dateIso: String = IstTime.getIstIsoDate(),
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = VaultSchemas.StatePayload(
        dateKey = dateIso,
        updatedAtMs = nowMs
    )

    fun createDefaultRules(nowMs: Long = System.currentTimeMillis()): VaultSchemas.RulesPayload =
        VaultSchemas.RulesPayload(updatedAtMs = nowMs)

    fun createEmptyDailyLog(
        dateIso: String = IstTime.getIstIsoDate(),
        timezone: String = IstTime.DEFAULT_TIMEZONE
    ): VaultSchemas.DailyLogPayload = VaultSchemas.DailyLogPayload(
        date = dateIso,
        timezone = timezone,
        events = emptyList()
    )

    // ------------------------------------------------------------------
    // Day Rollover & Anchor Refresh
    // ------------------------------------------------------------------

    fun ensureCurrentDay(
        state: VaultSchemas.StatePayload,
        rules: VaultSchemas.RulesPayload,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload {
        val todayIso = IstTime.getIstIsoDate(nowMs, rules.anchors.timezone)
        val nowMin = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
        val phase = IstTime.getAnchorPhase(
            nowMin = nowMin,
            wake = rules.anchors.wake,
            eatStart = rules.anchors.eatStart,
            eatEnd = rules.anchors.eatEnd,
            windDown = rules.anchors.windDown,
            sleep = rules.anchors.sleep
        )
        if (state.dateKey == todayIso) {
            return if (state.meals.lateNightLocked != phase.isLateNightEatingLock) {
                state.copy(
                    meals = state.meals.copy(lateNightLocked = phase.isLateNightEatingLock),
                    updatedAtMs = nowMs
                )
            } else {
                state
            }
        }
        val daysElapsed = try {
            IstTime.diffCalendarDays(state.dateKey, todayIso).coerceAtLeast(1)
        } catch (_: Exception) {
            1
        }
        val nextMissedStreak = if (state.workout.completedToday) {
            (daysElapsed - 1).coerceAtLeast(0)
        } else {
            state.workout.missedStreak + daysElapsed
        }
        val nextStreak = if (state.meals.breakfast || state.workout.completedToday || state.oral.pmBrush) {
            state.streakDays + 1
        } else {
            0
        }
        return VaultSchemas.StatePayload(
            schemaVersion = 1,
            dateKey = todayIso,
            streakDays = nextStreak,
            glowUpDay = state.glowUpDay + daysElapsed,
            waterMl = 0,
            steps = 0,
            meals = VaultSchemas.MealsState(lateNightLocked = phase.isLateNightEatingLock),
            workout = state.workout.copy(
                completedToday = false,
                missedStreak = nextMissedStreak
            ),
            skincare = VaultSchemas.SkincareState(),
            hair = state.hair,
            oral = VaultSchemas.OralState(),
            sleep = VaultSchemas.SleepState(lastSleepAnchorHit = state.sleep.lastSleepAnchorHit),
            eyeCare = VaultSchemas.EyeCareState(),
            posture = VaultSchemas.PostureState(lastCheckResult = state.posture.lastCheckResult),
            updatedAtMs = nowMs
        )
    }

    // ------------------------------------------------------------------
    // 10-Pillar Actions
    // ------------------------------------------------------------------

    fun logWater(state: VaultSchemas.StatePayload, ml: Int, nowMs: Long = System.currentTimeMillis()): VaultSchemas.StatePayload =
        state.copy(waterMl = (state.waterMl + ml.coerceAtLeast(0)).coerceAtMost(12_000), updatedAtMs = nowMs)

    fun bonusHydrationAmount(reason: String): Int = when (reason) {
        "post_workout", "post_junk" -> 500
        else -> 250
    }

    fun markMeal(
        state: VaultSchemas.StatePayload,
        meal: String,
        done: Boolean = true,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload {
        val m = when (meal) {
            "breakfast" -> state.meals.copy(breakfast = done)
            "lunch" -> state.meals.copy(lunch = done)
            "dinner" -> state.meals.copy(dinner = done)
            else -> state.meals
        }
        return state.copy(meals = m, updatedAtMs = nowMs)
    }

    fun completeWorkout(
        state: VaultSchemas.StatePayload,
        workoutId: String,
        nowMs: Long = System.currentTimeMillis(),
        timezone: String = IstTime.DEFAULT_TIMEZONE
    ): VaultSchemas.StatePayload {
        val todayIso = IstTime.getIstIsoDate(nowMs, timezone)
        return state.copy(
            workout = state.workout.copy(
                completedToday = true,
                lastCompletedDate = todayIso,
                missedStreak = 0,
                workoutId = workoutId
            ),
            updatedAtMs = nowMs
        )
    }

    /**
     * Missed-workout escalation ladder:
     *  - 0 -> normal daily prompt
     *  - 1 -> Day 2 "never miss twice — 7-min minimum"
     *  - 2+ -> Day 3+ stern hard reset escalation (no snooze)
     */
    fun missedWorkoutEscalationTemplate(state: VaultSchemas.StatePayload): String = when {
        state.workout.completedToday -> "fitness_workout_due"
        state.workout.missedStreak >= 2 -> "fitness_missed_day3_escalate"
        state.workout.missedStreak == 1 -> "fitness_missed_day2"
        else -> "fitness_workout_due"
    }

    fun updateSkincare(
        state: VaultSchemas.StatePayload,
        stepKey: String,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload {
        val s = state.skincare
        val next = when (stepKey) {
            "am" -> s.copy(amDone = !s.amDone)
            "spf" -> s.copy(spfReapplied = !s.spfReapplied)
            "post_workout" -> s.copy(postWorkoutWash = !s.postWorkoutWash)
            "pm" -> s.copy(pmDone = !s.pmDone)
            "lip_balm" -> s.copy(lipBalmCount = (s.lipBalmCount + 1).coerceAtMost(20))
            else -> s
        }
        return state.copy(skincare = next, updatedAtMs = nowMs)
    }

    fun markHairWash(
        state: VaultSchemas.StatePayload,
        todayIso: String = IstTime.getIstIsoDate(),
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload =
        state.copy(hair = state.hair.copy(lastWashDate = todayIso), updatedAtMs = nowMs)

    fun markPillowcaseChanged(
        state: VaultSchemas.StatePayload,
        todayIso: String = IstTime.getIstIsoDate(),
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload =
        state.copy(hair = state.hair.copy(lastPillowcaseDate = todayIso), updatedAtMs = nowMs)

    fun daysSinceOrLarge(lastIso: String?, todayIso: String): Int {
        if (lastIso.isNullOrEmpty() || !IstTime.isValidIsoDate(lastIso)) return 99
        return try {
            IstTime.diffCalendarDays(lastIso, todayIso).coerceAtLeast(0)
        } catch (_: Exception) {
            99
        }
    }

    fun isHairWashDue(state: VaultSchemas.StatePayload, rules: VaultSchemas.RulesPayload, todayIso: String): Boolean {
        val last = state.hair.lastWashDate ?: return true
        return daysSinceOrLarge(last, todayIso) >= rules.hairWashEveryDays.coerceAtLeast(1)
    }

    fun isPillowcaseDue(state: VaultSchemas.StatePayload, rules: VaultSchemas.RulesPayload, todayIso: String): Boolean {
        val last = state.hair.lastPillowcaseDate ?: return true
        return daysSinceOrLarge(last, todayIso) >= rules.pillowcaseEveryDays.coerceAtLeast(1)
    }

    fun toggleOral(
        state: VaultSchemas.StatePayload,
        key: String,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload {
        val o = state.oral
        val next = when (key) {
            "am" -> o.copy(amBrush = !o.amBrush)
            "tongue" -> o.copy(tongueClean = !o.tongueClean)
            "pm" -> o.copy(pmBrush = !o.pmBrush)
            "floss" -> o.copy(floss = !o.floss)
            else -> o
        }
        return state.copy(oral = next, updatedAtMs = nowMs)
    }

    fun completeWakeMission(
        state: VaultSchemas.StatePayload,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = state.copy(
        sleep = state.sleep.copy(wakeCompletedAtMs = state.sleep.wakeCompletedAtMs ?: nowMs),
        updatedAtMs = nowMs
    )

    fun incrementFirstPickupBlocked(
        state: VaultSchemas.StatePayload,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = state.copy(
        sleep = state.sleep.copy(firstPickupBlocked = state.sleep.firstPickupBlocked + 1),
        updatedAtMs = nowMs
    )

    fun startWindDown(
        state: VaultSchemas.StatePayload,
        nowMs: Long = System.currentTimeMillis(),
        timezone: String = IstTime.DEFAULT_TIMEZONE
    ): VaultSchemas.StatePayload = state.copy(
        sleep = state.sleep.copy(
            windDownStarted = true,
            lastSleepAnchorHit = IstTime.getIstIsoDate(nowMs, timezone)
        ),
        updatedAtMs = nowMs
    )

    fun recordEyeBreak(
        state: VaultSchemas.StatePayload,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = state.copy(
        eyeCare = state.eyeCare.copy(breaksCompleted = state.eyeCare.breaksCompleted + 1),
        updatedAtMs = nowMs
    )

    fun recordDarkRoomWarning(
        state: VaultSchemas.StatePayload,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = state.copy(
        eyeCare = state.eyeCare.copy(darkRoomWarnings = state.eyeCare.darkRoomWarnings + 1),
        updatedAtMs = nowMs
    )

    fun recordStandBreak(
        state: VaultSchemas.StatePayload,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = state.copy(
        posture = state.posture.copy(standBreaks = state.posture.standBreaks + 1),
        updatedAtMs = nowMs
    )

    fun recordPostureResult(
        state: VaultSchemas.StatePayload,
        resultSummary: String,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload = state.copy(
        posture = state.posture.copy(lastCheckResult = resultSummary),
        updatedAtMs = nowMs
    )

    fun updateSteps(
        state: VaultSchemas.StatePayload,
        steps: Int,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.StatePayload =
        state.copy(steps = maxOf(state.steps, steps.coerceAtLeast(0)), updatedAtMs = nowMs)

    fun isInQuietHours(rules: VaultSchemas.RulesPayload, nowMs: Long): Boolean {
        val dow = IstTime.getIstDayOfWeek(nowMs, rules.anchors.timezone)
        val min = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
        return rules.quietHours.any { q ->
            dow in q.days && IstTime.isTimeInWindow(min, q.start, q.end)
        }
    }

    /**
     * Evaluates active user-defined custom rules matching app/window triggers.
     */
    fun matchCustomRules(
        rules: VaultSchemas.RulesPayload,
        triggerType: String,
        target: String? = null,
        nowMs: Long = System.currentTimeMillis()
    ): List<VaultSchemas.CustomRule> {
        val dow = IstTime.getIstDayOfWeek(nowMs, rules.anchors.timezone)
        val min = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
        val normTarget = target?.trim()?.lowercase()
        return rules.customRules.filter { rule ->
            if (!rule.enabled || rule.deleted) return@filter false
            if (rule.triggerType != triggerType) return@filter false
            if (dow !in rule.schedule.days) return@filter false
            val inWindow = try {
                IstTime.isTimeInWindow(min, rule.schedule.start, rule.schedule.end)
            } catch (_: Exception) {
                true
            }
            if (!inWindow) return@filter false
            if (rule.matchTargets.isNotEmpty()) {
                if (normTarget.isNullOrEmpty()) return@filter false
                rule.matchTargets.any { normTarget.contains(it.trim().lowercase()) }
            } else {
                true
            }
        }
    }

    /**
     * Appends an event to a DailyLogPayload while keeping the size bounded under MAX_DAILY_LOG_EVENTS.
     */
    fun appendEvent(
        log: VaultSchemas.DailyLogPayload,
        pillar: String,
        type: String,
        trigger: String,
        severity: String = "firm",
        note: String = "",
        recoveryFixId: String? = null,
        nowMs: Long = System.currentTimeMillis()
    ): VaultSchemas.DailyLogPayload {
        val ev = VaultSchemas.HabitEvent(
            eventId = UUID.randomUUID().toString(),
            tsMs = nowMs,
            pillar = if (pillar in VaultSchemas.VALID_PILLARS) pillar else "eating_snacking",
            type = if (type in VaultSchemas.VALID_EVENT_TYPES) type else "habit_done",
            trigger = trigger,
            sourceDevice = VaultSchemas.CLIENT_DEVICE_ANDROID,
            severity = if (severity in VaultSchemas.VALID_SEVERITIES) severity else "firm",
            note = note.take(300),
            recoveryFixId = recoveryFixId
        )
        val updated = (log.events + ev).let { list ->
            if (list.size > VaultSchemas.MAX_DAILY_LOG_EVENTS) {
                list.subList(list.size - VaultSchemas.MAX_DAILY_LOG_EVENTS, list.size)
            } else {
                list
            }
        }
        return log.copy(events = updated)
    }

    /**
     * Computes next safe Firestore revision respecting [remoteRev, remoteRev + 1000].
     */
    fun nextRevision(localRev: Long?, remoteRev: Long?): Long {
        val safeRemote = if (remoteRev != null && remoteRev >= 1L) remoteRev else 0L
        val safeLocal = if (localRev != null && localRev >= 1L) localRev else 0L
        if (safeRemote == 0L) {
            return minOf(MAX_SAFE_REVISION, maxOf(1L, safeLocal + 1L))
        }
        val desired = maxOf(safeRemote + 1L, safeLocal + 1L)
        val clamped = minOf(desired, safeRemote + MAX_REVISION_JUMP)
        return minOf(MAX_SAFE_REVISION, maxOf(safeRemote, clamped))
    }

    private fun latestIsoDate(a: String?, b: String?): String? {
        if (a.isNullOrEmpty()) return b
        if (b.isNullOrEmpty()) return a
        return if (a >= b) a else b
    }

    private fun earliestTs(a: Long?, b: Long?): Long? {
        if (a != null && b != null) return minOf(a, b)
        return a ?: b
    }

    /**
     * Deterministic commutative conflict merge for state_current payloads.
     */
    fun mergeStatePayloads(
        local: VaultSchemas.StatePayload,
        remote: VaultSchemas.StatePayload
    ): VaultSchemas.StatePayload {
        val localWinsLww = local.updatedAtMs > remote.updatedAtMs ||
            (local.updatedAtMs == remote.updatedAtMs && local.dateKey >= remote.dateKey)
        val newer = if (localWinsLww) local else remote
        val older = if (localWinsLww) remote else local

        if (local.dateKey != remote.dateKey) {
            val dayWinner = if (local.dateKey > remote.dateKey) local else remote
            return dayWinner.copy(
                hair = VaultSchemas.HairState(
                    lastWashDate = latestIsoDate(local.hair.lastWashDate, remote.hair.lastWashDate),
                    lastPillowcaseDate = latestIsoDate(local.hair.lastPillowcaseDate, remote.hair.lastPillowcaseDate)
                ),
                workout = dayWinner.workout.copy(
                    lastCompletedDate = latestIsoDate(
                        local.workout.lastCompletedDate,
                        remote.workout.lastCompletedDate
                    )
                ),
                updatedAtMs = maxOf(local.updatedAtMs, remote.updatedAtMs)
            )
        }

        val workoutDone = local.workout.completedToday || remote.workout.completedToday
        return VaultSchemas.StatePayload(
            schemaVersion = 1,
            dateKey = local.dateKey,
            streakDays = newer.streakDays,
            glowUpDay = maxOf(local.glowUpDay, remote.glowUpDay),
            waterMl = maxOf(local.waterMl, remote.waterMl),
            steps = maxOf(local.steps, remote.steps),
            meals = VaultSchemas.MealsState(
                breakfast = local.meals.breakfast || remote.meals.breakfast,
                lunch = local.meals.lunch || remote.meals.lunch,
                dinner = local.meals.dinner || remote.meals.dinner,
                lateNightLocked = newer.meals.lateNightLocked
            ),
            workout = VaultSchemas.WorkoutState(
                completedToday = workoutDone,
                lastCompletedDate = latestIsoDate(local.workout.lastCompletedDate, remote.workout.lastCompletedDate),
                missedStreak = if (workoutDone) 0 else maxOf(0, newer.workout.missedStreak),
                workoutId = newer.workout.workoutId.ifEmpty { older.workout.workoutId }
            ),
            skincare = VaultSchemas.SkincareState(
                amDone = local.skincare.amDone || remote.skincare.amDone,
                spfReapplied = local.skincare.spfReapplied || remote.skincare.spfReapplied,
                postWorkoutWash = local.skincare.postWorkoutWash || remote.skincare.postWorkoutWash,
                pmDone = local.skincare.pmDone || remote.skincare.pmDone,
                lipBalmCount = maxOf(local.skincare.lipBalmCount, remote.skincare.lipBalmCount)
            ),
            hair = VaultSchemas.HairState(
                lastWashDate = latestIsoDate(local.hair.lastWashDate, remote.hair.lastWashDate),
                lastPillowcaseDate = latestIsoDate(local.hair.lastPillowcaseDate, remote.hair.lastPillowcaseDate)
            ),
            oral = VaultSchemas.OralState(
                amBrush = local.oral.amBrush || remote.oral.amBrush,
                tongueClean = local.oral.tongueClean || remote.oral.tongueClean,
                pmBrush = local.oral.pmBrush || remote.oral.pmBrush,
                floss = local.oral.floss || remote.oral.floss
            ),
            sleep = VaultSchemas.SleepState(
                wakeCompletedAtMs = earliestTs(local.sleep.wakeCompletedAtMs, remote.sleep.wakeCompletedAtMs),
                firstPickupBlocked = maxOf(local.sleep.firstPickupBlocked, remote.sleep.firstPickupBlocked),
                windDownStarted = local.sleep.windDownStarted || remote.sleep.windDownStarted,
                lastSleepAnchorHit = latestIsoDate(local.sleep.lastSleepAnchorHit, remote.sleep.lastSleepAnchorHit)
            ),
            eyeCare = VaultSchemas.EyeCareState(
                breaksCompleted = maxOf(local.eyeCare.breaksCompleted, remote.eyeCare.breaksCompleted),
                darkRoomWarnings = maxOf(local.eyeCare.darkRoomWarnings, remote.eyeCare.darkRoomWarnings)
            ),
            posture = VaultSchemas.PostureState(
                standBreaks = maxOf(local.posture.standBreaks, remote.posture.standBreaks),
                lastCheckResult = newer.posture.lastCheckResult ?: older.posture.lastCheckResult
            ),
            updatedAtMs = maxOf(local.updatedAtMs, remote.updatedAtMs)
        )
    }

    /**
     * Deterministic merge for rules_v1 with per-rule LWW and soft-delete tombstone winning ties.
     */
    fun mergeRulesPayloads(
        local: VaultSchemas.RulesPayload,
        remote: VaultSchemas.RulesPayload
    ): VaultSchemas.RulesPayload {
        val newer = if (local.updatedAtMs >= remote.updatedAtMs) local else remote
        val older = if (local.updatedAtMs >= remote.updatedAtMs) remote else local
        val byId = LinkedHashMap<String, VaultSchemas.CustomRule>()
        for (rule in older.customRules + newer.customRules) {
            if (rule.id.isEmpty()) continue
            val prev = byId[rule.id]
            if (prev == null) {
                byId[rule.id] = rule
            } else if (rule.updatedAtMs > prev.updatedAtMs) {
                byId[rule.id] = rule
            } else if (rule.updatedAtMs == prev.updatedAtMs && rule.deleted && !prev.deleted) {
                byId[rule.id] = rule
            }
        }
        val mergedRules = byId.values.sortedBy { it.id }
        return newer.copy(
            schemaVersion = 1,
            customRules = mergedRules,
            updatedAtMs = maxOf(local.updatedAtMs, remote.updatedAtMs)
        )
    }

    /**
     * Deterministic union merge for daily event logs deduplicated by eventId.
     */
    fun mergeDailyLogPayloads(
        local: VaultSchemas.DailyLogPayload,
        remote: VaultSchemas.DailyLogPayload,
        maxEvents: Int = VaultSchemas.MAX_DAILY_LOG_EVENTS
    ): VaultSchemas.DailyLogPayload {
        val byId = LinkedHashMap<String, VaultSchemas.HabitEvent>()
        for (ev in remote.events + local.events) {
            if (ev.eventId.isEmpty()) continue
            val prev = byId[ev.eventId]
            if (prev == null) {
                byId[ev.eventId] = ev
            } else if (ev.tsMs > prev.tsMs) {
                byId[ev.eventId] = ev
            } else if (ev.tsMs == prev.tsMs) {
                val eRich = ev.note.length + (if (ev.recoveryFixId != null) 10 else 0)
                val pRich = prev.note.length + (if (prev.recoveryFixId != null) 10 else 0)
                if (eRich > pRich) {
                    byId[ev.eventId] = ev
                }
            }
        }
        var sorted = byId.values.sortedWith(compareBy<VaultSchemas.HabitEvent> { it.tsMs }.thenBy { it.eventId })
        if (sorted.size > maxEvents) {
            sorted = sorted.subList(sorted.size - maxEvents, sorted.size)
        }
        return VaultSchemas.DailyLogPayload(
            schemaVersion = 1,
            date = local.date,
            timezone = local.timezone.ifEmpty { remote.timezone },
            events = sorted
        )
    }
}
