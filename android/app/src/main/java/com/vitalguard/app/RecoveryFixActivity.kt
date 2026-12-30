package com.vitalguard.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.notifications.VitalGuardNotifications
import com.vitalguard.app.ui.theme.VitalGuardTheme

/**
 * Instant zero-guilt recovery fix checklist opened from notifications or PauseActivity.
 */
class RecoveryFixActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as VitalGuardApp
        val fixId = intent.getStringExtra(VitalGuardNotifications.EXTRA_RECOVERY_FIX_ID) ?: "fix_water_walk_protein"
        val pillarFallback = intent.getStringExtra(VitalGuardNotifications.EXTRA_PILLAR) ?: "eating_snacking"
        val notifId = intent.getIntExtra(VitalGuardNotifications.EXTRA_NOTIFICATION_ID, -1)
        val fix = CoachTemplates.resolveRecoveryFix(app.vault.catalog, fixId)
            ?: CoachTemplates.resolveRecoveryFix(app.vault.catalog, pillarFallback)

        setContent {
            VitalGuardTheme(themeMode = app.prefs.themeMode) {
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
                        Text("Zero-Guilt Recovery Fix", style = MaterialTheme.typography.headlineLarge)
                        Text(
                            "One slip never erases your 90-day glow-up. Complete this reset immediately to bounce back clean.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )

                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text(fix?.title ?: "Reset & Move Forward", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                                (fix?.steps ?: listOf("Drink 500 ml water right now.", "Walk 10 minutes.")).forEachIndexed { idx, step ->
                                    Text("${idx + 1}. $step", style = MaterialTheme.typography.bodyMedium)
                                }
                            }
                        }

                        Button(
                            onClick = {
                                if (notifId > 0) NotificationManagerCompat.from(this@RecoveryFixActivity).cancel(notifId)
                                if (app.vault.isUnlocked.value) {
                                    app.vault.mutateState { HabitEngine.logWater(it, 500) }
                                    app.vault.appendEvent(
                                        pillar = fix?.pillar ?: pillarFallback,
                                        type = "recovery_done",
                                        trigger = fix?.id ?: fixId,
                                        note = "Completed recovery fix + 500 ml water",
                                        recoveryFixId = fix?.id
                                    )
                                }
                                finish()
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
                        ) {
                            Text("Mark Recovery Done (+500 ml Water)")
                        }
                        OutlinedButton(
                            onClick = {
                                if (notifId > 0) NotificationManagerCompat.from(this@RecoveryFixActivity).cancel(notifId)
                                if (app.vault.isUnlocked.value) {
                                    app.vault.appendEvent(
                                        pillar = fix?.pillar ?: pillarFallback,
                                        type = "recovery_done",
                                        trigger = fix?.id ?: fixId,
                                        note = "Completed recovery fix",
                                        recoveryFixId = fix?.id
                                    )
                                }
                                finish()
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        ) {
                            Text("Done (No Extra Water Needed)")
                        }
                    }
                }
            }
        }
    }
}
