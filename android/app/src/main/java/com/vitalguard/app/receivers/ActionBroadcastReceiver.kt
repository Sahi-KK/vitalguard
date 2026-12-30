package com.vitalguard.app.receivers

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.vitalguard.app.VitalGuardApp
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.notifications.VitalGuardNotifications
import com.vitalguard.app.service.WatchdogForegroundService

/**
 * Handles Done, Water First, Snooze 10m, and Stop Watchdog notification actions.
 */
class ActionBroadcastReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_DONE = "com.vitalguard.app.ACTION_DONE"
        const val ACTION_WATER_FIRST = "com.vitalguard.app.ACTION_WATER_FIRST"
        const val ACTION_SNOOZE_10M = "com.vitalguard.app.ACTION_SNOOZE_10M"
        const val ACTION_STOP_WATCHDOG = "com.vitalguard.app.ACTION_STOP_WATCHDOG"
        const val ACTION_REFIRE_SNOOZE = "com.vitalguard.app.ACTION_REFIRE_SNOOZE"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? VitalGuardApp ?: return
        val templateId = intent.getStringExtra(VitalGuardNotifications.EXTRA_TEMPLATE_ID).orEmpty()
        val pillar = intent.getStringExtra(VitalGuardNotifications.EXTRA_PILLAR).orEmpty()
        val notifId = intent.getIntExtra(VitalGuardNotifications.EXTRA_NOTIFICATION_ID, -1)

        when (intent.action) {
            ACTION_STOP_WATCHDOG -> {
                app.prefs.watchdogEnabled = false
                context.stopService(Intent(context, WatchdogForegroundService::class.java))
            }
            ACTION_DONE -> {
                if (notifId > 0) NotificationManagerCompat.from(context).cancel(notifId)
                app.prefs.resetSnoozeCount(templateId)
                if (app.vault.isUnlocked.value) {
                    val todayIso = com.vitalguard.app.core.IstTime.getIstIsoDate()
                    app.vault.mutateState { st ->
                        when {
                            pillar == "eye_care_screen" -> HabitEngine.recordEyeBreak(st)
                            pillar == "posture_breaks" -> HabitEngine.recordStandBreak(st)
                            pillar == "hydration" -> HabitEngine.logWater(st, 250)
                            templateId.startsWith("skin_am") -> HabitEngine.updateSkincare(st, "am")
                            templateId.startsWith("skin_spf") -> HabitEngine.updateSkincare(st, "spf")
                            templateId.startsWith("skin_post_workout") -> HabitEngine.updateSkincare(st, "post_workout")
                            templateId.startsWith("skin_pm") -> HabitEngine.updateSkincare(st, "pm")
                            templateId.contains("lip") -> HabitEngine.updateSkincare(st, "lip_balm")
                            templateId.startsWith("oral_am") -> if (!st.oral.amBrush) HabitEngine.toggleOral(st, "am") else st
                            templateId.startsWith("oral_pm") -> if (!st.oral.pmBrush) HabitEngine.toggleOral(st, "pm") else st
                            templateId.startsWith("hair_wash") -> HabitEngine.markHairWash(st, todayIso)
                            templateId.startsWith("hair_pillow") -> HabitEngine.markPillowcaseChanged(st, todayIso)
                            templateId.contains("breakfast") -> HabitEngine.markMeal(st, "breakfast", true)
                            templateId.contains("wake_mission") -> HabitEngine.completeWakeMission(st)
                            templateId.contains("wind_down") -> HabitEngine.startWindDown(st)
                            else -> st
                        }
                    }
                    app.vault.appendEvent(
                        pillar = pillar.ifBlank { "eating_snacking" },
                        type = "habit_done",
                        trigger = templateId.ifBlank { "notification_done" },
                        note = "Marked Done from notification."
                    )
                }
            }
            ACTION_WATER_FIRST -> {
                if (notifId > 0) NotificationManagerCompat.from(context).cancel(notifId)
                if (app.vault.isUnlocked.value) {
                    app.vault.mutateState { HabitEngine.logWater(it, 250) }
                    app.vault.appendEvent(
                        pillar = "hydration",
                        type = "habit_done",
                        trigger = "water_first",
                        note = "Logged +250 ml water first."
                    )
                }
            }
            ACTION_SNOOZE_10M -> {
                if (notifId > 0) NotificationManagerCompat.from(context).cancel(notifId)
                val count = app.prefs.incrementSnoozeCount(templateId)
                val tpl = app.vault.catalog.coachTemplates[templateId]
                val max = tpl?.maxSnoozes ?: 2
                if (tpl?.allowSnooze != false && count <= max) {
                    if (app.vault.isUnlocked.value) {
                        app.vault.appendEvent(
                            pillar = pillar.ifBlank { "eating_snacking" },
                            type = "snoozed",
                            trigger = templateId.ifBlank { "nudge" },
                            note = "Snoozed 10m ($count/$max)."
                        )
                    }
                    scheduleLocalSnooze(context, templateId, 10 * 60_000L)
                }
            }
            ACTION_REFIRE_SNOOZE -> {
                if (templateId.isNotBlank()) {
                    val rendered = CoachTemplates.render(app.vault.catalog, templateId)
                    VitalGuardNotifications.postCoachNudge(
                        context = context,
                        nudge = rendered,
                        privateLockScreen = app.prefs.privateLockScreenNotifications,
                        snoozeCount = app.prefs.getSnoozeCount(templateId)
                    )
                }
            }
        }
    }

    private fun scheduleLocalSnooze(context: Context, templateId: String, delayMs: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = PendingIntent.getBroadcast(
            context,
            templateId.hashCode() and 0x7FFF,
            Intent(context, ActionBroadcastReceiver::class.java).apply {
                action = ACTION_REFIRE_SNOOZE
                putExtra(VitalGuardNotifications.EXTRA_TEMPLATE_ID, templateId)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val triggerAt = System.currentTimeMillis() + delayMs
        try {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
        } catch (_: SecurityException) {
            am.set(AlarmManager.RTC_WAKEUP, triggerAt, pending)
        }
    }
}
