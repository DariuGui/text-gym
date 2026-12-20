package com.treinomd.app

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * Plays the bundled `res/raw/rest_done.wav` cue and handles API-compatible vibration patterns.
 */
object RestAudioFeedback {

    val DEFAULT_PATTERN = longArrayOf(250L, 120L, 250L, 120L, 400L)

    fun playRestBeep(context: Context) {
        val appContext = context.applicationContext
        var player: MediaPlayer? = null
        try {
            val afd = appContext.resources.openRawResourceFd(R.raw.rest_done) ?: return
            player = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                afd.close()
                setOnCompletionListener { mp ->
                    try {
                        mp.release()
                    } catch (_: Throwable) {
                    }
                }
                setOnErrorListener { mp, _, _ ->
                    try {
                        mp.release()
                    } catch (_: Throwable) {
                    }
                    true
                }
                prepare()
                start()
            }
        } catch (_: Throwable) {
            try {
                player?.release()
            } catch (_: Throwable) {
            }
        }
    }

    @Suppress("DEPRECATION")
    fun vibrate(context: Context, webPattern: LongArray) {
        val sanitized = webPattern.filter { it >= 0L }.toLongArray()
        if (sanitized.isEmpty()) return

        val vibrator: Vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            manager?.defaultVibrator ?: return
        } else {
            (context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator) ?: return
        }

        if (!vibrator.hasVibrator()) return

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val effect = if (sanitized.size == 1) {
                    val duration = sanitized[0].coerceAtLeast(1L)
                    VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE)
                } else {
                    // Web Vibration API starts vibrating immediately, whereas Android waveforms start with a delay.
                    val androidTimings = LongArray(sanitized.size + 1)
                    androidTimings[0] = 0L
                    System.arraycopy(sanitized, 0, androidTimings, 1, sanitized.size)
                    VibrationEffect.createWaveform(androidTimings, -1)
                }
                vibrator.vibrate(effect)
            } else {
                if (sanitized.size == 1) {
                    vibrator.vibrate(sanitized[0].coerceAtLeast(1L))
                } else {
                    val androidTimings = LongArray(sanitized.size + 1)
                    androidTimings[0] = 0L
                    System.arraycopy(sanitized, 0, androidTimings, 1, sanitized.size)
                    vibrator.vibrate(androidTimings, -1)
                }
            }
        } catch (_: Throwable) {
        }
    }

    fun playCompletionAlert(context: Context, soundEnabled: Boolean) {
        vibrate(context, DEFAULT_PATTERN)
        if (soundEnabled) {
            playRestBeep(context)
        }
    }
}
