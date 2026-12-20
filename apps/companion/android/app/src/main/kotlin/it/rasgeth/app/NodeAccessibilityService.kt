package it.rasgeth.app

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.Display
import android.view.Gravity
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import io.flutter.plugin.common.MethodChannel
import java.nio.ByteBuffer
import java.util.concurrent.Executors

/**
 * The phone's screen for the node (3.19, phase 3): screenshot, gestures, global keys and text, all
 * for the person's agents and only while the person has this service switched on in Android's
 * Accessibility settings. The Dart side (lib/node/screen/android_driver.dart) decides what to do;
 * this class only does it. It also draws the small «<agent> is using the phone · Stop» bar over
 * every app (an accessibility overlay: no extra permission) and reports the person's own touches.
 */
class NodeAccessibilityService : AccessibilityService() {
    private val worker = Executors.newSingleThreadExecutor()
    private var bar: LinearLayout? = null
    private var barText: TextView? = null

    /** Touches before this moment (uptime) are the agent's own gestures, not the person's. */
    @Volatile
    private var agentUntil = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        hideBar()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        worker.shutdown()
        super.onDestroy()
    }

    override fun onInterrupt() {}

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (event.eventType == AccessibilityEvent.TYPE_TOUCH_INTERACTION_START &&
            SystemClock.uptimeMillis() > agentUntil
        ) {
            NodeLink.channel?.invokeMethod("touch", null)
        }
    }

    // ---- screenshot ----

    fun screenshot(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            result.error("unsupported", "The screen needs Android 11 or newer", null)
            return
        }
        takeScreenshot(Display.DEFAULT_DISPLAY, worker, object : TakeScreenshotCallback {
            override fun onSuccess(shot: ScreenshotResult) {
                try {
                    val hw = shot.hardwareBuffer
                    val wrapped = Bitmap.wrapHardwareBuffer(hw, shot.colorSpace)
                    val soft = wrapped?.copy(Bitmap.Config.ARGB_8888, false)
                    hw.close()
                    if (soft == null || soft.rowBytes != soft.width * 4) {
                        reply { result.error("failed", "The screenshot could not be read", null) }
                        return
                    }
                    val buf = ByteBuffer.allocate(soft.byteCount)
                    soft.copyPixelsToBuffer(buf)
                    val map = mapOf("width" to soft.width, "height" to soft.height, "bytes" to buf.array())
                    soft.recycle()
                    reply { result.success(map) }
                } catch (e: RuntimeException) {
                    reply { result.error("failed", e.message ?: "The screenshot failed", null) }
                }
            }

            override fun onFailure(code: Int) {
                val (c, m) = when (code) {
                    ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> "too_fast" to "Android allows one screenshot a second"
                    ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> "secure" to "The app in front forbids screenshots"
                    ERROR_TAKE_SCREENSHOT_INVALID_DISPLAY -> "failed" to "No such display"
                    else -> "failed" to "The screenshot failed (code $code)"
                }
                reply { result.error(c, m, null) }
            }
        })
    }

    // ---- gestures ----

    /** [strokes]: maps with `points` (pairs of pixels), `startMs`, `durationMs`. */
    fun gesture(strokes: List<Map<*, *>>, result: MethodChannel.Result) {
        val b = GestureDescription.Builder()
        var total = 0L
        try {
            for (s in strokes) {
                val pts = s["points"] as List<*>
                val path = Path()
                pts.forEachIndexed { i, p ->
                    val xy = p as List<*>
                    val x = (xy[0] as Number).toFloat()
                    val y = (xy[1] as Number).toFloat()
                    if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                val start = (s["startMs"] as Number).toLong()
                val dur = maxOf(1L, (s["durationMs"] as Number).toLong())
                b.addStroke(GestureDescription.StrokeDescription(path, start, dur))
                total = maxOf(total, start + dur)
            }
        } catch (e: RuntimeException) {
            result.error("invalid", e.message ?: "Bad gesture", null)
            return
        }
        agentUntil = SystemClock.uptimeMillis() + total + 700
        val sent = dispatchGesture(b.build(), object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription) {
                agentUntil = SystemClock.uptimeMillis() + 400
                result.success(null)
            }

            override fun onCancelled(g: GestureDescription) {
                agentUntil = SystemClock.uptimeMillis() + 400
                result.error("cancelled", "The system cancelled the gesture (a touch or a screen change)", null)
            }
        }, null)
        if (!sent) result.error("failed", "The system refused the gesture", null)
    }

    fun global(name: String, result: MethodChannel.Result) {
        val action = when (name) {
            "back" -> GLOBAL_ACTION_BACK
            "home" -> GLOBAL_ACTION_HOME
            "recents" -> GLOBAL_ACTION_RECENTS
            else -> {
                result.error("invalid", "Unknown key $name", null)
                return
            }
        }
        agentUntil = SystemClock.uptimeMillis() + 700
        if (performGlobalAction(action)) result.success(null) else result.error("failed", "The system refused the key", null)
    }

    // ---- text ----

    private fun focusedField(): AccessibilityNodeInfo? =
        rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)

    /** Appends [text] to the focused field. */
    fun type(text: String, result: MethodChannel.Result) {
        val node = focusedField()
        if (node == null) {
            result.error("no_field", "No text field has focus: tap one first", null)
            return
        }
        val hint = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && node.isShowingHintText
        val base = if (hint) "" else node.text?.toString() ?: ""
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, base + text)
        }
        agentUntil = SystemClock.uptimeMillis() + 700
        if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) result.success(null)
        else result.error("failed", "The field refused the text", null)
    }

    fun enter(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            result.error("unsupported", "Enter needs Android 11 or newer", null)
            return
        }
        val node = focusedField()
        if (node == null) {
            result.error("no_field", "No text field has focus: tap one first", null)
            return
        }
        agentUntil = SystemClock.uptimeMillis() + 700
        val ok = node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        if (ok) result.success(null) else result.error("failed", "The field refused Enter", null)
    }

    // ---- the bar over every app ----

    fun showBar(text: String, stop: String) {
        val existing = barText
        if (existing != null) {
            existing.text = text
            return
        }
        val dp = resources.displayMetrics.density
        val label = TextView(this).apply {
            this.text = text
            setTextColor(Color.WHITE)
            textSize = 14f
            maxLines = 2
        }
        val button = Button(this).apply {
            this.text = stop
            setOnClickListener {
                NodeLink.channel?.invokeMethod("stop", null)
                hideBar()
            }
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding((14 * dp).toInt(), (6 * dp).toInt(), (8 * dp).toInt(), (6 * dp).toInt())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#E61B1F2A"))
                cornerRadius = 14 * dp
                setStroke((2 * dp).toInt(), Color.parseColor("#F5A524"))
            }
            addView(label, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            addView(button)
        }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP
            y = (36 * dp).toInt()
            x = 0
        }
        try {
            getSystemService(WINDOW_SERVICE).let { (it as WindowManager).addView(row, params) }
            bar = row
            barText = label
        } catch (_: RuntimeException) {
            // The system refused the overlay: the app's own banner still shows inside the app.
        }
    }

    fun hideBar() {
        val v = bar ?: return
        bar = null
        barText = null
        try {
            (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(v)
        } catch (_: RuntimeException) {
        }
    }

    private fun reply(f: () -> Unit) {
        android.os.Handler(android.os.Looper.getMainLooper()).post(f)
    }

    companion object {
        /** The running service, or null while the person has it switched off. */
        @Volatile
        var instance: NodeAccessibilityService? = null
    }
}

/** Where the service reaches Dart (the person's touch, the bar's Stop). */
object NodeLink {
    @Volatile
    var channel: MethodChannel? = null
}
