package io.github.jasonzzx.pikawebview

import android.content.Context
import android.net.Uri
import android.webkit.MimeTypeMap
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

data class FetchedFile(val file: File, val mimeType: String)

/**
 * Fetches files of the connected server into the cache for the image preview, "Open with" and downloads. The
 * requests are the app's own, so on Android 17 they use its local network permission, which the system download
 * provider does not have.
 */
object PikaHttpFetch {
  private const val MAX_REDIRECTS = 5
  private const val CONNECT_TIMEOUT_MS = 15_000
  private const val READ_TIMEOUT_MS = 30_000
  private const val MAX_NAME_BYTES = 200
  private const val UNKNOWN_TYPE = "application/octet-stream"

  fun clearCacheDir(context: Context, name: String) {
    File(context.cacheDir, name).deleteRecursively()
  }

  /** Same form as the origins the app stores: lower case, without a default port. */
  fun originOf(uri: Uri): String? {
    val scheme = uri.scheme?.lowercase()
    if (scheme != "http" && scheme != "https") return null
    val host = uri.host?.lowercase() ?: return null
    val port = uri.port
    val isDefaultPort = port == -1 || port == (if (scheme == "http") 80 else 443)
    return if (isDefaultPort) "$scheme://$host" else "$scheme://$host:$port"
  }

  /** The route answers 200, or 302 to a presigned storage URL that must never get the session cookie. */
  fun downloadToCache(
    context: Context,
    origin: String,
    rawUrl: String,
    cacheSubDir: String,
    fallbackName: String,
    profileCookie: String?,
  ): FetchedFile {
    var url = URL(URL(origin), rawUrl)
    for (hop in 0..MAX_REDIRECTS) {
      val conn = url.openConnection() as HttpURLConnection
      try {
        conn.instanceFollowRedirects = false
        conn.connectTimeout = CONNECT_TIMEOUT_MS
        conn.readTimeout = READ_TIMEOUT_MS
        // The default is a transparent gzip, which hides Content-Length and with it an incomplete file.
        conn.setRequestProperty("Accept-Encoding", "identity")
        // Only the first hop, even when a redirect leads back to the same URL.
        if (hop == 0 && profileCookie != null && originOf(Uri.parse(url.toString())) == origin) {
          conn.setRequestProperty("Cookie", profileCookie)
        }
        val code = conn.responseCode
        if (code in setOf(301, 302, 303, 307, 308)) {
          url = URL(url, conn.getHeaderField("Location"))
          continue
        }
        check(code == HttpURLConnection.HTTP_OK) { "HTTP $code" }
        return store(conn, File(context.cacheDir, "$cacheSubDir/${UUID.randomUUID()}"), fallbackName)
      } finally {
        conn.disconnect()
      }
    }
    error("Too many redirects")
  }

  private fun store(conn: HttpURLConnection, dir: File, fallbackName: String): FetchedFile {
    val mimeType = conn.contentType?.substringBefore(';')?.trim()?.lowercase() ?: UNKNOWN_TYPE
    // RFC 5987; the server also sends it through its storage redirects.
    val sentName = conn.getHeaderField("Content-Disposition")
      ?.let { Regex("filename\\*=UTF-8''([^;]+)").find(it) }
      ?.let { Uri.decode(it.groupValues[1]) }
    val name = sanitizeFileName(sentName ?: fallbackName)
    // MediaStore takes a file for an image only with an extension that says so.
    val filename = if (mimeType.startsWith("image/")) completeFileName(name, extensionOf(mimeType)) else name
    try {
      dir.mkdirs()
      val file = File(dir, filename)
      val copied = conn.inputStream.use { input -> file.outputStream().use { input.copyTo(it) } }
      check(conn.contentLengthLong < 0 || copied == conn.contentLengthLong) { "Incomplete file" }
      return FetchedFile(file, mimeType)
    } catch (e: Exception) {
      dir.deleteRecursively()
      throw e
    }
  }

  fun mimeTypeOf(filename: String): String =
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(filename.substringAfterLast('.', "").lowercase())
      ?: UNKNOWN_TYPE

  fun extensionOf(mimeType: String): String? = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType)

  /** Appends the extension of the file's actual type to a name whose own extension means nothing to Android. */
  fun completeFileName(name: String, extension: String?): String {
    val types = MimeTypeMap.getSingleton()
    val isKnown = types.hasExtension(name.substringAfterLast('.', "").lowercase())
    return if (isKnown || extension == null) name else "$name.$extension"
  }

  fun sanitizeFileName(raw: String): String {
    val clean = raw.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trimStart('.').ifEmpty { "file" }
    // File systems limit a name to 255 bytes, which is only 85 Chinese characters.
    val extension = clean.substringAfterLast('.', "").let { if (it.length in 1..10) ".$it" else "" }
    var stem = clean.removeSuffix(extension)
    while (stem.toByteArray().size > MAX_NAME_BYTES) stem = stem.dropLast(1)
    return stem + extension
  }
}
