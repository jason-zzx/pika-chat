package io.github.jasonzzx.pikawebview

import android.content.Context
import android.net.Uri
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.zip.ZipFile

data class ZipImportResponse(val status: Int, val body: String, val setCookies: List<String>)

/**
 * Streams a conversation export `.zip` directly to `POST /api/assistants/[id]/topics/import` as a
 * multipart/form-data request with an exact `Content-Length` and verbatim UTF-8 `"files/..."`
 * filenames (React Native's `FormData` rewrites `/` to `_` and percent-encodes filenames).
 * Returns `null` when the file is not a conversation export.
 */
object PikaZipImport {
  private const val CONNECT_TIMEOUT_MS = 15_000
  private val CRLF = "\r\n".toByteArray(StandardCharsets.UTF_8)

  fun importFromUri(
    context: Context,
    origin: String,
    assistantId: String,
    uriString: String,
    profileCookie: String?,
  ): ZipImportResponse? {
    val importDir = File(context.cacheDir, "import").apply { mkdirs() }
    val tempZip = File(importDir, "${UUID.randomUUID()}.zip")
    try {
      context.contentResolver.openInputStream(Uri.parse(uriString))!!.use { stream -> tempZip.outputStream().use { stream.copyTo(it) } }
      val endpoint = "$origin/api/assistants/${Uri.encode(assistantId)}/topics/import"
      return uploadZip(tempZip, endpoint, origin, profileCookie)
    } finally {
      tempZip.delete()
    }
  }

  /** Pure JVM entry point (tested directly with JUnit). */
  internal fun uploadZip(
    zipFile: File,
    endpointUrl: String,
    origin: String,
    profileCookie: String?,
  ): ZipImportResponse? {
    val zip = try {
      ZipFile(zipFile)
    } catch (_: IOException) {
      return null
    }

    return zip.use { archive ->
      val conv = archive.getEntry("conversation.json") ?: return null
      val fileEntries = archive.entries().asSequence().filter { !it.isDirectory && it.name.startsWith("files/") }
      val boundary = "----PikaZip${UUID.randomUUID().toString().replace("-", "")}"

      val convHeader = buildString {
        append("--").append(boundary).append("\r\n")
        append("Content-Disposition: form-data; name=\"conversation\"\r\n\r\n")
      }.toByteArray(StandardCharsets.UTF_8)

      // Server reads attachment mediaType from conversation.json, not the multipart part header.
      val fileParts = fileEntries.map { entry ->
        val header = buildString {
          append("--").append(boundary).append("\r\n")
          append("Content-Disposition: form-data; name=\"files\"; filename=\"")
          append(escapeMultipartFilename(entry.name))
          append("\"\r\nContent-Type: application/octet-stream\r\n\r\n")
        }.toByteArray(StandardCharsets.UTF_8)
        header to entry
      }.toList()

      val closing = "--$boundary--\r\n".toByteArray(StandardCharsets.UTF_8)

      var totalBytes = convHeader.size.toLong() + conv.size + CRLF.size + closing.size
      for ((header, entry) in fileParts) {
        totalBytes += header.size.toLong() + entry.size + CRLF.size
      }

      val conn = URL(endpointUrl).openConnection() as HttpURLConnection
      try {
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.instanceFollowRedirects = false
        conn.connectTimeout = CONNECT_TIMEOUT_MS
        // The server commits the topic before extracting attachment text; timing out early causes duplicate topics on retry.
        conn.readTimeout = 0
        conn.setFixedLengthStreamingMode(totalBytes)
        conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        conn.setRequestProperty("Accept", "application/json")
        conn.setRequestProperty("Origin", origin)
        if (!profileCookie.isNullOrEmpty()) {
          conn.setRequestProperty("Cookie", profileCookie)
        }

        conn.outputStream.use { out ->
          out.write(convHeader)
          archive.getInputStream(conv).use { it.copyTo(out) }
          out.write(CRLF)
          for ((header, entry) in fileParts) {
            out.write(header)
            archive.getInputStream(entry).use { it.copyTo(out) }
            out.write(CRLF)
          }
          out.write(closing)
          out.flush()
        }

        val status = conn.responseCode
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        val body = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: ""
        val setCookies = conn.headerFields.entries
          .filter { (key, _) -> key != null && key.equals("Set-Cookie", ignoreCase = true) }
          .flatMap { (_, values) -> values.orEmpty() }
        ZipImportResponse(status, body, setCookies)
      } finally {
        conn.disconnect()
      }
    }
  }

  private fun escapeMultipartFilename(name: String): String =
    name.replace("\r", "%0D").replace("\n", "%0A").replace("\"", "%22")
}
