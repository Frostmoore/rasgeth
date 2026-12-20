package it.rasgeth.app

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.view.WindowManager
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * The phone's side of the node (3.19, phase 3), the MethodChannel `rgcompanion/node` that
 * lib/node/phone/bridge.dart speaks: what the person granted, the pages that grant it, and the
 * screen (through [NodeAccessibilityService]). Small on purpose: every decision is in Dart.
 */
class NodeBridge(private val activity: Activity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "rgcompanion/node")

    init {
        channel.setMethodCallHandler(::onCall)
        NodeLink.channel = channel
    }

    fun dispose() {
        if (NodeLink.channel === channel) NodeLink.channel = null
        channel.setMethodCallHandler(null)
    }

    private fun onCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "grants" -> result.success(
                mapOf(
                    "allFiles" to allFiles(),
                    "accessibility" to accessibilityOn(),
                    "sdk" to Build.VERSION.SDK_INT,
                    "manufacturer" to Build.MANUFACTURER,
                ),
            )
            "openAllFiles" -> {
                openAllFiles()
                result.success(null)
            }
            "openAccessibility" -> {
                activity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                result.success(null)
            }
            "screenSize" -> {
                val b = screenBounds()
                result.success(mapOf("width" to b.width(), "height" to b.height()))
            }
            "overlayShow" -> withService(result) {
                it.showBar(call.argument<String>("text") ?: "", call.argument<String>("stop") ?: "Stop")
                result.success(null)
            }
            "overlayHide" -> {
                NodeAccessibilityService.instance?.hideBar()
                result.success(null)
            }
            "screenshot" -> withService(result) { it.screenshot(result) }
            "gesture" -> withService(result) {
                @Suppress("UNCHECKED_CAST")
                it.gesture(call.argument<List<Map<*, *>>>("strokes") ?: emptyList(), result)
            }
            "global" -> withService(result) { it.global(call.argument<String>("name") ?: "", result) }
            "type" -> withService(result) { it.type(call.argument<String>("text") ?: "", result) }
            "enter" -> withService(result) { it.enter(result) }
            else -> result.notImplemented()
        }
    }

    private fun withService(result: MethodChannel.Result, f: (NodeAccessibilityService) -> Unit) {
        val s = NodeAccessibilityService.instance
        if (s == null) {
            result.error("no_service", "Rasgeth's accessibility service is off: switch it on in Android's Accessibility settings", null)
        } else {
            f(s)
        }
    }

    private fun allFiles(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager()
        else activity.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    private fun openAllFiles() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            activity.requestPermissions(
                arrayOf(android.Manifest.permission.READ_EXTERNAL_STORAGE, android.Manifest.permission.WRITE_EXTERNAL_STORAGE),
                REQUEST_STORAGE,
            )
            return
        }
        try {
            activity.startActivity(
                Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${activity.packageName}")),
            )
        } catch (_: RuntimeException) {
            // Some makers lack the per-app page: the list of all apps instead.
            activity.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
        }
    }

    private fun accessibilityOn(): Boolean {
        val list = Settings.Secure.getString(activity.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val mine = ComponentName(activity, NodeAccessibilityService::class.java)
        return list.split(':').any { ComponentName.unflattenFromString(it) == mine }
    }

    private fun screenBounds(): Rect {
        val wm = activity.getSystemService(Activity.WINDOW_SERVICE) as WindowManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) return wm.maximumWindowMetrics.bounds
        val m = android.util.DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(m)
        return Rect(0, 0, m.widthPixels, m.heightPixels)
    }

    companion object {
        private const val REQUEST_STORAGE = 4081
    }
}
