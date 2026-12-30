package com.vitalguard.app.notifications

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.vitalguard.app.MainActivity
import com.vitalguard.app.PauseActivity
import com.vitalguard.app.R
import com.vitalguard.app.RecoveryFixActivity
import com.vitalguard.app.core.CoachTemplates
import com.vitalguard.app.receivers.ActionBroadcastReceiver

/**
 * Manages the 4 NotificationChannels and builds rich firm-coach notifications with
 * BigTextStyle, lock-screen privacy masking, and all 5 standard action buttons.
 */
object VitalGuardNotifications {
    const val WATCHDOG_NOTIFICATION_ID = 1001
    private const val ACTION_REQ_BASE = 4000

    const val EXTRA_TEMPLATE_ID = "extra_template_id"
    const val EXTRA_PILLAR = "extra_pillar"
    const val EXTRA_APP_LABEL = "extra_app_label"
    const val EXTRA_NOTIFICATION_ID = "extra_notification_id"
    const val EXTRA_RECOVERY_FIX_ID = "extra_recovery_fix_id"
    const val EXTRA_SWAP_TAGS = "extra_swap_tags"
    const val EXTRA_PAUSE_SECONDS = "extra_pause_seconds"

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val urgent = NotificationChannel(
            CoachTemplates.CHANNEL_URGENT_CURFEW,
            context.getString(R.string.channel_urgent_curfew_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_urgent_curfew_desc)
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }

