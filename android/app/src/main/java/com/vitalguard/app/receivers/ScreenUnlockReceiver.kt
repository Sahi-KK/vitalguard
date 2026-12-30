package com.vitalguard.app.receivers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.vitalguard.app.VitalGuardApp
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.WatchdogLogic
import com.vitalguard.app.notifications.VitalGuardNotifications

/**
 * Wake/sleep phone pickup guard receiver.
 * Unlock timestamps are strictly local and ephemeral in memory (never synced to cloud).
 */
class ScreenUnlockReceiver(
    private val onScreenStateChange: ((Boolean) -> Unit)? = null
) : BroadcastReceiver() {

    private val pickupGuard = WatchdogLogic.PickupGuard()

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? VitalGuardApp ?: return
        when (intent.action) {
            Intent.ACTION_SCREEN_ON -> onScreenStateChange?.invoke(true)
            Intent.ACTION_SCREEN_OFF -> onScreenStateChange?.invoke(false)
            Intent.ACTION_USER_PRESENT -> {
                val nowMs = System.currentTimeMillis()
                val decision = pickupGuard.onUserUnlock(
                    nowMs = nowMs,
                    state = app.vault.state.value,
                    rules = app.vault.rules.value
                )
                if (decision != null) {
                    if (app.vault.isUnlocked.value && decision.templateId == "sleep_first_pickup_guard") {
                        app.vault.mutateState { HabitEngine.incrementFirstPickupBlocked(it, nowMs) }
                    }
                    val rendered = CoachTemplates.render(app.vault.catalog, decision.templateId, nowMs = nowMs)
                    VitalGuardNotifications.postCoachNudge(
                        context = context,
                        nudge = rendered,
                        privateLockScreen = app.prefs.privateLockScreenNotifications,
                        snoozeCount = app.prefs.getSnoozeCount(decision.templateId)
                    )
                }
            }
        }
    }
}
