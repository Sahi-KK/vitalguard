package com.vitalguard.app.core

/**
 * Typed catalog models and pure-Kotlin parser for shared/catalog.json.
 * Zero android.* / androidx.* imports; works identically on Android assets and JVM tests.
 */
object CatalogModels {

    data class NotificationActionDef(
        val id: String,
        val label: String,
        val description: String
    )

    data class PillarMeta(
        val id: String,
        val name: String,
        val shortName: String,
        val accentToken: String,
        val defaultPauseSeconds: Int,
        val slipUps: List<String>,
        val firmCoachMessage: String,
        val recoveryFixId: String,
        val recoveryFixText: String
    )

    data class SwapItem(
        val id: String,
        val title: String,
        val cravingTags: List<String>,
        val orderBetterSwap: String,
        val quickHomeSwap: String,
        val estimatedHomeCostInr: Int,
        val proteinTip: String,
        val avoidReason: String,
        val lateNightSafe: Boolean
    )

    data class ExerciseStep(
        val id: String,
        val name: String,
        val durationSec: Int,
        val reps: String?,
        val cue: String,
        val beginnerMod: String
    )

    data class WorkoutMainBlock(
        val rounds: Int,
        val workSec: Int,
        val restSec: Int,
        val roundRestSec: Int,
        val exercises: List<ExerciseStep>
    )

    data class WorkoutPlan(
        val id: String,
        val name: String,
        val durationMinutes: Int,
        val targetFocus: String,
        val warmup: List<ExerciseStep>,
        val main: WorkoutMainBlock,
        val cooldown: List<ExerciseStep>
    )

    data class SkincareStep(
        val id: String,
        val step: String,
        val durationSec: Int,
        val note: String
    )

    data class SkincareProfile(
        val id: String,
        val label: String,
        val am: List<SkincareStep>,
        val afternoonSpf: List<SkincareStep>,
        val postWorkout: List<SkincareStep>,
        val pm: List<SkincareStep>,
        val microHabits: List<String>,
        val lipCare: List<String>
    )

    data class BreathingPhase(
        val kind: String,
        val label: String,
        val seconds: Int
    )

    data class BreathingProtocol(
        val id: String,
        val name: String,
        val bestFor: String,
        val cycles: Int,
        val totalSeconds: Int,
        val phases: List<BreathingPhase>
    )

    data class GroundingStep(
        val count: Int,
        val sense: String,
        val prompt: String
    )

    data class GroundingProtocol(
        val id: String,
        val name: String,
        val bestFor: String,
        val estimatedSeconds: Int,
        val steps: List<GroundingStep>
    )

    data class RecoveryFix(
        val id: String,
        val pillar: String,
        val title: String,
        val steps: List<String>
    )

    data class CoachTemplateDef(
        val id: String,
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
        val swapTags: List<String>
    )

    data class VitalGuardCatalog(
        val catalogVersion: String,
        val notificationActions: List<NotificationActionDef>,
        val pillars: List<PillarMeta>,
        val swaps: List<SwapItem>,
        val workouts: List<WorkoutPlan>,
        val skincareDisclaimer: String,
        val skincareProfiles: Map<String, SkincareProfile>,
        val hairSteps: List<String>,
        val hairMicroHabits: List<String>,
        val oralAm: List<String>,
        val oralPmStrict: List<String>,
        val breathingProtocols: List<BreathingProtocol>,
        val grounding: GroundingProtocol,
        val recoveryFixes: Map<String, RecoveryFix>,
        val defaultAndroidPackages: List<String>,
        val optionalAndroidPackages: List<String>,
        val coachTemplates: Map<String, CoachTemplateDef>
    )

