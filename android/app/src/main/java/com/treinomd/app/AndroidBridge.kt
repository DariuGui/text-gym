package com.treinomd.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.widget.Toast
import org.json.JSONArray

/**
 * Non-blocking JavaScript bridge exposed to the packaged WebView as `window.TreinoAndroid`.
 */
class AndroidBridge(private val activity: MainActivity) {

    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun onAppReady() {
        mainHandler.post { activity.onWebAppReady() }
    }

    @JavascriptInterface
    fun setKeepScreenOn(on: Boolean) {
        mainHandler.post { activity.setKeepScreenOnEnabled(on) }
    }

    @JavascriptInterface
    fun vibrate(patternJson: String) {
        val pattern = parsePattern(patternJson)
        if (pattern.isNotEmpty()) {
            RestAudioFeedback.vibrate(activity.applicationContext, pattern)
        }
    }

    @JavascriptInterface
    fun playRestBeep() {
        RestAudioFeedback.playRestBeep(activity.applicationContext)
    }

    @JavascriptInterface
    fun copyText(text: String): Boolean {
        mainHandler.post {
            try {
                val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    ?: return@post
                val clip = ClipData.newPlainText("Treino MD", text)
                clipboard.setPrimaryClip(clip)
            } catch (_: Throwable) {
            }
        }
        return true
    }

    @JavascriptInterface
    fun saveTextFile(filename: String, mimeType: String, text: String) {
        val safeName = filename.trim().ifBlank { "treino-md-backup.json" }
        val safeMime = mimeType.trim().ifBlank { "application/json" }
        mainHandler.post { activity.launchSaveTextFile(safeName, safeMime, text) }
    }

    @JavascriptInterface
    fun scheduleRestTimer(endAtMsStr: String, nextLabel: String, nextTarget: String, soundEnabled: Boolean) {
        val endAtMs = endAtMsStr.trim().toLongOrNull() ?: return
        if (endAtMs <= System.currentTimeMillis()) {
            RestTimerService.cancel(activity.applicationContext)
            return
        }
        RestTimerService.start(
            context = activity.applicationContext,
            endAtMs = endAtMs,
            nextLabel = nextLabel,
            nextTarget = nextTarget,
            soundEnabled = soundEnabled
        )
    }

    @JavascriptInterface
    fun cancelRestTimer() {
        RestTimerService.cancel(activity.applicationContext)
    }

    @JavascriptInterface
    fun wasRestAlertedNatively(endAtMsStr: String): Boolean {
        val endAtMs = endAtMsStr.trim().toLongOrNull() ?: return false
        return AppForegroundTracker.wasNativeAlerted(endAtMs)
    }

    @JavascriptInterface
    fun tryClaimRestAlert(endAtMsStr: String): Boolean {
        val endAtMs = endAtMsStr.trim().toLongOrNull() ?: return true
        return AppForegroundTracker.tryClaimRestAlert(endAtMs)
    }

    @JavascriptInterface
    fun areNotificationsEnabled(): Boolean = activity.areNotificationsEnabled()

    @JavascriptInterface
    fun requestNotificationPermission() {
        mainHandler.post { activity.requestOrOpenNotificationSettings() }
    }

    @JavascriptInterface
    fun toast(msg: String) {
        val clean = msg.trim()
        if (clean.isEmpty()) return
        mainHandler.post {
            Toast.makeText(activity, clean, Toast.LENGTH_SHORT).show()
        }
    }

    private fun parsePattern(patternJson: String): LongArray {
        val trimmed = patternJson.trim()
        if (trimmed.isEmpty()) return RestAudioFeedback.DEFAULT_PATTERN
        val single = trimmed.toLongOrNull()
        if (single != null) return longArrayOf(single.coerceAtLeast(0L))
        return try {
            val arr = JSONArray(trimmed)
            LongArray(arr.length()) { idx -> arr.optLong(idx, 0L).coerceAtLeast(0L) }
        } catch (_: Throwable) {
            RestAudioFeedback.DEFAULT_PATTERN
        }
    }
}
