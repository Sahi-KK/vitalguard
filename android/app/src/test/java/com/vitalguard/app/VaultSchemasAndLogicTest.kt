package com.vitalguard.app

import com.vitalguard.app.core.CatalogModels
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.FirestoreRestClient
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.IstTime
import com.vitalguard.app.core.MiniJson
import com.vitalguard.app.core.PostureEstimator
import com.vitalguard.app.core.VaultSchemas
import com.vitalguard.app.core.VitalGuardCrypto
import com.vitalguard.app.core.WatchdogLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets
import java.time.Instant

/**
 * Offline-executable JUnit 4 tests covering:
 *  - firestore.rules exact 8 / 9 / 4(+2) schema rules & real calendar date checks
 *  - revision +1000 clamp & rollback rejection
 *  - IST rollover & midnight-wrap windows
 *  - catalog.json parsing & coach templates (5 standard actions)
 *  - HabitEngine 10-pillar state & deterministic conflict merge
 *  - WatchdogLogic (UsageStats debounce, screen/sit, dark-room lux, stillness, pickup guard)
 *  - PostureEstimator heuristics
 *  - FirestoreRestClient :commit REQUEST_TIME JSON serialization
 *  - LocalVaultRecord backup validation (no plaintext secrets)
 */
class VaultSchemasAndLogicTest {

    private fun loadCatalog(): CatalogModels.VitalGuardCatalog {
        val file = listOf(
            File("app/src/main/assets/catalog.json"),
            File("src/main/assets/catalog.json"),
            File("android/app/src/main/assets/catalog.json")
        ).first { it.exists() }
        return CatalogModels.parseCatalogJson(file.readText(StandardCharsets.UTF_8))
    }

    @Test
    fun schemaValidators_enforceExactKeysKdfAndRealDates() {
        val saltB64 = VitalGuardCrypto.encodeBase64(ByteArray(16) { 1 })
        val ivB64 = VitalGuardCrypto.encodeBase64(ByteArray(12) { 2 })
        val ctB64 = VitalGuardCrypto.encodeBase64(ByteArray(24) { 3 })

        // meta/profile: exact 8 cloud keys
        val validProfileCloud = linkedMapOf<String, Any?>(
            "schemaVersion" to 1,
            "kdf" to "PBKDF2-SHA256",
            "iter" to 210_000,
            "saltB64" to saltB64,
            "verifierIvB64" to ivB64,
            "verifierCiphertextB64" to ctB64,
            "createdAt" to "REQUEST_TIME",
            "updatedAt" to "REQUEST_TIME"
        )
        assertTrue(VaultSchemas.validateProfileCloudMap(validProfileCloud, requireTimestamps = true).valid)

        val badKdfProfile = LinkedHashMap(validProfileCloud).apply { put("kdf", "PBKDF2-HMAC-SHA256") }
        assertFalse(VaultSchemas.validateProfileCloudMap(badKdfProfile, requireTimestamps = true).valid)

        val extraKeyProfile = LinkedHashMap(validProfileCloud).apply { put("ownerUid", "u1") }
        assertFalse(VaultSchemas.validateProfileCloudMap(extraKeyProfile, requireTimestamps = true).valid)

        // vault/{docId}: exact 9 cloud keys + real calendar dates
        val validVaultCloud = linkedMapOf<String, Any?>(
            "schemaVersion" to 1,
            "kdf" to "PBKDF2-SHA256",
            "iter" to 210_000,
            "saltB64" to saltB64,
            "ivB64" to ivB64,
            "ciphertextB64" to ctB64,
            "clientDevice" to "android",
            "revision" to 5L,
            "updatedAt" to "REQUEST_TIME"
        )
        assertTrue(VaultSchemas.validateVaultCloudMap(validVaultCloud, true, "state_current", 4L).valid)
        assertTrue(VaultSchemas.validateVaultCloudMap(validVaultCloud, true, "log_2024_02_29", 5L).valid)
        assertFalse(VaultSchemas.validateVaultCloudMap(validVaultCloud, true, "log_2026_02_31", 4L).valid)
        assertFalse(VaultSchemas.validateVaultCloudMap(validVaultCloud, true, "log_2025_02_29", 4L).valid)
        assertFalse(VaultSchemas.validateVaultCloudMap(validVaultCloud, true, "state_current", 6L).valid) // rollback
        val jumpTooHigh = LinkedHashMap(validVaultCloud).apply { put("revision", 1005L) }
        assertFalse(VaultSchemas.validateVaultCloudMap(jumpTooHigh, true, "state_current", 4L).valid) // > +1000

        // presence/{deviceId}: 4 required or 6 paired keys; no kdf/iter/saltB64
        val presenceBase = linkedMapOf<String, Any?>(
            "schemaVersion" to 1,
            "clientDevice" to "android",
            "activeAt" to "REQUEST_TIME",
            "isActive" to true
        )
        assertTrue(VaultSchemas.validatePresenceCloudMap(presenceBase, true, "android_dev1").valid)
        val unpaired = LinkedHashMap(presenceBase).apply { put("ivB64", ivB64) }
        assertFalse(VaultSchemas.validatePresenceCloudMap(unpaired, true, "android_dev1").valid)
        val paired = LinkedHashMap(unpaired).apply { put("ciphertextB64", ctB64) }
        assertTrue(VaultSchemas.validatePresenceCloudMap(paired, true, "android_dev1").valid)
        val forbiddenKdf = LinkedHashMap(presenceBase).apply { put("kdf", "PBKDF2-SHA256") }
        assertFalse(VaultSchemas.validatePresenceCloudMap(forbiddenKdf, true, "android_dev1").valid)
        assertFalse(VaultSchemas.validatePresenceDeviceId("a:b").valid)
    }

