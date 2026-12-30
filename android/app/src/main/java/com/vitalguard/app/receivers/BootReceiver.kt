package com.vitalguard.app.receivers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.vitalguard.app.VitalGuardApp
import com.vitalguard.app.service.WatchdogForegroundService

/**
 * Restarts the local watchdog foreground service after reboot ONLY if the user opted in.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val app = context.applicationContext as? VitalGuardApp ?: return
        if (app.prefs.watchdogEnabled && app.prefs.startWatchdogOnBoot) {
            val svcIntent = Intent(context, WatchdogForegroundService::class.java)
            try {
                ContextCompat.startForegroundService(context, svcIntent)
            } catch (_: Exception) {
                // Graceful no-op on OEMs restricting background FGS starts from boot
            }
        }
    }
}
