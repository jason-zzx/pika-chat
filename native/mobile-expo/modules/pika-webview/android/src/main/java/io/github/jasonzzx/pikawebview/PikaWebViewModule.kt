package io.github.jasonzzx.pikawebview

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.webkit.CookieManager
import androidx.core.view.WindowCompat
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

internal fun cookiesFor(origin: String): CookieManager =
  ProfileStore.getInstance().getOrCreateProfile(origin).cookieManager

class PikaWebViewModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("PikaWebView")

    Events("onNotificationTap")

    OnCreate {
      listOf("camera", "preview", "open", "share", "download").forEach { PikaHttpFetch.clearCacheDir(context, it) }
      PikaNotifications.createChannels(context)
      // Left over when the app was swiped away or killed with a temporary chat open.
      appContext.mainQueue.launch { PikaTemporaryTopic.flush(context) }
    }

    OnActivityEntersForeground {
      PikaRuntimeState.isActivityInForeground = true
      GenerationKeepAliveService.stop(context)
      McpOAuthRegistry.onCustomTabReturn()
    }

    OnActivityEntersBackground {
      PikaRuntimeState.isActivityInForeground = false
      ChatPage.flushCookies()
      val activity = appContext.currentActivity ?: return@OnActivityEntersBackground
      if (PikaRuntimeState.isGenerating && !activity.isChangingConfigurations && !activity.isFinishing) {
        GenerationKeepAliveService.start(activity)
      }
    }

    OnNewIntent { intent ->
      if (intent.action == Intent.ACTION_VIEW) {
        intent.dataString?.let(McpOAuthRegistry::receive)
        return@OnNewIntent
      }
      // PikaWebViewPackage has stored the tap already. While JS is still starting, nobody listens and its first
      // `takePendingNotification` finds the tap.
      sendEvent("onNotificationTap")
    }

    // Prevent singleton ChatPage from retaining a destroyed Activity. Not sent when Android recreates the Activity,
    // e.g. for a new locale or density; `ChatPage.open` handles that.
    OnActivityDestroys {
      PikaFileChooser.cancel()
      ChatPage.close()
    }

    OnActivityResult { activity, payload ->
      PikaFileChooser.onActivityResult(payload.requestCode, payload.resultCode, payload.data)
      PikaFileTransfer.onActivityResult(activity, payload.requestCode, payload.data)
    }

    Function("isWebViewSupported") {
      listOf(
        WebViewFeature.WEB_MESSAGE_LISTENER,
        WebViewFeature.DOCUMENT_START_SCRIPT,
        WebViewFeature.MULTI_PROFILE,
        WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER,
      ).all(WebViewFeature::isFeatureSupported)
    }

    AsyncFunction("takePendingNotification") {
      PikaNotifications.takePendingTap()?.let { mapOf("serverId" to it.serverId, "path" to it.path) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("needsLanPermission") Coroutine { host: String ->
      withContext(Dispatchers.IO) { PikaLanPermission.isNeeded(context, host) }
    }

    AsyncFunction("flushTemporaryTopic") Coroutine { ->
      val request = withContext(Dispatchers.Main) { PikaTemporaryTopic.flush(context) }
      withTimeoutOrNull(PikaTemporaryTopic.TIMEOUT_MS.toLong()) { request?.join() }
    }

    AsyncFunction("getCookie") { origin: String ->
      cookiesFor(origin).getCookie(origin)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setCookies") { origin: String, values: List<String> ->
      val manager = cookiesFor(origin)
      values.forEach { manager.setCookie(origin, it) }
      manager.flush()
    }.runOnQueue(Queues.MAIN)

    // Never call ProfileStore.deleteProfile on an active/loaded profile (it throws);
    // clear its cookies and WebStorage instead, matching PikaHostPlugin.clearOriginData.
    AsyncFunction("clearProfile") { origin: String ->
      if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return@AsyncFunction
      val store = ProfileStore.getInstance()
      // A server that was never connected has no profile, and for those `getProfile` may return an object that
      // throws when used instead of null.
      if (origin !in store.allProfileNames) return@AsyncFunction
      val profile = store.getOrCreateProfile(origin)
      profile.cookieManager.removeAllCookies(null)
      profile.cookieManager.flush()
      profile.webStorage.deleteAllData()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("closeChatPage") {
      ChatPage.close()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getPref") { key: String ->
      PikaPrefs.get(context, key)
    }

    AsyncFunction("setPref") { key: String, value: String? ->
      PikaPrefs.set(context, key, value)
    }

    AsyncFunction("resolveFileChooser") { requestId: Int, mode: String ->
      PikaFileChooser.resolve(appContext.currentActivity, requestId, mode)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancelFileChooser") { requestId: Int ->
      PikaFileChooser.cancel(requestId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setSystemBarsStyle") { dark: Boolean, backgroundColor: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction
      val window = activity.window ?: return@AsyncFunction
      val decor = window.decorView
      runCatching { decor.setBackgroundColor(Color.parseColor(backgroundColor)) }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        window.isNavigationBarContrastEnforced = false
      }
      WindowCompat.getInsetsController(window, decor).apply {
        isAppearanceLightStatusBars = !dark
        isAppearanceLightNavigationBars = !dark
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("fetchPreviewImage") Coroutine { origin: String, url: String, filename: String ->
      val cookie = withContext(Dispatchers.Main) { cookiesFor(origin).getCookie(origin) }
      withContext(Dispatchers.IO) {
        PikaHttpFetch.downloadToCache(context, origin, url, "preview", filename, cookie).file.absolutePath
      }
    }

    AsyncFunction("copyImageToClipboard") { filePath: String ->
      PikaFileTransfer.copyImage(context, File(filePath))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("saveLocalFile") { filePath: String ->
      PikaFileTransfer.saveLocalFile(appContext.throwingActivity, File(filePath))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("shareLocalFile") { filePath: String ->
      PikaFileTransfer.share(appContext.throwingActivity, File(filePath))
    }.runOnQueue(Queues.MAIN)

    View(PikaWebView::class) {
      Events("onMessage", "onLocation", "onFail", "onFileChooserRequest")
      Prop("pageRole") { view: PikaWebView, role: String -> view.setRoleProp(role) }
      Prop("origin") { view: PikaWebView, origin: String -> view.setOriginProp(origin) }
      Prop("serverId") { view: PikaWebView, serverId: String? -> view.serverId = serverId ?: "" }
      Prop("path") { view: PikaWebView, path: String -> view.setPathProp(path) }
      Prop("script") { view: PikaWebView, script: String -> view.script = script }
      Prop("topInsetColor") { view: PikaWebView, color: String? -> view.topInsetColor = color ?: "" }
      Prop("dynamicCss") { view: PikaWebView, css: String? -> view.dynamicCss = css ?: "" }
      OnViewDidUpdateProps { view: PikaWebView -> view.update() }
      OnViewDestroys { view: PikaWebView -> view.release() }
      AsyncFunction("postMessage") { view: PikaWebView, message: String -> view.postMessage(message) }
      AsyncFunction("reload") { view: PikaWebView -> view.reload() }
      AsyncFunction("navigate") { view: PikaWebView, path: String, searchHitQueueJson: String? ->
        view.navigate(path, searchHitQueueJson)
      }
    }

    View(PikaSwipeDeck::class) {
      Events("onOpenChange")
      Prop("open") { view: PikaSwipeDeck, open: Boolean -> view.setOpenProp(open) }
      Prop("swipeEnabled") { view: PikaSwipeDeck, enabled: Boolean? ->
        view.swipeEnabled = enabled ?: true
      }
      Prop("requireWebSwipeOptIn") { view: PikaSwipeDeck, required: Boolean? ->
        view.requireWebSwipeOptIn = required ?: true
      }
    }

    View(PikaImageZoomView::class) {
      Events("onTap", "onDismissDrag", "onDismiss", "onError")
      Prop("filePath") { view: PikaImageZoomView, path: String -> view.setFilePathProp(path) }
    }
  }
}