    @Test
    fun istTime_handlesRolloverMidnightWrapAndGlowUpPhases() {
        // 2026-12-28T20:00:00Z = 2026-12-29 01:30 AM IST (next calendar day!)
        val lateUtc = Instant.parse("2026-12-28T20:00:00Z").toEpochMilli()
        assertEquals("2026_12_29", IstTime.getIstDateKey(lateUtc))
        assertEquals("log_2026_12_29", IstTime.getIstLogDocId(lateUtc))
        assertEquals(90, IstTime.getIstMinutesOfDay(lateUtc))
        assertEquals("1:30 AM IST", IstTime.formatIstTime12h(lateUtc))

        // 2026-12-28T18:00:00Z = 2026-12-28 23:30 IST
        val earlierUtc = Instant.parse("2026-12-28T18:00:00Z").toEpochMilli()
        assertEquals("2026_12_28", IstTime.getIstDateKey(earlierUtc))

        // Midnight wraparound window 23:15 -> 07:30
        assertTrue(IstTime.isTimeInWindow(23 * 60 + 15, "23:15", "07:30"))
        assertTrue(IstTime.isTimeInWindow(1 * 60 + 30, "23:15", "07:30"))
        assertTrue(IstTime.isTimeInWindow(7 * 60 + 29, "23:15", "07:30"))
        assertFalse(IstTime.isTimeInWindow(7 * 60 + 30, "23:15", "07:30"))
        assertFalse(IstTime.isTimeInWindow(14 * 60, "23:15", "07:30"))

        val phaseCurfew = IstTime.getAnchorPhase(23 * 60 + 20)
        assertEquals("wind_down", phaseCurfew.phase)
        assertTrue(phaseCurfew.isCurfew)
        assertTrue(phaseCurfew.isLateNightEatingLock)

        val phaseMorning = IstTime.getAnchorPhase(8 * 60 + 5)
        assertTrue(phaseMorning.isFirstPickupGuard)

        assertEquals(1, IstTime.getGlowUpDayAndPhase("2026-12-29", "2026-12-29").glowUpDay)
        assertEquals("phase_consistency", IstTime.getGlowUpDayAndPhase("2026-11-25", "2026-12-29").phaseId)
    }

