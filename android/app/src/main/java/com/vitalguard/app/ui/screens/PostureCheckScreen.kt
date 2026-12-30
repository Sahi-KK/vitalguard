package com.vitalguard.app.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.vitalguard.app.camera.PostureCheckController
import com.vitalguard.app.core.PostureEstimator
import com.vitalguard.app.data.AppPreferences

/**
 * Tap-to-run ONLY on-device camera posture & viewing-distance check.
 * ZERO background camera access, ZERO ImageCapture/VideoCapture, ZERO storage/upload.
 */
@Composable
fun PostureCheckScreen(
    prefs: AppPreferences,
    lastResultSummary: String?,
    onSaveCheckResult: (String) -> Unit,
    onLogDeskMobility: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val controller = remember { PostureCheckController(context) }

    var isScanning by remember { mutableStateOf(false) }
    var currentResult by remember { mutableStateOf<PostureEstimator.PostureCheckResult?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun beginScan() {
        errorMsg = null
        isScanning = true
        controller.start(
            lifecycleOwner = lifecycleOwner,
            calibrationProvider = { prefs.getPostureCalibration() },
            onResult = { res, _ ->
                currentResult = res
                if (res.status != PostureEstimator.PostureStatus.NO_FACE) {
                    onSaveCheckResult("${res.headline} (ratio %.2f)".format(res.distanceRatio))
                }
            },
            onError = { msg ->
                isScanning = false
                errorMsg = msg
            }
        )
    }

    val permLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) beginScan() else errorMsg = "Camera permission denied. Use manual posture checklist below."
    }

    DisposableEffect(Unit) {
        onDispose {
            controller.release()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("On-Device Posture Check", style = MaterialTheme.typography.headlineLarge)
        Text(
            "Runs only while you tap Start Check. Frames are analyzed strictly in RAM and immediately recycled — zero photos saved, zero uploads.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        Card(
            colors = CardDefaults.cardColors(
                containerColor = when (currentResult?.status) {
                    PostureEstimator.PostureStatus.GOOD -> MaterialTheme.colorScheme.primaryContainer
                    PostureEstimator.PostureStatus.TOO_CLOSE,
                    PostureEstimator.PostureStatus.SLOUCH_LOW -> MaterialTheme.colorScheme.errorContainer
                    else -> MaterialTheme.colorScheme.surfaceVariant
                }
            ),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = currentResult?.headline ?: if (isScanning) "Checking alignment..." else "Camera Idle (Privacy Default)",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = currentResult?.guidance
                        ?: lastResultSummary?.let { "Last check: $it" }
                        ?: "Hold phone upright at arm's length and tap Start Check.",
                    style = MaterialTheme.typography.bodyMedium
                )
                if (currentResult != null && currentResult!!.status != PostureEstimator.PostureStatus.NO_FACE) {
                    Text(
                        text = "Eye-distance ratio: %.2f · Vertical offset: %+.2f".format(
                            currentResult!!.distanceRatio,
                            currentResult!!.verticalOffset
                        ),
                        style = MaterialTheme.typography.labelMedium
                    )
                }
                if (errorMsg != null) {
                    Text(errorMsg!!, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!isScanning) {
                        Button(
                            onClick = {
                                val granted = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.CAMERA
                                ) == PackageManager.PERMISSION_GRANTED
                                if (granted) beginScan() else permLauncher.launch(Manifest.permission.CAMERA)
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Start Check")
                        }
                    } else {
                        Button(
                            onClick = {
                                controller.stop()
                                isScanning = false
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Stop Camera")
                        }
                        OutlinedButton(
                            onClick = {
                                val sample = controller.latestSample()
                                if (sample != null) {
                                    prefs.savePostureCalibration(sample.eyeDistancePx, sample.midYNormalized)
                                    errorMsg = null
                                } else {
                                    errorMsg = "Center your face in good light before calibrating."
                                }
                            },
                            modifier = Modifier.heightIn(min = 44.dp)
                        ) {
                            Text("Calibrate Baseline")
                        }
                    }
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("2-Minute Desk Mobility Unwind", style = MaterialTheme.typography.titleMedium)
                Text("• 10 slow chin tucks (ears stacked over shoulders)", style = MaterialTheme.typography.bodyMedium)
                Text("• 10 shoulder rolls backward", style = MaterialTheme.typography.bodyMedium)
                Text("• 20s chest doorway stretch + hip flexor lunge", style = MaterialTheme.typography.bodyMedium)
                OutlinedButton(onClick = onLogDeskMobility, modifier = Modifier.heightIn(min = 44.dp)) {
                    Text("Log Stand & Stretch Break")
                }
            }
        }
    }
}
