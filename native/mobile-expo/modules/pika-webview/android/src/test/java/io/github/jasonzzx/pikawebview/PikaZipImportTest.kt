package io.github.jasonzzx.pikawebview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.charset.StandardCharsets
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.concurrent.thread

class PikaZipImportTest {
  @get:Rule
  val tempFolder = TemporaryFolder()

  private fun writeZip(name: String, entries: List<Pair<String, ByteArray>>): File {
    val file = tempFolder.newFile(name)
    ZipOutputStream(file.outputStream()).use { zos ->
      for ((entryName, bytes) in entries) {
        zos.putNextEntry(ZipEntry(entryName))
        zos.write(bytes)
        zos.closeEntry()
      }
    }
    return file
  }

  @Test
  fun rejectsZipMissingConversationJson() {
    val zip = writeZip("no-conv.zip", listOf("files/a.txt" to "hello".toByteArray()))
    assertNull(PikaZipImport.uploadZip(zip, "http://127.0.0.1:1/import", "http://127.0.0.1:1", null))
  }

  @Test
  fun rejectsCorruptZip() {
    val broken = tempFolder.newFile("broken.zip").apply { writeText("not a zip") }
    assertNull(PikaZipImport.uploadZip(broken, "http://127.0.0.1:1/import", "http://127.0.0.1:1", null))
  }

  @Test
  fun streamsExactContentLengthWithUtf8AndFilesArchivePaths() {
    val headers = linkedMapOf<String, String>()
    var receivedBody = ByteArray(0)

    val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
    val worker = thread {
      server.accept().use { socket ->
        val input = BufferedInputStream(socket.getInputStream())
        val headerBuf = ByteArrayOutputStream()
        var matched = 0
        val sep = byteArrayOf('\r'.code.toByte(), '\n'.code.toByte(), '\r'.code.toByte(), '\n'.code.toByte())
        while (matched < 4) {
          val b = input.read()
          if (b == -1) break
          headerBuf.write(b)
          matched = if (b.toByte() == sep[matched]) matched + 1 else if (b.toByte() == sep[0]) 1 else 0
        }
        val lines = headerBuf.toString(StandardCharsets.UTF_8.name()).split("\r\n")
        for (line in lines.drop(1)) {
          val colon = line.indexOf(':')
          if (colon > 0) {
            headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
          }
        }
        val contentLength = headers["content-length"]?.toInt() ?: 0
        val body = ByteArray(contentLength)
        var read = 0
        while (read < contentLength) {
          val n = input.read(body, read, contentLength - read)
          if (n <= 0) break
          read += n
        }
        receivedBody = body

        val reply = """{"topic":{"id":"t1","assistantId":"a1"}}""".toByteArray(StandardCharsets.UTF_8)
        val responseHeaders = (
          "HTTP/1.1 201 Created\r\n" +
            "Content-Type: application/json\r\n" +
            "Set-Cookie: sid=new; Path=/\r\n" +
            "Content-Length: ${reply.size}\r\n" +
            "Connection: close\r\n\r\n"
          ).toByteArray(StandardCharsets.UTF_8)
        socket.getOutputStream().use { out ->
          out.write(responseHeaders)
          out.write(reply)
          out.flush()
        }
      }
    }

    try {
      val convJson = """{"format":"pika-chat.conversation","version":1,"title":"测试","messages":[]}"""
      val attachmentBytes = "PNG-BYTES".toByteArray(StandardCharsets.UTF_8)
      val zip = writeZip(
        "valid.zip",
        listOf(
          "conversation.json" to convJson.toByteArray(StandardCharsets.UTF_8),
          "files/年度报告.png" to attachmentBytes,
          "ignored.txt" to "skip".toByteArray(StandardCharsets.UTF_8),
        ),
      )

      val origin = "http://127.0.0.1:${server.localPort}"
      val resp = PikaZipImport.uploadZip(
        zipFile = zip,
        endpointUrl = "$origin/api/assistants/a1/topics/import",
        origin = origin,
        profileCookie = "sid=old",
      )!!
      worker.join(5_000)

      assertEquals(201, resp.status)
      assertEquals("""{"topic":{"id":"t1","assistantId":"a1"}}""", resp.body)
      assertEquals(listOf("sid=new; Path=/"), resp.setCookies)
      assertEquals("sid=old", headers["cookie"])
      assertEquals(origin, headers["origin"])
      assertEquals(receivedBody.size.toString(), headers["content-length"])

      val bodyText = receivedBody.toString(StandardCharsets.UTF_8)
      assertTrue(bodyText.contains("""name="conversation""""))
      assertTrue(bodyText.contains(convJson))
      assertTrue(bodyText.contains("""name="files"; filename="files/年度报告.png""""))
      assertTrue(bodyText.contains("Content-Type: application/octet-stream"))
      assertTrue(bodyText.contains("PNG-BYTES"))
      assertTrue(!bodyText.contains("ignored.txt"))
    } finally {
      server.close()
    }
  }
}
