package com.vitalguard.app.core

import kotlin.math.sqrt

/**
 * Pure-Kotlin state machines for all on-device Android watchdogs.
 * Raw telemetry (package names, lux samples, unlock timestamps, accel magnitudes)
 * stays strictly in RAM and is never serialized to cloud sync payloads.
 */
object WatchdogLogic {

    data class WatchdogDecision(
        val templateId: String,
        val pillar: String,
        val appPackage: String? = null,
        val appLabel: String? = null,
        val pauseSeconds: Int = 0,
        val severity: String = "firm",
        val reason: String
    )

    // ------------------------------------------------------------------
    // 1. UsageStats Foreground App Debouncer
    // ------------------------------------------------------------------

    class UsageStatsWatchdog(
        private val cooldownMs: Long = 5 * 60_000L
    ) {
        private val lastAlertByPkg = HashMap<String, Long>()
        private var lastForegroundPkg: String? = null

        fun onForegroundApp(
            packageName: String,
            nowMs: Long,
            rules: VaultSchemas.RulesPayload,
            inQuietHours: Boolean = false
        ): WatchdogDecision? {
            if (packageName.isBlank() || packageName == "com.vitalguard.app" || packageName == "com.vitalguard.app.debug") {
                return null
            }
            val monitored = rules.monitoredApps.toMutableSet()
            if (rules.enableQuickCommerce) {
                monitored.add("com.grofers.customerapp")
                monitored.add("com.zeptoconsumerapp")
            }
            if (packageName !in monitored) {
                lastForegroundPkg = packageName
                return null
            }

            val lastAlert = lastAlertByPkg[packageName] ?: 0L
            // Debounce repeated polls while staying on the same app or inside cooldown window.
            if (packageName == lastForegroundPkg && (nowMs - lastAlert) < cooldownMs) {
                return null
            }
            if (lastAlert > 0L && (nowMs - lastAlert) < cooldownMs) {
                return null
            }

            val nowMin = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
            val phase = IstTime.getAnchorPhase(
                nowMin = nowMin,
                wake = rules.anchors.wake,
                eatStart = rules.anchors.eatStart,
                eatEnd = rules.anchors.eatEnd,
                windDown = rules.anchors.windDown,
                sleep = rules.anchors.sleep
            )

            val isFoodApp = packageName in setOf(
                "in.swiggy.android", "com.application.zomato",
                "com.grofers.customerapp", "com.zeptoconsumerapp"
            )
            val isScrollApp = packageName in setOf(
                "com.instagram.android", "com.google.android.youtube"
            )

            // Quiet hours suppress gentle daytime nudges, NOT strict eating-window or sleep curfews.
            if (inQuietHours && !phase.isCurfew && !(isFoodApp && phase.isLateNightEatingLock)) {
                return null
            }

            val appLabel = CoachTemplates.friendlyAppLabel(packageName)
            val decision = when {
                isFoodApp && phase.isLateNightEatingLock -> WatchdogDecision(
                    templateId = "eat_late_night_lock",
                    pillar = "eating_snacking",
                    appPackage = packageName,
                    appLabel = appLabel,
                    pauseSeconds = 60,
                    severity = "strict",
                    reason = "$appLabel opened after eating window lock (${rules.anchors.eatEnd} IST)."
                )
                isFoodApp -> WatchdogDecision(
                    templateId = "eat_delivery_intercept",
                    pillar = "eating_snacking",
                    appPackage = packageName,
                    appLabel = appLabel,
                    pauseSeconds = 60,
                    severity = "firm",
                    reason = "$appLabel delivery impulse detected."
                )
                isScrollApp && phase.isCurfew -> WatchdogDecision(
                    templateId = "sleep_doomscroll_lock",
                    pillar = "sleep_phone",
                    appPackage = packageName,
                    appLabel = appLabel,
                    pauseSeconds = 60,
                    severity = "strict",
                    reason = "$appLabel opened during sleep curfew (${rules.anchors.windDown}–07:30 IST)."
                )
                isScrollApp && phase.isFirstPickupGuard -> WatchdogDecision(
                    templateId = "sleep_first_pickup_guard",
                    pillar = "sleep_phone",
                    appPackage = packageName,
                    appLabel = appLabel,
                    pauseSeconds = 60,
                    severity = "firm",
                    reason = "$appLabel opened during morning first-pickup window."
                )
                else -> null
            }

            if (decision != null) {
                lastAlertByPkg[packageName] = nowMs
                lastForegroundPkg = packageName
            }
            return decision
        }

        fun resetCooldown(packageName: String? = null) {
            if (packageName == null) {
                lastAlertByPkg.clear()
                lastForegroundPkg = null
            } else {
                lastAlertByPkg.remove(packageName)
            }
        }
    }

    // ------------------------------------------------------------------
    // 2. Continuous Screen 20-20-20 & 60m/120m Sit Timer
    // ------------------------------------------------------------------

