package io.github.jasonzzx.pikawebview

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.os.Build
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.VelocityTracker
import android.view.animation.PathInterpolator
import android.widget.ImageView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Native UI-thread zoomable image viewer for single-image fullscreen preview:
 * - Pinch zoom 1x..5x around touch midpoint
 * - Double-tap animated toggle 1x <-> 2.5x around tap anchor
 * - Drag to pan while zoomed
 * - Swipe down while unzoomed to dismiss with live scale & backdrop fade
 * - Single-tap to toggle chrome bars
 */
class PikaImageZoomView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onTap by EventDispatcher<Map<String, Any>>()
  private val onDismissDrag by EventDispatcher<Map<String, Float>>()
  private val onDismiss by EventDispatcher<Map<String, Any>>()
  private val onError by EventDispatcher<Map<String, Any>>()

  private val density = resources.displayMetrics.density
  private val dismissThresholdPx = 120f * density
  private val dismissVelocityThreshold = 900f * density
  private val interpolator = PathInterpolator(0.2f, 0f, 0f, 1f)

  private val imageView = ImageView(context).apply {
    scaleType = ImageView.ScaleType.MATRIX
  }

  private val matrix = Matrix()
  private var intrinsicWidth = 0f
  private var intrinsicHeight = 0f
  private var baseScale = 1f
  private var currentScale = 1f
  private var panX = 0f
  private var panY = 0f

  private var loadedPath = ""
  private var loadGeneration = 0

  private var isScaling = false
  private var isDismissDragging = false
  private var dismissOffsetY = 0f
  private var lastDragY = 0f
  private var velocityTracker: VelocityTracker? = null
  private var activeAnimator: ValueAnimator? = null

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
        if (isDismissDragging) return false
        activeAnimator?.cancel()
        isScaling = true
        return true
      }

      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val prevScale = currentScale
        val nextScale = (prevScale * detector.scaleFactor).coerceIn(MIN_SCALE, MAX_SCALE)
        val factor = nextScale / prevScale
        if (abs(factor - 1f) < 0.0001f) return true
        val cx = width / 2f
        val cy = height / 2f
        val focusX = detector.focusX - cx
        val focusY = detector.focusY - cy
        panX = focusX - (focusX - panX) * factor
        panY = focusY - (focusY - panY) * factor
        currentScale = nextScale
        clampPan()
        applyMatrix()
        return true
      }

      override fun onScaleEnd(detector: ScaleGestureDetector) {
        isScaling = false
      }
    },
  )

  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(e: MotionEvent): Boolean = true

      override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
        onTap(emptyMap())
        return true
      }

      override fun onDoubleTap(e: MotionEvent): Boolean {
        if (intrinsicWidth <= 0f || intrinsicHeight <= 0f) return true
        val targetScale = if (currentScale > 1.05f) MIN_SCALE else DOUBLE_TAP_SCALE
        val targetPanX: Float
        val targetPanY: Float
        if (targetScale <= MIN_SCALE) {
          targetPanX = 0f
          targetPanY = 0f
        } else {
          val cx = width / 2f
          val cy = height / 2f
          val factor = targetScale / currentScale
          val fx = e.x - cx
          val fy = e.y - cy
          val bounds = panBounds(targetScale)
          targetPanX = (fx - (fx - panX) * factor).coerceIn(-bounds.first, bounds.first)
          targetPanY = (fy - (fy - panY) * factor).coerceIn(-bounds.second, bounds.second)
        }
        animateTransform(targetScale, targetPanX, targetPanY)
        return true
      }

      override fun onScroll(
        e1: MotionEvent?,
        e2: MotionEvent,
        distanceX: Float,
        distanceY: Float,
      ): Boolean {
        if (isScaling) return false
        if (currentScale > 1.02f) {
          panX -= distanceX
          panY -= distanceY
          clampPan()
          applyMatrix()
          return true
        }
        if (!isDismissDragging && abs(distanceY) > abs(distanceX) && distanceY < 0f) {
          isDismissDragging = true
          dismissOffsetY = 0f
          lastDragY = e2.y
        }
        return isDismissDragging
      }
    },
  )

  init {
    addView(imageView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  fun setFilePathProp(path: String) {
    if (path == loadedPath) return
    loadedPath = path
    val gen = ++loadGeneration
    if (path.isEmpty()) {
      imageView.setImageDrawable(null)
      intrinsicWidth = 0f
      intrinsicHeight = 0f
      return
    }
    DECODE_EXECUTOR.execute {
      val bitmap = runCatching { decodeDownsampled(File(path)) }.getOrNull()
      post {
        if (gen != loadGeneration) {
          bitmap?.recycle()
          return@post
        }
        if (bitmap == null) {
          onError(emptyMap())
          return@post
        }
        intrinsicWidth = bitmap.width.toFloat()
        intrinsicHeight = bitmap.height.toFloat()
        imageView.setImageBitmap(bitmap)
        resetTransform()
      }
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val w = r - l
    val h = b - t
    imageView.layout(0, 0, w, h)
    if (changed) {
      recomputeBaseScale()
      clampPan()
      applyMatrix()
    }
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      activeAnimator?.cancel()
      releaseVelocityTracker()
      velocityTracker = VelocityTracker.obtain()
    }
    velocityTracker?.addMovement(event)

    scaleDetector.onTouchEvent(event)
    gestureDetector.onTouchEvent(event)

    when (event.actionMasked) {
      MotionEvent.ACTION_MOVE -> {
        if (isDismissDragging && !isScaling) {
          val dy = event.y - lastDragY
          lastDragY = event.y
          dismissOffsetY = max(0f, dismissOffsetY + dy)
          applyDismissVisuals(dismissOffsetY)
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        if (isDismissDragging) {
          velocityTracker?.computeCurrentVelocity(1000)
          val vy = velocityTracker?.yVelocity ?: 0f
          val shouldDismiss = event.actionMasked != MotionEvent.ACTION_CANCEL &&
            (dismissOffsetY > dismissThresholdPx || vy > dismissVelocityThreshold)
          isDismissDragging = false
          if (shouldDismiss) {
            onDismiss(emptyMap())
          } else {
            animateDismissReset()
          }
        }
        releaseVelocityTracker()
      }
    }
    return true
  }

  private fun resetTransform() {
    currentScale = MIN_SCALE
    panX = 0f
    panY = 0f
    dismissOffsetY = 0f
    imageView.translationY = 0f
    imageView.scaleX = 1f
    imageView.scaleY = 1f
    recomputeBaseScale()
    applyMatrix()
  }

  private fun recomputeBaseScale() {
    if (width <= 0 || height <= 0 || intrinsicWidth <= 0f || intrinsicHeight <= 0f) {
      baseScale = 1f
      return
    }
    baseScale = min(width / intrinsicWidth, height / intrinsicHeight)
  }

  private fun panBounds(scale: Float): Pair<Float, Float> {
    val scaledW = intrinsicWidth * baseScale * scale
    val scaledH = intrinsicHeight * baseScale * scale
    val maxX = max(0f, (scaledW - width) / 2f)
    val maxY = max(0f, (scaledH - height) / 2f)
    return maxX to maxY
  }

  private fun clampPan() {
    val (maxX, maxY) = panBounds(currentScale)
    panX = panX.coerceIn(-maxX, maxX)
    panY = panY.coerceIn(-maxY, maxY)
  }

  private fun applyMatrix() {
    if (intrinsicWidth <= 0f || intrinsicHeight <= 0f || width <= 0 || height <= 0) return
    val totalScale = baseScale * currentScale
    matrix.reset()
    matrix.postTranslate(-intrinsicWidth / 2f, -intrinsicHeight / 2f)
    matrix.postScale(totalScale, totalScale)
    matrix.postTranslate(width / 2f + panX, height / 2f + panY)
    imageView.imageMatrix = matrix
  }

  private fun applyDismissVisuals(offsetY: Float) {
    val maxDistance = max(1f, height * 0.45f)
    val progress = (offsetY / maxDistance).coerceIn(0f, 1f)
    imageView.translationY = offsetY
    val shrink = 1f - progress * 0.22f
    imageView.scaleX = shrink
    imageView.scaleY = shrink
    onDismissDrag(mapOf("progress" to progress))
  }

  private fun animateDismissReset() {
    activeAnimator?.cancel()
    val startY = dismissOffsetY
    activeAnimator = ValueAnimator.ofFloat(startY, 0f).apply {
      duration = 200L
      interpolator = this@PikaImageZoomView.interpolator
      addUpdateListener { anim ->
        dismissOffsetY = anim.animatedValue as Float
        applyDismissVisuals(dismissOffsetY)
      }
      start()
    }
  }

  private fun animateTransform(targetScale: Float, targetPanX: Float, targetPanY: Float) {
    activeAnimator?.cancel()
    val startScale = currentScale
    val startPanX = panX
    val startPanY = panY
    activeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 220L
      interpolator = this@PikaImageZoomView.interpolator
      addUpdateListener { anim ->
        val t = anim.animatedValue as Float
        currentScale = startScale + (targetScale - startScale) * t
        panX = startPanX + (targetPanX - startPanX) * t
        panY = startPanY + (targetPanY - startPanY) * t
        clampPan()
        applyMatrix()
      }
      start()
    }
  }

  private fun releaseVelocityTracker() {
    velocityTracker?.recycle()
    velocityTracker = null
  }

  override fun onDetachedFromWindow() {
    loadGeneration++
    activeAnimator?.cancel()
    activeAnimator = null
    releaseVelocityTracker()
    imageView.setImageDrawable(null)
    super.onDetachedFromWindow()
  }

  companion object {
    private const val MIN_SCALE = 1f
    private const val DOUBLE_TAP_SCALE = 2.5f
    private const val MAX_SCALE = 5f
    private const val MAX_DECODE_DIMENSION = 4096
    private val DECODE_EXECUTOR = Executors.newSingleThreadExecutor()

    private fun decodeDownsampled(file: File): Bitmap? {
      if (!file.exists()) return null
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val source = ImageDecoder.createSource(file)
        return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          val w = info.size.width
          val h = info.size.height
          val longest = max(w, h)
          if (longest > MAX_DECODE_DIMENSION) {
            val ratio = MAX_DECODE_DIMENSION.toFloat() / longest.toFloat()
            decoder.setTargetSize(
              max(1, (w * ratio).toInt()),
              max(1, (h * ratio).toInt()),
            )
          }
        }
      }
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.absolutePath, bounds)
      var sample = 1
      val longest = max(bounds.outWidth, bounds.outHeight)
      while (longest / sample > MAX_DECODE_DIMENSION) {
        sample *= 2
      }
      val opts = BitmapFactory.Options().apply { inSampleSize = sample }
      return BitmapFactory.decodeFile(file.absolutePath, opts)
    }
  }
}
