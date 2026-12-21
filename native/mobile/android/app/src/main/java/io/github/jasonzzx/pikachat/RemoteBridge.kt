package io.github.jasonzzx.pikachat

import android.graphics.Color
import android.net.Uri
import android.webkit.WebView
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.graphics.ColorUtils
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

data class ThemePalette(
    val isDark: Boolean,
    val background: Int,
    val popover: Int,
    val popoverForeground: Int,
    val mutedForeground: Int,
    val accent: Int,
    val primary: Int,
    val border: Int,
) {
    companion object {
        fun defaults(isDark: Boolean) = ThemePalette(
            isDark = isDark,
            background = Color.parseColor(if (isDark) "#0a0a0a" else "#fafafa"),
            popover = Color.parseColor(if (isDark) "#171717" else "#ffffff"),
            popoverForeground = Color.parseColor(if (isDark) "#fafafa" else "#0a0a0a"),
            mutedForeground = Color.parseColor(if (isDark) "#a3a3a3" else "#737373"),
            accent = Color.parseColor(if (isDark) "#262626" else "#f5f5f5"),
            primary = Color.parseColor(if (isDark) "#fafafa" else "#171717"),
            border = Color.parseColor(if (isDark) "#1affffff" else "#e5e5e5"),
        )
    }
}

// The page's `pika_theme` cookie preference; see ShellAppearance in native/shell-ui/src/host.ts.
data class ShellAppearance(val mode: String, val preset: String)

