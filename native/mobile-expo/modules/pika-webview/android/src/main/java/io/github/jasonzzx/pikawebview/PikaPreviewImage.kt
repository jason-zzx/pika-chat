package io.github.jasonzzx.pikawebview

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * Downloads single preview images into `cacheDir/preview/` with strict
 * single-hop Profile Cookie rules (3xx redirects never forward cookies) and
 * copies cached images to Android's system clipboard via `FileProvider`.
 */
object PikaPreviewImage {
  private const val PREVIEW_DIR = "preview"
  private const val MAX_REDIRECTS = 5
  private const val CONNECT_TIMEOUT_MS = 15_000
  private const val READ_TIMEOUT_MS = 20_000

  fun clearCache(context: Context) {
    File(context.cacheDir, PREVIEW_DIR).listFiles()?.forEach { it.delete() }
  }

  fun fetch(
    context: Context,
    origin: String,
    rawUrl: String,
    filename: String,
    profileCookie: String?,
  ): String {
    var currentUrl = resolveHttpUrl(origin, rawUrl)
    val baseOrigin = normalizeOrigin(URL(origin))

    for (hop in 0..MAX_REDIRECTS) {
      val conn = (currentUrl.openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = CONNECT_TIMEOUT_MS
        readTimeout = READ_TIMEOUT_MS
        requestMethod = "GET"
        setRequestProperty("Accept", "image/*,*/*;q=0.8")
        // Single-hop rule: only attach Profile Cookie on hop 0 to the matching origin.
        if (hop == 0 && !profileCookie.isNullOrEmpty() && normalizeOrigin(currentUrl) == baseOrigin) {
          setRequestProperty("Cookie", profileCookie)
        }
      }

      try {
        val code = conn.responseCode
        if (code in setOf(301, 302, 303, 307, 308)) {
          val location = conn.getHeaderField("Location")
            ?: throw IllegalStateException("Redirect without Location header")
          currentUrl = resolveHttpUrl(currentUrl.toString(), location)
          continue
        }
        if (code != HttpURLConnection.HTTP_OK) {
          throw IllegalStateException("Preview download failed: HTTP $code")
        }

        val ext = resolveExtension(conn.contentType, filename)
        val dir = File(context.cacheDir, PREVIEW_DIR).apply { mkdirs() }
        val file = File(dir, "${UUID.randomUUID()}.$ext")
        conn.inputStream.use { input ->
          file.outputStream().use { output -> input.copyTo(output) }
        }
        return file.absolutePath
      } finally {
        conn.disconnect()
      }
    }

    throw IllegalStateException("Too many redirects")
  }

  fun copyToClipboard(context: Context, filePath: String, filename: String) {
    val file = File(filePath)
    val uri = FileProvider.getUriForFile(
      context,
      "${context.packageName}.fileprovider",
      file,
    )
    val label = filename.ifEmpty { file.name }
    val clip = ClipData.newUri(context.contentResolver, label, uri)
    val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    manager.setPrimaryClip(clip)
  }

  private fun resolveHttpUrl(base: String, raw: String): URL {
    val resolved = URL(URL(base), raw)
    val protocol = resolved.protocol.lowercase()
    if (protocol != "http" && protocol != "https") {
      throw IllegalArgumentException("Unsupported image URL protocol: $protocol")
    }
    return resolved
  }

  private fun normalizeOrigin(url: URL): String {
    val scheme = url.protocol.lowercase()
    val host = url.host.lowercase()
    val port = if (url.port == -1 || url.port == url.defaultPort) "" else ":${url.port}"
    return "$scheme://$host$port"
  }

  private fun resolveExtension(contentType: String?, filename: String): String {
    val headerMime = contentType?.substringBefore(';')?.trim()?.lowercase()
    if (!headerMime.isNullOrEmpty() && headerMime.startsWith("image/")) {
      MimeTypeMap.getSingleton().getExtensionFromMimeType(headerMime)
        ?.takeIf { it.isNotEmpty() }
        ?.let { return it }
    }
    val fromName = filename.substringAfterLast('.', "").lowercase().filter { it.isLetterOrDigit() }
    return if (fromName.isNotEmpty() && fromName.length <= 8) fromName else "png"
  }
}
