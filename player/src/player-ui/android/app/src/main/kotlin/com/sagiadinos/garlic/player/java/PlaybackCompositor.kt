package com.sagiadinos.garlic.player.java

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.os.Handler
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import kotlin.math.roundToInt

/**
 * Only the playback hierarchy is drawn. Video surfaces below the window need separate copies.
 * All view access and completion callbacks run on the main thread. The caller owns the result.
 */
internal class PlaybackCompositor(private val root: ViewGroup, private val ui: Handler) {
    private val filter = Paint(Paint.FILTER_BITMAP_FLAG)

    fun render(maxEdge: Int, active: () -> Boolean, done: (Bitmap?, Int) -> Unit) {
        val edge = maxOf(root.width, root.height)
        if (!active() || root.width <= 0 || root.height <= 0) return done(null, 0)
        val scale = minOf(1f, maxEdge.toFloat() / edge)
        val width = (root.width * scale).roundToInt().coerceAtLeast(1)
        val height = (root.height * scale).roundToInt().coerceAtLeast(1)
        val overlay = Media.bitmap(width, height) ?: return done(null, 0)
        val videos = mutableListOf<SurfaceView>()
        try {
            root.draw(Canvas(overlay).apply { scale(scale, scale) })
            collect(root, videos)
        } catch (_: RuntimeException) {
            overlay.recycle()
            return done(null, 0)
        } catch (_: OutOfMemoryError) {
            overlay.recycle()
            return done(null, 0)
        }
        if (videos.isEmpty()) return done(overlay, 0)
        val bitmap = Media.bitmap(width, height)
        if (bitmap == null) {
            overlay.recycle()
            return done(null, 0)
        }
        val canvas = Canvas(bitmap).apply { drawColor(Color.BLACK) }
        val origin = IntArray(2).also(root::getLocationInWindow)
        var missed = 0
        var index = 0

        fun next() {
            if (!active()) {
                overlay.recycle()
                bitmap.recycle()
                return done(null, missed)
            }
            if (index == videos.size) {
                canvas.drawBitmap(overlay, 0f, 0f, null)
                overlay.recycle()
                return done(bitmap, missed)
            }
            val video = videos[index++]
            val visible = Rect()
            if (!video.getLocalVisibleRect(visible) || !video.holder.surface.isValid) {
                missed++
                ui.post { next() }
                return
            }
            val at = IntArray(2).also(video::getLocationInWindow)
            val left = at[0] - origin[0]
            val top = at[1] - origin[1]
            val target = Rect(left, top, left + video.width, top + video.height)
            visible.offset(left, top)
            // The fitted video may extend outside a very narrow or cropped region.
            val copy = Media.bitmap(
                (target.width() * scale).roundToInt().coerceIn(1, width),
                (target.height() * scale).roundToInt().coerceIn(1, height),
            )
            if (copy == null) {
                missed++
                ui.post { next() }
                return
            }
            try {
                PixelCopy.request(video, copy, { result ->
                    if (result == PixelCopy.SUCCESS && video.isShown && active()) {
                        canvas.save()
                        canvas.scale(scale, scale)
                        canvas.clipRect(visible)
                        canvas.drawBitmap(copy, null, target, filter)
                        canvas.restore()
                    } else {
                        missed++
                    }
                    copy.recycle()
                    next()
                }, ui)
            } catch (_: RuntimeException) {
                // Playback may have advanced between layout and the surface request.
                copy.recycle()
                missed++
                ui.post { next() }
            }
        }
        next()
    }

    private fun collect(view: View, videos: MutableList<SurfaceView>) {
        if (!view.isShown || view.alpha == 0f) return
        if (view is SurfaceView && view.width > 0 && view.height > 0) videos.add(view)
        else if (view is ViewGroup) for (i in 0 until view.childCount) collect(view.getChildAt(i), videos)
    }
}
