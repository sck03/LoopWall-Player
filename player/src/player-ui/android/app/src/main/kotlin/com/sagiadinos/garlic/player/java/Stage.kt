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

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Shader
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.LayerDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import org.json.JSONObject

/** The core addresses regions in document order. Only the Android view tree is sorted by z-index. */
class Stage(context: Context) : FrameLayout(context) {
    class Region(context: Context, definition: JSONObject) : FrameLayout(context) {
        val name = definition.optString("name")
        val leftRatio = definition.optDouble("left", 0.0)
        val topRatio = definition.optDouble("top", 0.0)
        val widthRatio = definition.optDouble("width", 1.0)
        val heightRatio = definition.optDouble("height", 1.0)
        val zIndex = definition.optInt("z", 0)
        val color = if (definition.isNull("color")) null else definition.optLong("color").toInt()
        val imageSrc = definition.optString("imageSrc")
        val repeat = definition.optString("repeat")
        val media = mutableListOf<Media>()
        private val backdrop = Background(this)
        internal fun pixelBounds(): PixelBounds {
            val metrics = resources.displayMetrics
            return PixelBounds(width.takeIf { it > 0 } ?: (widthRatio * metrics.widthPixels).toInt(),
                height.takeIf { it > 0 } ?: (heightRatio * metrics.heightPixels).toInt())
        }

        fun setBackdrop(path: String) = backdrop.load(color, path, repeat, pixelBounds())

        init {
            clipChildren = true
            setBackdrop(definition.optString("image"))
        }

        override fun drawChild(canvas: Canvas, child: View, time: Long): Boolean {
            for (medium in media) {
                val wipe = medium.wipeOf(child) ?: continue
                return wipe.draw(canvas) { super.drawChild(canvas, child, time) }
            }
            return super.drawChild(canvas, child, time)
        }

        fun add(medium: Media) {
            media.add(medium)
            val view = medium.view()
            if (medium.canFadeIn() && cover() == null) view?.alpha = 0.01f
            if (medium.fadesFromColor() && cover() == null) medium.showTint(medium.transInColor)
            if (view != null) addView(view, fullSize())
            update()
        }

        fun find(id: Long) = media.firstOrNull { it.id == id }

        fun remove(id: Long) {
            val medium = find(id) ?: return
            medium.cancelFade()
            medium.stop()
            medium.clearTint()
            media.remove(medium)
            medium.view()?.let(::removeView)
            update()
        }

        fun freeze(id: Long, done: () -> Unit) {
            val medium = find(id)
            if (medium == null || !medium.hasPicture() || !medium.picture) {
                remove(id)
                done()
                return
            }
            medium.frozen = true
            medium.covered = medium !== top()
            medium.freeze(done)
        }

        fun fadeOut(id: Long) {
            val medium = find(id) ?: return
            if (medium.frozen || !medium.fadesToColor()) return
            medium.fadeToColor(::settle)
            update()
        }

        fun stop(id: Long) {
            val medium = find(id) ?: return
            if (medium.frozen) medium.leaving = true else remove(id)
        }

        /** A frozen frame stays above its replacement until that replacement has a picture. */
        fun settle() {
            val top = top()
            val cover = cover()
            for (medium in media.toList()) {
                if (!medium.frozen) continue
                if (!medium.picture) {
                    remove(medium.id)
                    continue
                }
                if (medium === top) {
                    medium.covered = false
                    if (medium.fading && !medium.leaving) medium.cancelFade()
                    if (medium.leaving && !medium.fading) {
                        when {
                            medium.fadesToColor() && !medium.colored -> medium.fadeToColor(::settle)
                            medium.transOut > 0 && !medium.fadesToColor() ->
                                medium.fadeOut(medium.transOut, medium.transOutWipe, medium.transOutEdge) { faded(medium) }
                            else -> remove(medium.id)
                        }
                    }
                    continue
                }
                if (top?.picture == true && !medium.covered && !medium.fading) {
                    val introduce = !top.introduced && top.transIn > 0
                    val duration = when {
                        introduce && !top.fadesFromColor() -> top.transIn
                        !introduce && medium.leaving && !medium.fadesToColor() -> medium.transOut
                        else -> 0L
                    }
                    when {
                        medium === cover && !introduce && medium.leaving && medium.fadesToColor() && !medium.colored ->
                            medium.fadeToColor(::settle)
                        medium === cover && duration > 0 -> medium.fadeOut(
                            duration,
                            if (introduce) top.transInWipe else medium.transOutWipe,
                            if (introduce) top.transInEdge else medium.transOutEdge,
                        ) { faded(medium) }
                        else -> medium.covered = true
                    }
                }
                if (medium.covered && medium.leaving) remove(medium.id)
            }

            if (top?.picture == true && !top.introduced) {
                top.introduced = true
                if (top.fadesFromColor() && !top.frozen) top.fadeFromColor()
                if (top.canFadeIn() && cover == null && !top.frozen) {
                    top.fadeIn()
                } else if (!top.fading) {
                    top.view()?.alpha = 1f
                }
            }
            if (top() !== top) settle() else update()
        }

