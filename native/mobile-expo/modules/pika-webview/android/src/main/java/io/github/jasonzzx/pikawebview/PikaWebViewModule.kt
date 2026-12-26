package io.github.jasonzzx.pikawebview

import android.webkit.CookieManager
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private fun cookiesFor(origin: String): CookieManager =
  ProfileStore.getInstance().getOrCreateProfile(origin).cookieManager

class PikaWebViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PikaWebView")

    OnCreate {
      PikaFileChooser.clearCameraCache(appContext.currentActivity)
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
    }

    View(PikaSwipeDeck::class) {
      Events("onOpenChange")
      Prop("open") { view: PikaSwipeDeck, open: Boolean -> view.setOpenProp(open) }
      Prop("swipeEnabled") { view: PikaSwipeDeck, enabled: Boolean? ->
        view.swipeEnabled = enabled ?: true
      }
    }
  }
}
