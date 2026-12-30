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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vitalguard.app.core.CatalogModels

@Composable
fun PillarsScreen(
    catalog: CatalogModels.VitalGuardCatalog,
    onStartPause: (pillarId: String, pauseSeconds: Int) -> Unit,
    onOpenFix: (recoveryFixId: String) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("All 10 Habit Pillars", style = MaterialTheme.typography.headlineLarge)
        Text(
            "Firm coaching, pause before slip-ups, and zero-guilt recovery fixes whenever life happens.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        catalog.pillars.forEach { pillar ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(pillar.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(pillar.firmCoachMessage, style = MaterialTheme.typography.bodyMedium)
                    pillar.slipUps.take(3).forEach { slip ->
                        Text(
                            "• $slip",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = { onStartPause(pillar.id, if (pillar.defaultPauseSeconds > 0) pillar.defaultPauseSeconds else 60) },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text(if (pillar.defaultPauseSeconds > 0) "${pillar.defaultPauseSeconds}s Pause" else "60s Reset")
                        }
                        OutlinedButton(
                            onClick = { onOpenFix(pillar.recoveryFixId) },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Recovery Fix")
                        }
                    }
                }
            }
        }
    }
}
