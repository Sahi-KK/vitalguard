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
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vitalguard.app.core.CatalogModels
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.IstTime
import com.vitalguard.app.core.VaultSchemas

@Composable
fun TodayScreen(
    state: VaultSchemas.StatePayload,
    rules: VaultSchemas.RulesPayload,
    catalog: CatalogModels.VitalGuardCatalog,
    watchdogActive: Boolean,
    onAddWater: (Int) -> Unit,
    onToggleMeal: (String) -> Unit,
    onCompleteWakeMission: () -> Unit,
    onStartPauseOverlay: (String, List<String>) -> Unit,
    onOpenRecoveryFix: (String) -> Unit,
    onLogEyeBreak: () -> Unit,
    onLogStandBreak: () -> Unit,
    onToggleWatchdog: () -> Unit,
    onOpenWorkout: () -> Unit
) {
    val nowMs = System.currentTimeMillis()
    val nowMin = IstTime.getIstMinutesOfDay(nowMs, rules.anchors.timezone)
    val phase = IstTime.getAnchorPhase(
        nowMin = nowMin,
        wake = rules.anchors.wake,
        eatStart = rules.anchors.eatStart,
        eatEnd = rules.anchors.eatEnd,
        windDown = rules.anchors.windDown,
        sleep = rules.anchors.sleep
    )
    val glowUp = when {
        state.glowUpDay <= 30 -> "Days 1–30: Lock the Rhythm"
        state.glowUpDay <= 60 -> "Days 31–60: Consistency Over Intensity"
        else -> "Days 61–90: Compound Glow-Up"
    }
    val waterProgress = (state.waterMl.toFloat() / rules.waterTargetMl.coerceAtLeast(500).toFloat()).coerceIn(0f, 1f)
    val stepProgress = (state.steps.toFloat() / rules.stepsTarget.coerceAtLeast(1000).toFloat()).coerceIn(0f, 1f)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text(
            text = "Today · ${IstTime.formatIstTime12h(nowMs, rules.anchors.timezone)}",
            style = MaterialTheme.typography.headlineLarge
        )
        Text(
            text = "Day ${state.glowUpDay} of 90 — $glowUp · Streak: ${state.streakDays}d",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        // Anchor & Curfew Banner
        Card(
            colors = CardDefaults.cardColors(
                containerColor = if (phase.isCurfew || phase.isLateNightEatingLock) {
                    MaterialTheme.colorScheme.tertiaryContainer
                } else {
                    MaterialTheme.colorScheme.primaryContainer
                }
            ),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(
                    text = phase.label,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = "Wake ${IstTime.formatHHMM12h(rules.anchors.wake)} · Eat ${IstTime.formatHHMM12h(rules.anchors.eatStart)}–${IstTime.formatHHMM12h(rules.anchors.eatEnd)} · Wind-down ${IstTime.formatHHMM12h(rules.anchors.windDown)}",
                    style = MaterialTheme.typography.bodyMedium
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { onStartPauseOverlay("eat_delivery_intercept", listOf("swiggy", "zomato")) },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text("60s Craving Pause")
                    }
                    OutlinedButton(
                        onClick = onToggleWatchdog,
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text(if (watchdogActive) "Watchdog ON" else "Start Watchdog")
                    }
                }
            }
        }

        // Morning Wake Mission Prompt
        if (state.sleep.wakeCompletedAtMs == null && (phase.isFirstPickupGuard || phase.phase == "wake_morning" || phase.phase == "morning_fuel")) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Anti-Snooze Wake Mission", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Feet on the floor, open daylight, drink 1 glass of water before opening feeds.",
                        style = MaterialTheme.typography.bodyMedium
                    )
                    Button(onClick = onCompleteWakeMission, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Complete Wake Mission")
                    }
                }
            }
        }

        // Hydration
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Hydration", style = MaterialTheme.typography.titleMedium)
                    Text("${state.waterMl} / ${rules.waterTargetMl} ml", fontWeight = FontWeight.SemiBold)
                }
                LinearProgressIndicator(progress = { waterProgress }, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onAddWater(250) }, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("+250 ml")
                    }
                    OutlinedButton(onClick = { onAddWater(500) }, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("+500 ml Bonus")
                    }
                }
            }
        }

        // Meals & Eating Window
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Eating Window (${IstTime.formatHHMM12h(rules.anchors.eatStart)}–${IstTime.formatHHMM12h(rules.anchors.eatEnd)})", style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = state.meals.breakfast, onClick = { onToggleMeal("breakfast") }, label = { Text("Breakfast") })
                    FilterChip(selected = state.meals.lunch, onClick = { onToggleMeal("lunch") }, label = { Text("Lunch") })
                    FilterChip(selected = state.meals.dinner, onClick = { onToggleMeal("dinner") }, label = { Text("Dinner") })
                }
                if (phase.isLateNightEatingLock) {
                    Text(
                        "Kitchen locked past ${IstTime.formatHHMM12h(rules.anchors.eatEnd)} IST. Drink water or check safe wind-down swaps.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error
                    )
                }
                OutlinedButton(
                    onClick = { onOpenRecoveryFix("fix_water_walk_protein") },
                    modifier = Modifier.heightIn(min = 44.dp)
                ) {
                    Text("Had a slip? Open Zero-Guilt Fix")
                }
            }
        }

        // Fitness & Screen Care Quick Grid
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val escTpl = HabitEngine.missedWorkoutEscalationTemplate(state)
                val nudge = CoachTemplates.render(catalog, escTpl, mapOf("glowUpDay" to state.glowUpDay.toString()))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("Movement & Eyes", style = MaterialTheme.typography.titleMedium)
                    Text("${state.steps} / ${rules.stepsTarget} steps", style = MaterialTheme.typography.labelMedium)
                }
                LinearProgressIndicator(progress = { stepProgress }, modifier = Modifier.fillMaxWidth())
                if (!state.workout.completedToday && state.workout.missedStreak >= 1) {
                    Text(
                        nudge.title,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error,
                        fontWeight = FontWeight.Medium
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onOpenWorkout, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text(if (state.workout.completedToday) "Workout Done" else "Start Workout")
                    }
                    OutlinedButton(onClick = onLogEyeBreak, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("20-20-20 (${state.eyeCare.breaksCompleted})")
                    }
                    OutlinedButton(onClick = onLogStandBreak, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Stand (${state.posture.standBreaks})")
                    }
                }
            }
        }
    }
}