    @Suppress("UNCHECKED_CAST")
    fun parseCatalogJson(json: String): VitalGuardCatalog {
        val root = MiniJson.parseObject(json)

        val actions = (root["notificationActions"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            NotificationActionDef(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                label = VaultSchemas.asStringOrDefault(m["label"], ""),
                description = VaultSchemas.asStringOrDefault(m["description"], "")
            )
        }

        val pillars = (root["pillars"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            PillarMeta(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                name = VaultSchemas.asStringOrDefault(m["name"], ""),
                shortName = VaultSchemas.asStringOrDefault(m["shortName"], ""),
                accentToken = VaultSchemas.asStringOrDefault(m["accentToken"], "sage"),
                defaultPauseSeconds = VaultSchemas.asIntOrDefault(m["defaultPauseSeconds"], 0),
                slipUps = stringList(m["slipUps"]),
                firmCoachMessage = VaultSchemas.asStringOrDefault(m["firmCoachMessage"], ""),
                recoveryFixId = VaultSchemas.asStringOrDefault(m["recoveryFixId"], "fix_sigh_one_task"),
                recoveryFixText = VaultSchemas.asStringOrDefault(m["recoveryFixText"], "")
            )
        }

        val swaps = (root["swaps"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            SwapItem(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                title = VaultSchemas.asStringOrDefault(m["title"], ""),
                cravingTags = stringList(m["cravingTags"]),
                orderBetterSwap = VaultSchemas.asStringOrDefault(m["orderBetterSwap"], ""),
                quickHomeSwap = VaultSchemas.asStringOrDefault(m["quickHomeSwap"], ""),
                estimatedHomeCostInr = VaultSchemas.asIntOrDefault(m["estimatedHomeCostInr"], 0),
                proteinTip = VaultSchemas.asStringOrDefault(m["proteinTip"], ""),
                avoidReason = VaultSchemas.asStringOrDefault(m["avoidReason"], ""),
                lateNightSafe = VaultSchemas.asBoolOrDefault(m["lateNightSafe"], false)
            )
        }

        val workouts = (root["workouts"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            val mainMap = m["main"] as? Map<String, Any?> ?: emptyMap()
            WorkoutPlan(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                name = VaultSchemas.asStringOrDefault(m["name"], ""),
                durationMinutes = VaultSchemas.asIntOrDefault(m["durationMinutes"], 20),
                targetFocus = VaultSchemas.asStringOrDefault(m["targetFocus"], ""),
                warmup = parseExercises(m["warmup"]),
                main = WorkoutMainBlock(
                    rounds = VaultSchemas.asIntOrDefault(mainMap["rounds"], 3),
                    workSec = VaultSchemas.asIntOrDefault(mainMap["workSec"], 40),
                    restSec = VaultSchemas.asIntOrDefault(mainMap["restSec"], 20),
                    roundRestSec = VaultSchemas.asIntOrDefault(mainMap["roundRestSec"], 60),
                    exercises = parseExercises(mainMap["exercises"])
                ),
                cooldown = parseExercises(m["cooldown"])
            )
        }

        val skinRoot = root["skincare"] as? Map<String, Any?> ?: emptyMap()
        val skinProfilesMap = skinRoot["profiles"] as? Map<String, Any?> ?: emptyMap()
        val skinProfiles = LinkedHashMap<String, SkincareProfile>()
        for ((id, raw) in skinProfilesMap) {
            val m = raw as? Map<String, Any?> ?: continue
            skinProfiles[id] = SkincareProfile(
                id = VaultSchemas.asStringOrDefault(m["id"], id),
                label = VaultSchemas.asStringOrDefault(m["label"], id),
                am = parseSkinSteps(m["am"]),
                afternoonSpf = parseSkinSteps(m["afternoonSpf"]),
                postWorkout = parseSkinSteps(m["postWorkout"]),
                pm = parseSkinSteps(m["pm"]),
                microHabits = stringList(m["microHabits"]),
                lipCare = stringList(m["lipCare"])
            )
        }

        val hair = root["hairCare"] as? Map<String, Any?> ?: emptyMap()
        val oral = root["oralHygiene"] as? Map<String, Any?> ?: emptyMap()
        val stress = root["stressFocus"] as? Map<String, Any?> ?: emptyMap()
        val breathing = (stress["breathingProtocols"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            val phases = (m["phases"] as? List<Any?> ?: emptyList()).mapNotNull parsePhase@{ pRaw ->
                val pm = pRaw as? Map<String, Any?> ?: return@parsePhase null
                BreathingPhase(
                    kind = VaultSchemas.asStringOrDefault(pm["kind"], "inhale"),
                    label = VaultSchemas.asStringOrDefault(pm["label"], "Breathe"),
                    seconds = VaultSchemas.asIntOrDefault(pm["seconds"], 4)
                )
            }
            BreathingProtocol(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                name = VaultSchemas.asStringOrDefault(m["name"], ""),
                bestFor = VaultSchemas.asStringOrDefault(m["bestFor"], ""),
                cycles = VaultSchemas.asIntOrDefault(m["cycles"], 4),
                totalSeconds = VaultSchemas.asIntOrDefault(m["totalSeconds"], 60),
                phases = phases
            )
        }
        val gMap = stress["grounding"] as? Map<String, Any?> ?: emptyMap()
        val groundingSteps = (gMap["steps"] as? List<Any?> ?: emptyList()).mapNotNull { sRaw ->
            val sm = sRaw as? Map<String, Any?> ?: return@mapNotNull null
            GroundingStep(
                count = VaultSchemas.asIntOrDefault(sm["count"], 1),
                sense = VaultSchemas.asStringOrDefault(sm["sense"], ""),
                prompt = VaultSchemas.asStringOrDefault(sm["prompt"], "")
            )
        }
        val grounding = GroundingProtocol(
            id = VaultSchemas.asStringOrDefault(gMap["id"], "grounding_54321"),
            name = VaultSchemas.asStringOrDefault(gMap["name"], "5-4-3-2-1 Sensory Grounding"),
            bestFor = VaultSchemas.asStringOrDefault(gMap["bestFor"], "Stress & anxiety spikes"),
            estimatedSeconds = VaultSchemas.asIntOrDefault(gMap["estimatedSeconds"], 90),
            steps = groundingSteps
        )

        val fixesRaw = root["recoveryFixes"] as? Map<String, Any?> ?: emptyMap()
        val fixes = LinkedHashMap<String, RecoveryFix>()
        for ((id, raw) in fixesRaw) {
            val m = raw as? Map<String, Any?> ?: continue
            fixes[id] = RecoveryFix(
                id = VaultSchemas.asStringOrDefault(m["id"], id),
                pillar = VaultSchemas.asStringOrDefault(m["pillar"], "eating_snacking"),
                title = VaultSchemas.asStringOrDefault(m["title"], id),
                steps = stringList(m["steps"])
            )
        }

        val monitored = root["monitoredDefaults"] as? Map<String, Any?> ?: emptyMap()
        val tplRaw = root["coachTemplates"] as? Map<String, Any?> ?: emptyMap()
        val templates = LinkedHashMap<String, CoachTemplateDef>()
        for ((id, raw) in tplRaw) {
            val m = raw as? Map<String, Any?> ?: continue
            templates[id] = CoachTemplateDef(
                id = VaultSchemas.asStringOrDefault(m["id"], id),
                pillar = VaultSchemas.asStringOrDefault(m["pillar"], "eating_snacking"),
                title = VaultSchemas.asStringOrDefault(m["title"], ""),
                body = VaultSchemas.asStringOrDefault(m["body"], ""),
                why = VaultSchemas.asStringOrDefault(m["why"], ""),
                consequence = VaultSchemas.asStringOrDefault(m["consequence"], ""),
                channel = VaultSchemas.asStringOrDefault(m["channel"], "habit_nudges"),
                severity = VaultSchemas.asStringOrDefault(m["severity"], "firm"),
                pauseSeconds = VaultSchemas.asIntOrDefault(m["pauseSeconds"], 0),
                allowSnooze = VaultSchemas.asBoolOrDefault(m["allowSnooze"], true),
                maxSnoozes = VaultSchemas.asIntOrDefault(m["maxSnoozes"], 2),
                actions = stringList(m["actions"]),
                recoveryFixId = VaultSchemas.asStringOrDefault(m["recoveryFixId"], "fix_sigh_one_task"),
                swapTags = stringList(m["swapTags"])
            )
        }

        return VitalGuardCatalog(
            catalogVersion = VaultSchemas.asStringOrDefault(root["catalogVersion"], "1.0.0"),
            notificationActions = actions,
            pillars = pillars,
            swaps = swaps,
            workouts = workouts,
            skincareDisclaimer = VaultSchemas.asStringOrDefault(skinRoot["disclaimer"], ""),
            skincareProfiles = skinProfiles,
            hairSteps = stringList(hair["steps"]),
            hairMicroHabits = stringList(hair["microHabits"]),
            oralAm = stringList(oral["am"]),
            oralPmStrict = stringList(oral["pmStrict"]),
            breathingProtocols = breathing,
            grounding = grounding,
            recoveryFixes = fixes,
            defaultAndroidPackages = stringList(monitored["androidPackages"]),
            optionalAndroidPackages = stringList(monitored["optionalAndroidPackages"]),
            coachTemplates = templates
        )
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseExercises(raw: Any?): List<ExerciseStep> {
        return (raw as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            ExerciseStep(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                name = VaultSchemas.asStringOrDefault(m["name"], ""),
                durationSec = VaultSchemas.asIntOrDefault(m["durationSec"], 30),
                reps = VaultSchemas.asStringOrNull(m["reps"]),
                cue = VaultSchemas.asStringOrDefault(m["cue"], ""),
                beginnerMod = VaultSchemas.asStringOrDefault(m["beginnerMod"], "")
            )
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseSkinSteps(raw: Any?): List<SkincareStep> {
        return (raw as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val m = item as? Map<String, Any?> ?: return@mapNotNull null
            SkincareStep(
                id = VaultSchemas.asStringOrDefault(m["id"], ""),
                step = VaultSchemas.asStringOrDefault(m["step"], ""),
                durationSec = VaultSchemas.asIntOrDefault(m["durationSec"], 20),
                note = VaultSchemas.asStringOrDefault(m["note"], "")
            )
        }
    }

    private fun stringList(raw: Any?): List<String> =
        (raw as? List<Any?> ?: emptyList()).mapNotNull { it as? String }
}
