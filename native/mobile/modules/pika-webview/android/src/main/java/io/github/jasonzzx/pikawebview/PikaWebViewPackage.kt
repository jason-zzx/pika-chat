package io.github.jasonzzx.pikawebview

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Receives notification taps before React Native is ready: it drops `onNewIntent` while its context is loading,
 * which is the case when a tap restores a task whose process Android had closed. Autolinking finds this class by
 * the import of `Package`.
 */
class PikaWebViewPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(
      object : ReactActivityLifecycleListener {
        override fun onCreate(activity: Activity, savedInstanceState: Bundle?) =
          PikaNotifications.onLaunchIntent(activity)

        override fun onNewIntent(intent: Intent?): Boolean = PikaNotifications.onNewIntent(intent)
      },
    )
}
