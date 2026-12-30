package com.vitalguard.app.service

import android.Manifest
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.vitalguard.app.VitalGuardApp
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.WatchdogLogic
import com.vitalguard.app.notifications.VitalGuardNotifications
import com.vitalguard.app.receivers.ScreenUnlockReceiver
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Android 14/15 specialUse Foreground Service running all local-only VitalGuard watchdogs:
 *  - UsageStats foreground app polling every ~4s ONLY while PowerManager.isInteractive
 *  - Continuous screen 20-20-20 & 60m/120m sit timer
 *  - Ambient light dark-room detector (Sensor.TYPE_LIGHT, screen-on only)
 *  - Step counter (w/ accelerometer fallback) stillness detector
 *  - Wake/curfew screen unlock receiver
 *
 * Raw telemetry (app package names, lux values, unlock timestamps, accel samples) stays
 * strictly in RAM and is never persisted or uploaded.
 */
class WatchdogForegroundService : Service(), SensorEventListener {

    companion object {
        private const val POLL_INTERVAL_MS = 4_000L
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var pollJob: Job? = null

    private lateinit var app: VitalGuardApp
    private lateinit var powerManager: PowerManager
    private lateinit var usageStatsManager: UsageStatsManager
    private lateinit var sensorManager: SensorManager

    private val usageWatchdog = WatchdogLogic.UsageStatsWatchdog()
    private val screenTimer = WatchdogLogic.ScreenAndSitTimer()
    private val lightDetector = WatchdogLogic.AmbientLightDetector()
    private val stillnessDetector = WatchdogLogic.StillnessDetector()

    private var lightSensor: Sensor? = null
    private var stepSensor: Sensor? = null
    private var accelSensor: Sensor? = null
    private var screenReceiver: ScreenUnlockReceiver? = null
    private var sensorsRegistered = false
    private var lastEventQueryMs: Long = 0L
    private var startupFailed = false

    override fun onCreate() {
        super.onCreate()
        app = application as VitalGuardApp
        powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        usageStatsManager = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager

        lightSensor = sensorManager.getDefaultSensor(Sensor.TYPE_LIGHT)
        stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
        accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)

        val notif = VitalGuardNotifications.buildWatchdogForegroundNotification(this)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        try {
            ServiceCompat.startForeground(this, VitalGuardNotifications.WATCHDOG_NOTIFICATION_ID, notif, type)
        } catch (_: Exception) {
            // Android 14/15 can disallow specialUse FGS restarts from background OEM killers.
            startupFailed = true
            stopSelf()
            return
        }

        registerScreenReceiver()
        if (powerManager.isInteractive) {
            screenTimer.onScreenOn(System.currentTimeMillis())
            registerInteractiveSensors()
            startPollingLoop()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (startupFailed) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun registerScreenReceiver() {
        val receiver = ScreenUnlockReceiver { isOn ->
            val nowMs = System.currentTimeMillis()
            if (isOn) {
                screenTimer.onScreenOn(nowMs)
                registerInteractiveSensors()
                startPollingLoop()
            } else {
                screenTimer.onScreenOff(nowMs)
                lightDetector.reset()
                unregisterSensors()
                pollJob?.cancel()
                pollJob = null
            }
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(receiver, filter)
        }
        screenReceiver = receiver
    }

    private fun registerInteractiveSensors() {
        if (sensorsRegistered) return
        lightSensor?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
        val canReadSteps = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACTIVITY_RECOGNITION
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        if (canReadSteps && stepSensor != null) {
            sensorManager.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_NORMAL)
        } else {
            accelSensor?.let {
                sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
            }
        }
        sensorsRegistered = true
    }

    private fun unregisterSensors() {
        if (!sensorsRegistered) return
        sensorManager.unregisterListener(this)
        sensorsRegistered = false
    }

    private fun startPollingLoop() {
        if (pollJob?.isActive == true) return
        lastEventQueryMs = System.currentTimeMillis() - POLL_INTERVAL_MS
        pollJob = serviceScope.launch {
            while (isActive && powerManager.isInteractive) {
                val nowMs = System.currentTimeMillis()
                val rules = app.vault.rules.value
                val inQuiet = app.prefs.manualQuietMode || HabitEngine.isInQuietHours(rules, nowMs)

                // 1. Poll foreground package strictly while screen is on.
                val fgPkg = queryLatestForegroundPackage(nowMs)
                if (fgPkg != null) {
                    val decision = usageWatchdog.onForegroundApp(fgPkg, nowMs, rules, inQuiet)
                    if (decision != null) {
                        dispatchDecision(decision, nowMs)
                    }
                }

                // 2. Continuous screen 20-20-20 & 60m/120m sit break timers.
                val timerAlerts = screenTimer.onInteractiveTick(nowMs, inQuiet)
                for (alert in timerAlerts) {
                    dispatchDecision(alert, nowMs)
                }

                // 3. Step/accel stillness tick (TYPE_STEP_COUNTER stops emitting when user sits still).
                val stillAlert = stillnessDetector.evaluateStillnessTick(nowMs, rules, inQuiet)
                if (stillAlert != null) {
                    dispatchDecision(stillAlert, nowMs)
                }

                delay(POLL_INTERVAL_MS)
            }
        }
    }

    private fun queryLatestForegroundPackage(nowMs: Long): String? {
        return try {
            val begin = lastEventQueryMs.coerceAtLeast(nowMs - 15_000L)
            val events = usageStatsManager.queryEvents(begin, nowMs)
            lastEventQueryMs = nowMs
            val event = UsageEvents.Event()
            var latestPkg: String? = null
            var latestTs = 0L
            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val isForeground = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    event.eventType == UsageEvents.Event.ACTIVITY_RESUMED
                } else {
                    @Suppress("DEPRECATION")
                    event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
                }
                if (isForeground && event.timeStamp >= latestTs) {
                    latestTs = event.timeStamp
                    latestPkg = event.packageName
                }
            }
            latestPkg
        } catch (_: SecurityException) {
            null
        } catch (_: Exception) {
            null
        }
    }

    override fun onSensorChanged(event: SensorEvent) {
        val nowMs = System.currentTimeMillis()
        val rules = app.vault.rules.value
        val inQuiet = app.prefs.manualQuietMode || HabitEngine.isInQuietHours(rules, nowMs)

        when (event.sensor.type) {
            Sensor.TYPE_LIGHT -> {
                val lux = event.values.firstOrNull() ?: return
                val decision = lightDetector.onLuxSample(lux, nowMs, powerManager.isInteractive, rules)
                if (decision != null) {
                    if (app.vault.isUnlocked.value) {
                        app.vault.mutateState { HabitEngine.recordDarkRoomWarning(it, nowMs) }
                    }
                    dispatchDecision(decision, nowMs)
                }
            }
            Sensor.TYPE_STEP_COUNTER -> {
                val steps = event.values.firstOrNull()?.toLong() ?: return
                val decision = stillnessDetector.onStepCounter(steps, nowMs, rules, inQuiet)
                if (decision != null) dispatchDecision(decision, nowMs)
            }
            Sensor.TYPE_ACCELEROMETER -> {
                if (event.values.size >= 3) {
                    val decision = stillnessDetector.onAccelerometer(
                        event.values[0], event.values[1], event.values[2], nowMs, rules, inQuiet
                    )
                    if (decision != null) dispatchDecision(decision, nowMs)
                }
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // Not required
    }

    private fun dispatchDecision(decision: WatchdogLogic.WatchdogDecision, nowMs: Long) {
        val ctxMap = if (decision.appLabel != null) mapOf("app" to decision.appLabel) else emptyMap()
        val rendered = CoachTemplates.render(app.vault.catalog, decision.templateId, ctxMap, nowMs)
        VitalGuardNotifications.postCoachNudge(
            context = this,
            nudge = rendered,
            appLabel = decision.appLabel,
            privateLockScreen = app.prefs.privateLockScreenNotifications,
            snoozeCount = app.prefs.getSnoozeCount(decision.templateId)
        )
        if (app.vault.isUnlocked.value) {
            app.vault.appendEvent(
                pillar = decision.pillar,
                type = "nudge_shown",
                trigger = decision.templateId,
                severity = decision.severity,
                note = decision.reason,
                recoveryFixId = rendered.recoveryFixId
            )
        }
    }

    override fun onDestroy() {
        pollJob?.cancel()
        pollJob = null
        unregisterSensors()
        screenReceiver?.let {
            runCatching { unregisterReceiver(it) }
        }
        screenReceiver = null
        serviceScope.cancel()
        super.onDestroy()
    }
}
