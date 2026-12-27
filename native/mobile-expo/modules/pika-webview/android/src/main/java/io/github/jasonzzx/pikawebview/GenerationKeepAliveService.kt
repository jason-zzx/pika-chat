package io.github.jasonzzx.pikawebview

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Short-lived foreground service that keeps the process unfrozen while a reply is actively streaming after the
 * user leaves the app. Stops as soon as the reply finishes, the user returns to the app, the task is swiped away,
 * or the OS short-service window (3 minutes on Android 14+) expires.
 */
class GenerationKeepAliveService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val res = PikaLocale.localizedContext(this)
    val notification = NotificationCompat.Builder(this, PikaNotifications.CHANNEL_STREAMING)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(res.getString(R.string.pika_streaming_title))
      .setContentText(res.getString(R.string.pika_streaming_body))
      .setOngoing(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setContentIntent(PikaNotifications.pendingIntent(this, 0, PikaNotifications.launchIntent(this)))
      .build()
    ServiceCompat.startForeground(
      this,
      NOTIFICATION_ID,
      notification,
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE,
    )
    isPromoted = true
    if (!isRequested) stopSelf(startId)
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int) = stopSelf(startId)

  override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()

  companion object {
    private const val NOTIFICATION_ID = 1001

    private var isRequested = false
    private var isPromoted = false

    fun start(context: Context) {
      isRequested = true
      isPromoted = false
      try {
        ContextCompat.startForegroundService(context, Intent(context, GenerationKeepAliveService::class.java))
      } catch (_: IllegalStateException) {
        // Android 12+ throws ForegroundServiceStartNotAllowedException (an IllegalStateException) if the process
        // already left the foreground window before this call ran.
      }
    }

    fun stop(context: Context) {
      isRequested = false
      // Android ends the app if a service is stopped between startForegroundService and startForeground. Until
      // then, onStartCommand sees the flag and stops by itself.
      if (isPromoted) context.stopService(Intent(context, GenerationKeepAliveService::class.java))
    }
  }
}
