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

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import com.sagiadinos.garlic.player.NativeCore

/** Bar transitions use a clipped gradient. Other wipe shapes use the native progress map. */
class Wipe(
    val view: View,
    private val wipe: String,
    edge: Float,
    private val out: Boolean,
    duration: Long,
    done: () -> Unit,
) {
    private val edge = maxOf(0f, edge)
    private val across = wipe == "leftToRight" || wipe == "rightToLeft"
    private val reverse = wipe == "rightToLeft" || wipe == "bottomToTop"
    private val bar = across || wipe == "topToBottom" || wipe == "bottomToTop"
    private val mask = Paint(Paint.FILTER_BITMAP_FLAG).apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
    }
    private var share = 0f
    private val map by lazy { NativeCore.wipeMap(wipe, view.width.toDouble() / view.height) }
    private val mapMask by lazy { Bitmap.createBitmap(map[0].code, map[1].code, Bitmap.Config.ARGB_8888) }
    private val pixels by lazy { IntArray(map[0].code * map[1].code) }
    private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
        this.duration = duration
        addUpdateListener {
            share = it.animatedValue as Float
            redraw()
        }
        addListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) = done()
        })
        start()
    }

    fun cancel() {
        animator.removeAllListeners()
        animator.cancel()
        redraw()
    }

    private fun redraw() {
        (view.parent as? View)?.invalidate()
    }

    fun draw(canvas: Canvas, drawView: () -> Boolean): Boolean {
        if (!bar) return drawMasked(canvas, drawView)
        val length = (if (across) view.width else view.height).toFloat()
        val soft = edge * length
        val front = share * (length + soft)
        val from = if (out) maxOf(0f, front - soft) else 0f
        val to = if (out) length else minOf(length, front)
        if (to <= from) return false
        fun at(way: Float) = if (reverse) length - way else way
        val visible = if (across) RectF(at(from), 0f, at(to), view.height.toFloat())
            else RectF(0f, at(from), view.width.toFloat(), at(to))
        visible.sort()
        val saved = if (soft > 0) canvas.saveLayer(visible, null) else canvas.save()
        canvas.clipRect(visible)
        val more = drawView()
        if (soft > 0) {
            val behind = at(front - soft)
            val before = at(front)
            val first = if (out) 0 else 0xFF000000.toInt()
            val last = if (out) 0xFF000000.toInt() else 0
            mask.shader = if (across) {
                LinearGradient(behind, 0f, before, 0f, first, last, Shader.TileMode.CLAMP)
            } else {
                LinearGradient(0f, behind, 0f, before, first, last, Shader.TileMode.CLAMP)
            }
            canvas.drawRect(visible, mask)
        }
        canvas.restoreToCount(saved)
        return more
    }

    private fun drawMasked(canvas: Canvas, drawView: () -> Boolean): Boolean {
        if (view.width == 0 || view.height == 0) return false
        val front = share * (1 + edge)
        val maskPixels = pixels
        val times = map
        for (i in maskPixels.indices) {
            val left = front - times[i + 2].code / 65535f
            val fresh = when {
                left <= 0 -> 0f
                left >= edge -> 1f
                else -> left / edge
            }
            maskPixels[i] = Math.round((if (out) 1 - fresh else fresh) * 255) shl 24
        }
        mapMask.setPixels(maskPixels, 0, mapMask.width, 0, 0, mapMask.width, mapMask.height)
        val whole = RectF(0f, 0f, view.width.toFloat(), view.height.toFloat())
        val saved = canvas.saveLayer(whole, null)
        val more = drawView()
        canvas.drawBitmap(mapMask, null, whole, mask)
        canvas.restoreToCount(saved)
        return more
    }
}
