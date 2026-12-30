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
import com.vitalguard.app.core.VaultSchemas
import kotlinx.coroutines.delay

@Composable
fun WorkoutScreen(
    state: VaultSchemas.StatePayload,
    catalog: CatalogModels.VitalGuardCatalog,
    onCompleteWorkout: (workoutId: String) -> Unit
) {
    var activeWorkout by remember { mutableStateOf<CatalogModels.WorkoutPlan?>(null) }
    var stepIndex by remember { mutableIntStateOf(0) }
    var secondsLeft by remember { mutableIntStateOf(0) }
    var isRunning by remember { mutableStateOf(false) }

    val steps = remember(activeWorkout) {
        activeWorkout?.let { w ->
            val list = ArrayList<Pair<String, CatalogModels.ExerciseStep>>()
            w.warmup.forEach { list.add("Warm-up" to it) }
            for (round in 1..w.main.rounds) {
                w.main.exercises.forEach { list.add("Round $round/${w.main.rounds}" to it) }
            }
            w.cooldown.forEach { list.add("Cool-down" to it) }
            list
        } ?: emptyList()
    }

    LaunchedEffect(isRunning, stepIndex, activeWorkout) {
        if (isRunning && activeWorkout != null && stepIndex in steps.indices) {
            if (secondsLeft <= 0) secondsLeft = steps[stepIndex].second.durationSec
            while (isRunning && secondsLeft > 0) {
                delay(1_000L)
                secondsLeft--
            }
            if (isRunning && secondsLeft == 0) {
                if (stepIndex + 1 < steps.size) {
                    stepIndex++
                    secondsLeft = steps[stepIndex].second.durationSec
                } else {
                    isRunning = false
                    onCompleteWorkout(activeWorkout!!.id)
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Home Bodyweight Workouts", style = MaterialTheme.typography.headlineLarge)
        Text(
            "Zero equipment needed. Every session includes warm-up, main work, and cool-down.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        if (!state.workout.completedToday && state.workout.missedStreak >= 1) {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = if (state.workout.missedStreak >= 2) {
                            "Day ${state.workout.missedStreak + 1} Escalation — Hard Reset"
                        } else {
                            "Day 2 — Never Miss Twice"
                        },
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onErrorContainer
                    )
                    Text(
                        "Short on energy? Run the 7-Min Desk Reset below to protect your streak.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onErrorContainer
                    )
                }
            }
        }

        val currentWorkout = activeWorkout
        if (currentWorkout != null && stepIndex in steps.indices) {
            val (phaseLabel, ex) = steps[stepIndex]
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${currentWorkout.name} · $phaseLabel", style = MaterialTheme.typography.labelMedium)
                    Text(ex.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                    Text("${secondsLeft}s remaining" + (ex.reps?.let { " · $it" } ?: ""), style = MaterialTheme.typography.titleMedium)
                    Text(ex.cue, style = MaterialTheme.typography.bodyMedium)
                    Text("Easier mod: ${ex.beginnerMod}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { isRunning = !isRunning }, modifier = Modifier.heightIn(min = 44.dp)) {
                            Text(if (isRunning) "Pause" else "Resume")
                        }
                        OutlinedButton(
                            onClick = {
                                if (stepIndex + 1 < steps.size) {
                                    stepIndex++
                                    secondsLeft = steps[stepIndex].second.durationSec
                                } else {
                                    isRunning = false
                                    onCompleteWorkout(currentWorkout.id)
                                    activeWorkout = null
                                }
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Next")
                        }
                        OutlinedButton(
                            onClick = {
                                isRunning = false
                                activeWorkout = null
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Exit")
                        }
                    }
                }
            }
        }

        catalog.workouts.forEach { w ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(w.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        Text("${w.durationMinutes} min", style = MaterialTheme.typography.labelMedium)
                    }
                    Text(w.targetFocus, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        "${w.warmup.size} warm-up · ${w.main.rounds}×${w.main.exercises.size} main · ${w.cooldown.size} cool-down",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                activeWorkout = w
                                stepIndex = 0
                                secondsLeft = w.warmup.firstOrNull()?.durationSec ?: 45
                                isRunning = true
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Start Player")
                        }
                        OutlinedButton(
                            onClick = { onCompleteWorkout(w.id) },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Mark Done")
                        }
                    }
                }
            }
        }
    }
}
