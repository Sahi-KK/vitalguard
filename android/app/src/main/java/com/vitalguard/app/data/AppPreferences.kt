package com.vitalguard.app.data

import android.content.Context
import com.vitalguard.app.core.PostureEstimator
import java.util.UUID

/**
 * Non-sensitive device-local UI & runtime preferences.
 * Never stores habit logs, passphrases, vault keys, or raw telemetry lists.
 */
class AppPreferences(context: Context) {
    private val prefs = context.getSharedPreferences("vitalguard_device_prefs", Context.MODE_PRIVATE)

    val deviceId: String
        get() {
            val existing = prefs.getString("device_id", null)
            if (!existing.isNullOrBlank() && Regex("^[a-zA-Z0-9_-]{4,64}$").matches(existing)) {
                return existing
            }
            val created = "android_" + UUID.randomUUID().toString().replace("-", "").take(12)
            prefs.edit().putString("device_id", created).apply()
            return created
        }

    var themeMode: String
        get() = prefs.getString("theme_mode", "system") ?: "system"
        set(value) = prefs.edit().putString("theme_mode", value).apply()

    var privateLockScreenNotifications: Boolean
        get() = prefs.getBoolean("private_lock_screen", true)
        set(value) = prefs.edit().putBoolean("private_lock_screen", value).apply()

    var watchdogEnabled: Boolean
        get() = prefs.getBoolean("watchdog_enabled", false)
        set(value) = prefs.edit().putBoolean("watchdog_enabled", value).apply()

    var startWatchdogOnBoot: Boolean
        get() = prefs.getBoolean("watchdog_boot", false)
        set(value) = prefs.edit().putBoolean("watchdog_boot", value).apply()

    var manualQuietMode: Boolean
        get() = prefs.getBoolean("manual_quiet_mode", false)
        set(value) = prefs.edit().putBoolean("manual_quiet_mode", value).apply()

    var autoLockMinutes: Int
        get() = prefs.getInt("auto_lock_minutes", 2).coerceIn(1, 30)
        set(value) = prefs.edit().putInt("auto_lock_minutes", value.coerceIn(1, 30)).apply()

    var biometricLockEnabled: Boolean
        get() = prefs.getBoolean("biometric_lock_enabled", true)
        set(value) = prefs.edit().putBoolean("biometric_lock_enabled", value).apply()

    var postureBaselineDistancePx: Float
        get() = prefs.getFloat("posture_baseline_dist", 110f)
        set(value) = prefs.edit().putFloat("posture_baseline_dist", value.coerceAtLeast(20f)).apply()

    var postureBaselineMidY: Float
        get() = prefs.getFloat("posture_baseline_mid_y", 0.42f)
        set(value) = prefs.edit().putFloat("posture_baseline_mid_y", value.coerceIn(0.1f, 0.9f)).apply()

    fun getPostureCalibration(): PostureEstimator.PostureCalibration =
        PostureEstimator.PostureCalibration(
            baselineEyeDistancePx = postureBaselineDistancePx,
            baselineMidYNormalized = postureBaselineMidY
        )

    fun savePostureCalibration(eyeDistPx: Float, midY: Float) {
        postureBaselineDistancePx = eyeDistPx
        postureBaselineMidY = midY
    }

    fun getSnoozeCount(templateId: String): Int =
        prefs.getInt("snooze_$templateId", 0)

    fun incrementSnoozeCount(templateId: String): Int {
        val next = getSnoozeCount(templateId) + 1
        prefs.edit().putInt("snooze_$templateId", next).apply()
        return next
    }

    fun resetSnoozeCount(templateId: String) {
        prefs.edit().remove("snooze_$templateId").apply()
    }

    fun clearAll() {
        prefs.edit().clear().apply()
    }
}
