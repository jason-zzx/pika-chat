package io.github.jasonzzx.pikawebview

import android.webkit.CookieManager
import androidx.webkit.ProfileStore
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// One WebView profile per server origin: the default CookieManager is process-wide and cookies ignore the port,
// so two servers on one host would share a login.
private fun cookies(origin: String): CookieManager = ProfileStore.getInstance().getOrCreateProfile(origin).cookieManager

class PikaWebViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PikaWebView")

    AsyncFunction("getCookie") { origin: String -> cookies(origin).getCookie(origin) }.runOnQueue(Queues.MAIN)

    AsyncFunction("setCookies") { origin: String, values: List<String> ->
      val manager = cookies(origin)
      values.forEach { manager.setCookie(origin, it) }
      manager.flush()
    }.runOnQueue(Queues.MAIN)

    // The page holds the old account's state, so signing out or switching servers drops it.
    AsyncFunction("closePage") { RemotePage.close() }.runOnQueue(Queues.MAIN)

    View(PikaWebView::class) {
      Events("onMessage", "onLocation", "onFail")
      Prop("origin") { view: PikaWebView, origin: String -> view.origin = origin }
      Prop("path") { view: PikaWebView, path: String -> view.path = path }
      Prop("script") { view: PikaWebView, script: String -> view.script = script }
      OnViewDidUpdateProps { view: PikaWebView -> view.update() }
      OnViewDestroys { view: PikaWebView -> view.release() }
      AsyncFunction("postMessage") { view: PikaWebView, message: String -> view.postMessage(message) }
    }
  }
}
