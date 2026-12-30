package com.vitalguard.app.core

/**
 * VitalGuard Canonical Schemas & Strict Validators.
 * Strictly mirrors /home/antigravity/vitalguard/firestore.rules and shared/E2EE_SPEC.md.
 * Zero android.* / androidx.* imports; compatible with Kotlin 1.9.22 and 2.0.21.
 */
object VaultSchemas {
    const val SCHEMA_VERSION: Int = 1
    const val KDF_ID: String = "PBKDF2-SHA256"
    const val MIN_ITER: Int = 100_000
    const val MAX_ITER: Int = 600_000
    const val MAX_SAFE_REVISION: Long = 9_007_199_254_740_991L
    const val MAX_REVISION_JUMP: Long = 1_000L
    const val MAX_DAILY_LOG_EVENTS: Int = 1_000
    const val CLIENT_DEVICE_ANDROID: String = "android"
    const val LOCAL_VAULT_FORMAT: String = "vitalguard-local-vault-v1"

    val VALID_CLIENT_DEVICES: Set<String> = setOf("web", "android", "mac-menubar", "mac-extension")
    val VALID_SKIN_TYPES: Set<String> = setOf("oily_acne_prone", "combo_normal")
    val VALID_PILLARS: Set<String> = setOf(
        "eating_snacking",
        "hydration",
        "fitness_mobility",
        "posture_breaks",
        "eye_care_screen",
        "face_skin_lip",
        "hair_scalp",
        "oral_hygiene",
        "sleep_phone",
        "stress_focus"
    )
    val VALID_EVENT_TYPES: Set<String> = setOf(
        "nudge_shown",
        "pause_started",
        "pause_resisted",
        "slip_logged",
        "recovery_done",
        "habit_done",
        "snoozed"
    )
    val VALID_TRIGGER_TYPES: Set<String> = setOf(
        "manual",
        "time_window",
        "app_open",
        "domain_visit",
        "idle_duration",
        "interval"
    )
    val VALID_SEVERITIES: Set<String> = setOf("gentle", "firm", "strict")

    val PROFILE_CLOUD_EXACT_KEYS: Set<String> = setOf(
        "schemaVersion", "kdf", "iter", "saltB64",
        "verifierIvB64", "verifierCiphertextB64", "createdAt", "updatedAt"
    )
    val PROFILE_CLIENT_EXACT_KEYS: Set<String> = setOf(
        "schemaVersion", "kdf", "iter", "saltB64",
        "verifierIvB64", "verifierCiphertextB64"
    )
    val VAULT_CLOUD_EXACT_KEYS: Set<String> = setOf(
        "schemaVersion", "kdf", "iter", "saltB64", "ivB64",
        "ciphertextB64", "clientDevice", "revision", "updatedAt"
    )
    val VAULT_CLIENT_EXACT_KEYS: Set<String> = setOf(
        "schemaVersion", "kdf", "iter", "saltB64", "ivB64",
        "ciphertextB64", "clientDevice", "revision"
    )
    val PRESENCE_CLOUD_REQUIRED_KEYS: Set<String> = setOf(
        "schemaVersion", "clientDevice", "activeAt", "isActive"
    )
    val PRESENCE_CLOUD_ALLOWED_KEYS: Set<String> = setOf(
        "schemaVersion", "clientDevice", "activeAt", "isActive", "ivB64", "ciphertextB64"
    )
    val PRESENCE_CLIENT_ALLOWED_KEYS: Set<String> = setOf(
        "schemaVersion", "clientDevice", "isActive", "ivB64", "ciphertextB64"
    )

    private val FORBIDDEN_SECRET_KEYS: Set<String> = setOf(
        "passphrase", "password", "rawKey", "aesKey", "derivedKey", "keyBytes", "keyHex"
    )
    private val STRICT_STD_B64_RE = Regex("^[A-Za-z0-9+/]+={0,2}$")
    private val VAULT_LOG_ID_RE = Regex("^log_[0-9]{4}_[0-9]{2}_[0-9]{2}$")
    private val PRESENCE_DEVICE_ID_RE = Regex("^[a-zA-Z0-9_-]{4,64}$")

    data class ValidationResult(val valid: Boolean, val errors: List<String>) {
        companion object {
            val OK = ValidationResult(true, emptyList())
            fun fail(vararg msg: String) = ValidationResult(false, msg.toList())
        }
    }

    // ------------------------------------------------------------------
    // Encrypted Cloud Envelope Models (strict match to firestore.rules)
    // ------------------------------------------------------------------

