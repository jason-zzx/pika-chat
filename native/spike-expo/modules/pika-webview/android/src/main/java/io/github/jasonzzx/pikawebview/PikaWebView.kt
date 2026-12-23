package io.github.jasonzzx.pikawebview

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject

/** Shows the server's [RemotePage]; the page itself outlives this view. */
class PikaWebView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // The WebView is added after React has laid this view out.
  override val shouldUseAndroidLayout = true

  private val onMessage by EventDispatcher<Map<String, String>>()
  private val onLocation by EventDispatcher<Map<String, String>>()
  private val onFail by EventDispatcher<Map<String, String>>()

  var origin = ""
  var path = ""
  var script = ""
  private var shownPath: String? = null
  private var page: RemotePage? = null

  init {
    // Edge-to-edge windows no longer resize for the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val covered = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime(),
      )
      setPadding(covered.left, 0, covered.right, covered.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  fun update() {
    val page = RemotePage.open(appContext.throwingActivity, origin, script)
    page.view = this
    this.page = page
    if (page.webView.parent !== this) {
      page.detach()
      addView(page.webView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }
    if (path != shownPath) {
      shownPath = path
      page.go(path)
    }
  }

  fun release() {
    // The page stays in this view until the next one takes it, so it is still drawn while the screen slides away.
    if (page?.view === this) page?.view = null
  }

  fun postMessage(message: String) {
    page?.reply?.postMessage(message)
  }

  fun message(data: String) = onMessage(mapOf("data" to data))
  fun location(path: String) = onLocation(mapOf("path" to path))
  fun fail(reason: String) = onFail(mapOf("reason" to reason))
}

/**
 * The one live server page. Kept across screens, as reloading the web app each time a topic is opened from the
 * native list would take seconds and drop a reply that is still streaming.
 */
class RemotePage private constructor(activity: Activity, private val origin: String, script: String) {
  var view: PikaWebView? = null
  var reply: JavaScriptReplyProxy? = null
    private set
  private var booted = false

  @SuppressLint("SetJavaScriptEnabled")
  val webView = WebView(activity).apply {
    // First: setProfile throws once the WebView has been used.
    WebViewCompat.setProfile(this, origin)
    setBackgroundColor(Color.TRANSPARENT)
    settings.javaScriptEnabled = true
    settings.domStorageEnabled = true
    webViewClient = Client()
  }

  init {
    val rules = setOf(origin)
    WebViewCompat.addWebMessageListener(webView, "pikaNativeHost", rules) { _, message, source, isMainFrame, proxy ->
      if (!isMainFrame || source.toString() != origin) return@addWebMessageListener
      reply = proxy
      message.data?.let { view?.message(it) }
    }
    WebViewCompat.addDocumentStartJavaScript(webView, "if (window === top) { $script }", rules)
  }

  fun detach() {
    val parent = webView.parent as? ViewGroup ?: return
    parent.removeView(webView)
    // react-native-screens marks the views of a closing screen as in transition, and those keep their parent.
    parent.endViewTransition(webView)
  }

  /** Uses the web app's own router once it runs, so opening another topic is not a page load. */
  fun go(path: String) {
    if (!booted) return webView.loadUrl(origin + path)
    if (webView.url == origin + path) return
    // The router keeps the previous topic on screen until the server has answered.
    webView.alpha = 0f
    val to = JSONObject.quote(path)
    webView.evaluateJavascript("window.next?.router ? window.next.router.push($to) : (location.href = $to)", null)
  }

  private inner class Client : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val url = request.url
      if ("${url.scheme}://${url.encodedAuthority}" == origin) return false
      if (request.hasGesture()) runCatching { view.context.startActivity(Intent(Intent.ACTION_VIEW, url)) }
      return true
    }

    override fun onPageFinished(view: WebView, url: String) {
      booted = true
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
      // Cookies reach the disk up to half a minute late; without this, a kill right after signing in loses the login.
      WebViewCompat.getProfile(view).cookieManager.flush()
      webView.alpha = 1f
      this@RemotePage.view?.location(Uri.parse(url).path ?: "/")
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      // A cancelled navigation is not a failure; WebView reports it as ERROR_UNKNOWN with Chromium's error name.
      if (!request.isForMainFrame || error.description == "net::ERR_ABORTED") return
      val shown = this@RemotePage.view
      close()
      shown?.fail(error.description.toString())
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      val shown = this@RemotePage.view
      close()
      shown?.fail("renderer")
      return true
    }
  }

  companion object {
    private var current: RemotePage? = null

    fun open(activity: Activity, origin: String, script: String): RemotePage {
      current?.let { if (it.origin == origin) return it }
      close()
      WebView.setWebContentsDebuggingEnabled(true) // Spike only: the tests drive the page through it.
      return RemotePage(activity, origin, script).also { current = it }
    }

    fun close() {
      val page = current ?: return
      current = null
      page.detach()
      page.webView.destroy()
    }
  }
}
