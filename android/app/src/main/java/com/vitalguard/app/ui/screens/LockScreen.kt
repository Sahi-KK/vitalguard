package com.vitalguard.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp

/**
 * First-run vault creation + Passphrase / Biometric / PIN unlock screen.
 * Keeps passphrase warning transparent: forgotten passphrase = permanently unrecoverable data.
 */
@Composable
fun LockScreen(
    hasVault: Boolean,
    hasPin: Boolean,
    canUseBiometric: Boolean,
    privacyCurtainActive: Boolean,
    onCreateVault: (passphrase: String, optionalPin: String) -> String?,
    onUnlockPassphrase: (passphrase: String) -> String?,
    onUnlockPin: (pin: String) -> String?,
    onRequestBiometric: () -> Unit
) {
    var passphrase by remember { mutableStateOf("") }
    var confirmPass by remember { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 40.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text(
                text = "VitalGuard",
                style = MaterialTheme.typography.headlineLarge,
                color = MaterialTheme.colorScheme.primary
            )
            Text(
                text = "Zero-snooping E2EE personal fitness & habit guardian. All raw phone telemetry stays strictly on this device.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Spacer(modifier = Modifier.height(8.dp))

            if (!hasVault) {
                Text(
                    text = "Create Your Encrypted Vault (₹0 Offline)",
                    style = MaterialTheme.typography.headlineSmall
                )
                Text(
                    text = "Encrypted with PBKDF2-SHA256 (210,000 iterations) + AES-256-GCM. Important: there is no password reset server. If you lose your passphrase, your data cannot be recovered.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.tertiary
                )
                OutlinedTextField(
                    value = passphrase,
                    onValueChange = { passphrase = it; errorMsg = null },
                    label = { Text("Vault passphrase (min 8 chars)") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = confirmPass,
                    onValueChange = { confirmPass = it; errorMsg = null },
                    label = { Text("Confirm passphrase") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = pin,
                    onValueChange = { if (it.length <= 6 && it.all(Char::isDigit)) pin = it },
                    label = { Text("Optional quick PIN (4–6 digits)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = {
                        errorMsg = when {
                            passphrase.length < 8 -> "Passphrase must be at least 8 characters."
                            passphrase != confirmPass -> "Passphrases do not match."
                            pin.isNotEmpty() && pin.length !in 4..6 -> "Quick PIN must be 4 to 6 digits."
                            else -> onCreateVault(passphrase, pin)
                        }
                    },
                    modifier = Modifier.fillMaxWidth().height(50.dp)
                ) {
                    Text("Create Local Encrypted Vault")
                }
            } else {
                Text(
                    text = if (privacyCurtainActive) "App Locked — Confirm Identity" else "Unlock Encrypted Vault",
                    style = MaterialTheme.typography.headlineSmall
                )
                if (privacyCurtainActive && (canUseBiometric || hasPin)) {
                    if (canUseBiometric) {
                        Button(
                            onClick = onRequestBiometric,
                            modifier = Modifier.fillMaxWidth().height(50.dp)
                        ) {
                            Text("Unlock with Biometrics / Device Lock")
                        }
                    }
                    if (hasPin) {
                        OutlinedTextField(
                            value = pin,
                            onValueChange = { if (it.length <= 6 && it.all(Char::isDigit)) pin = it; errorMsg = null },
                            label = { Text("Or enter 4–6 digit PIN") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedButton(
                            onClick = { errorMsg = onUnlockPin(pin) },
                            modifier = Modifier.fillMaxWidth().height(48.dp)
                        ) {
                            Text("Verify PIN")
                        }
                    }
                } else {
                    Text(
                        text = "Your vault key is cleared from memory whenever locked. Enter your passphrase to decrypt locally.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    OutlinedTextField(
                        value = passphrase,
                        onValueChange = { passphrase = it; errorMsg = null },
                        label = { Text("Vault passphrase") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Button(
                        onClick = { errorMsg = onUnlockPassphrase(passphrase) },
                        modifier = Modifier.fillMaxWidth().height(50.dp)
                    ) {
                        Text("Unlock Vault")
                    }
                    if (hasPin || canUseBiometric) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            if (canUseBiometric) {
                                OutlinedButton(
                                    onClick = onRequestBiometric,
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text("Biometric Check")
                                }
                            }
                        }
                    }
                }
            }

            if (errorMsg != null) {
                Text(
                    text = errorMsg!!,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.error,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}
