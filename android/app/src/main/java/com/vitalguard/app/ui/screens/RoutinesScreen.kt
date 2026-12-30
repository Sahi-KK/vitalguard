package com.vitalguard.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vitalguard.app.core.CatalogModels
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.IstTime
import com.vitalguard.app.core.VaultSchemas
import kotlinx.coroutines.delay

@Composable
fun RoutinesScreen(
    state: VaultSchemas.StatePayload,
    rules: VaultSchemas.RulesPayload,
    catalog: CatalogModels.VitalGuardCatalog,
    onToggleSkin: (String) -> Unit,
    onMarkHairWash: () -> Unit,
    onMarkPillowcase: () -> Unit,
    onToggleOral: (String) -> Unit,
    onStartWindDown: () -> Unit
) {
    val todayIso = IstTime.getIstIsoDate(timezone = rules.anchors.timezone)
    val skinProfile = catalog.skincareProfiles[rules.skinType] ?: catalog.skincareProfiles["oily_acne_prone"]

    var brushRunning by remember { mutableStateOf(false) }
    var brushSecondsLeft by remember { mutableIntStateOf(120) }
    var activeBreathId by remember { mutableStateOf<String?>(null) }
    var breathSecondsLeft by remember { mutableIntStateOf(0) }

    LaunchedEffect(brushRunning) {
        if (brushRunning) {
            while (brushSecondsLeft > 0 && brushRunning) {
                delay(1_000L)
                brushSecondsLeft--
            }
            if (brushSecondsLeft == 0) brushRunning = false
        }
    }

    LaunchedEffect(activeBreathId) {
        if (activeBreathId != null) {
            while (breathSecondsLeft > 0 && activeBreathId != null) {
                delay(1_000L)
                breathSecondsLeft--
            }
            if (breathSecondsLeft == 0) activeBreathId = null
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Care, Oral & Breathing", style = MaterialTheme.typography.headlineLarge)

        // Skincare
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Face, Skin & Lip Care (${skinProfile?.label ?: rules.skinType})", style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = state.skincare.amDone, onClick = { onToggleSkin("am") }, label = { Text("AM Routine") })
                    FilterChip(selected = state.skincare.spfReapplied, onClick = { onToggleSkin("spf") }, label = { Text("SPF Reapply") })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = state.skincare.postWorkoutWash, onClick = { onToggleSkin("post_workout") }, label = { Text("Sweat Wash") })
                    FilterChip(selected = state.skincare.pmDone, onClick = { onToggleSkin("pm") }, label = { Text("PM Routine") })
                }
                OutlinedButton(onClick = { onToggleSkin("lip_balm") }, modifier = Modifier.heightIn(min = 44.dp)) {
                    Text("Log Lip Balm (${state.skincare.lipBalmCount} today)")
                }
                skinProfile?.am?.forEach { step ->
                    Text("• AM: ${step.step}", style = MaterialTheme.typography.labelMedium)
                }
                Text(
                    catalog.skincareDisclaimer,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // Hair & Scalp
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val washDays = HabitEngine.daysSinceOrLarge(state.hair.lastWashDate, todayIso)
                val pillowDays = HabitEngine.daysSinceOrLarge(state.hair.lastPillowcaseDate, todayIso)
                Text("Hair & Scalp Cadence", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Wash every ${rules.hairWashEveryDays}d (last: ${if (washDays >= 99) "unlogged" else "${washDays}d ago"}) · Pillowcase every ${rules.pillowcaseEveryDays}d (last: ${if (pillowDays >= 99) "unlogged" else "${pillowDays}d ago"})",
                    style = MaterialTheme.typography.bodyMedium
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onMarkHairWash, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Washed Today")
                    }
                    OutlinedButton(onClick = onMarkPillowcase, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Changed Pillowcase")
                    }
                }
            }
        }

        // Oral Hygiene + 2-min Brush Timer
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Oral Hygiene (Strict Night Brush)", style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = state.oral.amBrush, onClick = { onToggleOral("am") }, label = { Text("AM Brush") })
                    FilterChip(selected = state.oral.tongueClean, onClick = { onToggleOral("tongue") }, label = { Text("Tongue") })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = state.oral.pmBrush, onClick = { onToggleOral("pm") }, label = { Text("PM Brush") })
                    FilterChip(selected = state.oral.floss, onClick = { onToggleOral("floss") }, label = { Text("Floss") })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            if (brushRunning) {
                                brushRunning = false
                            } else {
                                if (brushSecondsLeft == 0) brushSecondsLeft = 120
                                brushRunning = true
                            }
                        },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text(if (brushRunning) "Pause ${brushSecondsLeft}s" else "Start 2-Min Brush (${brushSecondsLeft}s)")
                    }
                    OutlinedButton(onClick = { brushRunning = false; brushSecondsLeft = 120 }) {
                        Text("Reset")
                    }
                }
            }
        }

        // Stress & Focus Breathing + Sleep Wind-Down
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Stress, Breathing & Wind-Down", style = MaterialTheme.typography.titleMedium)
                catalog.breathingProtocols.forEach { bp ->
                    val running = activeBreathId == bp.id
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(bp.name, fontWeight = FontWeight.Medium)
                            Text(bp.bestFor, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        OutlinedButton(
                            onClick = {
                                if (running) {
                                    activeBreathId = null
                                } else {
                                    activeBreathId = bp.id
                                    breathSecondsLeft = bp.totalSeconds
                                }
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text(if (running) "${breathSecondsLeft}s" else "${bp.totalSeconds}s")
                        }
                    }
                }
                Button(onClick = onStartWindDown, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)) {
                    Text(if (state.sleep.windDownStarted) "Wind-Down Started Tonight" else "Start 11:15 PM Wind-Down")
                }
            }
        }
    }
}
