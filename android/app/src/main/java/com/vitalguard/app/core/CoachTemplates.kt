package com.vitalguard.app.core

/**
 * Firm accountability coach templates, 5 standard notification actions,
 * swap matching, and recovery fix resolution.
 * Pure Kotlin/JVM (zero android.* / androidx.* imports).
 */
object CoachTemplates {
    const val ACTION_DONE = "DONE"
    const val ACTION_PAUSE_60S = "PAUSE_60S"
    const val ACTION_WATER_FIRST = "WATER_FIRST"
    const val ACTION_LOG_SLIP_FIX = "LOG_SLIP_FIX"
    const val ACTION_SNOOZE_10M = "SNOOZE_10M"

    const val CHANNEL_URGENT_CURFEW = "urgent_curfew"
    const val CHANNEL_HABIT_NUDGES = "habit_nudges"
    const val CHANNEL_HYDRATION_EYE = "hydration_eye"
    const val CHANNEL_WATCHDOG_SILENT = "watchdog_silent"

    val STANDARD_ACTION_IDS: List<String> = listOf(
        ACTION_DONE,
        ACTION_PAUSE_60S,
        ACTION_WATER_FIRST,
        ACTION_LOG_SLIP_FIX,
        ACTION_SNOOZE_10M
    )

    val ACTION_LABELS: Map<String, String> = mapOf(
        ACTION_DONE to "Done",
        ACTION_PAUSE_60S to "60s Pause",
        ACTION_WATER_FIRST to "Water First",
        ACTION_LOG_SLIP_FIX to "Log Slip -> Fix",
        ACTION_SNOOZE_10M to "Snooze 10m"
    )

    data class RenderedCoachNudge(
        val templateId: String,
        val pillar: String,
        val title: String,
        val body: String,
        val why: String,
        val consequence: String,
        val channel: String,
        val severity: String,
        val pauseSeconds: Int,
        val allowSnooze: Boolean,
        val maxSnoozes: Int,
        val actions: List<String>,
        val recoveryFixId: String,
        val recoveryFix: CatalogModels.RecoveryFix?,
        val swapTags: List<String>
    )

    private val PLACEHOLDER_REGEX = Regex("\\{([a-zA-Z0-9_]+)\\}")

    fun interpolate(template: String, vars: Map<String, String>): String {
        return PLACEHOLDER_REGEX.replace(template) { match ->
            val key = match.groupValues[1]
            vars[key] ?: match.value
        }
    }

    fun render(
        catalog: CatalogModels.VitalGuardCatalog,
        templateId: String,
        context: Map<String, String> = emptyMap(),
        nowMs: Long = System.currentTimeMillis()
    ): RenderedCoachNudge {
        val tpl = catalog.coachTemplates[templateId]
            ?: return fallbackNudge(templateId, context)

        val defaults = mapOf(
            "app" to "this app",
            "timeLabel" to IstTime.formatIstTime12h(nowMs),
            "eatEnd" to IstTime.formatHHMM12h("21:00"),
            "windDown" to IstTime.formatHHMM12h("23:15"),
            "waterMl" to "0",
            "waterTargetMl" to "2500",
            "workoutName" to (catalog.workouts.firstOrNull()?.name ?: "Full-Body Foundation"),
            "glowUpDay" to "1",
            "steps" to "0",
            "stepsTarget" to "8000",
            "daysSinceWash" to "3",
            "daysSincePillowcase" to "7"
        )
        val vars = defaults + context
        val fix = resolveRecoveryFix(catalog, tpl.recoveryFixId.ifEmpty { tpl.pillar })
        return RenderedCoachNudge(
            templateId = tpl.id,
            pillar = tpl.pillar,
            title = interpolate(tpl.title, vars),
            body = interpolate(tpl.body, vars),
            why = tpl.why,
            consequence = tpl.consequence,
            channel = tpl.channel,
            severity = tpl.severity,
            pauseSeconds = tpl.pauseSeconds,
            allowSnooze = tpl.allowSnooze,
            maxSnoozes = tpl.maxSnoozes,
            actions = tpl.actions.ifEmpty { listOf(ACTION_DONE, ACTION_SNOOZE_10M) },
            recoveryFixId = tpl.recoveryFixId,
            recoveryFix = fix,
            swapTags = tpl.swapTags
        )
    }