    @Test
    fun catalogAndCoachTemplates_loadCompleteSharedAssets() {
        val cat = loadCatalog()
        assertEquals(10, cat.pillars.size)
        assertTrue(cat.swaps.size >= 10)
        assertEquals(4, cat.workouts.size)
        assertTrue(cat.workouts.all { it.warmup.isNotEmpty() && it.main.exercises.isNotEmpty() && it.cooldown.isNotEmpty() })
        assertTrue(cat.skincareProfiles.containsKey("oily_acne_prone"))
        assertTrue(cat.skincareProfiles.containsKey("combo_normal"))
        assertEquals(5, cat.notificationActions.size)

        val delivery = CoachTemplates.render(cat, "eat_delivery_intercept", mapOf("app" to "Swiggy"))
        assertTrue(delivery.title.contains("Swiggy"))
        assertEquals("urgent_curfew", delivery.channel)
        assertTrue(delivery.actions.contains(CoachTemplates.ACTION_PAUSE_60S))

        val nightBrush = CoachTemplates.render(cat, "oral_night_strict")
        assertFalse(nightBrush.allowSnooze)

        val lateSwaps = CoachTemplates.swapsForTags(cat, listOf("late_night"), lateNightSafeOnly = true, limit = 3)
        assertTrue(lateSwaps.isNotEmpty())
        assertTrue(lateSwaps.all { it.lateNightSafe })
    }

    @Test
    fun habitEngine_tracks10PillarsAndMergesDeterministically() {
        var s = HabitEngine.createInitialState("2026-12-29", 1000L)
        s = HabitEngine.logWater(s, 500, 1100L)
        s = HabitEngine.markMeal(s, "breakfast", true, 1200L)
        s = HabitEngine.updateSkincare(s, "am", 1300L)
        s = HabitEngine.updateSkincare(s, "lip_balm", 1350L)
        s = HabitEngine.toggleOral(s, "pm", 1400L)
        s = HabitEngine.markHairWash(s, "2026-12-26", 1450L)
        s = HabitEngine.markPillowcaseChanged(s, "2026-12-22", 1460L)
        val rules = HabitEngine.createDefaultRules(1000L)
        assertTrue(HabitEngine.isHairWashDue(s, rules, "2026-12-29"))
        assertTrue(HabitEngine.isPillowcaseDue(s, rules, "2026-12-29"))

        // Missed workout escalation ladder
        assertEquals("fitness_workout_due", HabitEngine.missedWorkoutEscalationTemplate(s))
        assertEquals("fitness_missed_day2", HabitEngine.missedWorkoutEscalationTemplate(s.copy(workout = s.workout.copy(missedStreak = 1))))
        assertEquals("fitness_missed_day3_escalate", HabitEngine.missedWorkoutEscalationTemplate(s.copy(workout = s.workout.copy(missedStreak = 3))))

        // Revision clamp (+1000 max jump above remoteRev)
        assertEquals(1100L, HabitEngine.nextRevision(localRev = 9000L, remoteRev = 100L))
        assertEquals(101L, HabitEngine.nextRevision(localRev = 50L, remoteRev = 100L))
        assertEquals(1L, HabitEngine.nextRevision(localRev = 0L, remoteRev = 0L))

        // Conflict merge for state_current
        val remote = s.copy(
            waterMl = 1250,
            steps = 5200,
            meals = s.meals.copy(breakfast = false, lunch = true),
            skincare = s.skincare.copy(pmDone = true, lipBalmCount = 3),
            updatedAtMs = 2000L
        )
        val merged = HabitEngine.mergeStatePayloads(s, remote)
        assertEquals(1250, merged.waterMl)
        assertEquals(5200, merged.steps)
        assertTrue(merged.meals.breakfast)
        assertTrue(merged.meals.lunch)
        assertTrue(merged.skincare.amDone)
        assertTrue(merged.skincare.pmDone)
        assertEquals(3, merged.skincare.lipBalmCount)

        // Rules tombstone wins exact timestamp tie
        val rActive = VaultSchemas.CustomRule("r1", "No soda", "eating_snacking", "manual", promptMessage = "Skip", recoveryFix = "Water", updatedAtMs = 5000L, deleted = false)
        val rDeleted = rActive.copy(deleted = true, enabled = false)
        val mergedRules = HabitEngine.mergeRulesPayloads(
            rules.copy(customRules = listOf(rActive)),
            rules.copy(customRules = listOf(rDeleted))
        )
        assertTrue(mergedRules.customRules.single().deleted)

        // Daily log union dedupe by eventId
        val e1 = VaultSchemas.HabitEvent("ev1", 100L, "hydration", "habit_done", "manual", note = "short")
        val e1Rich = e1.copy(note = "longer richer note", recoveryFixId = "fix_two_glasses_bottle")
        val e2 = VaultSchemas.HabitEvent("ev2", 200L, "eating_snacking", "pause_resisted", "swiggy_open")
        val mergedLog = HabitEngine.mergeDailyLogPayloads(
            VaultSchemas.DailyLogPayload(date = "2026-12-29", events = listOf(e1, e2)),
            VaultSchemas.DailyLogPayload(date = "2026-12-29", events = listOf(e1Rich))
        )
        assertEquals(2, mergedLog.events.size)
        assertEquals("longer richer note", mergedLog.events[0].note)
    }

