package io.github.jasonzzx.pikawebview

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID

/**
 * Coordinates WebView `onShowFileChooser` with the RN `@expo/ui` attachment
 * sheet and Android system pickers (Camera without CAMERA permission, Photo
 * Picker, and OpenDocument).
 */
object PikaFileChooser {
  private const val REQ_CAMERA = 47001
  private const val REQ_PHOTO = 47002
  private const val REQ_FILE = 47003

  private val IMAGE_EXTENSIONS = setOf("jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "avif")

  private data class PendingRequest(
    val requestId: Int,
    val callback: ValueCallback<Array<Uri>>,
    val multiple: Boolean,
    val mimeTypes: Array<String>,
    var cameraUri: Uri? = null,
  )

  private var nextRequestId = 1
  private var pending: PendingRequest? = null

  fun onShowFileChooser(
    activity: Activity,
    view: PikaWebView,
    callback: ValueCallback<Array<Uri>>,
    params: WebChromeClient.FileChooserParams,
  ): Boolean {
    cancel()

    val multiple = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
    val parsed = parseAcceptTypes(params.acceptTypes)
    val requestId = nextRequestId++
    val request = PendingRequest(requestId, callback, multiple, parsed.mimeTypes)
    pending = request

    // Non-image inputs (e.g. `.zip` skill upload) bypass the attachment sheet
    // and jump directly to the system document picker without camera/photo.
    if (!parsed.hasImage) {
      launchFilePicker(activity, request)
      return true
    }

    val modes = if (parsed.hasNonImage) {
      listOf("camera", "photo", "file")
    } else {
      listOf("camera", "photo")
    }
    view.fileChooserRequest(requestId, modes, multiple)
    return true
  }

  fun resolve(activity: Activity?, requestId: Int, mode: String) {
    val current = pending ?: return
    if (current.requestId != requestId) return
    if (activity == null) {
      cancel(requestId)
      return
    }
    when (mode) {
      "camera" -> launchCamera(activity, current)
      "photo" -> launchPhotoPicker(activity, current)
      "file" -> launchFilePicker(activity, current)
      else -> cancel(requestId)
    }
  }

  fun cancel(requestId: Int? = null) {
    val current = pending ?: return
    if (requestId != null && current.requestId != requestId) return
    pending = null
    current.callback.onReceiveValue(null)
  }

  fun clearCameraCache(activity: Activity?) {
    activity?.let { File(it.cacheDir, "camera").listFiles()?.forEach { f -> f.delete() } }
  }

  fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode !in REQ_CAMERA..REQ_FILE) return
    val current = pending ?: return
    pending = null

    if (resultCode != Activity.RESULT_OK) {
      current.callback.onReceiveValue(null)
      return
    }

    if (requestCode == REQ_CAMERA) {
      val uri = current.cameraUri
      current.callback.onReceiveValue(if (uri != null) arrayOf(uri) else null)
      return
    }

    val uris = extractUris(data)
    current.callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
  }

  private fun startPicker(activity: Activity, request: PendingRequest, code: Int, buildIntent: () -> Intent) {
    runCatching {
      @Suppress("DEPRECATION")
      activity.startActivityForResult(buildIntent(), code)
    }.onFailure {
      cancel(request.requestId)
    }
  }

  private fun launchCamera(activity: Activity, request: PendingRequest) {
    startPicker(activity, request, REQ_CAMERA) {
      val cameraDir = File(activity.cacheDir, "camera").apply { mkdirs() }
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(cameraDir, "${UUID.randomUUID()}.jpg"))
      request.cameraUri = uri
      Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
        putExtra(MediaStore.EXTRA_OUTPUT, uri)
        addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    }
  }

  private fun launchPhotoPicker(activity: Activity, request: PendingRequest) {
    startPicker(activity, request, REQ_PHOTO) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        Intent(MediaStore.ACTION_PICK_IMAGES).apply {
          type = "image/*"
          if (request.multiple) {
            putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
          }
        }
      } else {
        Intent(Intent.ACTION_GET_CONTENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "image/*"
          putExtra(Intent.EXTRA_ALLOW_MULTIPLE, request.multiple)
        }
      }
    }
  }

  private fun launchFilePicker(activity: Activity, request: PendingRequest) {
    startPicker(activity, request, REQ_FILE) {
      Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        if (request.mimeTypes.size == 1) {
          type = request.mimeTypes[0]
        } else {
          type = "*/*"
          putExtra(Intent.EXTRA_MIME_TYPES, request.mimeTypes)
        }
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, request.multiple)
      }
    }
  }

  private fun extractUris(data: Intent?): List<Uri> {
    if (data == null) return emptyList()
    val clip = data.clipData
    if (clip != null && clip.itemCount > 0) {
      return (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
    }
    return listOfNotNull(data.data)
  }

  private data class AcceptResult(
    val mimeTypes: Array<String>,
    val hasImage: Boolean,
    val hasNonImage: Boolean,
  )

  private fun parseAcceptTypes(rawTypes: Array<String>?): AcceptResult {
    val tokens = rawTypes
      ?.flatMap { it.split(",") }
      ?.map { it.trim().lowercase() }
      ?.filter { it.isNotEmpty() }
      .orEmpty()

    if (tokens.isEmpty()) {
      return AcceptResult(arrayOf("*/*"), hasImage = true, hasNonImage = true)
    }

    val mimeMap = MimeTypeMap.getSingleton()
    val resolved = linkedSetOf<String>()
    var hasImage = false
    var hasNonImage = false
    var relaxToWildcard = false

    for (token in tokens) {
      if (token == "*/*") {
        hasImage = true
        hasNonImage = true
        relaxToWildcard = true
        continue
      }
      if (token.startsWith(".")) {
        val ext = token.removePrefix(".")
        val mime = mimeMap.getMimeTypeFromExtension(ext)
        if (ext in IMAGE_EXTENSIONS || (mime != null && mime.startsWith("image/"))) {
          hasImage = true
        } else {
          hasNonImage = true
        }
        if (mime != null) {
          resolved.add(mime)
        } else {
          // Unknown extension (e.g. `.md` on devices without markdown MIME) relaxes picker to `*/*`.
          relaxToWildcard = true
        }
      } else {
        if (token.startsWith("image/")) {
          hasImage = true
        } else {
          hasNonImage = true
        }
        resolved.add(token)
      }
    }

    val finalMimes = if (relaxToWildcard || resolved.isEmpty()) {
      arrayOf("*/*")
    } else {
      resolved.toTypedArray()
    }
    return AcceptResult(finalMimes, hasImage, hasNonImage)
  }
}
