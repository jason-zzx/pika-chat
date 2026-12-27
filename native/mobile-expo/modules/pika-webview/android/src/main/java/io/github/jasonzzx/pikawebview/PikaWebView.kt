package io.github.jasonzzx.pikawebview

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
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
import androidx.webkit.WebMessageCompat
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
  private val onLoadEnd by EventDispatcher<Map<String, Any>>()
  private val onFail by EventDispatcher<Map<String, String>>()
  private val onFileChooserRequest by EventDispatcher<Map<String, Any>>()

  var role = "chat"
    private set
  var origin = ""
    private set
  var serverId = ""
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
      ChatPage.open(activity, origin, script, dynamicCss).also { it.serverId = serverId }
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
  fun loadEnd() = onLoadEnd(emptyMap())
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
  private var pendingFile: JSONObject? = null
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
      // Reading `data` of an array buffer message throws.
      if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
        handleFileBytes(message.arrayBuffer)
        return@addWebMessageListener
      }
      val raw = message.data ?: return@addWebMessageListener
      handleWebMessage(raw, proxy)
    }
    WebViewCompat.addDocumentStartJavaScript(webView, "if (window === top) { $script }", rules)
  }

  private fun handleWebMessage(raw: String, frame: JavaScriptReplyProxy) {
    val json = runCatching { JSONObject(raw) }.getOrNull() ?: return
    val type = json.optString("type")
    val isAllowed = when (type) {
      in CHAT_MESSAGES -> role == "chat"
      in EMBED_MESSAGES -> role == "embed"
      in FILE_MESSAGES -> role != "auth"
      else -> true
    }
    if (!isAllowed) return
    when (type) {
      "ready" -> {
        // Sync latest dynamic theme on every document start (including full reloads)
        // so stale initialDynamicCss baked into the document-start script never sticks.
        sendDynamicCssNow()
        view?.message(raw)
      }
      "swipeAllow" -> view?.findAncestorSwipeDeck()?.setWebSwipeAllowed(json.optBoolean("allowed", false))
      "notify" -> handleNotify(json.optString("title"), json.optString("body"), json.optString("path"))
      "setGenerating" -> PikaRuntimeState.setGenerating(activity, json.optBoolean("active"))
      "setTemporaryTopic" -> when (val topicId = json.opt("topicId")) {
        JSONObject.NULL -> PikaTemporaryTopic.save(activity, origin, null)
        is String -> if (topicId.length in 1..64) PikaTemporaryTopic.save(activity, origin, topicId)
      }
      "shareLink" -> {
        val title = json.optString("title")
        val url = json.optString("url")
        if (title.length <= 500 && url.length <= 2048 && PikaHttpFetch.originOf(Uri.parse(url)) == origin) {
          PikaFileTransfer.shareLink(activity, title, url)
        }
      }
      "file" -> pendingFile = json
      "download" -> {
        val url = Uri.parse(json.optString("url"))
        if (PikaFileTransfer.isDownloadableFileUrl(origin, url)) PikaFileTransfer.download(activity, origin, url)
      }
      "mcpOAuthPrepare" -> McpOAuthRegistry.prepare(this, frame, json.optInt("call"))
      "mcpOAuthOpen" -> McpOAuthRegistry.open(activity, frame, json)
      "mcpOAuthCancel" -> McpOAuthRegistry.cancel(frame)
      else -> view?.message(raw)
    }
  }

  protected open fun handleNotify(title: String, body: String, path: String) = Unit

  // The listener runs on the UI thread, so a file header and its bytes arrive in the order they were posted.
  private fun handleFileBytes(bytes: ByteArray) {
    val header = pendingFile ?: return
    pendingFile = null
    val name = header.optString("name")
    val mimeType = header.optString("mimeType")
    if (header.optString("action") == "share") {
      PikaFileTransfer.shareBytes(activity, name, mimeType, bytes)
      return
    }
    PikaFileTransfer.saveBytes(activity, name, mimeType, bytes)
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

  protected open fun onDocumentStarted() {
    McpOAuthRegistry.cancel(this)
  }

  protected open fun onDocumentFinished() = Unit

  open fun close(preservePath: Boolean = false) {
    if (closed) return
    closed = true
    McpOAuthRegistry.cancel(this)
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
      val sharePath = url.path == "/s" || url.path?.startsWith("/s/") == true
      if (PikaHttpFetch.originOf(url) == origin && !sharePath) {
        if (role == "auth" || !PikaFileTransfer.isOpenableFileUrl(origin, url)) return false
        PikaFileTransfer.open(activity, origin, url)
        return true
      }
      if (request.hasGesture()) {
        runCatching { view.context.startActivity(Intent(Intent.ACTION_VIEW, url)) }
      }
      return true
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      onDocumentStarted()
    }

    override fun onPageFinished(view: WebView, url: String) {
      booted = true
      onDocumentFinished()
      // Wait for Chromium to commit the first painted frame before hiding the native loading surface.
      view.postVisualStateCallback(
        0,
        object : WebView.VisualStateCallback() {
          override fun onComplete(requestId: Long) {
            this@ManagedWebPage.view?.loadEnd()
          }
        },
      )
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
      // Flush immediately so a force-kill right after sign-in never loses session cookies.
      WebViewCompat.getProfile(view).cookieManager.flush()
      val parsed = Uri.parse(url)
      if (PikaHttpFetch.originOf(parsed) != origin) return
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
    private val CHAT_MESSAGES = setOf(
      "swipeAllow",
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
    private val EMBED_MESSAGES = setOf("download", "mcpOAuthPrepare", "mcpOAuthOpen", "mcpOAuthCancel")
    private val FILE_MESSAGES = setOf("shareLink", "file")
  }
}

/** Persistent singleton chat WebView shared across screen transitions for the active origin. */
class ChatPage private constructor(
  activity: Activity,
  origin: String,
  script: String,
  dynamicCss: String,
) : ManagedWebPage(activity, origin, "chat", script, dynamicCss) {
  var serverId = ""

  override fun handleNotify(title: String, body: String, path: String) {
    if (title.length > 200 || body.length > 500) return
    if (!path.startsWith("/") || path.length > 2048) return
    PikaNotifications.postReply(activity, serverId, title, body, path)
  }

  override fun onDocumentStarted() {
    super.onDocumentStarted()
    PikaRuntimeState.setGenerating(activity, false)
  }

  override fun onDocumentFinished() {
    val permissions = view?.appContext?.permissions ?: return
    PikaNotifications.askPermissionOnce(activity, permissions)
  }

  // Every caller drops the page for good: server switch or removal, sign-out, Activity destruction, or a page
  // that failed. The flush must not depend on which: a page opened next reports `null` first and would overwrite
  // the entry.
  override fun close(preservePath: Boolean) {
    if (current !== this) return
    current = null
    PikaRuntimeState.setGenerating(activity, false)
    PikaTemporaryTopic.flush(activity)
    super.close(preservePath)
  }

  companion object {
    private var current: ChatPage? = null

    fun open(activity: Activity, origin: String, script: String, dynamicCss: String): ChatPage {
      // When Android recreates the Activity, React Native gets the new one before the old one's destruction,
      // which it then ignores. So `OnActivityDestroys` never closes this page and the new Activity must replace it.
      current?.let { if (it.origin == origin && it.activity === activity) return it }
      close()
      return ChatPage(activity, origin, script, dynamicCss).also { current = it }
    }

    fun close() {
      current?.close()
    }

    fun flushCookies() {
      current?.let { WebViewCompat.getProfile(it.webView).cookieManager.flush() }
    }

    fun clearCache() {
      current?.webView?.clearCache(true)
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
