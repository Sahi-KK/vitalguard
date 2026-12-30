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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vitalguard.app.core.VaultSchemas
import java.util.UUID

@Composable
fun RulesScreen(
    rules: VaultSchemas.RulesPayload,
    manualQuietMode: Boolean,
    onToggleManualQuietMode: (Boolean) -> Unit,
    onSaveRules: ((VaultSchemas.RulesPayload) -> VaultSchemas.RulesPayload) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var fix by remember { mutableStateOf("") }
    var matchPackage by remember { mutableStateOf("") }
    var newAppPkg by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Rules & Quiet Mode", style = MaterialTheme.typography.headlineLarge)

        // Quiet Mode (classes/meetings)
        Card(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Class / Meeting Quiet Mode", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Silences gentle nudges while keeping strict eating & sleep curfews active.",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Switch(checked = manualQuietMode, onCheckedChange = onToggleManualQuietMode)
            }
        }

        // Quick-commerce & Monitored Packages
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Watched Apps (Local-Only)", style = MaterialTheme.typography.titleMedium)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Include Blinkit & Zepto")
                    Switch(
                        checked = rules.enableQuickCommerce,
                        onCheckedChange = { enabled ->
                            onSaveRules { it.copy(enableQuickCommerce = enabled) }
                        }
                    )
                }
                rules.monitoredApps.forEach { pkg ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(pkg, style = MaterialTheme.typography.bodyMedium)
                        OutlinedButton(
                            onClick = {
                                onSaveRules { r -> r.copy(monitoredApps = r.monitoredApps.filterNot { it == pkg }) }
                            }
                        ) {
                            Text("Remove")
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = newAppPkg,
                        onValueChange = { newAppPkg = it },
                        label = { Text("Add package ID") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    Button(
                        onClick = {
                            val clean = newAppPkg.trim()
                            if (clean.contains('.') && clean !in rules.monitoredApps) {
                                onSaveRules { r -> r.copy(monitoredApps = r.monitoredApps + clean) }
                                newAppPkg = ""
                            }
                        },
                        modifier = Modifier.heightIn(min = 48.dp)
                    ) {
                        Text("Add")
                    }
                }
            }
        }

        // Custom Rule Builder (syncs via encrypted rules_v1)
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Create Custom Rule (E2EE Synced)", style = MaterialTheme.typography.titleMedium)
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Rule title (e.g. No cold drinks after lunch)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = matchPackage,
                    onValueChange = { matchPackage = it },
                    label = { Text("Optional app/domain match (leave blank for manual/time)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = prompt,
                    onValueChange = { prompt = it },
                    label = { Text("Firm coach prompt") },
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = fix,
                    onValueChange = { fix = it },
                    label = { Text("Instant recovery fix") },
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = {
                        if (title.isNotBlank() && prompt.isNotBlank()) {
                            val rule = VaultSchemas.CustomRule(
                                id = "rule_" + UUID.randomUUID().toString().take(8),
                                title = title.trim(),
                                pillar = "eating_snacking",
                                triggerType = if (matchPackage.isNotBlank()) "app_open" else "time_window",
                                matchTargets = if (matchPackage.isNotBlank()) listOf(matchPackage.trim()) else emptyList(),
                                promptMessage = prompt.trim(),
                                recoveryFix = fix.trim().ifEmpty { "Drink 250 ml water and pause 60 seconds." },
                                updatedAtMs = System.currentTimeMillis()
                            )
                            onSaveRules { r -> r.copy(customRules = r.customRules + rule) }
                            title = ""
                            prompt = ""
                            fix = ""
                            matchPackage = ""
                        }
                    },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                ) {
                    Text("Save Custom Rule")
                }
            }
        }

        // Active Rules List
        val activeRules = rules.customRules.filterNot { it.deleted }
        if (activeRules.isNotEmpty()) {
            Text("Saved Custom Rules (${activeRules.size})", style = MaterialTheme.typography.titleMedium)
            activeRules.forEach { rule ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(rule.title, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                            Switch(
                                checked = rule.enabled,
                                onCheckedChange = { enabled ->
                                    onSaveRules { r ->
                                        r.copy(customRules = r.customRules.map {
                                            if (it.id == rule.id) it.copy(enabled = enabled, updatedAtMs = System.currentTimeMillis()) else it
                                        })
                                    }
                                }
                            )
                        }
                        Text(rule.promptMessage, style = MaterialTheme.typography.bodyMedium)
                        OutlinedButton(
                            onClick = {
                                onSaveRules { r ->
                                    r.copy(customRules = r.customRules.map {
                                        if (it.id == rule.id) it.copy(deleted = true, enabled = false, updatedAtMs = System.currentTimeMillis()) else it
                                    })
                                }
                            }
                        ) {
                            Text("Delete")
                        }
                    }
                }
            }
        }
    }
}
