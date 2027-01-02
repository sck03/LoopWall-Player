package com.sagiadinos.garlic.player.java

import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** This contract is shared with the loopback JVM server. No paths, media URLs or device files. */
fun interface PlaybackPreview {
    @Throws(IOException::class)
    fun capture(): PreviewFrame
}

internal interface ThumbnailPreview : PlaybackPreview {
    fun thumbnail(): PreviewFrame
}

enum class DisplayState { SHOWING, PAUSED, LOADING, BLANK, IDLE }

data class VideoProgress(val positionMs: Int, val durationMs: Int, val playing: Boolean)

data class PreviewFrame(
    val capturedAt: Long,
    val width: Int,
    val height: Int,
    val state: DisplayState,
    val missingLayers: Int,
    val video: VideoProgress?,
    val jpeg: ByteArray,
) {
    fun header(): JSONObject {
        ensure(jpeg.size in 1..MAX_BYTES, "预览图片大小异常，请稍后重试")
        return JSONObject().put("ok", true)
            .put("capturedAt", capturedAt).put("width", width).put("height", height)
            .put("state", state.name.lowercase()).put("missingLayers", missingLayers)
            .put("size", jpeg.size).apply {
                video?.let {
                    put("video", JSONObject().put("positionMs", it.positionMs)
                        .put("durationMs", it.durationMs).put("playing", it.playing))
                }
            }
    }

    companion object {
        const val MAX_BYTES = 1024 * 1024
        const val MAX_EDGE = 960
    }
}

/** A slow client must not queue more work on the player's UI thread. */
internal class PreviewGate(private val source: PlaybackPreview, private val clock: () -> Long = System::nanoTime) {
    private val busy = AtomicBoolean()
    private var last: Long? = null

    @JvmOverloads fun capture(thumbnail: Boolean = false): PreviewFrame {
        ensure(busy.compareAndSet(false, true), "正在获取画面，请稍后刷新")
        try {
            val now = clock()
            last?.let { ensure(now - it >= TimeUnit.SECONDS.toNanos(1), "刷新过快，请稍后再试") }
            last = now
            return if (thumbnail && source is ThumbnailPreview) source.thumbnail() else source.capture()
        } finally {
            busy.set(false)
        }
    }
}