    class ScreenAndSitTimer(
        private val eyeBreakIntervalMs: Long = 20 * 60_000L,
        private val postureSoftMs: Long = 60 * 60_000L,
        private val postureStrictMs: Long = 120 * 60_000L,
        private val screenOffResetMs: Long = 2 * 60_000L
    ) {
        private var continuousScreenMs: Long = 0L
        private var screenOffSinceMs: Long? = null
        private var lastEyeAlertAtMs: Long = 0L
        private var posture60Fired: Boolean = false
        private var posture120Fired: Boolean = false
        private var lastTickMs: Long? = null

        fun onScreenOff(nowMs: Long) {
            if (screenOffSinceMs == null) {
                screenOffSinceMs = nowMs
            }
            lastTickMs = nowMs
        }

        fun onScreenOn(nowMs: Long) {
            val offSince = screenOffSinceMs
            if (offSince != null && (nowMs - offSince) >= screenOffResetMs) {
                resetEyeTimer()
                if ((nowMs - offSince) >= 5 * 60_000L) {
                    resetSitTimer()
                }
            }
            screenOffSinceMs = null
            lastTickMs = nowMs
        }

        fun onInteractiveTick(nowMs: Long, inQuietHours: Boolean = false): List<WatchdogDecision> {
            val prev = lastTickMs
            lastTickMs = nowMs
            if (prev == null || nowMs <= prev) return emptyList()

            val delta = (nowMs - prev).coerceAtMost(5 * 60_000L)
            continuousScreenMs += delta

            val alerts = ArrayList<WatchdogDecision>()
            if (continuousScreenMs - lastEyeAlertAtMs >= eyeBreakIntervalMs) {
                lastEyeAlertAtMs = continuousScreenMs
                if (!inQuietHours) {
                    alerts.add(
                        WatchdogDecision(
                            templateId = "eye_20_20_20",
                            pillar = "eye_care_screen",
                            pauseSeconds = 20,
                            severity = "gentle",
                            reason = "20 continuous minutes on screen."
                        )
                    )
                }
            }

            if (continuousScreenMs >= postureStrictMs && !posture120Fired) {
                posture120Fired = true
                posture60Fired = true
                alerts.add(
                    WatchdogDecision(
                        templateId = "posture_sit_120m_strict",
                        pillar = "posture_breaks",
                        pauseSeconds = 20,
                        severity = "strict",
                        reason = "2+ hours continuous screen/sitting block."
                    )
                )
            } else if (continuousScreenMs >= postureSoftMs && !posture60Fired) {
                posture60Fired = true
                if (!inQuietHours) {
                    alerts.add(
                        WatchdogDecision(
                            templateId = "posture_sit_60m",
                            pillar = "posture_breaks",
                            pauseSeconds = 0,
                            severity = "gentle",
                            reason = "60 continuous minutes seated/on screen."
                        )
                    )
                }
            }
            return alerts
        }

        fun resetEyeTimer() {
            lastEyeAlertAtMs = continuousScreenMs
        }

        fun resetSitTimer() {
            continuousScreenMs = 0L
            lastEyeAlertAtMs = 0L
            posture60Fired = false
            posture120Fired = false
        }

        fun currentContinuousMinutes(): Int = (continuousScreenMs / 60_000L).toInt()
    }

    // ------------------------------------------------------------------
    // 3. Ambient Light Dark-Room Screen Detector (TYPE_LIGHT)
    // ------------------------------------------------------------------

    class AmbientLightDetector(
        private val lowLuxThreshold: Float = 15f,
        private val sustainMs: Long = 2 * 60_000L,
        private val lateNightSustainMs: Long = 45_000L,
        private val cooldownMs: Long = 15 * 60_000L
    ) {
        private var lowLuxSinceMs: Long? = null
        private var lastAlertMs: Long = 0L

        fun onLuxSample(
            lux: Float,
            nowMs: Long,
            isScreenInteractive: Boolean,
            rules: VaultSchemas.RulesPayload
        ): WatchdogDecision? {
            if (!isScreenInteractive || lux >= lowLuxThreshold) {
                lowLuxSinceMs = null
                return null
            }
            val start = lowLuxSinceMs ?: run {
                lowLuxSinceMs = nowMs
                return null
            }
            val nowMin = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
            val isLateNight = IstTime.isTimeInWindow(nowMin, "22:00", "07:00")
            val requiredMs = if (isLateNight) lateNightSustainMs else sustainMs
            if ((nowMs - start) >= requiredMs && (lastAlertMs == 0L || (nowMs - lastAlertMs) >= cooldownMs)) {
                lastAlertMs = nowMs
                return WatchdogDecision(
                    templateId = "eye_dark_room",
                    pillar = "eye_care_screen",
                    pauseSeconds = 0,
                    severity = if (isLateNight) "strict" else "firm",
                    reason = "Low ambient light detected while screen is on (< ${lowLuxThreshold.toInt()} lux)."
                )
            }
            return null
        }

        fun reset() {
            lowLuxSinceMs = null
        }
    }

