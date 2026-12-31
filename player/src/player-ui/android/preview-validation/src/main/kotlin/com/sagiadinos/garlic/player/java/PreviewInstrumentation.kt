package com.sagiadinos.garlic.player.java

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Runs from `am instrument`, on a worker; capture itself uses the unchanged production code. */
class PreviewInstrumentation : Instrumentation() {
    override fun onCreate(arguments: Bundle?) { super.onCreate(arguments); start() }

    override fun onStart() {
        val directory = File(targetContext.filesDir, "preview-evidence").apply { mkdirs() }
        val report = JSONObject().put("sdk", Build.VERSION.SDK_INT).put("model", Build.MODEL)
            .put("fixture", "silent project testsrc2 H.264; independent app; real production capture classes")
        var activity: PreviewFixtureActivity? = null
        try {
            activity = startActivitySync(Intent(targetContext, PreviewFixtureActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as PreviewFixtureActivity
            val host = activity
            waitUntil("activity focus", 8000) { onUi { host.hasWindowFocus() } }
            val cases = JSONArray()
            for (fit in listOf("meet", "slice")) {
                runOnMainSync { host.play(fit) }
                waitUntil("video rendering ($fit)", 12000) {
                    check(host.failure == null) { host.failure.orEmpty() }
                    onUi { host.progress()?.let { it.playing && it.positionMs in 150..1400 } == true }
                }
                val first = capture(host, directory, "$fit-first")
                SystemClock.sleep(900)
                val second = capture(host, directory, "$fit-second")
                check(first.video?.playing == true && second.video?.playing == true) { "video is not playing" }
                check(second.video!!.positionMs - first.video!!.positionMs >= 400) { "video progress did not advance" }
                val difference = difference(first.jpeg, second.jpeg)
                check(difference > 0.005) { "decoded video pixels did not change: $difference" }
                runOnMainSync { host.pauseVideo() }
                SystemClock.sleep(150)
                val paused = capture(host, directory, "$fit-paused")
                check(paused.state == DisplayState.PAUSED && paused.video?.playing == false) { "pause state missing" }
                cases.put(JSONObject().put("fit", fit).put("first", first.header()).put("second", second.header())
                    .put("paused", paused.header()).put("changedPixelFraction", difference))
            }
            runOnMainSync { host.blank() }
            val blank = host.preview.capture()
            check(blank.state == DisplayState.BLANK) { "blank overlay state missing" }
            val image = decode(blank.jpeg)
            try { check(colorFraction(image) == 0.0) { "blank overlay did not cover video" } }
            finally { image.recycle() }
            runOnMainSync { host.finish() }
            waitForIdleSync()
            waitUntil("activity destruction", 5000) { onUi { host.isDestroyed } }
            try { host.preview.capture(); error("finished activity still exposed a frame") }
            catch (_: IOException) { /* Expected visibility/lifecycle rejection. */ }
            report.put("passed", true).put("cases", cases)
                .put("blankOverlayPassed", true).put("destroyedRejected", true)
            File(directory, "report.json").writeText(report.toString(2))
            finish(Activity.RESULT_OK, Bundle().apply {
                putString("stream", "\nPASS: meet/slice video pixels, progress, pause, blank and lifecycle.\nEvidence: ${directory.absolutePath}\n")
            })
        } catch (error: Throwable) {
            report.put("passed", false).put("error", error.stackTraceToString())
            File(directory, "report.json").writeText(report.toString(2))
            finish(Activity.RESULT_CANCELED, Bundle().apply { putString("stream", "\nFAIL: ${error.stackTraceToString()}\n") })
        } finally { activity?.let { host -> runOnMainSync { if (!host.isFinishing) host.finish() } } }
    }

    private fun capture(host: PreviewFixtureActivity, directory: File, name: String): PreviewFrame {
        val frame = host.preview.capture()
        check(frame.state == DisplayState.SHOWING || frame.state == DisplayState.PAUSED) { "unexpected state ${frame.state}" }
        check(frame.missingLayers == 0) { "PixelCopy missed ${frame.missingLayers} video layers" }
        check(frame.jpeg.size in 1..PreviewFrame.MAX_BYTES)
        val bitmap = decode(frame.jpeg)
        try {
            check(maxOf(bitmap.width, bitmap.height) <= PreviewFrame.MAX_EDGE)
            check(colorFraction(bitmap) > 0.10) { "video area is black or empty" }
        } finally { bitmap.recycle() }
        File(directory, "$name.jpg").writeBytes(frame.jpeg)
        return frame
    }

    // No overlay or test marker is drawn; colorful pixels can only originate from the video surface.
    private fun colorFraction(bitmap: Bitmap): Double {
        var color = 0
        var total = 0
        for (y in bitmap.height / 5 until bitmap.height * 4 / 5 step 3) {
            for (x in bitmap.width / 5 until bitmap.width * 4 / 5 step 3) {
                val pixel = bitmap.getPixel(x, y)
                if (maxOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel)) > 45) color++
                total++
            }
        }
        return color.toDouble() / total.coerceAtLeast(1)
    }

    private fun difference(first: ByteArray, second: ByteArray): Double {
        val a = decode(first)
        val b = decode(second)
        try {
            check(a.width == b.width && a.height == b.height)
            var changed = 0
            var total = 0
            for (y in 0 until a.height step 3) for (x in 0 until a.width step 3) {
                val left = a.getPixel(x, y)
                val right = b.getPixel(x, y)
                if (kotlin.math.abs(Color.red(left) - Color.red(right)) +
                    kotlin.math.abs(Color.green(left) - Color.green(right)) +
                    kotlin.math.abs(Color.blue(left) - Color.blue(right)) > 45) changed++
                total++
            }
            return changed.toDouble() / total.coerceAtLeast(1)
        } finally { a.recycle(); b.recycle() }
    }

    private fun decode(bytes: ByteArray): Bitmap = checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size)) {
        "JPEG decode failed"
    }
    private fun <T> onUi(action: () -> T): T {
        var value: T? = null
        runOnMainSync { value = action() }
        @Suppress("UNCHECKED_CAST") return value as T
    }
    private fun waitUntil(label: String, timeoutMs: Long, action: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (!action()) {
            check(System.nanoTime() < end) { "Timed out waiting for $label" }
            SystemClock.sleep(50)
        }
    }
}