    fun resolveRecoveryFix(
        catalog: CatalogModels.VitalGuardCatalog,
        idOrPillar: String
    ): CatalogModels.RecoveryFix? {
        catalog.recoveryFixes[idOrPillar]?.let { return it }
        catalog.coachTemplates[idOrPillar]?.let { tpl ->
            catalog.recoveryFixes[tpl.recoveryFixId]?.let { return it }
        }
        catalog.pillars.firstOrNull { it.id == idOrPillar }?.let { pillar ->
            catalog.recoveryFixes[pillar.recoveryFixId]?.let { return it }
        }
        return catalog.recoveryFixes["fix_sigh_one_task"]
    }

    fun swapsForTags(
        catalog: CatalogModels.VitalGuardCatalog,
        tags: List<String>,
        lateNightSafeOnly: Boolean = false,
        limit: Int = 3
    ): List<CatalogModels.SwapItem> {
        val base = if (lateNightSafeOnly) catalog.swaps.filter { it.lateNightSafe } else catalog.swaps
        val normTags = tags.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
        val selected = if (normTags.isEmpty()) {
            base
        } else {
            val scored = base
                .map { swap ->
                    val score = swap.cravingTags.count { it.lowercase() in normTags }
                    swap to score
                }
                .filter { it.second > 0 }
                .sortedByDescending { it.second }
            if (scored.isNotEmpty()) scored.map { it.first } else base
        }
        return selected.take(limit.coerceAtLeast(1))
    }

    fun friendlyAppLabel(packageName: String): String {
        val lower = packageName.lowercase()
        return when {
            lower.contains("swiggy") -> "Swiggy"
            lower.contains("zomato") -> "Zomato"
            lower.contains("instagram") -> "Instagram"
            lower.contains("youtube") -> "YouTube"
            lower.contains("grofers") || lower.contains("blinkit") -> "Blinkit"
            lower.contains("zepto") -> "Zepto"
            else -> packageName.substringAfterLast('.').replaceFirstChar { it.uppercaseChar() }
        }
    }

    private fun fallbackNudge(templateId: String, context: Map<String, String>): RenderedCoachNudge {
        val app = context["app"] ?: "VitalGuard"
        return RenderedCoachNudge(
            templateId = templateId,
            pillar = "eating_snacking",
            title = "VitalGuard Check-In ($app)",
            body = "Pause for 60 seconds, drink a glass of water, and choose the habit that serves your 90-day glow-up.",
            why = "Small daily choices compound fast.",
            consequence = "Unchecked impulses break sleep, skin, and fitness momentum.",
            channel = CHANNEL_HABIT_NUDGES,
            severity = "firm",
            pauseSeconds = 60,
            allowSnooze = true,
            maxSnoozes = 1,
            actions = listOf(ACTION_DONE, ACTION_PAUSE_60S, ACTION_WATER_FIRST, ACTION_LOG_SLIP_FIX, ACTION_SNOOZE_10M),
            recoveryFixId = "fix_water_walk_protein",
            recoveryFix = CatalogModels.RecoveryFix(
                id = "fix_water_walk_protein",
                pillar = "eating_snacking",
                title = "Reset Next Meal + Hydrate",
                steps = listOf(
                    "Drink 500 ml water right now.",
                    "Walk 10 easy minutes after eating.",
                    "Make your next meal protein-forward."
                )
            ),
            swapTags = listOf("swiggy", "zomato")
        )
    }
}
