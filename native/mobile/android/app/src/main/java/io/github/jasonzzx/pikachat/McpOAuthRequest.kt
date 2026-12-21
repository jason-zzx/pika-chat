package io.github.jasonzzx.pikachat

import java.net.URI
import java.net.URISyntaxException

internal class McpOAuthRequest private constructor(val authorizationUrl: String, val requestId: String) {
    // Match the exact wire form emitted by the site. No decoded paths, extra authority, or duplicate keys.
    fun ticket(uri: String): String? {
        val match = callback.matchEntire(uri) ?: return null
        return match.groupValues[1].takeIf { match.groupValues[2] == requestId }
    }

    companion object {
        private val id = Regex("[A-Za-z0-9_-]{43}")
        private val callback = Regex("""\Q${BuildConfig.APPLICATION_ID}\E://mcp/oauth/return\?ticket=($id)&requestId=($id)""")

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
