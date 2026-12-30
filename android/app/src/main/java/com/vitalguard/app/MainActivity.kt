package com.vitalguard.app

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccessibilityNew
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.FitnessCenter
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Spa
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.vitalguard.app.core.FirestoreRestClient
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.IstTime
import com.vitalguard.app.data.LocalVaultRepository
import com.vitalguard.app.notifications.VitalGuardNotifications
import com.vitalguard.app.service.WatchdogForegroundService
import com.vitalguard.app.ui.screens.LockScreen
import com.vitalguard.app.ui.screens.PillarsScreen
import com.vitalguard.app.ui.screens.PostureCheckScreen
import com.vitalguard.app.ui.screens.RoutinesScreen
import com.vitalguard.app.ui.screens.RulesScreen
import com.vitalguard.app.ui.screens.SettingsScreen
import com.vitalguard.app.ui.screens.TodayScreen
import com.vitalguard.app.ui.screens.WorkoutScreen
import com.vitalguard.app.ui.theme.VitalGuardTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.nio.charset.StandardCharsets

/**
 * Main VitalGuard Compose Activity (FragmentActivity for BiometricPrompt support).
 * Enforces auto-lock key zeroing on background timeout and supports 100% offline-first usage.
 */
class MainActivity : FragmentActivity() {

    private val app: VitalGuardApp get() = application as VitalGuardApp
    private var privacyCurtainState = mutableStateOf(false)
    private var watchdogActiveState = mutableStateOf(false)

    private val runtimePermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* Permissions are optional; watchdog degrades gracefully */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        watchdogActiveState.value = app.prefs.watchdogEnabled
        requestOptionalWatchdogPermissions()

