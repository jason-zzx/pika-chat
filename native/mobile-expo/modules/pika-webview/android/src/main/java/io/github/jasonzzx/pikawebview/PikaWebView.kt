package io.github.jasonzzx.pikawebview

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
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

/**
 * Host `ExpoView` wrapping either the singleton [ChatPage] (`role == "chat"`)
 * or a short-lived [EphemeralPage] (`role == "embed" | "auth"`).
 *
 * Keyboard/system-bar insets are applied as padding on THIS outer container
 * (never on the inner `WebView`, which ignores its own padding for viewport
 * sizing). Top status-bar padding is applied only for `chat` and `auth`;
 * `embed` sits below a native `TopAppBar` and keeps `top = 0`.
 */
class PikaWebView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // The inner WebView is attached natively outside Yoga's child tree.
  override val shouldUseAndroidLayout = true

  private val onMessage by EventDispatcher<Map<String, String>>()
  private val onLocation by EventDispatcher<Map<String, String>>()
  private val onFail by EventDispatcher<Map<String, String>>()
  private val onFileChooserRequest by EventDispatcher<Map<String, Any>>()

  var role = "chat"
    private set
  var origin = ""
    private set
  var path = ""
    private set
  var script = ""
  var topInsetColor = ""
  var dynamicCss = ""

  private var appliedPathProp: String? = null
  private var resumePath: String? = null
  private var page: ManagedWebPage? = null
  private var lastCrashRecoveryAtMs = -CRASH_RECOVERY_COOLDOWN_MS

  private var insetLeft = 0
  private var insetTop = 0
  private var insetRight = 0
  private var insetBottom = 0

  init {
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val covered = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime(),
      )
      insetLeft = covered.left
      insetTop = covered.top
      insetRight = covered.right
      insetBottom = covered.bottom
      applyInsetsPadding()
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    ViewCompat.requestApplyInsets(this)
  }

  fun setRoleProp(next: String) {
    if (role == next) return
    role = next
    resumePath = null
  }

  fun setOriginProp(next: String) {
    if (origin == next) return
    origin = next
    resumePath = null
  }

  fun setPathProp(next: String) {
    if (path == next) return
    path = next
    resumePath = null
  }

  fun update() {
    applyInsetsPadding()
    if (origin.isEmpty()) return

    val activity = appContext.throwingActivity
    val targetPage: ManagedWebPage = if (role == "chat") {
      ChatPage.open(activity, origin, script, dynamicCss)
    } else {
      val existing = page as? EphemeralPage
      if (existing != null && existing.origin == origin && existing.role == role) {
        existing
      } else {
        existing?.close()
        EphemeralPage(activity, origin, role, script, dynamicCss)
      }
    }

    val pageChanged = targetPage !== page
    targetPage.view = this
    page = targetPage
    targetPage.updateDynamicCss(dynamicCss)

    if (targetPage.webView.parent !== this) {
      targetPage.detach()
      addView(targetPage.webView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    if (pageChanged) {
      appliedPathProp = null
    }
    val loadPath = resumePath ?: path
    if (loadPath.isNotEmpty() && (appliedPathProp != path || resumePath != null)) {
      appliedPathProp = path
      resumePath = null
      targetPage.go(loadPath)
    }
  }

  /** Rebuilds the backing WebView (if closed after failure/crash) and resumes or loads `path`. */
  fun reload() {
    appliedPathProp = null
    update()
  }

  /**
   * Imperatively navigates the WebView to `targetPath` across all 3 lifecycle states:
   * 1. `page == null` (closed after failure/crash): rebuilds via `update()` at `targetPath` (drops queue).
   * 2. `!page.booted` (initial load still in flight): loads `targetPath` directly via `webView.loadUrl`.
   * 3. `page.booted` on `chat`: always dispatches `hostEvent: navigate` (never skips on matching prop/URL).
   */
  fun navigate(targetPath: String, searchHitQueueJson: String?) {
    path = targetPath
    resumePath = null
    val current = page
    if (current == null) {
      appliedPathProp = null
      update()
      return
    }
    appliedPathProp = targetPath
    current.go(targetPath, searchHitQueueJson, force = true)
  }

  internal fun onPageClosed(closedPage: ManagedWebPage, preservePath: Boolean) {
    if (page === closedPage) {
      if (preservePath) {
        resumePath = closedPage.lastVisitedPath
      }
      page = null
      appliedPathProp = null
    }
  }

  internal fun tryScheduleCrashRecovery(): Boolean {
    if (!isAttachedToWindow || origin.isEmpty()) return false
    val now = SystemClock.uptimeMillis()
    if (now - lastCrashRecoveryAtMs < CRASH_RECOVERY_COOLDOWN_MS) return false
    lastCrashRecoveryAtMs = now
    post {
      if (!isAttachedToWindow || origin.isEmpty()) return@post
      appliedPathProp = null
      update()
    }
    return true
  }

  fun release() {
    val current = page
    page = null
    if (current is EphemeralPage) {
      // Ephemeral pages (`embed` / `auth`) are destroyed immediately with their view.
      current.close()
      return
    }
    // Singleton `ChatPage` stays alive across transitions until replaced or Activity destroys.
    if (current?.view === this) {
      current.view = null
    }
  }

  fun postMessage(message: String) {
    page?.postToWeb(message)
  }

  fun message(data: String) = onMessage(mapOf("data" to data))
  fun location(path: String) = onLocation(mapOf("path" to path))
  fun fail(reason: String) = onFail(mapOf("reason" to reason))

  fun fileChooserRequest(requestId: Int, modes: List<String>, multiple: Boolean) {
    onFileChooserRequest(
      mapOf(
        "requestId" to requestId,
        "modes" to modes,
        "multiple" to multiple,
      ),
    )
  }

  internal fun findAncestorSwipeDeck(): PikaSwipeDeck? {
    var current = parent
    while (current != null) {
      if (current is PikaSwipeDeck) return current
      current = current.parent
    }
    return null
  }

  private fun applyInsetsPadding() {
    val applyTop = role == "chat" || role == "auth"
    val top = if (applyTop) insetTop else 0
    if (paddingLeft != insetLeft || paddingTop != top || paddingRight != insetRight || paddingBottom != insetBottom) {
      setPadding(insetLeft, top, insetRight, insetBottom)
    }
    if (applyTop && topInsetColor.isNotEmpty()) {
      runCatching { setBackgroundColor(Color.parseColor(topInsetColor)) }
        .onFailure { setBackgroundColor(Color.TRANSPARENT) }
    } else {
      setBackgroundColor(Color.TRANSPARENT)
    }
  }

  companion object {
    private const val CRASH_RECOVERY_COOLDOWN_MS = 3000L
  }
}

/** Shared WebView lifecycle, message bridge, and security boundaries for chat & ephemeral pages. */
sealed class ManagedWebPage(
  protected val activity: Activity,
  val origin: String,
  val role: String,
  script: String,
  initialDynamicCss: String,
) {
  var view: PikaWebView? = null
  private var reply: JavaScriptReplyProxy? = null
  private val pendingMessages = ArrayDeque<String>()
  protected var booted = false
  private var closed = false
  private var currentDynamicCss = initialDynamicCss
  internal var lastVisitedPath: String? = null
    private set

  @SuppressLint("SetJavaScriptEnabled")
  val webView: WebView = WebView(activity).apply {
    // Must be called first: setProfile throws once the WebView has been used.
    WebViewCompat.setProfile(this, origin)
    setBackgroundColor(Color.TRANSPARENT)
    settings.javaScriptEnabled = true
    settings.domStorageEnabled = true
    webViewClient = Client()
    webChromeClient = ChromeClient()
  }

  init {
    val isDebuggable = (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    if (isDebuggable) {
      WebView.setWebContentsDebuggingEnabled(true)
    }

    val rules = setOf(origin)
    WebViewCompat.addWebMessageListener(webView, "pikaNativeHost", rules) { _, message, source, isMainFrame, proxy ->
      if (!isMainFrame || source.toString() != origin) return@addWebMessageListener
      reply = proxy
      flushPendingMessages()
      val raw = message.data ?: return@addWebMessageListener
      handleWebMessage(raw)
    }
    WebViewCompat.addDocumentStartJavaScript(webView, "if (window === top) { $script }", rules)
  }

  private fun handleWebMessage(raw: String) {
    val json = runCatching { JSONObject(raw) }.getOrNull() ?: return
    val type = json.optString("type")
    if (type == "ready") {
      // Sync latest dynamic theme on every document start (including full reloads)
      // so stale initialDynamicCss baked into the document-start script never sticks.
      sendDynamicCssNow()
      view?.message(raw)
      return
    }
    if (type == "swipeAllow") {
      if (role == "chat") {
        view?.findAncestorSwipeDeck()?.setWebSwipeAllowed(json.optBoolean("allowed", false))
      }
      return
    }
    // Role-based filtering: only the persistent chat WebView may trigger
    // notifications, generation/temporary state, or mobile-only chat actions.
    if (role != "chat" && type in CHAT_ONLY_MESSAGES) {
      return
    }
    view?.message(raw)
  }

  fun updateDynamicCss(css: String) {
    if (css == currentDynamicCss) return
    currentDynamicCss = css
    if (reply != null) {
      sendDynamicCssNow()
    }
  }

  private fun sendDynamicCssNow() {
    val proxy = reply ?: return
    val payload = JSONObject().apply {
      put("type", "applyDynamicTheme")
      put("css", currentDynamicCss)
    }.toString()
    proxy.postMessage(payload)
  }

  fun postToWeb(message: String) {
    val proxy = reply
    if (proxy != null) {
      proxy.postMessage(message)
    } else {
      pendingMessages.addLast(message)
    }
  }

  private fun flushPendingMessages() {
    val proxy = reply ?: return
    while (pendingMessages.isNotEmpty()) {
      proxy.postMessage(pendingMessages.removeFirst())
    }
  }

  fun detach() {
    val parent = webView.parent as? ViewGroup ?: return
    parent.removeView(webView)
    // react-native-screens marks views of a closing screen as in transition; clear it to prevent blank WebView.
    parent.endViewTransition(webView)
  }

  fun go(path: String, searchHitQueueJson: String? = null, force: Boolean = false) {
    lastVisitedPath = path
    val targetUrl = origin + path
    if (!booted) {
      webView.loadUrl(targetUrl)
      return
    }
    if (!force && webView.url == targetUrl) return
    if (role != "chat") {
      webView.loadUrl(targetUrl)
      return
    }
    val event = JSONObject().apply {
      put("type", "navigate")
      put("path", path)
      if (!searchHitQueueJson.isNullOrEmpty()) {
        put("searchHitQueue", JSONObject(searchHitQueueJson))
      }
    }
    val payload = JSONObject().apply {
      put("type", "hostEvent")
      put("event", event)
    }.toString()
    postToWeb(payload)
  }

  open fun close(preservePath: Boolean = false) {
    if (closed) return
    closed = true
    val host = view
    view = null
    host?.onPageClosed(this, preservePath)
    reply = null
    pendingMessages.clear()
    detach()
    webView.destroy()
  }

  private inner class ChromeClient : WebChromeClient() {
    override fun onShowFileChooser(
      webView: WebView,
      filePathCallback: ValueCallback<Array<Uri>>,
      fileChooserParams: FileChooserParams,
    ): Boolean {
      val hostView = this@ManagedWebPage.view ?: return false
      return PikaFileChooser.onShowFileChooser(activity, hostView, filePathCallback, fileChooserParams)
    }
  }

  private inner class Client : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val url = request.url
      val sameOrigin = "${url.scheme}://${url.encodedAuthority}" == origin
      val sharePath = url.path == "/s" || url.path?.startsWith("/s/") == true
      if (sameOrigin && !sharePath) return false
      if (request.hasGesture()) {
        runCatching { view.context.startActivity(Intent(Intent.ACTION_VIEW, url)) }
      }
      return true
    }

    override fun onPageFinished(view: WebView, url: String) {
      booted = true
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
      // Flush immediately so a force-kill right after sign-in never loses session cookies.
      WebViewCompat.getProfile(view).cookieManager.flush()
      val parsed = Uri.parse(url)
      if ("${parsed.scheme}://${parsed.encodedAuthority}" != origin) return
      val pathWithQuery = buildString {
        append(parsed.path ?: "/")
        parsed.encodedQuery?.let { append("?").append(it) }
      }
      lastVisitedPath = pathWithQuery
      this@ManagedWebPage.view?.location(parsed.path ?: "/")
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (!request.isForMainFrame || error.description == "net::ERR_ABORTED") return
      val shown = this@ManagedWebPage.view
      close(preservePath = true)
      shown?.fail(error.description.toString())
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      val shown = this@ManagedWebPage.view
      close(preservePath = true)
      if (shown != null && !shown.tryScheduleCrashRecovery()) {
        shown.fail("renderer")
      }
      return true
    }
  }

  companion object {
    private val CHAT_ONLY_MESSAGES = setOf(
      "notify",
      "setGenerating",
      "setTemporaryTopic",
      "openHub",
      "openNativeRoute",
      "chatState",
      "draftKeys",
      "listSheet",
      "toolsSheetOpen",
      "toolsSheetUpdate",
      "toolsSheetClose",
      "imageParamsSheet",
      "previewImage",
    )
  }
}

/** Persistent singleton chat WebView shared across screen transitions for the active origin. */
class ChatPage private constructor(
  activity: Activity,
  origin: String,
  script: String,
  dynamicCss: String,
) : ManagedWebPage(activity, origin, "chat", script, dynamicCss) {

  override fun close(preservePath: Boolean) {
    if (current === this) current = null
    super.close(preservePath)
  }

  companion object {
    private var current: ChatPage? = null

    fun open(activity: Activity, origin: String, script: String, dynamicCss: String): ChatPage {
      current?.let { if (it.origin == origin) return it }
      close()
      return ChatPage(activity, origin, script, dynamicCss).also { current = it }
    }

    fun close() {
      current?.close()
      current = null
    }
  }
}

/** Short-lived WebView for `embed` settings pages and `auth` sign-in flows. */
class EphemeralPage(
  activity: Activity,
  origin: String,
  role: String,
  script: String,
  dynamicCss: String,
) : ManagedWebPage(activity, origin, role, script, dynamicCss)
