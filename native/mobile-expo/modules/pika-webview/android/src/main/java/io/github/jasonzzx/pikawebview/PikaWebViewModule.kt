package io.github.jasonzzx.pikawebview

import android.graphics.Color
import android.os.Build
import android.webkit.CookieManager
import androidx.core.view.WindowCompat
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun cookiesFor(origin: String): CookieManager =
  ProfileStore.getInstance().getOrCreateProfile(origin).cookieManager

class PikaWebViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PikaWebView")

    OnCreate {
      PikaFileChooser.clearCameraCache(appContext.currentActivity)
      (appContext.reactContext ?: appContext.currentActivity)?.let(PikaPreviewImage::clearCache)
    }

    // Prevent singleton ChatPage from retaining a destroyed Activity across
    // locale/density configuration rebuilds.
    OnActivityDestroys {
      PikaFileChooser.cancel()
      PikaFileChooser.clearCameraCache(appContext.currentActivity)
      ChatPage.close()
    }

    OnActivityResult { _, payload ->
      PikaFileChooser.onActivityResult(payload.requestCode, payload.resultCode, payload.data)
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
      val profile = ProfileStore.getInstance().getProfile(origin) ?: return@AsyncFunction
      profile.cookieManager.removeAllCookies(null)
      profile.cookieManager.flush()
      profile.webStorage.deleteAllData()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("closeChatPage") {
      ChatPage.close()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getPref") { key: String ->
      PikaPrefs.get(appContext.reactContext ?: appContext.throwingActivity, key)
    }

    AsyncFunction("setPref") { key: String, value: String? ->
      PikaPrefs.set(appContext.reactContext ?: appContext.throwingActivity, key, value)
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
      val ctx = appContext.reactContext ?: appContext.throwingActivity
      val cookie = withContext(Dispatchers.Main) { cookiesFor(origin).getCookie(origin) }
      withContext(Dispatchers.IO) {
        PikaPreviewImage.fetch(ctx, origin, url, filename, cookie)
      }
    }

    AsyncFunction("copyImageToClipboard") { filePath: String, filename: String ->
      val ctx = appContext.reactContext ?: appContext.throwingActivity
      PikaPreviewImage.copyToClipboard(ctx, filePath, filename)
    }.runOnQueue(Queues.MAIN)

    View(PikaWebView::class) {
      Events("onMessage", "onLocation", "onFail", "onFileChooserRequest")
      Prop("pageRole") { view: PikaWebView, role: String -> view.setRoleProp(role) }
      Prop("origin") { view: PikaWebView, origin: String -> view.setOriginProp(origin) }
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