        setContent {
            var themeMode by remember { mutableStateOf(app.prefs.themeMode) }
            val isUnlocked by app.vault.isUnlocked.collectAsState()
            val state by app.vault.state.collectAsState()
            val rules by app.vault.rules.collectAsState()
            val syncStatus by app.vault.syncStatus.collectAsState()
            val dirtyCount by app.vault.dirtyCount.collectAsState()
            val scope = rememberCoroutineScope()

            var selectedTab by remember { mutableStateOf("today") }
            val watchdogActive by watchdogActiveState
            var manualQuiet by remember { mutableStateOf(app.prefs.manualQuietMode) }
            var lockBusy by remember { mutableStateOf(false) }
            var lockError by remember { mutableStateOf<String?>(null) }
            val showCurtain by privacyCurtainState

            VitalGuardTheme(themeMode = themeMode) {
                if (!isUnlocked || showCurtain) {
                    LockScreen(
                        hasVault = app.vault.hasVault(),
                        hasPin = app.lockManager.hasPinConfigured(),
                        canUseBiometric = app.lockManager.canUseBiometricOrDeviceCredential(),
                        privacyCurtainActive = isUnlocked && showCurtain,
                        busy = lockBusy,
                        externalError = lockError,
                        onCreateVault = { pass, pin ->
                            lockBusy = true
                            lockError = null
                            scope.launch {
                                val ok = withContext(Dispatchers.Default) {
                                    if (pin.isNotEmpty()) app.lockManager.setPin(pin)
                                    app.vault.createVault(pass)
                                }
                                lockBusy = false
                                if (ok) {
                                    privacyCurtainState.value = false
                                } else {
                                    lockError = "Failed to initialize encrypted vault."
                                }
                            }
                        },
                        onUnlockPassphrase = { pass ->
                            lockBusy = true
                            lockError = null
                            scope.launch {
                                val ok = withContext(Dispatchers.Default) {
                                    app.vault.unlock(pass)
                                }
                                lockBusy = false
                                if (ok) {
                                    privacyCurtainState.value = false
                                } else {
                                    lockError = "Wrong passphrase."
                                }
                            }
                        },
                        onUnlockPin = { pin ->
                            lockBusy = true
                            lockError = null
                            scope.launch {
                                val ok = withContext(Dispatchers.Default) {
                                    app.lockManager.verifyPin(pin)
                                }
                                lockBusy = false
                                if (ok) {
                                    privacyCurtainState.value = false
                                } else {
                                    lockError = "Incorrect PIN."
                                }
                            }
                        },
                        onRequestBiometric = {
                            app.lockManager.promptBiometric(
                                activity = this@MainActivity,
                                onSuccess = {
                                    if (isUnlocked) privacyCurtainState.value = false
                                },
                                onError = { /* Stay on lock screen cleanly */ }
                            )
                        }
                    )
                } else {
                    val primaryTabs = listOf(
                        Triple("today", "Today", Icons.Outlined.Home),
                        Triple("pillars", "Pillars", Icons.Outlined.CheckCircle),
                        Triple("routines", "Care", Icons.Outlined.Spa),
                        Triple("workout", "Move", Icons.Outlined.FitnessCenter),
                        Triple("more", "More", Icons.Outlined.Settings)
                    )
                    val isMoreSection = selectedTab in setOf("more", "posture", "rules", "settings")
                    Scaffold(
                        bottomBar = {
                            NavigationBar {
                                primaryTabs.forEach { (id, label, icon) ->
                                    NavigationBarItem(
                                        selected = if (id == "more") isMoreSection else selectedTab == id,
                                        onClick = {
                                            selectedTab = if (id == "more" && !isMoreSection) "settings" else id
                                        },
                                        icon = { Icon(icon, contentDescription = label) },
                                        label = { Text(label) }
                                    )
                                }
                            }
                        }
                    ) { innerPadding ->
                        Column(modifier = Modifier.padding(innerPadding)) {
                            if (isMoreSection) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp, vertical = 8.dp),
                                    horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)
                                ) {
                                    FilterChip(
                                        selected = selectedTab == "settings" || selectedTab == "more",
                                        onClick = { selectedTab = "settings" },
                                        label = { Text("Settings") }
                                    )
                                    FilterChip(
                                        selected = selectedTab == "rules",
                                        onClick = { selectedTab = "rules" },
                                        label = { Text("Rules") }
                                    )
                                    FilterChip(
                                        selected = selectedTab == "posture",
                                        onClick = { selectedTab = "posture" },
                                        label = { Text("Posture Cam") }
                                    )
                                }
                            }
                            Box(modifier = Modifier.weight(1f)) {
                            when (selectedTab) {
                                "today" -> TodayScreen(
                                    state = state,
                                    rules = rules,
                                    catalog = app.vault.catalog,
                                    watchdogActive = watchdogActive,
                                    onAddWater = { ml ->
                                        app.vault.mutateState { HabitEngine.logWater(it, ml) }
                                        app.vault.appendEvent("hydration", "habit_done", "manual", note = "Logged +$ml ml water")
                                    },
                                    onToggleMeal = { meal ->
                                        app.vault.mutateState { st ->
                                            val cur = when (meal) {
                                                "breakfast" -> st.meals.breakfast
                                                "lunch" -> st.meals.lunch
                                                else -> st.meals.dinner
                                            }
                                            HabitEngine.markMeal(st, meal, !cur)
                                        }
                                    },
                                    onCompleteWakeMission = {
                                        app.vault.mutateState { HabitEngine.completeWakeMission(it) }
                                        app.vault.appendEvent("sleep_phone", "habit_done", "wake_mission", note = "Wake mission done")
                                    },
                                    onStartPauseOverlay = { tplId, tags ->
                                        startActivity(
                                            Intent(this@MainActivity, PauseActivity::class.java).apply {
                                                putExtra(VitalGuardNotifications.EXTRA_TEMPLATE_ID, tplId)
                                                putExtra(VitalGuardNotifications.EXTRA_PAUSE_SECONDS, 60)
                                                putStringArrayListExtra(VitalGuardNotifications.EXTRA_SWAP_TAGS, ArrayList(tags))
                                            }
                                        )
                                    },
                                    onOpenRecoveryFix = { fixId ->
                                        startActivity(
                                            Intent(this@MainActivity, RecoveryFixActivity::class.java).apply {
                                                putExtra(VitalGuardNotifications.EXTRA_RECOVERY_FIX_ID, fixId)
                                            }
                                        )
                                    },
                                    onLogEyeBreak = {
                                        app.vault.mutateState { HabitEngine.recordEyeBreak(it) }
                                        app.vault.appendEvent("eye_care_screen", "habit_done", "screen_20m", note = "20-20-20 eye break")
                                    },
                                    onLogStandBreak = {
                                        app.vault.mutateState { HabitEngine.recordStandBreak(it) }
                                        app.vault.appendEvent("posture_breaks", "habit_done", "idle_2h", note = "Stand & stretch break")
                                    },
                                    onToggleWatchdog = {
                                        val next = !watchdogActive
                                        val svc = Intent(this@MainActivity, WatchdogForegroundService::class.java)
                                        if (next) {
                                            try {
                                                ContextCompat.startForegroundService(this@MainActivity, svc)
                                                watchdogActiveState.value = true
                                                app.prefs.watchdogEnabled = true
                                            } catch (_: Exception) {
                                                watchdogActiveState.value = false
                                                app.prefs.watchdogEnabled = false
                                            }
                                        } else {
                                            stopService(svc)
                                            watchdogActiveState.value = false
                                            app.prefs.watchdogEnabled = false
                                        }
                                    },
                                    onOpenWorkout = { selectedTab = "workout" }
                                )
                                "pillars" -> PillarsScreen(
                                    catalog = app.vault.catalog,
                                    onStartPause = { pillarId, sec ->
                                        startActivity(
                                            Intent(this@MainActivity, PauseActivity::class.java).apply {
                                                putExtra(VitalGuardNotifications.EXTRA_PILLAR, pillarId)
                                                putExtra(VitalGuardNotifications.EXTRA_PAUSE_SECONDS, sec)
                                            }
                                        )
                                    },
                                    onOpenFix = { fixId ->
                                        startActivity(
                                            Intent(this@MainActivity, RecoveryFixActivity::class.java).apply {
                                                putExtra(VitalGuardNotifications.EXTRA_RECOVERY_FIX_ID, fixId)
                                            }
                                        )
                                    }
                                )
                                "routines" -> RoutinesScreen(
                                    state = state,
                                    rules = rules,
                                    catalog = app.vault.catalog,
                                    onToggleSkin = { key -> app.vault.mutateState { HabitEngine.updateSkincare(it, key) } },
                                    onMarkHairWash = { app.vault.mutateState { HabitEngine.markHairWash(it, IstTime.getIstIsoDate()) } },
                                    onMarkPillowcase = { app.vault.mutateState { HabitEngine.markPillowcaseChanged(it, IstTime.getIstIsoDate()) } },
                                    onToggleOral = { key -> app.vault.mutateState { HabitEngine.toggleOral(it, key) } },
                                    onStartWindDown = { app.vault.mutateState { HabitEngine.startWindDown(it) } }
                                )
                                "workout" -> WorkoutScreen(
                                    state = state,
                                    catalog = app.vault.catalog,
                                    onCompleteWorkout = { wId ->
                                        app.vault.mutateState { HabitEngine.completeWorkout(it, wId) }
                                        app.vault.appendEvent("fitness_mobility", "habit_done", wId, note = "Completed bodyweight workout")
                                    }
                                )
                                "posture" -> PostureCheckScreen(
                                    prefs = app.prefs,
                                    lastResultSummary = state.posture.lastCheckResult,
                                    onSaveCheckResult = { summary ->
                                        app.vault.mutateState { HabitEngine.recordPostureResult(it, summary) }
                                    },
                                    onLogDeskMobility = {
                                        app.vault.mutateState { HabitEngine.recordStandBreak(it) }
                                        app.vault.appendEvent("posture_breaks", "recovery_done", "desk_mobility", note = "Desk mobility unwind")
                                    }
                                )
                                "rules" -> RulesScreen(
                                    rules = rules,
                                    manualQuietMode = manualQuiet,
                                    onToggleManualQuietMode = { enabled ->
                                        manualQuiet = enabled
                                        app.prefs.manualQuietMode = enabled
                                    },
                                    onSaveRules = { transform -> app.vault.mutateRules(transform) }
                                )
                                "settings", "more" -> SettingsScreen(
                                    rules = rules,
                                    prefs = app.prefs,
                                    syncStatus = syncStatus,
                                    dirtyCount = dirtyCount,
                                    onUpdateRules = { transform -> app.vault.mutateRules(transform) },
                                    onThemeChanged = { mode ->
                                        themeMode = mode
                                        app.prefs.themeMode = mode
                                    },
                                    onSparkConnect = { json, email, password, vaultPass, isSignUp ->
                                        scope.launch(Dispatchers.IO) {
                                            val cfg = FirestoreRestClient.parseSparkConfigJson(json) ?: return@launch
                                            val res = if (isSignUp) {
                                                FirestoreRestClient.signUp(cfg.apiKey, email, password)
                                            } else {
                                                FirestoreRestClient.signInWithPassword(cfg.apiKey, email, password)
                                            }
                                            if (res is FirestoreRestClient.RestResult.Ok) {
                                                app.vault.rebindToCloudUid(res.value.uid, vaultPass)
                                                app.vault.saveSparkSession(
                                                    LocalVaultRepository.StoredSparkSession(
                                                        apiKey = cfg.apiKey,
                                                        projectId = cfg.projectId,
                                                        uid = res.value.uid,
                                                        email = res.value.email,
                                                        refreshToken = res.value.refreshToken
                                                    )
                                                )
                                                app.vault.syncNow()
                                            }
                                        }
                                    },
                                    onSyncNow = {
                                        scope.launch(Dispatchers.IO) { app.vault.syncNow() }
                                    },
                                    onExportBackup = {
                                        val pair = app.vault.exportEncryptedBackup()
                                            ?: return@SettingsScreen "No vault to export."
                                        val target = File(getExternalFilesDir(null) ?: filesDir, pair.first)
                                        target.writeText(pair.second, StandardCharsets.UTF_8)
                                        "Exported encrypted backup: ${target.name}"
                                    },
                                    onRotatePassphrase = { oldP, newP ->
                                        if (app.vault.rotatePassphrase(oldP, newP)) "Passphrase rotated & docs re-encrypted."
                                        else "Rotation failed (check current passphrase & min 8 chars)."
                                    },
                                    onLockNow = {
                                        app.vault.lock()
                                        privacyCurtainState.value = false
                                    },
                                    onWipeAll = {
                                        stopService(Intent(this@MainActivity, WatchdogForegroundService::class.java))
                                        watchdogActiveState.value = false
                                        app.vault.wipeAllLocalData()
                                    }
                                )
                            }
                            }
                        }
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        watchdogActiveState.value = app.prefs.watchdogEnabled
        if (app.vault.isUnlocked.value &&
            app.lockManager.shouldAutoLockOnForeground(app.prefs.autoLockMinutes)
        ) {
            app.vault.lock()
            privacyCurtainState.value = false
        }
        app.lockManager.clearBackgroundMarker()
    }

    override fun onStop() {
        super.onStop()
        if (app.vault.isUnlocked.value) {
            app.lockManager.onAppBackgrounded()
            if (app.prefs.biometricLockEnabled) {
                privacyCurtainState.value = true
            }
        }
    }

    private fun requestOptionalWatchdogPermissions() {
        val perms = ArrayList<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            perms.add(Manifest.permission.ACTIVITY_RECOGNITION)
        }
        if (perms.isNotEmpty()) {
            runtimePermLauncher.launch(perms.toTypedArray())
        }
    }
}
