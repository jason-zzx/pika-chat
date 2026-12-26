package io.github.jasonzzx.pikawebview

import android.app.Activity
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.browser.customtabs.CustomTabsIntent
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject
import java.net.URI
import java.net.URISyntaxException

internal class McpOAuthRequest private constructor(val authorizationUrl: String, val requestId: String) {
  // Match the exact wire form emitted by the site. No decoded paths, extra authority, or duplicate keys.
  fun ticket(uri: String): String? {
    val match = callback.matchEntire(uri) ?: return null
    return match.groupValues[1].takeIf { match.groupValues[2] == requestId }
  }

  companion object {
    // The server hard-codes this scheme (mcp-oauth.service.ts), so it does not follow the `.dev` package name.
    private const val CALLBACK_SCHEME = "io.github.jasonzzx.pikachat"
    private val id = Regex("[A-Za-z0-9_-]{43}")
    private val callback = Regex("""\Q$CALLBACK_SCHEME\E://mcp/oauth/return\?ticket=($id)&requestId=($id)""")

    fun parse(url: String?, requestId: String?): McpOAuthRequest? {
      if (url == null || requestId == null || !id.matches(requestId)) return null
      val uri = try {
        URI(url)
      } catch (_: URISyntaxException) {
        return null
      }
      if (uri.scheme != "https" && uri.scheme != "http") return null
      if (uri.host == null || uri.rawUserInfo != null || uri.rawFragment != null) return null
      return McpOAuthRequest(url, requestId)
    }
  }
}

/** The one external sign-in that can be in progress, started by an `embed` page. UI thread only. */
internal object McpOAuthRegistry {
  private const val TIMEOUT_MS = 10 * 60_000L

  private val handler = Handler(Looper.getMainLooper())
  private val timeout = Runnable { finish() }

  private var page: ManagedWebPage? = null

  // A reply proxy belongs to one JS object in one frame, so a ticket can never reach a document that replaced
  // the one that asked for it.
  private var frame: JavaScriptReplyProxy? = null
  private var request: McpOAuthRequest? = null
  private var call = 0

  fun prepare(page: ManagedWebPage, frame: JavaScriptReplyProxy, call: Int) {
    finish()
    this.page = page
    this.frame = frame
    handler.postDelayed(timeout, TIMEOUT_MS)
    frame.reply(call, JSONObject().put("kind", "android"))
  }

  fun open(activity: Activity, frame: JavaScriptReplyProxy, json: JSONObject) {
    val call = json.optInt("call")
    if (this.frame !== frame || request != null) return frame.reply(call)
    val parsed = McpOAuthRequest.parse(json.opt("authorizationUrl") as? String, json.opt("requestId") as? String)
    if (parsed == null) {
      finish()
      return frame.reply(call, failed = true)
    }
    request = parsed
    this.call = call
    // Without any browser there is nothing to launch.
    runCatching {
      CustomTabsIntent.Builder().build().launchUrl(activity, Uri.parse(parsed.authorizationUrl))
    }.onFailure { finish(failed = true) }
  }

  fun receive(uri: String) {
    val current = request ?: return
    val ticket = current.ticket(uri) ?: return
    finish(JSONObject().put("ticket", ticket).put("requestId", current.requestId))
  }

  /** `singleTask` delivers the callback intent before resuming, so a request still open here was left with Back. */
  fun onCustomTabReturn() {
    if (request != null) finish()
  }

  fun cancel(frame: JavaScriptReplyProxy) {
    if (this.frame === frame) finish()
  }

  fun cancel(page: ManagedWebPage) {
    if (this.page === page) finish()
  }

  private fun finish(result: JSONObject? = null, failed: Boolean = false) {
    handler.removeCallbacks(timeout)
    if (request != null) frame?.reply(call, result, failed)
    request = null
    frame = null
    page = null
  }

  private fun JavaScriptReplyProxy.reply(call: Int, result: JSONObject? = null, failed: Boolean = false) {
    postMessage(
      JSONObject()
        .put("type", "mcpOAuthResult")
        .put("call", call)
        .put("result", result ?: JSONObject.NULL)
        .put("failed", failed)
        .toString(),
    )
  }
}
