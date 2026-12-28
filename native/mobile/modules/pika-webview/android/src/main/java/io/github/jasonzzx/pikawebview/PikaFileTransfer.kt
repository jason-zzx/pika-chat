package io.github.jasonzzx.pikawebview

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.widget.Toast
import androidx.annotation.RequiresApi
import androidx.annotation.StringRes
import androidx.core.content.FileProvider
import java.io.File
import java.io.OutputStream
import java.util.UUID
import kotlin.concurrent.thread

/** Opens, downloads, saves, shares and copies files. Call from the UI thread; the file work runs on its own thread. */
object PikaFileTransfer {
  private const val REQ_SAVE_DOCUMENT = 47004

  private var pendingSave: File? = null

  fun isOpenableFileUrl(origin: String, uri: Uri): Boolean {
    if (isDownloadableFileUrl(origin, uri)) return true
    val path = uri.pathSegments
    return PikaHttpFetch.originOf(uri) == origin && path.size == 6 &&
      path[0] == "api" && path[1] == "assistants" && path[3] == "knowledge" && path[5] == "file"
  }

  fun isDownloadableFileUrl(origin: String, uri: Uri): Boolean {
    val path = uri.pathSegments
    return PikaHttpFetch.originOf(uri) == origin && path.size == 3 && path[0] == "api" && path[1] == "files"
  }

  fun open(activity: Activity, origin: String, url: Uri) {
    val cookie = cookiesFor(origin).getCookie(url.toString())
    inBackground(activity, R.string.pika_download_failed) {
      val fetched = PikaHttpFetch.downloadToCache(activity, origin, url.toString(), "open", "file", cookie)
      val view = Intent(Intent.ACTION_VIEW)
        .setDataAndType(contentUri(activity, fetched.file), fetched.mimeType)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      // Without an app for the type, the chooser says so itself.
      startChooser(activity, view, R.string.pika_open_with)
    }
  }

  fun download(activity: Activity, origin: String, url: Uri) {
    val cookie = cookiesFor(origin).getCookie(url.toString())
    inBackground(activity, R.string.pika_download_failed) {
      val fetched = PikaHttpFetch.downloadToCache(activity, origin, url.toString(), "download", "file", cookie)
      try {
        save(activity, fetched.file.name) { out -> fetched.file.inputStream().use { it.copyTo(out) } }
      } finally {
        fetched.file.parentFile!!.deleteRecursively()
      }
    }
  }

  fun shareLink(activity: Activity, title: String, url: String) {
    val send = Intent(Intent.ACTION_SEND)
      .setType("text/plain")
      .putExtra(Intent.EXTRA_TEXT, url)
      .putExtra(Intent.EXTRA_SUBJECT, title)
    startChooser(activity, send, R.string.pika_share)
  }

  fun saveBytes(activity: Activity, name: String, mimeType: String, bytes: ByteArray) =
    inBackground(activity, R.string.pika_save_failed) {
      save(activity, resolveName(name, mimeType)) { it.write(bytes) }
    }

  fun shareBytes(activity: Activity, name: String, mimeType: String, bytes: ByteArray) =
    inBackground(activity, R.string.pika_share_failed) {
      share(activity, writeToShareCache(activity, resolveName(name, mimeType)) { it.write(bytes) })
    }

  fun saveLocalFile(activity: Activity, file: File) =
    inBackground(activity, R.string.pika_save_failed) {
      save(activity, file.name) { out -> file.inputStream().use { it.copyTo(out) } }
    }

  fun share(activity: Activity, file: File) {
    val send = Intent(Intent.ACTION_SEND)
      .setType(PikaHttpFetch.mimeTypeOf(file.name))
      .putExtra(Intent.EXTRA_STREAM, contentUri(activity, file))
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    startChooser(activity, send, R.string.pika_share)
  }

  fun copyImage(context: Context, file: File) {
    val clip = ClipData.newUri(context.contentResolver, file.name, contentUri(context, file))
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
  }

  fun onActivityResult(activity: Activity, requestCode: Int, data: Intent?) {
    if (requestCode != REQ_SAVE_DOCUMENT) return
    val file = pendingSave ?: return
    pendingSave = null
    val target = data?.data ?: return
    inBackground(activity, R.string.pika_save_failed) {
      activity.contentResolver.openOutputStream(target)!!.use { out -> file.inputStream().use { it.copyTo(out) } }
      toast(activity, PikaLocale.localizedContext(activity).getString(R.string.pika_saved, file.name))
    }
  }

  private fun resolveName(name: String, mimeType: String) =
    PikaHttpFetch.completeFileName(PikaHttpFetch.sanitizeFileName(name), PikaHttpFetch.extensionOf(mimeType))

  // Android 8–9 saves through the system picker: writing shared folders there needs a storage permission.
  private fun save(activity: Activity, name: String, write: (OutputStream) -> Unit) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      saveToMediaStore(activity, name, write)
      return
    }
    val file = writeToShareCache(activity, name, write)
    activity.runOnUiThread {
      pendingSave = file
      @Suppress("DEPRECATION")
      activity.startActivityForResult(
        Intent(Intent.ACTION_CREATE_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE)
          .setType("*/*")
          .putExtra(Intent.EXTRA_TITLE, name),
        REQ_SAVE_DOCUMENT,
      )
    }
  }

  // Images go to Pictures/Pika Chat (the gallery), everything else to Download/Pika Chat; no picker and no
  // storage permission on Android 10+. The MIME type comes from the extension so MediaStore keeps the file name
  // as is (a mismatching type makes it append its own extension).
  @RequiresApi(Build.VERSION_CODES.Q)
  private fun saveToMediaStore(activity: Activity, name: String, write: (OutputStream) -> Unit) {
    val mimeType = PikaHttpFetch.mimeTypeOf(name)
    val image = mimeType.startsWith("image/")
    val collection = if (image) {
      MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    } else {
      MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    }
    val folder = if (image) Environment.DIRECTORY_PICTURES else Environment.DIRECTORY_DOWNLOADS
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, name)
      put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
      put(MediaStore.MediaColumns.RELATIVE_PATH, "$folder/Pika Chat")
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val resolver = activity.contentResolver
    val item = checkNotNull(resolver.insert(collection, values))
    try {
      checkNotNull(resolver.openOutputStream(item)).use(write)
      resolver.update(item, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
    } catch (e: Exception) {
      resolver.delete(item, null, null)
      throw e
    }
    val res = PikaLocale.localizedContext(activity)
    toast(
      activity,
      if (image) res.getString(R.string.pika_saved_gallery) else res.getString(R.string.pika_saved_downloads, name),
    )
  }

  private fun writeToShareCache(activity: Activity, name: String, write: (OutputStream) -> Unit): File {
    val dir = File(activity.cacheDir, "share/${UUID.randomUUID()}").apply { mkdirs() }
    return File(dir, name).apply { outputStream().use(write) }
  }

  private fun contentUri(context: Context, file: File): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)

  private fun startChooser(activity: Activity, intent: Intent, @StringRes title: Int) = activity.runOnUiThread {
    activity.startActivity(Intent.createChooser(intent, PikaLocale.localizedContext(activity).getString(title)))
  }

  private fun inBackground(activity: Activity, @StringRes failureText: Int, block: () -> Unit) {
    thread(name = "pika-files") {
      runCatching(block).onFailure { toast(activity, PikaLocale.localizedContext(activity).getString(failureText)) }
    }
  }

  private fun toast(activity: Activity, text: String) = activity.runOnUiThread {
    Toast.makeText(activity, text, Toast.LENGTH_LONG).show()
  }
}
