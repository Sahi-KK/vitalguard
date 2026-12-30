package com.vitalguard.app.ui.screens

import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import android.net.Uri
import com.vitalguard.app.core.VaultSchemas
import com.vitalguard.app.data.AppPreferences
import com.vitalguard.app.notifications.VitalGuardNotifications

@Composable
fun SettingsScreen(
    rules: VaultSchemas.RulesPayload,
    prefs: AppPreferences,
    syncStatus: String,
    dirtyCount: Int,
    onUpdateRules: ((VaultSchemas.RulesPayload) -> VaultSchemas.RulesPayload) -> Unit,
    onThemeChanged: (String) -> Unit,
    onSparkConnect: (configJson: String, email: String, password: String, vaultPassphrase: String, signUp: Boolean) -> Unit,
    onSyncNow: () -> Unit,
    onExportBackup: () -> String,
    onRotatePassphrase: (oldPass: String, newPass: String) -> String,
    onLockNow: () -> Unit,
    onWipeAll: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var hasUsageAccess by remember { mutableStateOf(checkUsageAccess(context)) }
    var hasNotifPerm by remember { mutableStateOf(VitalGuardNotifications.hasNotificationPermission(context)) }
    var ignoringBattery by remember {
        mutableStateOf(
            (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
                .isIgnoringBatteryOptimizations(context.packageName)
        )
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                hasUsageAccess = checkUsageAccess(context)
                hasNotifPerm = VitalGuardNotifications.hasNotificationPermission(context)
                ignoringBattery = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
                    .isIgnoringBatteryOptimizations(context.packageName)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    fun openSettingsSafely(primaryAction: String): String? {
        return try {
            context.startActivity(Intent(primaryAction))
            null
        } catch (_: Exception) {
            try {
                context.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", context.packageName, null)
                    )
                )
                "Opened App Info — enable permission inside App Settings."
            } catch (_: Exception) {
                "Could not open Android Settings on this device."
            }
        }
    }

    var sparkJson by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var authPassword by remember { mutableStateOf("") }
    var vaultPassForLink by remember { mutableStateOf("") }
    var oldPass by remember { mutableStateOf("") }
    var newPass by remember { mutableStateOf("") }
    var statusNote by remember { mutableStateOf<String?>(null) }
    var confirmWipe by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Settings & Privacy", style = MaterialTheme.typography.headlineLarge)

        // Theme & Skin Type
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Appearance & Skin Profile", style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("light" to "Daylight", "dark" to "Dim", "system" to "System").forEach { (id, lbl) ->
                        FilterChip(
                            selected = prefs.themeMode == id,
                            onClick = { onThemeChanged(id) },
                            label = { Text(lbl) }
                        )
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = rules.skinType == "oily_acne_prone",
                        onClick = { onUpdateRules { it.copy(skinType = "oily_acne_prone") } },
                        label = { Text("Oily / Acne-Prone") }
                    )
                    FilterChip(
                        selected = rules.skinType == "combo_normal",
                        onClick = { onUpdateRules { it.copy(skinType = "combo_normal") } },
                        label = { Text("Combo / Normal") }
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Hide details on lock screen")
                    Switch(
                        checked = prefs.privateLockScreenNotifications,
                        onCheckedChange = { prefs.privateLockScreenNotifications = it }
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Auto-start watchdog on reboot")
                    Switch(
                        checked = prefs.startWatchdogOnBoot,
                        onCheckedChange = { prefs.startWatchdogOnBoot = it }
                    )
                }
            }
        }

        // Permissions & Indian OEM Reliability
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Watchdog Permissions", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Usage Access: ${if (hasUsageAccess) "Granted" else "Needed"} · Notifications: ${if (hasNotifPerm) "Granted" else "Needed"} · Battery Unrestricted: ${if (ignoringBattery) "Yes" else "Check OEM"}",
                    style = MaterialTheme.typography.bodyMedium
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { statusNote = openSettingsSafely(Settings.ACTION_USAGE_ACCESS_SETTINGS) },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text("Usage Access")
                    }
                    OutlinedButton(
                        onClick = {
                            statusNote = openSettingsSafely(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                        },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text("Battery Settings")
                    }
                }
                Text(
                    "Tip for MIUI/HyperOS, OneUI, ColorOS/OxygenOS, Realme & Vivo: enable Autostart and lock VitalGuard in Recents.",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // Optional Plug-and-Play Firebase Spark Sync (₹0)
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Optional Firebase Spark E2EE Sync (₹0)", style = MaterialTheme.typography.titleMedium)
                Text("$syncStatus · Queued dirty docs: $dirtyCount", style = MaterialTheme.typography.labelMedium)
                OutlinedTextField(
                    value = sparkJson,
                    onValueChange = { sparkJson = it },
                    label = { Text("Paste JSON {\"apiKey\":\"...\",\"projectId\":\"...\"}") },
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    label = { Text("Firebase Auth Email") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = authPassword,
                    onValueChange = { authPassword = it },
                    label = { Text("Firebase Auth Password") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = vaultPassForLink,
                    onValueChange = { vaultPassForLink = it },
                    label = { Text("Vault E2EE Passphrase (to re-encrypt UID AAD)") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { onSparkConnect(sparkJson, email, authPassword, vaultPassForLink, false) },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text("Sign In & Sync")
                    }
                    OutlinedButton(onClick = onSyncNow, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Sync Now")
                    }
                }
            }
        }

        // Passphrase Rotation, Backup & Wipe
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Vault Security & Backup", style = MaterialTheme.typography.titleMedium)
                OutlinedTextField(
                    value = oldPass,
                    onValueChange = { oldPass = it },
                    label = { Text("Current passphrase") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = newPass,
                    onValueChange = { newPass = it },
                    label = { Text("New passphrase (min 8 chars)") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { statusNote = onRotatePassphrase(oldPass, newPass); oldPass = ""; newPass = "" },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text("Rotate Key")
                    }
                    OutlinedButton(
                        onClick = { statusNote = onExportBackup() },
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Text("Export .vgb.json")
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onLockNow, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Lock Vault Now")
                    }
                    OutlinedButton(onClick = { confirmWipe = true }, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("Wipe Local Data", color = MaterialTheme.colorScheme.error)
                    }
                }
                if (statusNote != null) {
                    Text(statusNote!!, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                }
            }
        }
    }

    if (confirmWipe) {
        AlertDialog(
            onDismissRequest = { confirmWipe = false },
            title = { Text("Wipe All Local Vault Data?") },
            text = { Text("This deletes the local encrypted vault, Keystore keys, PIN, and preferences. Export a backup first if needed.") },
            confirmButton = {
                TextButton(onClick = { confirmWipe = false; onWipeAll() }) {
                    Text("Wipe Forever", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmWipe = false }) { Text("Cancel") }
            }
        )
    }
}

private fun checkUsageAccess(context: Context): Boolean {
    return try {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        }
        mode == AppOpsManager.MODE_ALLOWED
    } catch (_: Exception) {
        false
    }
}