    // ------------------------------------------------------------------
    // 4. Step / Accelerometer Stillness Detector
    // ------------------------------------------------------------------

    class StillnessDetector(
        private val stillnessThresholdMs: Long = 90 * 60_000L,
        private val accelMovementDelta: Float = 0.65f,
        private val cooldownMs: Long = 45 * 60_000L
    ) {
        private var lastStepCount: Long? = null
        private var lastMovementAtMs: Long? = null
        private var lastAlertMs: Long = 0L
        private var lastAccelMag: Float? = null

        fun onStepCounter(
            totalSteps: Long,
            nowMs: Long,
            rules: VaultSchemas.RulesPayload,
            inQuietHours: Boolean = false
        ): WatchdogDecision? {
            val prev = lastStepCount
            lastStepCount = totalSteps
            if (prev == null || totalSteps > prev) {
                lastMovementAtMs = nowMs
                return null
            }
            return evaluateStillness(nowMs, rules, inQuietHours)
        }

        fun onAccelerometer(
            ax: Float,
            ay: Float,
            az: Float,
            nowMs: Long,
            rules: VaultSchemas.RulesPayload,
            inQuietHours: Boolean = false
        ): WatchdogDecision? {
            val mag = sqrt((ax * ax + ay * ay + az * az).toDouble()).toFloat()
            val prev = lastAccelMag
            lastAccelMag = mag
            if (prev == null || kotlin.math.abs(mag - prev) >= accelMovementDelta) {
                lastMovementAtMs = nowMs
                return null
            }
            return evaluateStillness(nowMs, rules, inQuietHours)
        }

        fun evaluateStillnessTick(
            nowMs: Long,
            rules: VaultSchemas.RulesPayload,
            inQuietHours: Boolean = false
        ): WatchdogDecision? = evaluateStillness(nowMs, rules, inQuietHours)

        private fun evaluateStillness(
            nowMs: Long,
            rules: VaultSchemas.RulesPayload,
            inQuietHours: Boolean
        ): WatchdogDecision? {
            if (inQuietHours) return null
            val lastMove = lastMovementAtMs ?: run {
                lastMovementAtMs = nowMs
                return null
            }
            val nowMin = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
            // Only alert during waking daytime window 09:00–22:00 IST.
            if (!IstTime.isTimeInWindow(nowMin, "09:00", "22:00")) {
                return null
            }
            if ((nowMs - lastMove) >= stillnessThresholdMs &&
                (lastAlertMs == 0L || (nowMs - lastAlertMs) >= cooldownMs)
            ) {
                lastAlertMs = nowMs
                return WatchdogDecision(
                    templateId = "posture_sit_120m_strict",
                    pillar = "posture_breaks",
                    pauseSeconds = 20,
                    severity = "firm",
                    reason = "Minimal movement detected for 90+ minutes during waking hours."
                )
            }
            return null
        }

        fun markMoved(nowMs: Long) {
            lastMovementAtMs = nowMs
        }
    }

    // ------------------------------------------------------------------
    // 5. Wake / Sleep Phone Pickup Guard
    // ------------------------------------------------------------------

    class PickupGuard(
        private val cooldownMs: Long = 10 * 60_000L
    ) {
        private var lastMorningAlertMs: Long = 0L
        private var lastCurfewAlertMs: Long = 0L

        fun onUserUnlock(
            nowMs: Long,
            state: VaultSchemas.StatePayload,
            rules: VaultSchemas.RulesPayload
        ): WatchdogDecision? {
            val nowMin = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
            val wakeMin = IstTime.parseHHMM(rules.anchors.wake)
            val morningStart = IstTime.formatHHMM(wakeMin - 30) // default 07:30
            val morningEnd = IstTime.formatHHMM(wakeMin + 30)   // default 08:30

            if (IstTime.isTimeInWindow(nowMin, morningStart, morningEnd) &&
                state.sleep.wakeCompletedAtMs == null
            ) {
                if (lastMorningAlertMs == 0L || (nowMs - lastMorningAlertMs) >= cooldownMs) {
                    lastMorningAlertMs = nowMs
                    return WatchdogDecision(
                        templateId = "sleep_first_pickup_guard",
                        pillar = "sleep_phone",
                        pauseSeconds = 60,
                        severity = "firm",
                        reason = "Phone unlocked inside morning first-pickup window before wake mission."
                    )
                }
            }

            if (IstTime.isTimeInWindow(nowMin, rules.anchors.windDown, morningStart)) {
                if (lastCurfewAlertMs == 0L || (nowMs - lastCurfewAlertMs) >= cooldownMs) {
                    lastCurfewAlertMs = nowMs
                    return WatchdogDecision(
                        templateId = "sleep_doomscroll_lock",
                        pillar = "sleep_phone",
                        pauseSeconds = 60,
                        severity = "strict",
                        reason = "Phone unlocked during sleep curfew (${rules.anchors.windDown}–$morningStart IST)."
                    )
                }
            }
            return null
        }
    }
}