        val nudges = NotificationChannel(
            CoachTemplates.CHANNEL_HABIT_NUDGES,
            context.getString(R.string.channel_habit_nudges_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = context.getString(R.string.channel_habit_nudges_desc)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }

        val hydration = NotificationChannel(
            CoachTemplates.CHANNEL_HYDRATION_EYE,
            context.getString(R.string.channel_hydration_eye_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = context.getString(R.string.channel_hydration_eye_desc)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }

        val watchdog = NotificationChannel(
            CoachTemplates.CHANNEL_WATCHDOG_SILENT,
            context.getString(R.string.channel_watchdog_silent_name),
            NotificationManager.IMPORTANCE_MIN
        ).apply {
            description = context.getString(R.string.channel_watchdog_silent_desc)
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_SECRET
        }

        nm.createNotificationChannels(listOf(urgent, nudges, hydration, watchdog))
    }

    fun buildWatchdogForegroundNotification(context: Context): Notification {
        ensureChannels(context)
        val openIntent = PendingIntent.getActivity(
            context,
            WATCHDOG_NOTIFICATION_ID,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getBroadcast(
            context,
            WATCHDOG_NOTIFICATION_ID + 1,
            Intent(context, ActionBroadcastReceiver::class.java).setAction(ActionBroadcastReceiver.ACTION_STOP_WATCHDOG),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(context, CoachTemplates.CHANNEL_WATCHDOG_SILENT)
            .setSmallIcon(R.drawable.ic_stat_vitalguard)
            .setContentTitle(context.getString(R.string.watchdog_running_title))
            .setContentText(context.getString(R.string.watchdog_running_body))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(openIntent)
            .addAction(0, "Pause Watchdog", stopIntent)
            .build()
    }

    fun hasNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun postCoachNudge(
        context: Context,
        nudge: CoachTemplates.RenderedCoachNudge,
        appLabel: String? = null,
        privateLockScreen: Boolean = true,
        snoozeCount: Int = 0
    ) {
        if (!hasNotificationPermission(context)) return
        ensureChannels(context)

        val notifId = (nudge.templateId.hashCode() and 0x0FFF) + 2000
        val detailedText = buildString {
            append(nudge.body)
            if (nudge.why.isNotBlank()) {
                append("\n\nWhy: ").append(nudge.why)
            }
            if (nudge.consequence.isNotBlank()) {
                append("\nRisk: ").append(nudge.consequence)
            }
            nudge.recoveryFix?.steps?.firstOrNull()?.let { firstStep ->
                append("\nQuick Fix: ").append(firstStep)
            }
        }

        val publicFallback = NotificationCompat.Builder(context, nudge.channel)
            .setSmallIcon(R.drawable.ic_stat_vitalguard)
            .setContentTitle(context.getString(R.string.notification_private_title))
            .setContentText(context.getString(R.string.notification_private_body))
            .build()

        val tapIntent = if (nudge.pauseSeconds >= 30) {
            Intent(context, PauseActivity::class.java)
        } else {
            Intent(context, MainActivity::class.java)
        }.apply {
            putExtra(EXTRA_TEMPLATE_ID, nudge.templateId)
            putExtra(EXTRA_PILLAR, nudge.pillar)
            putExtra(EXTRA_APP_LABEL, appLabel ?: "")
            putExtra(EXTRA_NOTIFICATION_ID, notifId)
            putExtra(EXTRA_RECOVERY_FIX_ID, nudge.recoveryFixId)
            putStringArrayListExtra(EXTRA_SWAP_TAGS, ArrayList(nudge.swapTags))
            putExtra(EXTRA_PAUSE_SECONDS, if (nudge.pauseSeconds > 0) nudge.pauseSeconds else 60)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val contentPending = PendingIntent.getActivity(
            context,
            notifId,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, nudge.channel)
            .setSmallIcon(R.drawable.ic_stat_vitalguard)
            .setContentTitle(nudge.title)
            .setContentText(nudge.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(detailedText))
            .setAutoCancel(true)
            .setContentIntent(contentPending)
            .setVisibility(
                if (privateLockScreen) NotificationCompat.VISIBILITY_PRIVATE
                else NotificationCompat.VISIBILITY_PUBLIC
            )
            .setPublicVersion(publicFallback)
            .setPriority(
                when (nudge.channel) {
                    CoachTemplates.CHANNEL_URGENT_CURFEW -> NotificationCompat.PRIORITY_HIGH
                    CoachTemplates.CHANNEL_HYDRATION_EYE -> NotificationCompat.PRIORITY_LOW
                    else -> NotificationCompat.PRIORITY_DEFAULT
                }
            )

        // Android notifications render up to 3 primary action buttons prominently; wire all supported actions cleanly.
        val effectiveActions = nudge.actions.filter { act ->
            if (act == CoachTemplates.ACTION_SNOOZE_10M) {
                nudge.allowSnooze && snoozeCount < nudge.maxSnoozes
            } else {
                true
            }
        }
        effectiveActions.take(3).forEachIndexed { idx, actionId ->
            val label = CoachTemplates.ACTION_LABELS[actionId] ?: actionId
            val reqCode = ACTION_REQ_BASE + (notifId - 2000) * 8 + idx
            val pending = when (actionId) {
                CoachTemplates.ACTION_PAUSE_60S -> PendingIntent.getActivity(
                    context,
                    reqCode,
                    Intent(context, PauseActivity::class.java).apply {
                        putExtra(EXTRA_TEMPLATE_ID, nudge.templateId)
                        putExtra(EXTRA_PILLAR, nudge.pillar)
                        putExtra(EXTRA_APP_LABEL, appLabel ?: "")
                        putExtra(EXTRA_NOTIFICATION_ID, notifId)
                        putExtra(EXTRA_RECOVERY_FIX_ID, nudge.recoveryFixId)
                        putStringArrayListExtra(EXTRA_SWAP_TAGS, ArrayList(nudge.swapTags))
                        putExtra(EXTRA_PAUSE_SECONDS, if (nudge.pauseSeconds > 0) nudge.pauseSeconds else 60)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                CoachTemplates.ACTION_LOG_SLIP_FIX -> PendingIntent.getActivity(
                    context,
                    reqCode,
                    Intent(context, RecoveryFixActivity::class.java).apply {
                        putExtra(EXTRA_TEMPLATE_ID, nudge.templateId)
                        putExtra(EXTRA_PILLAR, nudge.pillar)
                        putExtra(EXTRA_NOTIFICATION_ID, notifId)
                        putExtra(EXTRA_RECOVERY_FIX_ID, nudge.recoveryFixId)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                else -> {
                    val broadcastAction = when (actionId) {
                        CoachTemplates.ACTION_DONE -> ActionBroadcastReceiver.ACTION_DONE
                        CoachTemplates.ACTION_WATER_FIRST -> ActionBroadcastReceiver.ACTION_WATER_FIRST
                        else -> ActionBroadcastReceiver.ACTION_SNOOZE_10M
                    }
                    PendingIntent.getBroadcast(
                        context,
                        reqCode,
                        Intent(context, ActionBroadcastReceiver::class.java).apply {
                            action = broadcastAction
                            putExtra(EXTRA_TEMPLATE_ID, nudge.templateId)
                            putExtra(EXTRA_PILLAR, nudge.pillar)
                            putExtra(EXTRA_NOTIFICATION_ID, notifId)
                            putExtra(EXTRA_RECOVERY_FIX_ID, nudge.recoveryFixId)
                        },
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                }
            }
            builder.addAction(0, label, pending)
        }

        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build())
        } catch (_: SecurityException) {
            // Permission revoked mid-session
        }
    }
}
