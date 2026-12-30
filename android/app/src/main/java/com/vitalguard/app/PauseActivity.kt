package com.vitalguard.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.IstTime
import com.vitalguard.app.notifications.VitalGuardNotifications
import com.vitalguard.app.ui.theme.VitalGuardTheme
import kotlinx.coroutines.delay

/**
 * 60-second lifecycle/visibility-aware friction pause overlay with ₹0 Swiggy/Zomato swaps.
 * Countdown pauses automatically if the user leaves the screen (prevents bypassing the pause).
 */
class PauseActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as VitalGuardApp
        val templateId = intent.getStringExtra(VitalGuardNotifications.EXTRA_TEMPLATE_ID) ?: "eat_delivery_intercept"
        val appLabel = intent.getStringExtra(VitalGuardNotifications.EXTRA_APP_LABEL).orEmpty()
        val swapTags = intent.getStringArrayListExtra(VitalGuardNotifications.EXTRA_SWAP_TAGS) ?: arrayListOf("swiggy", "zomato")
        val initialSeconds = intent.getIntExtra(VitalGuardNotifications.EXTRA_PAUSE_SECONDS, 60).coerceIn(15, 120)
        val recoveryFixId = intent.getStringExtra(VitalGuardNotifications.EXTRA_RECOVERY_FIX_ID) ?: "fix_water_walk_protein"
        val notifId = intent.getIntExtra(VitalGuardNotifications.EXTRA_NOTIFICATION_ID, -1)

        val nudge = CoachTemplates.render(
            app.vault.catalog,
            templateId,
            if (appLabel.isNotBlank()) mapOf("app" to appLabel) else emptyMap()
        )
        val isLateNight = IstTime.getAnchorPhase(IstTime.getIstMinutesOfDay()).isLateNightEatingLock
        val swaps = CoachTemplates.swapsForTags(
            app.vault.catalog,
            swapTags,
            lateNightSafeOnly = isLateNight,
            limit = 3
        )

        setContent {
            VitalGuardTheme(themeMode = app.prefs.themeMode) {
                val lifecycleOwner = LocalLifecycleOwner.current
                var isVisible by remember { mutableStateOf(true) }
                var secondsLeft by rememberSaveable { mutableIntStateOf(initialSeconds) }

                DisposableEffect(lifecycleOwner) {
                    val observer = LifecycleEventObserver { _, event ->
                        isVisible = when (event) {
                            Lifecycle.Event.ON_RESUME -> true
                            Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> false
                            else -> isVisible
                        }
                    }
                    lifecycleOwner.lifecycle.addObserver(observer)
                    onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
                }

                LaunchedEffect(isVisible) {
                    while (isVisible && secondsLeft > 0) {
                        delay(1_000L)
                        if (isVisible) secondsLeft--
                    }
                }

                val progress = ((initialSeconds - secondsLeft).toFloat() / initialSeconds.toFloat()).coerceIn(0f, 1f)
                val breathStep = when ((initialSeconds - secondsLeft) % 16) {
                    in 0..3 -> "Inhale slowly (4s)"
                    in 4..7 -> "Hold softly (4s)"
                    in 8..11 -> "Exhale fully (4s)"
                    else -> "Hold empty (4s)"
                }

                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .safeDrawingPadding()
                            .verticalScroll(rememberScrollState())
                            .padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        Text(nudge.title, style = MaterialTheme.typography.headlineLarge)
                        Text(nudge.body, style = MaterialTheme.typography.bodyMedium)

                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    text = if (secondsLeft > 0) "${secondsLeft}s remaining" else "Pause complete — choose intentionally",
                                    style = MaterialTheme.typography.headlineSmall,
                                    fontWeight = FontWeight.SemiBold
                                )
                                LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                                Text("Box Breath: $breathStep", style = MaterialTheme.typography.bodyMedium)
                            }
                        }

                        Text("₹0 Smarter Swaps", style = MaterialTheme.typography.titleMedium)
                        swaps.forEach { swap ->
                            Card(modifier = Modifier.fillMaxWidth()) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("${swap.title} (~₹${swap.estimatedHomeCostInr} home)", fontWeight = FontWeight.SemiBold)
                                    Text("Home: ${swap.quickHomeSwap}", style = MaterialTheme.typography.bodyMedium)
                                    Text("Order better: ${swap.orderBetterSwap}", style = MaterialTheme.typography.labelMedium)
                                }
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Button(
                                onClick = {
                                    if (notifId > 0) NotificationManagerCompat.from(this@PauseActivity).cancel(notifId)
                                    if (app.vault.isUnlocked.value) {
                                        app.vault.mutateState { HabitEngine.logWater(it, 250) }
                                        app.vault.appendEvent(nudge.pillar, "pause_resisted", templateId, note = "Drank water & resisted urge")
                                    }
                                    finish()
                                },
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            ) {
                                Text("Water & Skip")
                            }
                            OutlinedButton(
                                onClick = {
                                    if (notifId > 0) NotificationManagerCompat.from(this@PauseActivity).cancel(notifId)
                                    if (app.vault.isUnlocked.value) {
                                        app.vault.appendEvent(nudge.pillar, "slip_logged", templateId, note = "Opened recovery fix after pause", recoveryFixId = recoveryFixId)
                                    }
                                    startActivity(
                                        Intent(this@PauseActivity, RecoveryFixActivity::class.java).apply {
                                            putExtra(VitalGuardNotifications.EXTRA_RECOVERY_FIX_ID, recoveryFixId)
                                            putExtra(VitalGuardNotifications.EXTRA_PILLAR, nudge.pillar)
                                        }
                                    )
                                    finish()
                                },
                                enabled = secondsLeft == 0,
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            ) {
                                Text(if (secondsLeft > 0) "Wait ${secondsLeft}s" else "Log Slip -> Fix")
                            }
                        }
                    }
                }
            }
        }
    }
}