        private fun faded(medium: Media) {
            medium.covered = true
            if (medium.leaving) remove(medium.id)
            settle()
        }

        fun raise(medium: Media) {
            media.remove(medium)
            media.add(medium)
            medium.view()?.bringToFront()
            update()
        }

        fun clear() {
            backdrop.clear()
            for (medium in media.toList()) {
                medium.cancelFade()
                medium.stop()
                medium.clearTint()
            }
            media.clear()
            removeAllViews()
        }

        private fun top() = media.lastOrNull { it.hasPicture() }

        private fun cover(): Media? {
            val top = top()
            return media.lastOrNull { it.frozen && it.picture && !it.covered && it !== top }
        }

        fun update() {
            val top = top()
            val cover = cover()
            for (medium in media) {
                val view = medium.view() ?: continue
                val shown = (medium === top || medium === cover) && !(medium.kind == "web" && medium.paused)
                view.visibility = if (shown && !(medium.frozen && medium.colored)) VISIBLE else INVISIBLE
                val tint = medium.tint ?: continue
                if (tint.parent == null) addView(tint, fullSize())
                tint.visibility = if (shown) VISIBLE else INVISIBLE
            }
            val order = listOfNotNull(top?.tint, cover?.view(), cover?.tint)
            if (order.indices.any { getChildAt(childCount - order.size + it) !== order[it] }) {
                order.forEach { it.bringToFront() }
            }
        }

        fun topMedium() = media.lastOrNull()
        private fun fullSize() = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    }

    private val regions = mutableListOf<Region>()
    private var layoutDefinition: JSONObject? = null

    init { setBackgroundColor(Color.BLACK) }

    fun regions(): List<Region> = regions
    fun showsMedia() = regions.any { it.media.isNotEmpty() }
    fun playing(): List<String> = regions.flatMap { region ->
        region.media.filterNot { it.frozen }.map { "${region.name}: ${it.label}" }
    }

    private val backdrop = Background(this)

    fun newLayout(next: JSONObject) {
        clearAll()
        layoutDefinition = next
        rootBackground(next, next.optString("rootImage"))
        val definitions = next.optJSONArray("regions")
        if (definitions != null) {
            for (i in 0 until definitions.length()) {
                regions.add(Region(context, definitions.optJSONObject(i) ?: JSONObject()))
            }
        }
        regions.sortedBy { it.zIndex }.forEach { addView(it) }
        requestLayout()
    }

    private fun rootBackground(layout: JSONObject, path: String) {
        val metrics = resources.displayMetrics
        backdrop.load(if (layout.isNull("rootColor")) Color.BLACK else layout.optLong("rootColor").toInt(),
            path, layout.optString("rootRepeat"), PixelBounds(metrics.widthPixels, metrics.heightPixels))
    }

    fun backgroundImage(src: String, path: String) {
        val layout = layoutDefinition ?: return
        if (src == layout.optString("rootImageSrc")) rootBackground(layout, path)
        for (region in regions) {
            if (src == region.imageSrc) region.setBackdrop(path)
        }
    }

    fun region(index: Int) = regions.getOrNull(index)
    fun stop(id: Long) = regions.forEach { it.stop(id) }
    fun settle() = regions.forEach { it.settle() }

    fun clearAll() {
        layoutDefinition = null
        backdrop.clear()
        regions.forEach { it.clear() }
        regions.clear()
        removeAllViews()
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l
        val h = b - t
        for (i in 0 until childCount) {
            val child = getChildAt(i)
            val region = child as? Region
            val x = region?.let { Math.round(it.leftRatio * w).toInt() } ?: 0
            val y = region?.let { Math.round(it.topRatio * h).toInt() } ?: 0
            val rw = region?.let { Math.round(it.widthRatio * w).toInt() } ?: w
            val rh = region?.let { Math.round(it.heightRatio * h).toInt() } ?: h
            child.measure(MeasureSpec.makeMeasureSpec(rw, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(rh, MeasureSpec.EXACTLY))
            child.layout(x, y, x + rw, y + rh)
        }
    }

    private class Background(private val view: View) {
        private val request = ImageRequest()

        fun clear() {
            request.cancel()
            view.background = null
        }

        fun load(color: Int?, path: String, repeat: String, bounds: PixelBounds) {
            clear()
            val fill = ColorDrawable(color ?: Color.TRANSPARENT)
            view.background = fill
            if (path.isEmpty()) return
            request.load(path, bounds, "tile") { decoded ->
                if (decoded == null) return@load
                val image = BitmapDrawable(null, decoded.bitmap).apply {
                    gravity = Gravity.TOP or Gravity.START
                    when (repeat) {
                        "repeatx" -> tileModeX = Shader.TileMode.REPEAT
                        "repeaty" -> tileModeY = Shader.TileMode.REPEAT
                        "norepeat" -> Unit
                        else -> setTileModeXY(Shader.TileMode.REPEAT, Shader.TileMode.REPEAT)
                    }
                }
                view.background = LayerDrawable(arrayOf(fill, image))
            }
        }
    }
}