    @Test
    fun watchdogLogic_debouncesAppsTracksScreenLuxStillnessAndPickups() {
        val rules = HabitEngine.createDefaultRules()
        val usage = WatchdogLogic.UsageStatsWatchdog(cooldownMs = 300_000L)

        // 14:00 IST (eating window open) -> Swiggy triggers delivery intercept, immediate second poll debounced
        val tDay = Instant.parse("2026-12-29T08:30:00Z").toEpochMilli() // 14:00 IST
        val d1 = usage.onForegroundApp("in.swiggy.android", tDay, rules)
        assertNotNull(d1)
        assertEquals("eat_delivery_intercept", d1!!.templateId)
        assertNull(usage.onForegroundApp("in.swiggy.android", tDay + 4_000L, rules))

        // 22:30 IST (past 9 PM) -> Zomato escalates to strict late-night lock even in quiet hours
        val tNight = Instant.parse("2026-12-29T17:00:00Z").toEpochMilli() // 22:30 IST
        val d2 = usage.onForegroundApp("com.application.zomato", tNight, rules, inQuietHours = true)
        assertNotNull(d2)
        assertEquals("eat_late_night_lock", d2!!.templateId)
        assertEquals("strict", d2.severity)

        // 23:30 IST curfew -> Instagram triggers doomscroll lock
        val tCurfew = Instant.parse("2026-12-29T18:00:00Z").toEpochMilli() // 23:30 IST
        val d3 = usage.onForegroundApp("com.instagram.android", tCurfew, rules)
        assertNotNull(d3)
        assertEquals("sleep_doomscroll_lock", d3!!.templateId)

        // ScreenAndSitTimer: 20m eye break, 60m soft posture, 120m strict posture, 2m off reset
        val timer = WatchdogLogic.ScreenAndSitTimer()
        var now = 0L
        timer.onScreenOn(now)
        var firedEye = false
        var fired60 = false
        var fired120 = false
        for (i in 1..125) {
            now += 60_000L
            for (alert in timer.onInteractiveTick(now)) {
                when (alert.templateId) {
                    "eye_20_20_20" -> firedEye = true
                    "posture_sit_60m" -> fired60 = true
                    "posture_sit_120m_strict" -> fired120 = true
                }
            }
        }
        assertTrue(firedEye && fired60 && fired120)
        timer.onScreenOff(now)
        timer.onScreenOn(now + 6 * 60_000L)
        assertEquals(0, timer.currentContinuousMinutes())

        // Ambient light dark-room detector (<15 lux sustained >= 2 min daytime; 45s past 22:00)
        val luxDet = WatchdogLogic.AmbientLightDetector()
        assertNull(luxDet.onLuxSample(8f, tDay, true, rules))
        assertNull(luxDet.onLuxSample(8f, tDay + 60_000L, true, rules))
        assertEquals("eye_dark_room", luxDet.onLuxSample(8f, tDay + 125_000L, true, rules)?.templateId)
        val nightLuxDet = WatchdogLogic.AmbientLightDetector()
        assertNull(nightLuxDet.onLuxSample(5f, tNight, true, rules))
        assertEquals("strict", nightLuxDet.onLuxSample(5f, tNight + 46_000L, true, rules)?.severity)

        // Stillness detector (90 min zero steps during daytime)
        val still = WatchdogLogic.StillnessDetector()
        assertNull(still.onStepCounter(1000L, tDay, rules))
        assertNull(still.onStepCounter(1000L, tDay + 60 * 60_000L, rules))
        assertEquals("posture_sit_120m_strict", still.onStepCounter(1000L, tDay + 95 * 60_000L, rules)?.templateId)

        // Morning first pickup guard (07:45 IST before wake mission)
        val guard = WatchdogLogic.PickupGuard()
        val tMorning = Instant.parse("2026-12-29T02:15:00Z").toEpochMilli() // 07:45 IST
        val freshState = HabitEngine.createInitialState("2026-12-29", tMorning)
        assertEquals("sleep_first_pickup_guard", guard.onUserUnlock(tMorning, freshState, rules)?.templateId)
    }

