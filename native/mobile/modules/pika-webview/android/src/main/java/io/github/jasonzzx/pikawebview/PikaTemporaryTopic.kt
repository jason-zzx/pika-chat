package io.github.jasonzzx.pikawebview

import android.content.Context
import android.net.Uri
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * The temporary chat open in the chat page (`pikaNative.setTemporaryTopic`), kept in the preference the Capacitor
 * app uses until the page is gone, then deleted from the server.
 */
object PikaTemporaryTopic {
  private const val PREF_KEY = "temporary_topic"
  const val TIMEOUT_MS = 3_000

  fun save(context: Context, origin: String, topicId: String?) {
    PikaPrefs.set(
      context,
      PREF_KEY,
      topicId?.let { JSONObject().put("origin", origin).put("topicId", it).toString() },
    )
  }

  /**
   * Returns the running request, or null if there is nothing to delete. UI thread only: taking the entry
   * synchronously keeps two calls from sending twice, and the cookie is read before `clearProfile` or a sign-out
   * drops it. A failed request is left to the server's 24 h sweep; 404 means the page already deleted the chat.
   */
  fun flush(context: Context): Job? {
    val raw = PikaPrefs.get(context, PREF_KEY) ?: return null
    PikaPrefs.set(context, PREF_KEY, null)
    // An entry left by a Capacitor version before profiles, on a WebView without them: ProfileStore would throw
    // here, at launch.
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return null
    val pending = JSONObject(raw)
    val origin = pending.getString("origin")
    val url = "$origin/api/topics/${Uri.encode(pending.getString("topicId"))}"
    val cookie = cookiesFor(origin).getCookie(url)
    return CoroutineScope(Dispatchers.IO).launch {
      runCatching {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
          conn.requestMethod = "DELETE"
          conn.instanceFollowRedirects = false
          conn.connectTimeout = TIMEOUT_MS
          conn.readTimeout = TIMEOUT_MS
          conn.setRequestProperty("Origin", origin)
          if (cookie != null) conn.setRequestProperty("Cookie", cookie)
          conn.responseCode
        } finally {
          conn.disconnect()
        }
      }
    }
  }
}
