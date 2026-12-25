package com.edith.voice

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.edith.MainActivity
import com.edith.R
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.concurrent.atomic.AtomicInteger

class EdithNotifyModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val notifSeq = AtomicInteger(2000)

    override fun getName(): String = "EdithNotify"

    private fun ensureChannels(nm: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val alerts = NotificationChannel(
                CHANNEL_ALERTS,
                "EDITH Tasks & Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Task timers, reminders, focus sessions, and urgent alerts"
                enableVibration(true)
            }
            val updates = NotificationChannel(
                CHANNEL_UPDATES,
                "EDITH Updates",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Short status and summary notifications"
            }
            nm.createNotificationChannel(alerts)
            nm.createNotificationChannel(updates)
        }
    }

    @ReactMethod
    fun showNotification(title: String, body: String?, level: String?, promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = ContextCompat.checkSelfPermission(
                    reactContext,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
                if (!granted) {
                    promise.resolve(false)
                    return
                }
            }

            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannels(nm)

            val isUrgent = level == "alert" || level == "warn"
            val channelId = if (isUrgent) CHANNEL_ALERTS else CHANNEL_UPDATES

            val intent = Intent(reactContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
            val pendingIntent = PendingIntent.getActivity(reactContext, 0, intent, piFlags)

            val shortTitle = title.trim().take(48).ifEmpty { "EDITH" }
            val shortBody = (body ?: "").trim().take(120)

            val notif = NotificationCompat.Builder(reactContext, channelId)
                .setSmallIcon(R.mipmap.ic_launcher_round)
                .setContentTitle(shortTitle)
                .setContentText(shortBody)
                .setPriority(
                    if (isUrgent) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT
                )
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            nm.notify(notifSeq.incrementAndGet(), notif)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    companion object {
        const val CHANNEL_ALERTS = "edith_alerts"
        const val CHANNEL_UPDATES = "edith_updates"
    }
}