    @Test
    fun postureEstimator_classifiesAlignmentCorrectly() {
        val est = PostureEstimator.EyeDistanceHeuristicEstimator()
        val cal = PostureEstimator.PostureCalibration(baselineEyeDistancePx = 100f, baselineMidYNormalized = 0.40f)

        assertEquals(PostureEstimator.PostureStatus.NO_FACE, est.estimate(null, cal).status)
        assertEquals(
            PostureEstimator.PostureStatus.GOOD,
            est.estimate(PostureEstimator.EyeSample(102f, 0.50f, 0.42f, 0.9f), cal).status
        )
        assertEquals(
            PostureEstimator.PostureStatus.TOO_CLOSE,
            est.estimate(PostureEstimator.EyeSample(140f, 0.50f, 0.42f, 0.9f), cal).status
        )
        assertEquals(
            PostureEstimator.PostureStatus.SLOUCH_LOW,
            est.estimate(PostureEstimator.EyeSample(100f, 0.50f, 0.60f, 0.9f), cal).status
        )
        assertEquals(
            PostureEstimator.PostureStatus.TILT_CHECK,
            est.estimate(PostureEstimator.EyeSample(100f, 0.80f, 0.41f, 0.9f), cal).status
        )
    }

    @Test
    @Suppress("UNCHECKED_CAST")
    fun firestoreRestClient_buildsExactRulesCompliantCommitPayloads() {
        val created = VitalGuardCrypto.createProfileEnvelope("pass-word-123", "uid_123", iter = 100_000)
        val createWrite = FirestoreRestClient.buildProfileCreateWrite("vitalguard-demo", "uid_123", created.envelope)
        val createJson = FirestoreRestClient.serializeCommitBody(listOf(createWrite))
        val parsedCreate = MiniJson.parseObject(createJson)
        val writes = parsedCreate["writes"] as List<Map<String, Any?>>
        val w0 = writes[0]

        val curDoc = w0["currentDocument"] as Map<String, Any?>
        assertEquals(false, curDoc["exists"])
        val update = w0["update"] as Map<String, Any?>
        val fields = update["fields"] as Map<String, Any?>
        assertEquals(VaultSchemas.PROFILE_CLIENT_EXACT_KEYS, fields.keys)
        // Integer fields serialize as decimal strings in Firestore REST v1!
        assertEquals("100000", (fields["iter"] as Map<String, Any?>)["integerValue"])
        assertEquals("1", (fields["schemaVersion"] as Map<String, Any?>)["integerValue"])
        val transforms = w0["updateTransforms"] as List<Map<String, Any?>>
        assertEquals(setOf("createdAt", "updatedAt"), transforms.map { it["fieldPath"] }.toSet())
        assertTrue(transforms.all { it["setToServerValue"] == "REQUEST_TIME" })

        // Profile update preserves immutable createdAt via updateMask
        val updWrite = FirestoreRestClient.buildProfileUpdateWrite("vitalguard-demo", "uid_123", created.envelope)
        val maskPaths = ((updWrite["updateMask"] as Map<String, Any?>)["fieldPaths"] as List<String>).toSet()
        assertFalse(maskPaths.contains("createdAt"))
        assertFalse(maskPaths.contains("updatedAt"))

        // Vault doc write
        val vEnv = VitalGuardCrypto.encryptVaultDoc(
            created.key, "uid_123", "state_current", """{"waterMl":250}""",
            created.envelope.saltB64, created.envelope.iter, 2L
        )
        val vWrite = FirestoreRestClient.buildVaultDocWrite("vitalguard-demo", "uid_123", "state_current", vEnv, 1L)
        val vFields = (vWrite["update"] as Map<String, Any?>)["fields"] as Map<String, Any?>
        assertEquals(VaultSchemas.VAULT_CLIENT_EXACT_KEYS, vFields.keys)
        assertEquals("2", (vFields["revision"] as Map<String, Any?>)["integerValue"])

        // Direct parent /users/{uid} path MUST be rejected
        try {
            FirestoreRestClient.buildDocName("vitalguard-demo", "users/uid_123")
            fail("Expected forbidden_path error for parent /users/{uid}")
        } catch (_: IllegalArgumentException) {
            // Expected
        }

        // Backup validation rejects plaintext secret keys
        val vaultRec = VaultSchemas.LocalVaultRecord(
            vaultUid = "local_0123456789abcdef01234567",
            profile = VaultSchemas.LocalProfileRecord(
                saltB64 = created.envelope.saltB64,
                verifierIvB64 = created.envelope.verifierIvB64,
                verifierCiphertextB64 = created.envelope.verifierCiphertextB64,
                iter = created.envelope.iter,
                createdAtMs = 100L,
                updatedAtMs = 100L
            ),
            docs = mapOf(
                "state_current" to VaultSchemas.LocalDocEntry(
                    docKey = "state_current",
                    envelope = vEnv,
                    localDirty = true,
                    syncedRevision = 0L,
                    updatedAtMs = 100L
                )
            )
        )
        assertTrue(VaultSchemas.validateImportBackup(vaultRec.toJson()).valid)
        val leaky = vaultRec.toJson().replace("\"cloudUid\": null", "\"cloudUid\": null, \"passphrase\": \"oops\"")
        assertFalse(VaultSchemas.validateImportBackup(leaky).valid)
    }

    @Test
    fun testStillnessTickFiresWithoutStepEvents() {
        val rules = HabitEngine.createDefaultRules()
        val detector = WatchdogLogic.StillnessDetector()
        // 2026-12-29 05:30:00Z = 11:00 AM IST (waking daytime window)
        val startMs = 1_798_522_200_000L
        assertNull(detector.onStepCounter(1000L, startMs, rules, inQuietHours = false))
        // No further step events arrive while user sits still — poll tick checks elapsed stillness
        assertNull(detector.evaluateStillnessTick(startMs + 60 * 60_000L, rules, inQuietHours = false))
        val alert = detector.evaluateStillnessTick(startMs + 95 * 60_000L, rules, inQuietHours = false)
        assertNotNull(alert)
        assertEquals("posture_breaks", alert?.pillar)
        // Quiet hours suppress stillness alert
        assertNull(detector.evaluateStillnessTick(startMs + 200 * 60_000L, rules, inQuietHours = true))
    }
}
