package io.github.jasonzzx.pikawebview

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import expo.modules.interfaces.permissions.Permissions

/** Whether the user is in the app and whether the chat page is following a reply. UI thread only. */
object PikaRuntimeState {
  var isActivityInForeground = true

  var isGenerating = false
    private set

  fun setGenerating(context: Context, active: Boolean) {
    isGenerating = active
    if (!active) GenerationKeepAliveService.stop(context)
  }
}

data class NotificationTap(val serverId: String, val path: String)

/** Reply and approval notifications of the chat page, and the taps on them. UI thread only. */
object PikaNotifications {
  const val CHANNEL_STREAMING = "streaming"
  private const val CHANNEL_REPLIES = "replies"
  private const val EXTRA_NOTIF_ID = "pika_notif_id"
  private const val EXTRA_SERVER_ID = "pika_server_id"
  private const val EXTRA_PATH = "pika_path"
  private const val PREF_ASKED = "asked_notif"
  private const val PREF_ENABLED = "notifications_enabled"
  private const val PREF_LAST_LAUNCH = "last_launch_notif_id"

  private var pendingTap: NotificationTap? = null

  fun isEnabled(context: Context): Boolean = PikaPrefs.get(context, PREF_ENABLED) != "false"

  fun createChannels(context: Context) {
    val res = PikaLocale.localizedContext(context)
    val replies = NotificationChannel(
      CHANNEL_REPLIES,
      res.getString(R.string.pika_channel_replies),
      NotificationManager.IMPORTANCE_DEFAULT,
    ).apply { description = res.getString(R.string.pika_channel_replies_desc) }
    val streaming = NotificationChannel(
      CHANNEL_STREAMING,
      res.getString(R.string.pika_channel_streaming),
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = res.getString(R.string.pika_channel_streaming_desc)
      setShowBadge(false)
    }
    context.getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(replies, streaming))
  }

  /** Asks once per installation, as the Capacitor app does under the same key. */
  fun askPermissionOnce(context: Context, permissions: Permissions) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val prefs = PikaPrefs.prefs(context)
    if (prefs.getBoolean(PREF_ASKED, false)) return
    prefs.edit().putBoolean(PREF_ASKED, true).apply()
    permissions.askForPermissions({}, Manifest.permission.POST_NOTIFICATIONS)
  }

  fun postReply(context: Context, serverId: String, title: String, body: String, path: String) {
    // Not the page's own focus: the Hub, native sheets and settings take the focus from the chat page.
    if (PikaRuntimeState.isActivityInForeground || !isEnabled(context)) return
    // Unique across process restarts, so a new notification never replaces an older one's intent.
    val id = System.currentTimeMillis().toInt()
    val tap = launchIntent(context)
      .putExtra(EXTRA_NOTIF_ID, id)
      .putExtra(EXTRA_SERVER_ID, serverId)
      .putExtra(EXTRA_PATH, path)
    val notification = NotificationCompat.Builder(context, CHANNEL_REPLIES)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(title)
      .setContentText(body)
      .setAutoCancel(true)
      .setContentIntent(pendingIntent(context, id, tap))
      .build()
    context.getSystemService(NotificationManager::class.java).notify(id, notification)
  }

  fun launchIntent(context: Context): Intent =
    Intent(Intent.ACTION_MAIN)
      .setComponent(context.packageManager.getLaunchIntentForPackage(context.packageName)!!.component)
      .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)

  fun pendingIntent(context: Context, requestCode: Int, intent: Intent): PendingIntent =
    PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /**
   * Android starts a task it has closed in the background with the intent that first launched it, which may be a
   * notification tapped long ago, so each notification counts as a launch only once.
   */
  fun onLaunchIntent(activity: Activity) {
    val tap = readTap(activity.intent) ?: return
    val id = activity.intent.getIntExtra(EXTRA_NOTIF_ID, 0)
    val prefs = PikaPrefs.prefs(activity)
    if (prefs.getInt(PREF_LAST_LAUNCH, 0) == id) return
    prefs.edit().putInt(PREF_LAST_LAUNCH, id).apply()
    pendingTap = tap
  }

  /** Always a real tap. It must not touch the stored id, or the intent that launched the task would count again. */
  fun onNewIntent(intent: Intent?): Boolean {
    pendingTap = readTap(intent) ?: return false
    return true
  }

  fun takePendingTap(): NotificationTap? = pendingTap.also { pendingTap = null }

  // The activity is exported: extras may come from another app.
  private fun readTap(intent: Intent?): NotificationTap? {
    val serverId = intent?.getStringExtra(EXTRA_SERVER_ID) ?: return null
    val path = intent.getStringExtra(EXTRA_PATH)?.takeIf { it.startsWith("/") } ?: return null
    return NotificationTap(serverId, path)
  }
}
