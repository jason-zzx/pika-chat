package io.github.jasonzzx.pikawebview

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.provider.Settings
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.view.inputmethod.InputMethodManager
import com.facebook.react.uimanager.events.NativeGestureUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs

/**
 * Native dual-pane swipe container hosting Child 0 (Workspace Hub) and Child 1
 * (persistent Chat `PikaWebView`).
 *
 * Handled entirely on the Android UI thread (zero JS per-frame roundtrips, no
 * RN gesture/animation dependencies):
 * - Resets `webSwipeAllowed = false` on every `ACTION_DOWN` before dispatching
 *   to the WebView so stale opt-in flags never leak across touches.
 * - Once intercepted (`isDragging == true`), ignores `swipeAllow(false)` sent
 *   by the webpage's `touchcancel`.
 * - Drives Child 1 (`0 -> width`) with subtle `-20% -> 0%` parallax on Child 0.
 */
class PikaSwipeDeck(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onOpenChange by EventDispatcher<Map<String, Boolean>>()

  private val density = resources.displayMetrics.density
  private val edgeExclusionPx = 32f * density
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
  private val flingVelocityThreshold = 600f * density
  private val emphasizedInterpolator = PathInterpolator(0.2f, 0f, 0f, 1f)

  private var isOpen = false
  private var hasAppliedInitialOpen = false
  var swipeEnabled = true
  var requireWebSwipeOptIn = true

  private var progress = 0f // 0f = Chat visible, 1f = Hub visible
  private var webSwipeAllowed = false
  private var isDragging = false

  private var activePointerId = MotionEvent.INVALID_POINTER_ID
  private var downX = 0f
  private var downY = 0f
  private var dragStartX = 0f
  private var dragStartProgress = 0f

  private var velocityTracker: VelocityTracker? = null
  private var animator: ValueAnimator? = null
  private val scrimPaint = Paint().apply { color = Color.BLACK }

  fun setOpenProp(targetOpen: Boolean) {
    if (!hasAppliedInitialOpen || width == 0) {
      hasAppliedInitialOpen = true
      isOpen = targetOpen
      progress = if (targetOpen) 1f else 0f
      applyProgress(progress)
      return
    }
    if (targetOpen != isOpen && !isDragging) {
      animateTo(targetOpen, emitEvent = false)
    }
  }

  /** Called directly on the UI thread by `ChatPage` when the page confirms a safe right-swipe touch. */
  fun setWebSwipeAllowed(allowed: Boolean) {
    if (isDragging && !allowed) return
    webSwipeAllowed = allowed
  }

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    applyProgress(progress)
  }

  // ExpoView inherits LinearLayout (horizontal by default). Override measure
  // and layout so Child 0 (Hub) and Child 1 (Chat) always stack full-bleed at
  // (0, 0, w, h) instead of being placed side by side when requestLayout runs.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val w = MeasureSpec.getSize(widthMeasureSpec)
    val h = MeasureSpec.getSize(heightMeasureSpec)
    setMeasuredDimension(w, h)
    val childW = MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY)
    val childH = MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY)
    for (i in 0 until childCount) {
      getChildAt(i).measure(childW, childH)
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val w = r - l
    val h = b - t
    for (i in 0 until childCount) {
      getChildAt(i).layout(0, 0, w, h)
    }
    applyProgress(progress)
  }

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
      // Reset BEFORE child WebView receives ACTION_DOWN / fires JS touchstart.
      webSwipeAllowed = false
      isDragging = false
      activePointerId = ev.getPointerId(0)
      downX = ev.x
      downY = ev.y
    }
    return super.dispatchTouchEvent(ev)
  }

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    if (!swipeEnabled || width <= 0 || childCount < 2) return false

    when (ev.actionMasked) {
      MotionEvent.ACTION_MOVE -> {
        val index = ev.findPointerIndex(activePointerId)
        if (index < 0) return false
        val x = ev.getX(index)
        val y = ev.getY(index)
        val dx = x - downX
        val dy = y - downY

        if (!isOpen) {
          val allowed = !requireWebSwipeOptIn || webSwipeAllowed
          if (downX > edgeExclusionPx && allowed && dx > touchSlop && dx > abs(dy) * 1.35f) {
            beginDrag(x, ev)
            return true
          }
        } else {
          val hub = getChildAt(0)
          val blockedByHorizontalChild = hub != null && hasHorizontalScrollableAt(hub, downX, downY)
          if (!blockedByHorizontalChild && dx < -touchSlop && abs(dx) > abs(dy) * 1.35f) {
            beginDrag(x, ev)
            return true
          }
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        activePointerId = MotionEvent.INVALID_POINTER_ID
      }
    }
    return false
  }

  override fun onTouchEvent(ev: MotionEvent): Boolean {
    if (!isDragging || width <= 0) return super.onTouchEvent(ev)
    velocityTracker?.addMovement(ev)

    when (ev.actionMasked) {
      MotionEvent.ACTION_MOVE -> {
        val index = ev.findPointerIndex(activePointerId)
        if (index >= 0) {
          val x = ev.getX(index)
          val next = (dragStartProgress + (x - dragStartX) / width.toFloat()).coerceIn(0f, 1f)
          progress = next
          applyProgress(next)
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        val cancelled = ev.actionMasked == MotionEvent.ACTION_CANCEL
        velocityTracker?.computeCurrentVelocity(1000)
        val vx = velocityTracker?.xVelocity ?: 0f
        releaseVelocityTracker()

        val targetOpen = when {
          cancelled -> isOpen
          vx > flingVelocityThreshold -> true
          vx < -flingVelocityThreshold -> false
          isOpen -> progress > 0.7f
          else -> progress > 0.3f
        }
        isDragging = false
        webSwipeAllowed = false
        activePointerId = MotionEvent.INVALID_POINTER_ID
        NativeGestureUtil.notifyNativeGestureEnded(this, ev)
        animateTo(targetOpen, emitEvent = true)
      }
    }
    return true
  }

  private fun beginDrag(currentX: Float, ev: MotionEvent) {
    animator?.cancel()
    animator = null
    if (!isOpen) {
      hideSoftKeyboard()
    }
    isDragging = true
    dragStartX = currentX
    dragStartProgress = progress
    releaseVelocityTracker()
    velocityTracker = VelocityTracker.obtain().apply { addMovement(ev) }
    // Tell React Native's touch dispatcher to cancel any active Pressable under the finger.
    NativeGestureUtil.notifyNativeGestureStarted(this, ev)
    parent?.requestDisallowInterceptTouchEvent(true)
  }

  private fun hideSoftKeyboard() {
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager ?: return
    val token = appContext.currentActivity?.currentFocus?.windowToken ?: windowToken ?: return
    imm.hideSoftInputFromWindow(token, 0)
  }

  private fun releaseVelocityTracker() {
    velocityTracker?.recycle()
    velocityTracker = null
  }

  private fun animateTo(targetOpen: Boolean, emitEvent: Boolean) {
    animator?.cancel()
    animator = null
    if (targetOpen) {
      hideSoftKeyboard()
    }
    val endProgress = if (targetOpen) 1f else 0f
    val changed = targetOpen != isOpen
    isOpen = targetOpen
    // Emit immediately once the target direction is committed so interrupting the
    // animation mid-flight can never leave JS and native `isOpen` out of sync.
    if (emitEvent && changed) {
      onOpenChange(mapOf("open" to targetOpen))
    }

    val reducedMotion =
      Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    if (reducedMotion || abs(progress - endProgress) < 0.001f) {
      progress = endProgress
      applyProgress(endProgress)
      return
    }

    val durationMs = if (targetOpen) 280L else 220L
    animator = ValueAnimator.ofFloat(progress, endProgress).apply {
      duration = durationMs
      interpolator = emphasizedInterpolator
      addUpdateListener { anim ->
        progress = anim.animatedValue as Float
        applyProgress(progress)
      }
      addListener(object : AnimatorListenerAdapter() {
        private var wasCancelled = false
        override fun onAnimationCancel(animation: Animator) {
          wasCancelled = true
        }
        override fun onAnimationEnd(animation: Animator) {
          animator = null
          if (!wasCancelled) {
            progress = endProgress
            applyProgress(endProgress)
          }
        }
      })
      start()
    }
  }

  private fun applyProgress(p: Float) {
    val w = width.toFloat()
    val hub = if (childCount >= 1) getChildAt(0) else null
    val chat = if (childCount >= 2) getChildAt(1) else null

    hub?.let {
      it.translationX = -0.20f * w * (1f - p)
      it.visibility = if (p <= 0.001f) View.INVISIBLE else View.VISIBLE
    }
    chat?.let {
      it.translationX = w * p
      it.elevation = if (p > 0.001f && p < 0.999f) 12f * density else 0f
    }
    invalidate()
  }

  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean {
    val handled = super.drawChild(canvas, child, drawingTime)
    if (child === getChildAt(0) && progress > 0.001f && progress < 0.999f) {
      scrimPaint.alpha = ((1f - progress) * 0.26f * 255f).toInt()
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), scrimPaint)
    }
    return handled
  }

  /**
   * Returns true if any descendant under `(x, y)` inside `root` can scroll
   * horizontally (e.g. the Hub's top `AssistantRail`), so left-swipes there
   * scroll the rail instead of closing the Hub.
   */
  private fun hasHorizontalScrollableAt(view: View, x: Float, y: Float): Boolean {
    if (view.visibility != View.VISIBLE) return false
    if (view is ViewGroup) {
      val scrollX = view.scrollX
      val scrollY = view.scrollY
      for (i in view.childCount - 1 downTo 0) {
        val child = view.getChildAt(i)
        val childX = x + scrollX - child.left - child.translationX
        val childY = y + scrollY - child.top - child.translationY
        if (childX >= 0f && childX < child.width && childY >= 0f && childY < child.height) {
          if (hasHorizontalScrollableAt(child, childX, childY)) return true
        }
      }
    }
    return view.canScrollHorizontally(1) || view.canScrollHorizontally(-1)
  }

  override fun onDetachedFromWindow() {
    animator?.cancel()
    animator = null
    releaseVelocityTracker()
    super.onDetachedFromWindow()
  }
}
