package com.sagiadinos.garlic.player.java

import android.graphics.Bitmap
import android.os.Handler
import android.view.Display
import android.view.View
import com.sagiadinos.garlic.player.R
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** A TLS worker waits for the main thread's asynchronous render, then encodes one JPEG in memory. */
internal class PlayerPreviewSource(
    private val ui: Handler,
    private val stage: Stage,
    private val loading: View,
    private val black: View,
    private val compositor: PlaybackCompositor,
    private val stopped: () -> Boolean,
) : ThumbnailPreview {
    // Accessed only by the main thread. A timed-out PixelCopy keeps ownership until its callback
    // returns, so a faulty surface can never accumulate pending copies on repeated refreshes.
    private var rendering = false

    private class Render(
        val at: Long, val width: Int, val height: Int, val state: DisplayState,
        val video: VideoProgress?, val missing: Int, val bitmap: Bitmap,
    )

    private fun visible() = !stopped() && stage.isShown && stage.hasWindowFocus() &&
        stage.windowVisibility == View.VISIBLE && stage.display?.state == Display.STATE_ON

    private fun state(media: List<Media>) = when {
        black.isShown -> DisplayState.BLANK
        loading.isShown -> DisplayState.LOADING
        media.isEmpty() -> DisplayState.IDLE
        media.all { it.paused || it.frozen } -> DisplayState.PAUSED
        media.none { it.picture } -> DisplayState.LOADING
        else -> DisplayState.SHOWING
    }

    private fun start(result: CompletableFuture<Render?>, edge: Int) {
        if (result.isDone) return
        if (!visible() || rendering) {
            result.complete(null)
            return
        }
        val width = stage.width
        val height = stage.height
        val media = stage.regions().flatMap { it.media }.filter { it.view()?.isShown == true || it.kind == "audio" }
        val state = state(media)
        val video = if (state == DisplayState.SHOWING || state == DisplayState.PAUSED)
            media.filterIsInstance<Media.AudioVideo>().firstNotNullOfOrNull { it.progress() }
        else null
        val at = System.currentTimeMillis()
        fun active() = !result.isDone && visible() && width == stage.width && height == stage.height
        rendering = true
        compositor.render(edge, ::active) { bitmap, missing ->
            rendering = false
            if (bitmap == null || !active()) {
                bitmap?.recycle()
                result.complete(null)
            } else if (!result.complete(Render(at, if (edge < PreviewFrame.MAX_EDGE) bitmap.width else width,
                if (edge < PreviewFrame.MAX_EDGE) bitmap.height else height, state, video, missing, bitmap))) {
                bitmap.recycle() // Timeout or disconnect won the race.
            }
        }
    }

    override fun capture() = capture(PreviewFrame.MAX_EDGE)
    override fun thumbnail() = capture(480)

    private fun capture(edge: Int): PreviewFrame {
        val result = CompletableFuture<Render?>()
        val unavailable = stage.context.getString(R.string.preview_unavailable)
        if (!ui.post { start(result, edge) }) throw IOException(unavailable)
        val render = try {
            result.get(4, TimeUnit.SECONDS) ?: throw IOException(unavailable)
        } catch (_: TimeoutException) {
            if (!result.cancel(false)) result.getNow(null)?.bitmap?.recycle()
            throw IOException(stage.context.getString(R.string.preview_timeout))
        } catch (interrupted: InterruptedException) {
            if (!result.cancel(false)) result.getNow(null)?.bitmap?.recycle()
            throw interrupted
        }
        try {
            val bytes = ByteArrayOutputStream()
            for (quality in intArrayOf(78, 55)) {
                bytes.reset()
                if (render.bitmap.compress(Bitmap.CompressFormat.JPEG, quality, bytes) &&
                    bytes.size() in 1..PreviewFrame.MAX_BYTES) {
                    return PreviewFrame(render.at, render.width, render.height, render.state,
                render.missing, render.video, bytes.toByteArray())
                }
            }
            throw IOException(unavailable)
        } catch (_: OutOfMemoryError) {
            throw IOException(unavailable)
        } finally {
            render.bitmap.recycle()
        }
    }
}
