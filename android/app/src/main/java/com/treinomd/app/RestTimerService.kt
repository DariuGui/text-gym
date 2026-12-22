package com.treinomd.app

import android.Manifest
import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Foreground service that keeps the rest countdown accurate with a locked screen,
 * exposes a "Pular" notification action, and deduplicates completion alerts against the WebView.
 */
class RestTimerService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var finishRunnable: Runnable? = null
    private var currentEndAtMs: Long = 0L
    private var currentSoundEnabled: Boolean = true
    private var currentNextLabel: String = ""
    private var currentNextTarget: String = ""

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> handleStart(intent)
            ACTION_CANCEL -> cancelTimerAndStop()
            ACTION_SKIP_FROM_NOTIFICATION -> {
                AppForegroundTracker.requestSkipRest()
                cancelTimerAndStop()
            }
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        clearScheduledCallback()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun handleStart(intent: Intent) {
        val endAtMs = intent.getLongExtra(EXTRA_END_AT_MS, 0L)
        val remainingMs = endAtMs - System.currentTimeMillis()
        if (endAtMs <= 0L || remainingMs <= 0L) {
            cancelTimerAndStop()
            return
        }

        currentEndAtMs = endAtMs
        currentNextLabel = intent.getStringExtra(EXTRA_NEXT_LABEL).orEmpty().trim()
        currentNextTarget = intent.getStringExtra(EXTRA_NEXT_TARGET).orEmpty().trim()
        currentSoundEnabled = intent.getBooleanExtra(EXTRA_SOUND_ENABLED, true)

        cancelDoneNotification()
        acquireBoundedWakeLock(remainingMs)

        val ongoingNotification = buildOngoingNotification(endAtMs, currentNextLabel, currentNextTarget)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceCompat.startForeground(
                    this,
                    NOTIF_ID_ONGOING,
                    ongoingNotification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIF_ID_ONGOING, ongoingNotification)
            }
        } catch (_: SecurityException) {
            // Continue with in-process timer even if notification FGS permission is restricted.
        } catch (e: Throwable) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                e is ForegroundServiceStartNotAllowedException
            ) {
                cancelTimerAndStop()
                return
            }
            cancelTimerAndStop()
            return
        }

        clearScheduledCallback()
        val runnable = Runnable { onTimerFinished(endAtMs) }
        finishRunnable = runnable
        handler.postDelayed(runnable, remainingMs)
    }

    private fun onTimerFinished(expectedEndAtMs: Long) {
        if (expectedEndAtMs != currentEndAtMs) return

        val claimed = AppForegroundTracker.tryClaimRestAlert(expectedEndAtMs)
        if (claimed) {
            val foregroundUnlocked = AppForegroundTracker.isForegroundAndUnlocked(this)
            val canNotify = canPostNotifications()

            if (!foregroundUnlocked && canNotify) {
                postDoneNotification(currentNextLabel, currentNextTarget, currentSoundEnabled)
            } else {
                RestAudioFeedback.playCompletionAlert(this, currentSoundEnabled)
            }
        }

        stopForegroundCompat()
        releaseWakeLock()
        currentEndAtMs = 0L
        stopSelf()
    }

    private fun cancelTimerAndStop() {
        clearScheduledCallback()
        currentEndAtMs = 0L
        stopForegroundCompat()
        releaseWakeLock()
        stopSelf()
    }

    private fun clearScheduledCallback() {
        finishRunnable?.let { handler.removeCallbacks(it) }
        finishRunnable = null
    }

    private fun acquireBoundedWakeLock(remainingMs: Long) {
        releaseWakeLock()
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            val timeoutMs = (remainingMs + 5_000L).coerceAtMost(MAX_WAKELOCK_MS)
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$packageName:RestTimer").apply {
                setReferenceCounted(false)
                acquire(timeoutMs)
            }
        } catch (_: Throwable) {
            wakeLock = null
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let { wl ->
                if (wl.isHeld) wl.release()
            }
        } catch (_: Throwable) {
        } finally {
            wakeLock = null
        }
    }

    private fun stopForegroundCompat() {
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
        }
    }

    private fun cancelDoneNotification() {
        try {
            NotificationManagerCompat.from(this).cancel(NOTIF_ID_DONE)
        } catch (_: Throwable) {
        }
    }

    private fun canPostNotifications(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return false
        }
        return NotificationManagerCompat.from(this).areNotificationsEnabled()
    }

    private fun buildContentPendingIntent(): PendingIntent {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            REQ_OPEN_APP,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildSkipPendingIntent(): PendingIntent {
        val skipIntent = Intent(this, RestTimerService::class.java).apply {
            action = ACTION_SKIP_FROM_NOTIFICATION
        }
        return PendingIntent.getService(
            this,
            REQ_SKIP_REST,
            skipIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildOngoingNotification(endAtMs: Long, nextLabel: String, nextTarget: String): Notification {
        val text = listOf(nextLabel, nextTarget)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
            .ifBlank { getString(R.string.rest_ongoing_title) }

        return NotificationCompat.Builder(this, CHANNEL_ONGOING)
            .setSmallIcon(R.drawable.ic_stat_timer)
            .setContentTitle(getString(R.string.rest_ongoing_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setWhen(endAtMs)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(buildContentPendingIntent())
            .addAction(0, getString(R.string.rest_action_skip), buildSkipPendingIntent())
            .build()
    }

    private fun postDoneNotification(nextLabel: String, nextTarget: String, soundEnabled: Boolean) {
        val channelId = if (soundEnabled) CHANNEL_ALERT_SOUND else CHANNEL_ALERT_SILENT
        val text = listOf(nextLabel, nextTarget)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
            .ifBlank { getString(R.string.rest_done_title) }

        val builder = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_stat_timer)
            .setContentTitle(getString(R.string.rest_done_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setVibrate(longArrayOf(0L, 250L, 120L, 250L, 120L, 400L))
            .setContentIntent(buildContentPendingIntent())

        if (soundEnabled) {
            val soundUri = Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://$packageName/${R.raw.rest_done}")
            builder.setSound(soundUri)
        } else {
            builder.setSound(null)
        }

        try {
            NotificationManagerCompat.from(this).notify(NOTIF_ID_DONE, builder.build())
        } catch (_: SecurityException) {
        }
    }

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val ongoing = NotificationChannel(
            CHANNEL_ONGOING,
            getString(R.string.channel_rest_ongoing_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.channel_rest_ongoing_desc)
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
        }

        val soundUri = Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://$packageName/${R.raw.rest_done}")
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val alertSound = NotificationChannel(
            CHANNEL_ALERT_SOUND,
            getString(R.string.channel_rest_alert_sound_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = getString(R.string.channel_rest_alert_sound_desc)
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 250L, 120L, 250L, 120L, 400L)
            setSound(soundUri, audioAttrs)
        }

        val alertSilent = NotificationChannel(
            CHANNEL_ALERT_SILENT,
            getString(R.string.channel_rest_alert_silent_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = getString(R.string.channel_rest_alert_silent_desc)
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 250L, 120L, 250L, 120L, 400L)
            setSound(null, null)
        }

        manager.createNotificationChannels(listOf(ongoing, alertSound, alertSilent))
    }

    companion object {
        const val ACTION_START = "com.treinomd.app.action.START_REST"
        const val ACTION_CANCEL = "com.treinomd.app.action.CANCEL_REST"
        const val ACTION_SKIP_FROM_NOTIFICATION = "com.treinomd.app.action.SKIP_REST"

        const val EXTRA_END_AT_MS = "extra_end_at_ms"
        const val EXTRA_NEXT_LABEL = "extra_next_label"
        const val EXTRA_NEXT_TARGET = "extra_next_target"
        const val EXTRA_SOUND_ENABLED = "extra_sound_enabled"

        const val CHANNEL_ONGOING = "treino_rest_ongoing"
        const val CHANNEL_ALERT_SOUND = "treino_rest_alert_sound"
        const val CHANNEL_ALERT_SILENT = "treino_rest_alert_silent"

        private const val NOTIF_ID_ONGOING = 1001
        private const val NOTIF_ID_DONE = 1002
        private const val REQ_OPEN_APP = 2001
        private const val REQ_SKIP_REST = 2002
        private const val MAX_WAKELOCK_MS = 30 * 60 * 1000L

        fun start(
            context: Context,
            endAtMs: Long,
            nextLabel: String,
            nextTarget: String,
            soundEnabled: Boolean
        ) {
            val intent = Intent(context, RestTimerService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_END_AT_MS, endAtMs)
                putExtra(EXTRA_NEXT_LABEL, nextLabel)
                putExtra(EXTRA_NEXT_TARGET, nextTarget)
                putExtra(EXTRA_SOUND_ENABLED, soundEnabled)
            }
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (e: Throwable) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    e is ForegroundServiceStartNotAllowedException
                ) {
                    return
                }
            }
        }

        fun cancel(context: Context) {
            val intent = Intent(context, RestTimerService::class.java).apply {
                action = ACTION_CANCEL
            }
            try {
                context.stopService(intent)
            } catch (_: Throwable) {
            }
        }

        fun cancelDoneNotification(context: Context) {
            try {
                NotificationManagerCompat.from(context).cancel(NOTIF_ID_DONE)
            } catch (_: Throwable) {
            }
        }
    }
}
