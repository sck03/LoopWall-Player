/*
 garlic-player: SMIL Player for Digital Signage
 Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 This file is part of the GarlicSignage source code

 This program is free software: you can redistribute it and/or modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/
package com.sagiadinos.garlic.player.java

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.PixelCopy
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import java.io.File
import java.io.IOException

/** Per-region playback and transition state. All view changes run on the UI thread. */
abstract class Media(
    val id: Long,
    val kind: String,
    val label: String,
    val primary: Boolean,
    val reports: Reports,
) {
    interface Reports {
        fun finished(id: Long)
        fun failed(id: Long, error: Int, reason: String)
        fun timeLeft(id: Long, leftMs: Long)
        fun pictureShown()
    }

    var paused = false
    var picture = false
    var frozen = false
    var leaving = false
    var covered = false
    var fading = false
    var introduced = false
    var transIn = 0L
    var transOut = 0L
    var transInColor: Int? = null
    var transOutColor: Int? = null
    var transInWipe = ""
    var transOutWipe = ""
    var transInEdge = 0f
    var transOutEdge = 0f
    var tint: View? = null
        private set
    private var tinting = false
    var colored = false
        private set
    private var fadingView: View? = null
    private var wiping: Wipe? = null
    internal val progressPass = PlaybackPass()

    abstract fun view(): View?
    abstract fun start()
    abstract fun stop()
    open fun pause() { paused = true }
    open fun resume() { paused = false }
    open fun replay() = Unit
    fun hasPicture() = view() != null
    open fun freeze(done: () -> Unit) = done()
    fun canFadeIn() = transIn > 0 && transInColor == null && hasPicture() && kind != "video"
    fun fadesFromColor() = transIn > 0 && transInColor != null && hasPicture()
    fun fadesToColor() = transOut > 0 && transOutColor != null && hasPicture()

    fun showTint(color: Int?): View? {
        val target = view() ?: return null
        if (color == null) return null
        clearTint()
        return View(target.context).also {
            it.setBackgroundColor(color)
            tint = it
        }
    }

    fun clearTint() {
        tint?.let {
            it.animate().withEndAction(null).cancel()
            (it.parent as? ViewGroup)?.removeView(it)
        }
        tint = null
        tinting = false
        colored = false
    }

    fun fadeFromColor() {
        showTint(transInColor)?.animate()?.alpha(0f)?.setDuration(transIn)?.withEndAction(::clearTint)
    }

    fun fadeToColor(done: () -> Unit) {
        if (tinting || colored) return
        val layer = showTint(transOutColor) ?: return
        layer.alpha = 0f
        tinting = true
        layer.animate().alpha(1f).setDuration(transOut).withEndAction {
            tinting = false
            colored = true
            done()
        }
    }

    fun fadeIn() {
        val target = view() ?: return
        if (transInWipe.isEmpty()) {
            target.animate().alpha(1f).setDuration(transIn)
            return
        }
        target.alpha = 1f
        cancelWipe()
        wiping = Wipe(target, transInWipe, transInEdge, false, transIn, ::cancelWipe)
    }

    private fun cancelWipe() {
        wiping?.cancel()
        wiping = null
    }

    fun wipeOf(view: View) = wiping?.takeIf { it.view === view }

    fun fadeOut(duration: Long, wipe: String, edge: Float, done: () -> Unit) {
        val target = (if (colored) tint else view()) ?: return done()
        fading = true
        fadingView = target
        val finish = {
            cancelFade()
            done()
        }
        if (wipe.isNotEmpty()) {
            cancelWipe()
            wiping = Wipe(target, wipe, edge, true, duration, finish)
        } else {
            target.animate().alpha(0f).setDuration(duration).withEndAction(finish)
        }
    }

    fun cancelFade() {
        fading = false
        fadingView?.let {
            it.animate().withEndAction(null).cancel()
            it.alpha = 1f
        }
        fadingView = null
        cancelWipe()
    }

    open fun firstPicture() {
        if (picture || frozen) return
        picture = true
        reports.pictureShown()
    }

    fun finished(pass: Long = progressPass.generation) {
        if (primary && progressPass.finish(pass)) reports.finished(id)
    }

    fun failed(error: Int, why: String, pass: Long = progressPass.generation) {
        Log.w(TAG, "media failed: $label: $why")
        if (primary && progressPass.finish(pass)) reports.failed(id, error, why)
    }

    internal class Image(
        context: Context, id: Long, label: String, primary: Boolean, reports: Reports,
        private val source: String, private val fit: String, align: String, private val bounds: PixelBounds,
    ) : Media(id, "image", label, primary, reports) {
        private val image = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_XY }
        private val frame = FitFrame(context, fit, align).apply { addView(image) }
        private val request = ImageRequest()
        override fun view() = frame

        override fun start() {
            request.load(source, bounds, fit) { decoded ->
                if (decoded == null) return@load failed(OPEN, "cannot decode image")
                image.setImageBitmap(decoded.bitmap)
                frame.setContentSize(decoded.width, decoded.height)
                firstPicture()
            }
        }

        override fun stop() {
            request.cancel()
            image.setImageDrawable(null)
        }
    }

    class AudioVideo(
        private val context: Context, id: Long, kind: String, label: String, primary: Boolean, reports: Reports,
        private val source: String, fit: String, align: String, volume: Double,
    ) : Media(id, kind, label, primary, reports), SurfaceHolder.Callback {
        private val volume = volume.toFloat()
        private val surface = if (kind == "video") SurfaceView(context) else null
        private val frame = surface?.let {
            it.holder.addCallback(this)
            FitFrame(context, fit, align).apply { addView(it) }
        }
        private var player: MediaPlayer? = null
        private var prepared = false
        private var freezing: (() -> Unit)? = null
        private val ui = Handler(Looper.getMainLooper())
        private val firstFrame = Runnable { if (player != null && prepared && !paused) firstPicture() }

        override fun view() = frame

        fun progress(): VideoProgress? {
            val mp = player?.takeIf { prepared && !frozen && surface?.isShown == true } ?: return null
            return try {
                VideoProgress(mp.currentPosition.coerceAtLeast(0), mp.duration.coerceAtLeast(0), mp.isPlaying)
            } catch (_: IllegalStateException) {
                null // Decoder stopped while transitioning to the next item.
            }
        }

        override fun start() {
            try {
                openPlayer()
            } catch (error: IOException) {
                failPlayer(OPEN, "cannot open: ${error.message}")
            } catch (error: RuntimeException) {
                failPlayer(OPEN, "cannot open: ${error.message}")
            }
        }

        private fun openPlayer() {
            val mp = MediaPlayer()
            player = mp
            prepared = false
            mp.setOnPreparedListener {
                if (player !== it) return@setOnPreparedListener
                prepared = true
                if (!paused) playPrepared()
            }
            mp.setOnInfoListener { current, what, _ ->
                if (current === player && what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) firstPicture()
                false
            }
            observeEnd(mp, progressPass.generation)
            mp.setOnVideoSizeChangedListener { _, width, height ->
                if (player === mp && width > 0 && height > 0) frame?.setContentSize(width, height)
            }
            surface?.holder?.takeIf { it.surface.isValid }?.let(mp::setDisplay)
            mp.setVolume(volume, volume)
            mp.setDataSource(context, uri(source))
            mp.prepareAsync()
        }

        private fun failPlayer(code: Int, message: String) {
            val pass = progressPass.generation
            stop()
            failed(code, message, pass)
        }

        // A decoder can enter the error state between any two surface or lifecycle callbacks.
        private inline fun withPlayer(action: (MediaPlayer) -> Unit) {
            val mp = player ?: return
            try {
                action(mp)
            } catch (error: RuntimeException) {
                if (mp === player) failPlayer(if (prepared) PLAYBACK else OPEN, error.message ?: "decoder stopped")
            }
        }

        private fun playPrepared() = withPlayer {
            it.start()
            if (!picture) {
                ui.removeCallbacks(firstFrame)
                ui.postDelayed(firstFrame, FIRST_FRAME_MS)
            }
        }

        override fun firstPicture() {
            val first = !picture && !frozen
            super.firstPicture()
            if (!first || !primary || !fadesToColor()) return
            withPlayer { mp ->
                val length = mp.duration
                if (length > 0) reports.timeLeft(id, length.toLong() - mp.currentPosition)
            }
        }

        private fun observeEnd(mp: MediaPlayer, pass: Long) {
            mp.setOnCompletionListener { if (it === player) finished(pass) }
            mp.setOnErrorListener { current, what, extra ->
                if (current === player && progressPass.generation == pass) {
                    failPlayer(if (prepared) PLAYBACK else OPEN, "MediaPlayer error $what $extra")
                }
                true
            }
        }

        override fun stop() {
            val old = player
            player = null
            ui.removeCallbacks(firstFrame)
            prepared = false
            try {
                old?.release()
            } catch (error: RuntimeException) {
                Log.w(TAG, "Decoder release failed", error)
            }
            val done = freezing
            freezing = null
            done?.invoke()
        }

        override fun freeze(done: () -> Unit) {
            val surface = surface ?: return done()
            val frame = frame ?: return done()
            freezing = done
            val screen = context.resources.displayMetrics
            val scale = minOf(1f, screen.widthPixels.toFloat() / maxOf(1, surface.width),
                screen.heightPixels.toFloat() / maxOf(1, surface.height))
            if (!surface.holder.surface.isValid) return withoutStill()
            val copy = bitmap(Math.round(surface.width * scale), Math.round(surface.height * scale))
                ?: return withoutStill()
            val timeout = Runnable(::withoutStill)
            ui.postDelayed(timeout, COPY_TIMEOUT_MS)
            try {
                PixelCopy.request(surface, copy, { result ->
                    ui.removeCallbacks(timeout)
                    if (freezing !== done || result != PixelCopy.SUCCESS) {
                        copy.recycle()
                        if (freezing === done) withoutStill()
                        return@request
                    }
                    frame.addView(still(context, copy))
                    // Let the still image draw before releasing the decoder and removing the surface.
                    ui.postDelayed({
                        if (freezing === done) {
                            frame.removeView(surface)
                            stop()
                        }
                    }, STILL_DRAWN_MS)
                }, ui)
            } catch (_: RuntimeException) {
                ui.removeCallbacks(timeout)
                copy.recycle()
                withoutStill()
            }
        }

        private fun withoutStill() {
            if (freezing == null) return
            Log.w(TAG, "no still image of $label")
            picture = false
            stop()
        }

        override fun pause() {
            super.pause()
            ui.removeCallbacks(firstFrame)
            if (prepared) withPlayer { if (it.isPlaying) it.pause() }
        }

        override fun resume() {
            super.resume()
            if (prepared) playPrepared()
        }

        override fun replay() {
            val pass = progressPass.next()
            if (player == null) return start()
            withPlayer { mp ->
                observeEnd(mp, pass)
                if (!prepared) return
                mp.seekTo(0)
                if (!paused) playPrepared()
            }
        }

        override fun surfaceCreated(holder: SurfaceHolder) = withPlayer { it.setDisplay(holder) }
        override fun surfaceDestroyed(holder: SurfaceHolder) = withPlayer { it.setDisplay(null) }
        override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) = Unit

        private companion object {
            const val FIRST_FRAME_MS = 500L
            const val STILL_DRAWN_MS = 50L
            const val COPY_TIMEOUT_MS = 1000L
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    class Web(
        context: Context, id: Long, label: String, primary: Boolean, reports: Reports, private val source: String,
    ) : Media(id, "web", label, primary, reports) {
        private val holder = FrameLayout(context)
        private var closed = false
        private val web = WebView(context).apply {
            holder.addView(this)
            setBackgroundColor(Color.WHITE)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = true
                allowFileAccessFromFileURLs = true
                allowUniversalAccessFromFileURLs = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                mediaPlaybackRequiresUserGesture = false
                setSupportMultipleWindows(false)
            }
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = false
                override fun onPageCommitVisible(view: WebView, url: String?) {
                    if (!closed) firstPicture()
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    if (closed) return
                    firstPicture()
                    view.evaluateJavascript("document.body && (document.body.style.overflow = 'hidden');", null)
                }
            }
        }

        override fun view() = holder
        override fun start() = web.loadUrl(uri(source).toString())

        override fun stop() {
            if (closed) return
            closed = true
            holder.removeView(web)
            web.stopLoading()
            web.loadUrl("about:blank")
            web.destroy()
        }

        override fun freeze(done: () -> Unit) {
            val copy = bitmap(web.width, web.height)
            if (copy != null) {
                val canvas = Canvas(copy)
                canvas.translate(-web.scrollX.toFloat(), -web.scrollY.toFloat())
                web.draw(canvas)
                holder.addView(still(holder.context, copy))
            } else {
                picture = false
            }
            stop()
            done()
        }

        override fun pause() {
            super.pause()
            if (!closed) web.onPause()
        }

        override fun resume() {
            super.resume()
            if (!closed) web.onResume()
        }

        override fun replay() {
            if (!closed) web.reload()
        }
    }

    class Brush(
        context: Context, id: Long, label: String, primary: Boolean, reports: Reports, color: Int?,
    ) : Media(id, "brush", label, primary, reports) {
        private val fill = View(context).apply { setBackgroundColor(color ?: Color.TRANSPARENT) }

        init { picture = true }

        override fun view() = fill
        override fun start() = Unit
        override fun stop() = Unit
    }

    companion object {
        private const val TAG = "garlic-player"
        const val NOT_AVAILABLE = 0
        const val OPEN = 1
        const val PLAYBACK = 2

        fun still(context: Context, bitmap: Bitmap) = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_XY
            setImageBitmap(bitmap)
        }

        fun bitmap(width: Int, height: Int): Bitmap? = try {
            Bitmap.createBitmap(maxOf(1, width), maxOf(1, height), Bitmap.Config.ARGB_8888)
        } catch (_: OutOfMemoryError) {
            Log.w(TAG, "no memory for a still image ${width}x$height")
            null
        }

        fun uri(source: String): Uri {
            if (source.contains("://") || source.startsWith("data:")) return Uri.parse(source)
            return Uri.parse("file://" + Uri.encode(source, "/?#&=;,:+-._~%"))
        }

        fun missing(source: String) = !source.contains("://") && !source.startsWith("data:") &&
            !File(source.substringBefore('?').substringBefore('#')).exists()
    }
}
