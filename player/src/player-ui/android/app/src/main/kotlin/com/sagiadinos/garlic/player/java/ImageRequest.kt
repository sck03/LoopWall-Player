package com.sagiadinos.garlic.player.java

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Handler
import android.os.Looper
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal data class PixelBounds(val width: Int, val height: Int) {
    fun sample(sourceWidth: Int, sourceHeight: Int, fit: String, budget: Long): Int {
        val w = width.coerceAtLeast(1)
        val h = height.coerceAtLeast(1)
        var sample = 1
        while (sample <= 1 shl 29) {
            val sw = (sourceWidth.toLong() + sample - 1) / sample
            val sh = (sourceHeight.toLong() + sample - 1) / sample
            val tooLarge = sw > 4096 || sh > 4096 || sw * sh > budget
            val oversampled = when (fit) {
                "meet", "meetbest" -> sw >= 2L * w || sh >= 2L * h
                "fill", "slice" -> sw >= 2L * w && sh >= 2L * h
                else -> false // retain native tile size where possible
            }
            if (!tooLarge && !oversampled) break
            sample *= 2
        }
        return sample
    }
}

/** Each view owns one request. Only an unpublished bitmap can be recycled explicitly. */
internal class ImageRequest {
    data class Decoded(val bitmap: Bitmap, val width: Int, val height: Int)

    @Volatile private var generation = 0L
    private var pending: Runnable? = null

    fun cancel() {
        generation++
        pending?.let(worker::remove)
        pending = null
    }

    fun load(path: String, bounds: PixelBounds, fit: String, deliver: (Decoded?) -> Unit) {
        cancel()
        val token = generation
        val task = Runnable {
            if (generation != token) return@Runnable
            val result = try {
                decode(path, bounds, fit, token)
            } catch (_: RuntimeException) {
                null
            } catch (_: OutOfMemoryError) {
                null
            }
            if (generation != token) {
                result?.bitmap?.recycle()
                return@Runnable
            }
            val accepted = main.post {
                if (generation == token) {
                    pending = null
                    deliver(result)
                } else result?.bitmap?.recycle()
            }
            if (!accepted) result?.bitmap?.recycle()
        }
        pending = task
        try {
            worker.execute(task)
        } catch (_: RejectedExecutionException) {
            pending = null
            deliver(null)
        }
    }

    private fun decode(source: String, bounds: PixelBounds, fit: String, token: Long): Decoded? {
        val path = if (source.startsWith("file://")) Uri.parse(source).path ?: return null else source
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, size)
        if (generation != token || size.outWidth <= 0 || size.outHeight <= 0) return null
        val options = BitmapFactory.Options().apply {
            inSampleSize = bounds.sample(size.outWidth, size.outHeight, fit, maxPixels)
        }
        val bitmap = BitmapFactory.decodeFile(path, options) ?: return null
        return Decoded(bitmap, size.outWidth, size.outHeight)
    }

    private companion object {
        val main by lazy { Handler(Looper.getMainLooper()) }
        val maxPixels = minOf(4_194_304L, Runtime.getRuntime().maxMemory() / 32)
        val worker = ThreadPoolExecutor(1, 1, 20L, TimeUnit.SECONDS, ArrayBlockingQueue(48),
            { runnable -> Thread(runnable, "LoopWall-images").apply { isDaemon = true } },
            ThreadPoolExecutor.AbortPolicy()).apply { allowCoreThreadTimeOut(true) }
    }
}