class RemoteBridge(
    private val activity: MainActivity,
    private val webView: WebView,
    private val origin: String,
    private val serverName: String,
    private val connectedSince: Long,
) {
    var webNavReady: Boolean = false
        private set
    var webCanGoBack: Boolean = false
        private set
    private var pendingFile: JSONObject? = null

    // A reply proxy belongs to one JS object in one frame. Never deliver a ticket via evaluateJavascript
    // to whatever document happens to occupy the WebView after the browser returns.
    private var oauthFrame: JavaScriptReplyProxy? = null
    private var oauthRequest: McpOAuthRequest? = null
    private var oauthCall = 0
    private val oauthTimeout = Runnable { cancelMcpOAuth() }

    private fun isOAuthView() = activity.isCurrentRemoteBridge(this) && !activity.isShellVisible &&
        PikaHostPlugin.originOf(webView.url?.let { Uri.parse(it) }) == origin && WebViewCompat.getProfile(webView).name == origin

    private fun JavaScriptReplyProxy.reply(call: Int, result: JSONObject? = null, failed: Boolean = false) {
        postMessage(JSONObject().put("call", call).put("result", result ?: JSONObject.NULL).put("failed", failed).toString())
    }

    private fun openMcpOAuth(frame: JavaScriptReplyProxy, json: JSONObject) {
        val call = json.optInt("call")
        if (oauthFrame !== frame || oauthRequest != null || !isOAuthView()) return frame.reply(call)
        val request = McpOAuthRequest.parse(json.opt("authorizationUrl") as? String, json.opt("requestId") as? String)
        if (request == null) {
            cancelMcpOAuth()
            return frame.reply(call, failed = true)
        }
        oauthRequest = request
        oauthCall = call
        runCatching {
            CustomTabsIntent.Builder().build().launchUrl(activity, Uri.parse(request.authorizationUrl))
        }.onFailure { finishMcpOAuth(failed = true) }
    }

    fun receiveMcpOAuth(uri: String) {
        val request = oauthRequest ?: return
        val ticket = request.ticket(uri) ?: return
        if (!isOAuthView()) return cancelMcpOAuth()
        finishMcpOAuth(JSONObject().put("ticket", ticket).put("requestId", request.requestId))
    }

    fun onCustomTabReturn() {
        // singleTask delivers onNewIntent before resuming; Back from the tab has no intent.
        if (oauthRequest != null) cancelMcpOAuth()
    }

    fun cancelMcpOAuth() = finishMcpOAuth()

    private fun finishMcpOAuth(result: JSONObject? = null, failed: Boolean = false) {
        webView.removeCallbacks(oauthTimeout)
        if (oauthRequest != null) oauthFrame?.reply(oauthCall, result, failed)
        oauthRequest = null
        oauthFrame = null
    }

    fun resetNavState() {
        webNavReady = false
        webCanGoBack = false
    }

    fun dispatchBack() {
        webView.evaluateJavascript("window.__pikaDispatchBack?.()", null)
    }

    fun install(onTheme: (ThemePalette, ShellAppearance?) -> Unit) {
        val rules = setOf(origin)
        WebViewCompat.addWebMessageListener(webView, NATIVE_HOST, rules) { _, message, sourceOrigin, isMainFrame, frame ->
            if (!isMainFrame || sourceOrigin.toString() != origin) return@addWebMessageListener
            // The listener runs on the UI thread, so a file header and its ArrayBuffer are handled in post order.
            if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
                val header = pendingFile ?: return@addWebMessageListener
                pendingFile = null
                if (activity.isCurrentRemoteBridge(this)) {
                    activity.handleSharedFile(
                        header.optString("action") == "share",
                        header.optString("name"),
                        header.optString("mimeType").ifEmpty { "application/octet-stream" },
                        message.arrayBuffer,
                    )
                }
                return@addWebMessageListener
            }
            val raw = message.data ?: return@addWebMessageListener
            val json = runCatching { JSONObject(raw) }.getOrNull() ?: return@addWebMessageListener
            pendingFile = null
            if (json.optString("type") == "file") {
                val action = json.optString("action")
                val name = json.optString("name")
                val mimeType = json.optString("mimeType")
                if ((action == "share" || action == "save") && name.length in 1..255 && mimeType.length <= 100) {
                    pendingFile = json
                }
                return@addWebMessageListener
            }
            activity.runOnUiThread {
                if (!activity.isCurrentRemoteBridge(this)) return@runOnUiThread
                when (json.optString("type")) {
                    "mcpOAuthPrepare" -> {
                        val call = json.optInt("call")
                        if (!isOAuthView()) return@runOnUiThread frame.reply(call, failed = true)
                        cancelMcpOAuth()
                        oauthFrame = frame
                        webView.postDelayed(oauthTimeout, 10 * 60_000L)
                        frame.reply(call, JSONObject().put("kind", "android"))
                    }
                    "mcpOAuthOpen" -> openMcpOAuth(frame, json)
                    "mcpOAuthCancel" -> if (oauthFrame === frame) cancelMcpOAuth()
                    "notify" -> {
                        val title = json.optString("title", "")
                        val body = json.optString("body", "")
                        val path = json.optString("path", "")
                        if (title.length <= 200 && body.length <= 500 && path.startsWith("/") && path.length <= 2048) {
                            activity.postReplyNotification(title, body, path)
                        }
                    }
                    "download" -> {
                        val url = json.optString("url")
                        if (url.length <= 2048) activity.downloadAttachment(Uri.parse(url))
                    }
                    "shareLink" -> {
                        val title = json.optString("title", "")
                        val url = json.optString("url", "")
                        if (title.length <= 500 && url.length <= 2048 && PikaHostPlugin.originOf(Uri.parse(url)) == origin) {
                            activity.shareLink(title, url)
                        }
                    }
                    "menu" -> activity.showServerMenuDialog()
                    "open" -> {
                        val screen = json.optString("screen", "")
                        if (screen == "list" || screen == "add") {
                            activity.showShell("?$screen")
                        }
                    }
                    "navState" -> {
                        val canGoBack = json.opt("canGoBack") as? Boolean
                        if (canGoBack != null) {
                            webNavReady = true
                            webCanGoBack = canGoBack
                            activity.onRemoteNavStateChanged(this)
                        }
                    }
                    "temporaryTopic" -> when (val topicId = json.opt("topicId")) {
                        JSONObject.NULL -> activity.saveTemporaryTopic(origin, null)
                        is String -> if (topicId.length in 1..64) activity.saveTemporaryTopic(origin, topicId)
                    }
                    "generating" -> {
                        val active = json.opt("active") as? Boolean
                        if (active != null) activity.setGenerating(active)
                    }
                }
            }
        }

        val quotedName = JSONObject.quote(serverName)
        val quotedVersion = JSONObject.quote(BuildConfig.VERSION_NAME)
        val fileMethods = if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) {
            "shareFile: (f) => postFile(\"share\", f), saveFile: (f) => postFile(\"save\", f),"
        } else {
            ""
        }
        val nativeJs = """
            if (window === top) {
              const post = (payload) => $NATIVE_HOST.postMessage(JSON.stringify(payload));
              const postFile = (action, f) => {
                post({ type: "file", action, name: f.name, mimeType: f.type });
                $NATIVE_HOST.postMessage(f.data);
              };
              const oauthCalls = new Map();
              let nextCall = 0;
              const callOAuth = (input) => new Promise((resolve, reject) => {
                const call = ++nextCall;
                oauthCalls.set(call, { resolve, reject });
                post({ call, ...input });
              });
              $NATIVE_HOST.onmessage = ({ data }) => {
                const { call, result, failed } = JSON.parse(data);
                const pending = oauthCalls.get(call);
                if (!pending) return;
                oauthCalls.delete(call);
                if (failed) pending.reject(new Error("Could not start MCP OAuth"));
                else pending.resolve(result);
              };
              const backListeners = new Set();
              Object.defineProperty(window, "__pikaDispatchBack", {
                value: () => {
                  for (const listener of Array.from(backListeners)) listener();
                },
                writable: false,
                configurable: false,
                enumerable: false,
              });
              const navigation = Object.freeze({
                setCanGoBack: (canGoBack) => post({ type: "navState", canGoBack: Boolean(canGoBack) }),
                onBack: (listener) => {
                  if (typeof listener !== "function") return () => {};
                  backListeners.add(listener);
                  return () => {
                    backListeners.delete(listener);
                  };
                },
              });
              window.pikaNative = Object.freeze({
                serverName: $quotedName,
                appVersion: $quotedVersion,
                connectedSince: $connectedSince,
                notify: (i) => post({ type: "notify", ...i }),
                showServerMenu: () => post({ type: "menu" }),
                openServers: (screen) => post({ type: "open", screen }),
                setTemporaryTopic: (topicId) => post({ type: "temporaryTopic", topicId: topicId ?? null }),
                setGenerating: (active) => post({ type: "generating", active: Boolean(active) }),
                shareLink: (i) => post({ type: "shareLink", ...i }),
                mcpOAuth: Object.freeze({
                  prepare: () => callOAuth({ type: "mcpOAuthPrepare" }),
                  open: ({ authorizationUrl, requestId }) => callOAuth({ type: "mcpOAuthOpen", authorizationUrl, requestId }),
                  cancel: () => post({ type: "mcpOAuthCancel" }),
                }),
                $fileMethods
                navigation,
              });
              // A `download` anchor on a 302-ing /api/files URL would follow the redirect to the storage host, which leaves the app.
              document.addEventListener("click", (e) => {
                const a = e.target instanceof Element ? e.target.closest("a[download]") : null;
                if (!a || a.origin !== location.origin || !/^\/api\/files\/[^/]+$/.test(a.pathname)) return;
                e.preventDefault();
                post({ type: "download", url: a.href });
              }, true);
            }
        """.trimIndent()
        WebViewCompat.addDocumentStartJavaScript(webView, nativeJs, rules)

        installTheme(activity, webView, origin, onTheme)
    }

    companion object {
        const val SHELL_ORIGIN = "https://localhost"
        private const val NATIVE_HOST = "pikaNativeHost"
        private const val THEME_HOST = "pikaThemeHost"
        private val RGB_HEX_RE = Regex("^#[0-9a-fA-F]{6}$")
        private val ARGB_HEX_RE = Regex("^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
        private val APPEARANCE_MODES = setOf("light", "dark", "system")
        private val PRESET_RE = Regex("^[a-z0-9-]{1,32}$")

        fun supportsRequiredFeatures(): Boolean =
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

        fun installTheme(
            activity: MainActivity,
            webView: WebView,
            allowedOrigin: String,
            onTheme: (ThemePalette, ShellAppearance?) -> Unit,
        ) {
            val rules = setOf(allowedOrigin)
            WebViewCompat.addWebMessageListener(webView, THEME_HOST, rules) { _, message, sourceOrigin, isMainFrame, _ ->
                if (!isMainFrame || sourceOrigin.toString() != allowedOrigin) return@addWebMessageListener
                val raw = message.data ?: return@addWebMessageListener
                val json = runCatching { JSONObject(raw) }.getOrNull() ?: return@addWebMessageListener
                val palette = parseThemePalette(json) ?: return@addWebMessageListener
                val mode = json.optString("mode")
                val preset = json.optString("preset")
                val appearance = if (mode in APPEARANCE_MODES && PRESET_RE.matches(preset)) ShellAppearance(mode, preset) else null
                activity.runOnUiThread {
                    if (!activity.isFinishing && !activity.isDestroyed) onTheme(palette, appearance)
                }
            }

            val themeJs = """
                if (window === top) {
                  const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
                  const sample = (css) => {
                    if (!ctx || !css) return null;
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.fillStyle = "#00000000";
                    ctx.fillStyle = css;
                    ctx.fillRect(0, 0, 1, 1);
                    const d = ctx.getImageData(0, 0, 1, 1).data;
                    return d[3] === 0 ? null : d;
                  };
                  const hexByte = (n) => n.toString(16).padStart(2, "0");
                  const toHex = (css, opaque) => {
                    const d = sample(css);
                    if (!d) return null;
                    const rgb = hexByte(d[0]) + hexByte(d[1]) + hexByte(d[2]);
                    return opaque || d[3] === 255 ? "#" + rgb : "#" + hexByte(d[3]) + rgb;
                  };
                  let lastPayload = "";
                  const sendColor = () => {
                    if (!document.body) return;
                    const bodyStyle = getComputedStyle(document.body);
                    const probe = document.createElement("span");
                    probe.style.display = "none";
                    document.body.append(probe);
                    const readVar = (name) => {
                      if (!bodyStyle.getPropertyValue(name).trim()) return "";
                      probe.style.color = "";
                      probe.style.color = "var(" + name + ")";
                      return getComputedStyle(probe).color;
                    };
                    const meta = document.querySelector('meta[name="theme-color"]');
                    const bgSample = sample((meta && meta.getAttribute("content")) || readVar("--background") || bodyStyle.backgroundColor);
                    const isDark = bgSample
                      ? (0.2126 * bgSample[0] + 0.7152 * bgSample[1] + 0.0722 * bgSample[2]) < 128
                      : document.documentElement.classList.contains("dark") ||
                        (!document.documentElement.classList.contains("light") && window.matchMedia("(prefers-color-scheme: dark)").matches);
                    const background = bgSample ? "#" + hexByte(bgSample[0]) + hexByte(bgSample[1]) + hexByte(bgSample[2]) : null;
                    // The web app's ThemeSync writes `pika_theme=<mode>:<resolved>:<preset>` (older servers omit `:<preset>`).
                    // A mode switch that changes no class (system -> dark on a dark OS) still rewrites meta[theme-color].
                    const themeCookie = /(?:^|;\s*)pika_theme=([^;]*)/.exec(document.cookie);
                    const [mode, , preset = "default"] = themeCookie ? themeCookie[1].split(":") : [];
                    const payload = {
                      isDark,
                      color: background,
                      popover: toHex(readVar("--popover"), true),
                      popoverForeground: toHex(readVar("--popover-foreground") || readVar("--foreground") || bodyStyle.color, false),
                      mutedForeground: toHex(readVar("--muted-foreground"), false),
                      accent: toHex(readVar("--accent"), false),
                      primary: toHex(readVar("--primary"), false),
                      border: toHex(readVar("--border"), false),
                      mode,
                      preset,
                    };
                    probe.remove();
                    const encoded = JSON.stringify(payload);
                    if (encoded === lastPayload) return;
                    lastPayload = encoded;
                    $THEME_HOST.postMessage(encoded);
                  };
                  const attachObservers = () => {
                    sendColor();
                    const schedule = () => requestAnimationFrame(sendColor);
                    const meta = document.querySelector('meta[name="theme-color"]');
                    if (meta) {
                      new MutationObserver(schedule).observe(meta, { attributes: true, attributeFilter: ["content"] });
                    }
                    new MutationObserver(schedule).observe(document.documentElement, {
                      attributes: true,
                      attributeFilter: ["class", "data-theme", "style"],
                    });
                    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", schedule);
                  };
                  window.addEventListener("DOMContentLoaded", attachObservers, { once: true });
                  // shell-ui's stylesheet is injected by a dynamic import, so its background is not applied yet at DOMContentLoaded.
                  window.addEventListener("load", sendColor, { once: true });
                }
            """.trimIndent()
            WebViewCompat.addDocumentStartJavaScript(webView, themeJs, rules)
        }

        private fun parseThemePalette(json: JSONObject): ThemePalette? {
            val parsedBg = parseHexColor(json.optString("color"), opaqueOnly = true)
            val isDark = when {
                json.has("isDark") -> json.optBoolean("isDark")
                parsedBg != null -> ColorUtils.calculateLuminance(parsedBg) <= 0.5
                else -> return null
            }
            val fallback = ThemePalette.defaults(isDark)
            return ThemePalette(
                isDark = isDark,
                background = parsedBg ?: fallback.background,
                popover = parseHexColor(json.optString("popover"), opaqueOnly = true) ?: fallback.popover,
                popoverForeground = parseHexColor(json.optString("popoverForeground")) ?: fallback.popoverForeground,
                mutedForeground = parseHexColor(json.optString("mutedForeground")) ?: fallback.mutedForeground,
                accent = parseHexColor(json.optString("accent")) ?: fallback.accent,
                primary = parseHexColor(json.optString("primary")) ?: fallback.primary,
                border = parseHexColor(json.optString("border")) ?: fallback.border,
            )
        }

        private fun parseHexColor(raw: String, opaqueOnly: Boolean = false): Int? {
            val regex = if (opaqueOnly) RGB_HEX_RE else ARGB_HEX_RE
            if (!regex.matches(raw)) return null
            return Color.parseColor(raw)
        }
    }
}