    data class ProfileEnvelope(
        val schemaVersion: Int = SCHEMA_VERSION,
        val kdf: String = KDF_ID,
        val iter: Int = VitalGuardCrypto.DEFAULT_ITER,
        val saltB64: String,
        val verifierIvB64: String,
        val verifierCiphertextB64: String
    ) {
        /** Exact 6 client keys (Firestore :commit transforms add createdAt & updatedAt -> 8 exact keys). */
        fun toClientMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "schemaVersion" to schemaVersion,
            "kdf" to kdf,
            "iter" to iter,
            "saltB64" to saltB64,
            "verifierIvB64" to verifierIvB64,
            "verifierCiphertextB64" to verifierCiphertextB64
        )
    }

    data class VaultDocEnvelope(
        val schemaVersion: Int = SCHEMA_VERSION,
        val kdf: String = KDF_ID,
        val iter: Int = VitalGuardCrypto.DEFAULT_ITER,
        val saltB64: String,
        val ivB64: String,
        val ciphertextB64: String,
        val clientDevice: String = CLIENT_DEVICE_ANDROID,
        val revision: Long = 1L
    ) {
        /** Exact 8 client keys (Firestore :commit transform adds updatedAt -> 9 exact keys). */
        fun toClientMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "schemaVersion" to schemaVersion,
            "kdf" to kdf,
            "iter" to iter,
            "saltB64" to saltB64,
            "ivB64" to ivB64,
            "ciphertextB64" to ciphertextB64,
            "clientDevice" to clientDevice,
            "revision" to revision
        )
    }

    data class PresenceEnvelope(
        val schemaVersion: Int = SCHEMA_VERSION,
        val clientDevice: String = CLIENT_DEVICE_ANDROID,
        val isActive: Boolean,
        val ivB64: String? = null,
        val ciphertextB64: String? = null
    ) {
        /** 3 required (+ optional paired ivB64/ciphertextB64); transform adds activeAt -> 4 or 6 keys. */
        fun toClientMap(): LinkedHashMap<String, Any?> {
            val map = linkedMapOf<String, Any?>(
                "schemaVersion" to schemaVersion,
                "clientDevice" to clientDevice,
                "isActive" to isActive
            )
            if (ivB64 != null && ciphertextB64 != null) {
                map["ivB64"] = ivB64
                map["ciphertextB64"] = ciphertextB64
            } else if (ivB64 != null || ciphertextB64 != null) {
                throw IllegalArgumentException("presence ivB64 and ciphertextB64 must be supplied together.")
            }
            return map
        }
    }

    // ------------------------------------------------------------------
    // Local Encrypted Vault Models (vitalguard-local-vault-v1)
    // ------------------------------------------------------------------

    data class LocalProfileRecord(
        val schemaVersion: Int = SCHEMA_VERSION,
        val kdf: String = KDF_ID,
        val iter: Int = VitalGuardCrypto.DEFAULT_ITER,
        val saltB64: String,
        val verifierIvB64: String,
        val verifierCiphertextB64: String,
        val createdAtMs: Long,
        val updatedAtMs: Long
    ) {
        fun toEnvelope(): ProfileEnvelope = ProfileEnvelope(
            schemaVersion = schemaVersion,
            kdf = kdf,
            iter = iter,
            saltB64 = saltB64,
            verifierIvB64 = verifierIvB64,
            verifierCiphertextB64 = verifierCiphertextB64
        )

        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "schemaVersion" to schemaVersion,
            "kdf" to kdf,
            "iter" to iter,
            "saltB64" to saltB64,
            "verifierIvB64" to verifierIvB64,
            "verifierCiphertextB64" to verifierCiphertextB64,
            "createdAtMs" to createdAtMs,
            "updatedAtMs" to updatedAtMs
        )
    }

    data class LocalDocEntry(
        val docKey: String,
        val envelope: VaultDocEnvelope,
        val localDirty: Boolean,
        val syncedRevision: Long,
        val updatedAtMs: Long
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "docKey" to docKey,
            "envelope" to envelope.toClientMap(),
            "localDirty" to localDirty,
            "syncedRevision" to syncedRevision,
            "updatedAtMs" to updatedAtMs
        )
    }

    data class LocalVaultRecord(
        val format: String = LOCAL_VAULT_FORMAT,
        val vaultUid: String,
        val cloudUid: String? = null,
        val profile: LocalProfileRecord,
        val docs: Map<String, LocalDocEntry> = emptyMap()
    ) {
        fun toJson(pretty: Boolean = true): String {
            val docsMap = LinkedHashMap<String, Any?>()
            for ((k, v) in docs) {
                docsMap[k] = v.toMap()
            }
            val root = linkedMapOf<String, Any?>(
                "format" to format,
                "vaultUid" to vaultUid,
                "cloudUid" to cloudUid,
                "profile" to profile.toMap(),
                "docs" to docsMap
            )
            return MiniJson.stringify(root, pretty = pretty)
        }
    }

    // ------------------------------------------------------------------
    // Decrypted Plaintext Domain Payloads
    // ------------------------------------------------------------------

    data class AnchorConfig(
        val wake: String = "08:00",
        val eatStart: String = "09:00",
        val eatEnd: String = "21:00",
        val windDown: String = "23:15",
        val sleep: String = "00:00",
        val timezone: String = IstTime.DEFAULT_TIMEZONE
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "wake" to wake,
            "eatStart" to eatStart,
            "eatEnd" to eatEnd,
            "windDown" to windDown,
            "sleep" to sleep,
            "timezone" to timezone
        )
    }

    data class QuietHourRule(
        val days: List<Int> = listOf(1, 2, 3, 4, 5),
        val start: String = "10:00",
        val end: String = "11:00",
        val label: String = "Class"
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "days" to days,
            "start" to start,
            "end" to end,
            "label" to label
        )
    }

    data class RuleSchedule(
        val days: List<Int> = listOf(0, 1, 2, 3, 4, 5, 6),
        val start: String = "00:00",
        val end: String = "23:59"
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "days" to days,
            "start" to start,
            "end" to end
        )
    }

    data class CustomRule(
        val id: String,
        val title: String,
        val pillar: String,
        val triggerType: String,
        val schedule: RuleSchedule = RuleSchedule(),
        val matchTargets: List<String> = emptyList(),
        val intervalMin: Int? = null,
        val pauseSeconds: Int = 60,
        val cooldownMin: Int = 30,
        val severity: String = "firm",
        val promptMessage: String,
        val recoveryFix: String,
        val enabled: Boolean = true,
        val updatedAtMs: Long = System.currentTimeMillis(),
        val deleted: Boolean = false
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "id" to id,
            "title" to title,
            "pillar" to pillar,
            "triggerType" to triggerType,
            "schedule" to schedule.toMap(),
            "matchTargets" to matchTargets,
            "intervalMin" to intervalMin,
            "pauseSeconds" to pauseSeconds,
            "cooldownMin" to cooldownMin,
            "severity" to severity,
            "promptMessage" to promptMessage,
            "recoveryFix" to recoveryFix,
            "enabled" to enabled,
            "updatedAtMs" to updatedAtMs,
            "deleted" to deleted
        )
    }

    data class RulesPayload(
        val schemaVersion: Int = SCHEMA_VERSION,
        val anchors: AnchorConfig = AnchorConfig(),
        val skinType: String = "oily_acne_prone",
        val waterTargetMl: Int = 2500,
        val stepsTarget: Int = 8000,
        val hairWashEveryDays: Int = 3,
        val pillowcaseEveryDays: Int = 7,
        val quietHours: List<QuietHourRule> = emptyList(),
        val monitoredApps: List<String> = listOf(
            "in.swiggy.android",
            "com.application.zomato",
            "com.instagram.android",
            "com.google.android.youtube"
        ),
        val monitoredDomains: List<String> = listOf(
            "swiggy.com", "zomato.com", "instagram.com", "youtube.com"
        ),
        val allowInstagramDirect: Boolean = true,
        val enableQuickCommerce: Boolean = false,
        val educationalAllowlist: List<String> = emptyList(),
        val customRules: List<CustomRule> = emptyList(),
        val updatedAtMs: Long = System.currentTimeMillis()
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "schemaVersion" to schemaVersion,
            "anchors" to anchors.toMap(),
            "skinType" to skinType,
            "waterTargetMl" to waterTargetMl,
            "stepsTarget" to stepsTarget,
            "hairWashEveryDays" to hairWashEveryDays,
            "pillowcaseEveryDays" to pillowcaseEveryDays,
            "quietHours" to quietHours.map { it.toMap() },
            "monitoredApps" to monitoredApps,
            "monitoredDomains" to monitoredDomains,
            "allowInstagramDirect" to allowInstagramDirect,
            "enableQuickCommerce" to enableQuickCommerce,
            "educationalAllowlist" to educationalAllowlist,
            "customRules" to customRules.map { it.toMap() },
            "updatedAtMs" to updatedAtMs
        )

        fun toJson(): String = MiniJson.stringify(toMap())
    }

    data class MealsState(
        val breakfast: Boolean = false,
        val lunch: Boolean = false,
        val dinner: Boolean = false,
        val lateNightLocked: Boolean = false
    )

    data class WorkoutState(
        val completedToday: Boolean = false,
        val lastCompletedDate: String? = null,
        val missedStreak: Int = 0,
        val workoutId: String = "workout_full_body_a"
    )

    data class SkincareState(
        val amDone: Boolean = false,
        val spfReapplied: Boolean = false,
        val postWorkoutWash: Boolean = false,
        val pmDone: Boolean = false,
        val lipBalmCount: Int = 0
    )

    data class HairState(
        val lastWashDate: String? = null,
        val lastPillowcaseDate: String? = null
    )

    data class OralState(
        val amBrush: Boolean = false,
        val tongueClean: Boolean = false,
        val pmBrush: Boolean = false,
        val floss: Boolean = false
    )

    data class SleepState(
        val wakeCompletedAtMs: Long? = null,
        val firstPickupBlocked: Int = 0,
        val windDownStarted: Boolean = false,
        val lastSleepAnchorHit: String? = null
    )

    data class EyeCareState(
        val breaksCompleted: Int = 0,
        val darkRoomWarnings: Int = 0
    )

    data class PostureState(
        val standBreaks: Int = 0,
        val lastCheckResult: String? = null
    )

    data class StatePayload(
        val schemaVersion: Int = SCHEMA_VERSION,
        val dateKey: String,
        val streakDays: Int = 0,
        val glowUpDay: Int = 1,
        val waterMl: Int = 0,
        val steps: Int = 0,
        val meals: MealsState = MealsState(),
        val workout: WorkoutState = WorkoutState(),
        val skincare: SkincareState = SkincareState(),
        val hair: HairState = HairState(),
        val oral: OralState = OralState(),
        val sleep: SleepState = SleepState(),
        val eyeCare: EyeCareState = EyeCareState(),
        val posture: PostureState = PostureState(),
        val updatedAtMs: Long = System.currentTimeMillis()
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "schemaVersion" to schemaVersion,
            "dateKey" to dateKey,
            "streakDays" to streakDays,
            "glowUpDay" to glowUpDay,
            "waterMl" to waterMl,
            "steps" to steps,
            "meals" to linkedMapOf(
                "breakfast" to meals.breakfast,
                "lunch" to meals.lunch,
                "dinner" to meals.dinner,
                "lateNightLocked" to meals.lateNightLocked
            ),
            "workout" to linkedMapOf(
                "completedToday" to workout.completedToday,
                "lastCompletedDate" to workout.lastCompletedDate,
                "missedStreak" to workout.missedStreak,
                "workoutId" to workout.workoutId
            ),
            "skincare" to linkedMapOf(
                "amDone" to skincare.amDone,
                "spfReapplied" to skincare.spfReapplied,
                "postWorkoutWash" to skincare.postWorkoutWash,
                "pmDone" to skincare.pmDone,
                "lipBalmCount" to skincare.lipBalmCount
            ),
            "hair" to linkedMapOf(
                "lastWashDate" to hair.lastWashDate,
                "lastPillowcaseDate" to hair.lastPillowcaseDate
            ),
            "oral" to linkedMapOf(
                "amBrush" to oral.amBrush,
                "tongueClean" to oral.tongueClean,
                "pmBrush" to oral.pmBrush,
                "floss" to oral.floss
            ),
            "sleep" to linkedMapOf(
                "wakeCompletedAtMs" to sleep.wakeCompletedAtMs,
                "firstPickupBlocked" to sleep.firstPickupBlocked,
                "windDownStarted" to sleep.windDownStarted,
                "lastSleepAnchorHit" to sleep.lastSleepAnchorHit
            ),
            "eyeCare" to linkedMapOf(
                "breaksCompleted" to eyeCare.breaksCompleted,
                "darkRoomWarnings" to eyeCare.darkRoomWarnings
            ),
            "posture" to linkedMapOf(
                "standBreaks" to posture.standBreaks,
                "lastCheckResult" to posture.lastCheckResult
            ),
            "updatedAtMs" to updatedAtMs
        )

        fun toJson(): String = MiniJson.stringify(toMap())
    }

    data class HabitEvent(
        val eventId: String,
        val tsMs: Long,
        val pillar: String,
        val type: String,
        val trigger: String,
        val sourceDevice: String = CLIENT_DEVICE_ANDROID,
        val severity: String = "firm",
        val note: String = "",
        val recoveryFixId: String? = null,
        val metadata: Map<String, Any?> = emptyMap()
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "eventId" to eventId,
            "tsMs" to tsMs,
            "pillar" to pillar,
            "type" to type,
            "trigger" to trigger,
            "sourceDevice" to sourceDevice,
            "severity" to severity,
            "note" to note,
            "recoveryFixId" to recoveryFixId,
            "metadata" to metadata
        )
    }

    data class DailyLogPayload(
        val schemaVersion: Int = SCHEMA_VERSION,
        val date: String,
        val timezone: String = IstTime.DEFAULT_TIMEZONE,
        val events: List<HabitEvent> = emptyList()
    ) {
        fun toMap(): LinkedHashMap<String, Any?> = linkedMapOf(
            "schemaVersion" to schemaVersion,
            "date" to date,
            "timezone" to timezone,
            "events" to events.map { it.toMap() }
        )

        fun toJson(): String = MiniJson.stringify(toMap())
    }

    // ------------------------------------------------------------------
    // Validators (mirroring firestore.rules exactly)
    // ------------------------------------------------------------------

    fun isValidStandardBase64(value: String?, minLen: Int, maxLen: Int): Boolean {
        if (value == null) return false
        if (value.length < minLen || value.length > maxLen) return false
        if (value.length % 4 != 0) return false
        return STRICT_STD_B64_RE.matches(value)
    }

    fun validateClientDevice(device: String?): ValidationResult {
        return if (device != null && device in VALID_CLIENT_DEVICES) {
            ValidationResult.OK
        } else {
            ValidationResult.fail("clientDevice must be one of $VALID_CLIENT_DEVICES.")
        }
    }

    fun validateVaultDocId(docId: String?): ValidationResult {
        if (docId == null) return ValidationResult.fail("vault docId must not be null.")
        if (docId == "state_current" || docId == "rules_v1") return ValidationResult.OK
        if (!VAULT_LOG_ID_RE.matches(docId)) {
            return ValidationResult.fail("vault docId must be state_current, rules_v1, or ^log_YYYY_MM_DD$.")
        }
        val datePart = docId.substring(4)
        if (!IstTime.isValidCalendarDateKey(datePart)) {
            return ValidationResult.fail("vault log docId contains an invalid calendar date: $datePart.")
        }
        return ValidationResult.OK
    }

    fun validatePresenceDeviceId(deviceId: String?): ValidationResult {
        return if (deviceId != null && PRESENCE_DEVICE_ID_RE.matches(deviceId)) {
            ValidationResult.OK
        } else {
            ValidationResult.fail("presence deviceId must match ^[a-zA-Z0-9_-]{4,64}$.")
        }
    }

    fun validateExactKeys(map: Map<String, Any?>, expected: Set<String>): ValidationResult {
        val missing = expected - map.keys
        val extra = map.keys - expected
        if (missing.isEmpty() && extra.isEmpty()) return ValidationResult.OK
        val errs = ArrayList<String>()
        if (missing.isNotEmpty()) errs.add("Missing keys: $missing.")
        if (extra.isNotEmpty()) errs.add("Extra keys: $extra.")
        return ValidationResult(false, errs)
    }

    fun validateProfileDoc(
        profile: ProfileEnvelope,
        requireTimestamps: Boolean = false,
        mapOverride: Map<String, Any?>? = null
    ): ValidationResult {
        val errors = ArrayList<String>()
        if (mapOverride != null) {
            val expected = if (requireTimestamps) PROFILE_CLOUD_EXACT_KEYS else PROFILE_CLIENT_EXACT_KEYS
            val keyCheck = validateExactKeys(mapOverride, expected)
            if (!keyCheck.valid) errors.addAll(keyCheck.errors)
        }
        if (profile.schemaVersion != SCHEMA_VERSION) errors.add("schemaVersion must equal 1.")
        if (profile.kdf != KDF_ID) errors.add("kdf must equal '$KDF_ID'.")
        if (profile.iter !in MIN_ITER..MAX_ITER) errors.add("iter must be in $MIN_ITER..$MAX_ITER.")
        if (!isValidStandardBase64(profile.saltB64, 16, 64)) errors.add("Invalid saltB64.")
        if (!isValidStandardBase64(profile.verifierIvB64, 12, 32)) errors.add("Invalid verifierIvB64.")
        if (!isValidStandardBase64(profile.verifierCiphertextB64, 16, 256)) {
            errors.add("Invalid verifierCiphertextB64.")
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    fun validateProfileCloudMap(map: Map<String, Any?>, requireTimestamps: Boolean = true): ValidationResult {
        val errors = ArrayList<String>()
        val expected = if (requireTimestamps) PROFILE_CLOUD_EXACT_KEYS else PROFILE_CLIENT_EXACT_KEYS
        val keyCheck = validateExactKeys(map, expected)
        if (!keyCheck.valid) errors.addAll(keyCheck.errors)
        if (asLongOrNull(map["schemaVersion"]) != SCHEMA_VERSION.toLong()) errors.add("schemaVersion must equal 1.")
        if (map["kdf"] != KDF_ID) errors.add("kdf must equal '$KDF_ID'.")
        val iter = asLongOrNull(map["iter"])
        if (iter == null || iter < MIN_ITER || iter > MAX_ITER) errors.add("iter must be int in $MIN_ITER..$MAX_ITER.")
        if (!isValidStandardBase64(map["saltB64"] as? String, 16, 64)) errors.add("Invalid saltB64.")
        if (!isValidStandardBase64(map["verifierIvB64"] as? String, 12, 32)) errors.add("Invalid verifierIvB64.")
        if (!isValidStandardBase64(map["verifierCiphertextB64"] as? String, 16, 256)) {
            errors.add("Invalid verifierCiphertextB64.")
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    fun validateVaultDoc(
        doc: VaultDocEnvelope,
        docId: String? = null,
        previousRevision: Long? = null
    ): ValidationResult {
        val errors = ArrayList<String>()
        if (docId != null) {
            val idCheck = validateVaultDocId(docId)
            if (!idCheck.valid) errors.addAll(idCheck.errors)
        }
        if (doc.schemaVersion != SCHEMA_VERSION) errors.add("schemaVersion must equal 1.")
        if (doc.kdf != KDF_ID) errors.add("kdf must equal '$KDF_ID'.")
        if (doc.iter !in MIN_ITER..MAX_ITER) errors.add("iter must be in $MIN_ITER..$MAX_ITER.")
        if (!isValidStandardBase64(doc.saltB64, 16, 64)) errors.add("Invalid saltB64.")
        if (!isValidStandardBase64(doc.ivB64, 12, 32)) errors.add("Invalid ivB64.")
        if (!isValidStandardBase64(doc.ciphertextB64, 16, 700_000)) errors.add("Invalid ciphertextB64.")
        val devCheck = validateClientDevice(doc.clientDevice)
        if (!devCheck.valid) errors.addAll(devCheck.errors)
        if (doc.revision < 1L || doc.revision > MAX_SAFE_REVISION) {
            errors.add("revision must be in 1..$MAX_SAFE_REVISION.")
        }
        if (previousRevision != null) {
            if (doc.revision < previousRevision) {
                errors.add("revision rollback rejected (${doc.revision} < $previousRevision).")
            } else if (doc.revision > previousRevision + MAX_REVISION_JUMP) {
                errors.add("revision jump exceeds +$MAX_REVISION_JUMP ($previousRevision -> ${doc.revision}).")
            }
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    fun validateVaultCloudMap(
        map: Map<String, Any?>,
        requireTimestamps: Boolean = true,
        docId: String? = null,
        previousRevision: Long? = null
    ): ValidationResult {
        val errors = ArrayList<String>()
        if (docId != null) {
            val idCheck = validateVaultDocId(docId)
            if (!idCheck.valid) errors.addAll(idCheck.errors)
        }
        val expected = if (requireTimestamps) VAULT_CLOUD_EXACT_KEYS else VAULT_CLIENT_EXACT_KEYS
        val keyCheck = validateExactKeys(map, expected)
        if (!keyCheck.valid) errors.addAll(keyCheck.errors)
        if (asLongOrNull(map["schemaVersion"]) != SCHEMA_VERSION.toLong()) errors.add("schemaVersion must equal 1.")
        if (map["kdf"] != KDF_ID) errors.add("kdf must equal '$KDF_ID'.")
        val iter = asLongOrNull(map["iter"])
        if (iter == null || iter < MIN_ITER || iter > MAX_ITER) errors.add("iter must be int in $MIN_ITER..$MAX_ITER.")
        if (!isValidStandardBase64(map["saltB64"] as? String, 16, 64)) errors.add("Invalid saltB64.")
        if (!isValidStandardBase64(map["ivB64"] as? String, 12, 32)) errors.add("Invalid ivB64.")
        if (!isValidStandardBase64(map["ciphertextB64"] as? String, 16, 700_000)) errors.add("Invalid ciphertextB64.")
        val devCheck = validateClientDevice(map["clientDevice"] as? String)
        if (!devCheck.valid) errors.addAll(devCheck.errors)
        val rev = asLongOrNull(map["revision"])
        if (rev == null || rev < 1L || rev > MAX_SAFE_REVISION) {
            errors.add("revision must be int in 1..$MAX_SAFE_REVISION.")
        } else if (previousRevision != null) {
            if (rev < previousRevision || rev > previousRevision + MAX_REVISION_JUMP) {
                errors.add("revision update must be in [$previousRevision, ${previousRevision + MAX_REVISION_JUMP}].")
            }
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    fun validatePresenceDoc(
        doc: PresenceEnvelope,
        deviceId: String? = null
    ): ValidationResult {
        val errors = ArrayList<String>()
        if (deviceId != null) {
            val idCheck = validatePresenceDeviceId(deviceId)
            if (!idCheck.valid) errors.addAll(idCheck.errors)
        }
        if (doc.schemaVersion != SCHEMA_VERSION) errors.add("schemaVersion must equal 1.")
        val devCheck = validateClientDevice(doc.clientDevice)
        if (!devCheck.valid) errors.addAll(devCheck.errors)
        val hasIv = doc.ivB64 != null
        val hasCt = doc.ciphertextB64 != null
        if (hasIv != hasCt) {
            errors.add("presence ivB64 and ciphertextB64 must be both present or both absent.")
        } else if (hasIv && hasCt) {
            if (!isValidStandardBase64(doc.ivB64, 12, 32)) errors.add("Invalid presence ivB64.")
            if (!isValidStandardBase64(doc.ciphertextB64, 16, 4096)) errors.add("Invalid presence ciphertextB64.")
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    fun validatePresenceCloudMap(
        map: Map<String, Any?>,
        requireTimestamps: Boolean = true,
        deviceId: String? = null
    ): ValidationResult {
        val errors = ArrayList<String>()
        if (deviceId != null) {
            val idCheck = validatePresenceDeviceId(deviceId)
            if (!idCheck.valid) errors.addAll(idCheck.errors)
        }
        val required = if (requireTimestamps) PRESENCE_CLOUD_REQUIRED_KEYS else setOf("schemaVersion", "clientDevice", "isActive")
        val allowed = if (requireTimestamps) PRESENCE_CLOUD_ALLOWED_KEYS else PRESENCE_CLIENT_ALLOWED_KEYS
        val missing = required - map.keys
        val extra = map.keys - allowed
        if (missing.isNotEmpty()) errors.add("Missing presence keys: $missing.")
        if (extra.isNotEmpty()) errors.add("Extra disallowed presence keys: $extra.")
        if (asLongOrNull(map["schemaVersion"]) != SCHEMA_VERSION.toLong()) errors.add("schemaVersion must equal 1.")
        val devCheck = validateClientDevice(map["clientDevice"] as? String)
        if (!devCheck.valid) errors.addAll(devCheck.errors)
        if (map["isActive"] !is Boolean) errors.add("isActive must be boolean.")
        val hasIv = map.containsKey("ivB64") && map["ivB64"] != null
        val hasCt = map.containsKey("ciphertextB64") && map["ciphertextB64"] != null
        if (hasIv != hasCt) {
            errors.add("presence ivB64 and ciphertextB64 must be both present or both absent.")
        } else if (hasIv) {
            if (!isValidStandardBase64(map["ivB64"] as? String, 12, 32)) errors.add("Invalid presence ivB64.")
            if (!isValidStandardBase64(map["ciphertextB64"] as? String, 16, 4096)) errors.add("Invalid presence ciphertextB64.")
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    fun validateImportBackup(json: String): ValidationResult {
        val root = try {
            MiniJson.parseObject(json)
        } catch (e: Exception) {
            return ValidationResult.fail("Backup is not valid JSON: ${e.message}")
        }
        val errors = ArrayList<String>()
        if (root["format"] != LOCAL_VAULT_FORMAT) {
            errors.add("Backup format must be '$LOCAL_VAULT_FORMAT'.")
        }
        val vaultUid = root["vaultUid"] as? String
        if (vaultUid.isNullOrEmpty() || vaultUid.contains(':') || vaultUid.any { it.isWhitespace() }) {
            errors.add("Invalid vaultUid.")
        }
        val forbidden = ArrayList<String>()
        scanForbiddenSecrets(root, forbidden)
        if (forbidden.isNotEmpty()) {
            errors.add("Backup contains forbidden plaintext secret fields: $forbidden.")
        }
        @Suppress("UNCHECKED_CAST")
        val profile = root["profile"] as? Map<String, Any?>
        if (profile == null) {
            errors.add("Missing profile object.")
        } else {
            val clientProfile = linkedMapOf<String, Any?>(
                "schemaVersion" to profile["schemaVersion"],
                "kdf" to profile["kdf"],
                "iter" to profile["iter"],
                "saltB64" to profile["saltB64"],
                "verifierIvB64" to profile["verifierIvB64"],
                "verifierCiphertextB64" to profile["verifierCiphertextB64"]
            )
            val pCheck = validateProfileCloudMap(clientProfile, requireTimestamps = false)
            if (!pCheck.valid) errors.addAll(pCheck.errors.map { "profile: $it" })
        }
        @Suppress("UNCHECKED_CAST")
        val docs = root["docs"] as? Map<String, Any?>
        if (docs == null) {
            errors.add("Missing docs object.")
        } else {
            for ((docKey, entryRaw) in docs) {
                val idCheck = validateVaultDocId(docKey)
                if (!idCheck.valid) {
                    errors.add("docs[$docKey]: ${idCheck.errors.joinToString(" ")}")
                    continue
                }
                @Suppress("UNCHECKED_CAST")
                val entry = entryRaw as? Map<String, Any?>
                if (entry == null) {
                    errors.add("docs[$docKey] must be an object.")
                    continue
                }
                if (entry["docKey"] != docKey) {
                    errors.add("docs[$docKey].docKey mismatch.")
                }
                @Suppress("UNCHECKED_CAST")
                val env = entry["envelope"] as? Map<String, Any?>
                if (env == null) {
                    errors.add("docs[$docKey].envelope missing.")
                } else {
                    val envCheck = validateVaultCloudMap(env, requireTimestamps = false, docId = docKey)
                    if (!envCheck.valid) {
                        errors.addAll(envCheck.errors.map { "docs[$docKey].envelope: $it" })
                    }
                }
            }
        }
        return ValidationResult(errors.isEmpty(), errors)
    }

    private fun scanForbiddenSecrets(node: Any?, found: MutableList<String>) {
        when (node) {
            is Map<*, *> -> {
                for ((k, v) in node) {
                    val key = k?.toString() ?: continue
                    if (key in FORBIDDEN_SECRET_KEYS) found.add(key)
                    scanForbiddenSecrets(v, found)
                }
            }
            is List<*> -> {
                for (item in node) scanForbiddenSecrets(item, found)
            }
        }
    }

    // ------------------------------------------------------------------
    // Deserialization helpers from MiniJson maps
    // ------------------------------------------------------------------

    fun asLongOrNull(value: Any?): Long? = when (value) {
        is Long -> value
        is Int -> value.toLong()
        is Short -> value.toLong()
        is Byte -> value.toLong()
        is Double -> if (value.isFinite() && value == value.toLong().toDouble()) value.toLong() else null
        else -> null
    }

    fun asIntOrDefault(value: Any?, default: Int): Int = asLongOrNull(value)?.toInt() ?: default
    fun asLongOrDefault(value: Any?, default: Long): Long = asLongOrNull(value) ?: default
    fun asBoolOrDefault(value: Any?, default: Boolean): Boolean = value as? Boolean ?: default
    fun asStringOrDefault(value: Any?, default: String): String = value as? String ?: default
    fun asStringOrNull(value: Any?): String? = value as? String

    @Suppress("UNCHECKED_CAST")
    fun parseLocalVaultRecord(json: String): LocalVaultRecord {
        val root = MiniJson.parseObject(json)
        val p = root["profile"] as? Map<String, Any?>
            ?: throw IllegalArgumentException("Local vault missing profile.")
        val profile = LocalProfileRecord(
            schemaVersion = asIntOrDefault(p["schemaVersion"], SCHEMA_VERSION),
            kdf = asStringOrDefault(p["kdf"], KDF_ID),
            iter = asIntOrDefault(p["iter"], VitalGuardCrypto.DEFAULT_ITER),
            saltB64 = asStringOrDefault(p["saltB64"], ""),
            verifierIvB64 = asStringOrDefault(p["verifierIvB64"], ""),
            verifierCiphertextB64 = asStringOrDefault(p["verifierCiphertextB64"], ""),
            createdAtMs = asLongOrDefault(p["createdAtMs"], 0L),
            updatedAtMs = asLongOrDefault(p["updatedAtMs"], 0L)
        )
        val docsRaw = root["docs"] as? Map<String, Any?> ?: emptyMap()
        val docs = LinkedHashMap<String, LocalDocEntry>()
        for ((k, v) in docsRaw) {
            val eMap = v as? Map<String, Any?> ?: continue
            val env = eMap["envelope"] as? Map<String, Any?> ?: continue
            docs[k] = LocalDocEntry(
                docKey = asStringOrDefault(eMap["docKey"], k),
                envelope = VaultDocEnvelope(
                    schemaVersion = asIntOrDefault(env["schemaVersion"], SCHEMA_VERSION),
                    kdf = asStringOrDefault(env["kdf"], KDF_ID),
                    iter = asIntOrDefault(env["iter"], VitalGuardCrypto.DEFAULT_ITER),
                    saltB64 = asStringOrDefault(env["saltB64"], ""),
                    ivB64 = asStringOrDefault(env["ivB64"], ""),
                    ciphertextB64 = asStringOrDefault(env["ciphertextB64"], ""),
                    clientDevice = asStringOrDefault(env["clientDevice"], CLIENT_DEVICE_ANDROID),
                    revision = asLongOrDefault(env["revision"], 1L)
                ),
                localDirty = asBoolOrDefault(eMap["localDirty"], false),
                syncedRevision = asLongOrDefault(eMap["syncedRevision"], 0L),
                updatedAtMs = asLongOrDefault(eMap["updatedAtMs"], 0L)
            )
        }
        return LocalVaultRecord(
            format = asStringOrDefault(root["format"], LOCAL_VAULT_FORMAT),
            vaultUid = asStringOrDefault(root["vaultUid"], ""),
            cloudUid = asStringOrNull(root["cloudUid"]),
            profile = profile,
            docs = docs
        )
    }

    @Suppress("UNCHECKED_CAST")
    fun parseStatePayload(json: String): StatePayload {
        val m = MiniJson.parseObject(json)
        val meals = m["meals"] as? Map<String, Any?> ?: emptyMap()
        val workout = m["workout"] as? Map<String, Any?> ?: emptyMap()
        val skin = m["skincare"] as? Map<String, Any?> ?: emptyMap()
        val hair = m["hair"] as? Map<String, Any?> ?: emptyMap()
        val oral = m["oral"] as? Map<String, Any?> ?: emptyMap()
        val sleep = m["sleep"] as? Map<String, Any?> ?: emptyMap()
        val eye = m["eyeCare"] as? Map<String, Any?> ?: emptyMap()
        val posture = m["posture"] as? Map<String, Any?> ?: emptyMap()
        return StatePayload(
            schemaVersion = asIntOrDefault(m["schemaVersion"], SCHEMA_VERSION),
            dateKey = asStringOrDefault(m["dateKey"], IstTime.getIstIsoDate()),
            streakDays = asIntOrDefault(m["streakDays"], 0),
            glowUpDay = asIntOrDefault(m["glowUpDay"], 1),
            waterMl = asIntOrDefault(m["waterMl"], 0),
            steps = asIntOrDefault(m["steps"], 0),
            meals = MealsState(
                breakfast = asBoolOrDefault(meals["breakfast"], false),
                lunch = asBoolOrDefault(meals["lunch"], false),
                dinner = asBoolOrDefault(meals["dinner"], false),
                lateNightLocked = asBoolOrDefault(meals["lateNightLocked"], false)
            ),
            workout = WorkoutState(
                completedToday = asBoolOrDefault(workout["completedToday"], false),
                lastCompletedDate = asStringOrNull(workout["lastCompletedDate"]),
                missedStreak = asIntOrDefault(workout["missedStreak"], 0),
                workoutId = asStringOrDefault(workout["workoutId"], "workout_full_body_a")
            ),
            skincare = SkincareState(
                amDone = asBoolOrDefault(skin["amDone"], false),
                spfReapplied = asBoolOrDefault(skin["spfReapplied"], false),
                postWorkoutWash = asBoolOrDefault(skin["postWorkoutWash"], false),
                pmDone = asBoolOrDefault(skin["pmDone"], false),
                lipBalmCount = asIntOrDefault(skin["lipBalmCount"], 0)
            ),
            hair = HairState(
                lastWashDate = asStringOrNull(hair["lastWashDate"]),
                lastPillowcaseDate = asStringOrNull(hair["lastPillowcaseDate"])
            ),
            oral = OralState(
                amBrush = asBoolOrDefault(oral["amBrush"], false),
                tongueClean = asBoolOrDefault(oral["tongueClean"], false),
                pmBrush = asBoolOrDefault(oral["pmBrush"], false),
                floss = asBoolOrDefault(oral["floss"], false)
            ),
            sleep = SleepState(
                wakeCompletedAtMs = asLongOrNull(sleep["wakeCompletedAtMs"]),
                firstPickupBlocked = asIntOrDefault(sleep["firstPickupBlocked"], 0),
                windDownStarted = asBoolOrDefault(sleep["windDownStarted"], false),
                lastSleepAnchorHit = asStringOrNull(sleep["lastSleepAnchorHit"])
            ),
            eyeCare = EyeCareState(
                breaksCompleted = asIntOrDefault(eye["breaksCompleted"], 0),
                darkRoomWarnings = asIntOrDefault(eye["darkRoomWarnings"], 0)
            ),
            posture = PostureState(
                standBreaks = asIntOrDefault(posture["standBreaks"], 0),
                lastCheckResult = asStringOrNull(posture["lastCheckResult"])
            ),
            updatedAtMs = asLongOrDefault(m["updatedAtMs"], System.currentTimeMillis())
        )
    }

    @Suppress("UNCHECKED_CAST")
    fun parseRulesPayload(json: String): RulesPayload {
        val m = MiniJson.parseObject(json)
        val a = m["anchors"] as? Map<String, Any?> ?: emptyMap()
        val qList = (m["quietHours"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val qm = item as? Map<String, Any?> ?: return@mapNotNull null
            QuietHourRule(
                days = (qm["days"] as? List<Any?> ?: emptyList()).mapNotNull { asLongOrNull(it)?.toInt() },
                start = asStringOrDefault(qm["start"], "10:00"),
                end = asStringOrDefault(qm["end"], "11:00"),
                label = asStringOrDefault(qm["label"], "Class")
            )
        }
        val rList = (m["customRules"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val rm = item as? Map<String, Any?> ?: return@mapNotNull null
            val sched = rm["schedule"] as? Map<String, Any?> ?: emptyMap()
            CustomRule(
                id = asStringOrDefault(rm["id"], ""),
                title = asStringOrDefault(rm["title"], ""),
                pillar = asStringOrDefault(rm["pillar"], "eating_snacking"),
                triggerType = asStringOrDefault(rm["triggerType"], "manual"),
                schedule = RuleSchedule(
                    days = (sched["days"] as? List<Any?> ?: listOf(0, 1, 2, 3, 4, 5, 6))
                        .mapNotNull { asLongOrNull(it)?.toInt() },
                    start = asStringOrDefault(sched["start"], "00:00"),
                    end = asStringOrDefault(sched["end"], "23:59")
                ),
                matchTargets = (rm["matchTargets"] as? List<Any?> ?: emptyList())
                    .mapNotNull { it as? String },
                intervalMin = asLongOrNull(rm["intervalMin"])?.toInt(),
                pauseSeconds = asIntOrDefault(rm["pauseSeconds"], 60),
                cooldownMin = asIntOrDefault(rm["cooldownMin"], 30),
                severity = asStringOrDefault(rm["severity"], "firm"),
                promptMessage = asStringOrDefault(rm["promptMessage"], ""),
                recoveryFix = asStringOrDefault(rm["recoveryFix"], ""),
                enabled = asBoolOrDefault(rm["enabled"], true),
                updatedAtMs = asLongOrDefault(rm["updatedAtMs"], 0L),
                deleted = asBoolOrDefault(rm["deleted"], false)
            )
        }
        return RulesPayload(
            schemaVersion = asIntOrDefault(m["schemaVersion"], SCHEMA_VERSION),
            anchors = AnchorConfig(
                wake = asStringOrDefault(a["wake"], "08:00"),
                eatStart = asStringOrDefault(a["eatStart"], "09:00"),
                eatEnd = asStringOrDefault(a["eatEnd"], "21:00"),
                windDown = asStringOrDefault(a["windDown"], "23:15"),
                sleep = asStringOrDefault(a["sleep"], "00:00"),
                timezone = asStringOrDefault(a["timezone"], IstTime.DEFAULT_TIMEZONE)
            ),
            skinType = asStringOrDefault(m["skinType"], "oily_acne_prone"),
            waterTargetMl = asIntOrDefault(m["waterTargetMl"], 2500),
            stepsTarget = asIntOrDefault(m["stepsTarget"], 8000),
            hairWashEveryDays = asIntOrDefault(m["hairWashEveryDays"], 3),
            pillowcaseEveryDays = asIntOrDefault(m["pillowcaseEveryDays"], 7),
            quietHours = qList,
            monitoredApps = (m["monitoredApps"] as? List<Any?> ?: emptyList()).mapNotNull { it as? String }
                .ifEmpty {
                    listOf(
                        "in.swiggy.android", "com.application.zomato",
                        "com.instagram.android", "com.google.android.youtube"
                    )
                },
            monitoredDomains = (m["monitoredDomains"] as? List<Any?> ?: emptyList()).mapNotNull { it as? String }
                .ifEmpty { listOf("swiggy.com", "zomato.com", "instagram.com", "youtube.com") },
            allowInstagramDirect = asBoolOrDefault(m["allowInstagramDirect"], true),
            enableQuickCommerce = asBoolOrDefault(m["enableQuickCommerce"], false),
            educationalAllowlist = (m["educationalAllowlist"] as? List<Any?> ?: emptyList())
                .mapNotNull { it as? String },
            customRules = rList,
            updatedAtMs = asLongOrDefault(m["updatedAtMs"], System.currentTimeMillis())
        )
    }

    @Suppress("UNCHECKED_CAST")
    fun parseDailyLogPayload(json: String): DailyLogPayload {
        val m = MiniJson.parseObject(json)
        val events = (m["events"] as? List<Any?> ?: emptyList()).mapNotNull { item ->
            val em = item as? Map<String, Any?> ?: return@mapNotNull null
            HabitEvent(
                eventId = asStringOrDefault(em["eventId"], ""),
                tsMs = asLongOrDefault(em["tsMs"], 0L),
                pillar = asStringOrDefault(em["pillar"], "eating_snacking"),
                type = asStringOrDefault(em["type"], "habit_done"),
                trigger = asStringOrDefault(em["trigger"], "manual"),
                sourceDevice = asStringOrDefault(em["sourceDevice"], CLIENT_DEVICE_ANDROID),
                severity = asStringOrDefault(em["severity"], "firm"),
                note = asStringOrDefault(em["note"], ""),
                recoveryFixId = asStringOrNull(em["recoveryFixId"]),
                metadata = (em["metadata"] as? Map<String, Any?>) ?: emptyMap()
            )
        }
        return DailyLogPayload(
            schemaVersion = asIntOrDefault(m["schemaVersion"], SCHEMA_VERSION),
            date = asStringOrDefault(m["date"], IstTime.getIstIsoDate()),
            timezone = asStringOrDefault(m["timezone"], IstTime.DEFAULT_TIMEZONE),
            events = events
        )
    }
}
