package com.treinomd.app

import android.app.KeyguardManager
import android.content.Context
import android.os.PowerManager
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Thread-safe tracker shared between MainActivity, AndroidBridge, and RestTimerService
 * to coordinate foreground visibility, native alert deduplication, and notification skip actions.
 */
object AppForegroundTracker {

    private val activityResumed = AtomicBoolean(false)
    private val lastNativeAlertEndAt = AtomicLong(0L)
    private val pendingSkipRest = AtomicBoolean(false)
    private val skipRestListener = AtomicReference<(() -> Unit)?>(null)

    fun setActivityResumed(resumed: Boolean) {
        activityResumed.set(resumed)
    }

    fun isActivityResumed(): Boolean = activityResumed.get()

    fun isForegroundAndUnlocked(context: Context): Boolean {
        if (!activityResumed.get()) return false
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val isInteractive = powerManager?.isInteractive ?: true
        val keyguardManager = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        val isLocked = keyguardManager?.isKeyguardLocked ?: false
        return isInteractive && !isLocked
    }

    fun markNativeAlerted(endAtMs: Long) {
        if (endAtMs > 0L) {
            lastNativeAlertEndAt.set(endAtMs)
        }
    }

    @Synchronized
    fun tryClaimRestAlert(endAtMs: Long): Boolean {
        if (endAtMs <= 0L) return true
        val last = lastNativeAlertEndAt.get()
        if (last > 0L && kotlin.math.abs(last - endAtMs) <= 2500L) {
            return false
        }
        lastNativeAlertEndAt.set(endAtMs)
        return true
    }

    fun wasNativeAlerted(endAtMs: Long): Boolean {
        if (endAtMs <= 0L) return false
        val last = lastNativeAlertEndAt.get()
        return last > 0L && kotlin.math.abs(last - endAtMs) <= 2500L
    }

    fun setSkipRestListener(listener: (() -> Unit)?) {
        skipRestListener.set(listener)
    }

    fun requestSkipRest() {
        val listener = skipRestListener.get()
        if (activityResumed.get() && listener != null) {
            listener.invoke()
        } else {
            pendingSkipRest.set(true)
        }
    }

    fun consumePendingSkipRest(): Boolean = pendingSkipRest.getAndSet(false)
}
