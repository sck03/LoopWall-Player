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
import android.widget.FrameLayout

/** SMIL fit and mediaAlign use the same placement rules as the desktop player. */
class FitFrame(context: Context, private val fit: String, private val align: String) : FrameLayout(context) {
    private var contentWidth = 0
    private var contentHeight = 0

    init {
        clipChildren = true
    }

    fun setContentSize(width: Int, height: Int) {
        contentWidth = width
        contentHeight = height
        requestLayout()
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        if (childCount == 0) return
        val areaWidth = (right - left).toFloat()
        val areaHeight = (bottom - top).toFloat()
        var w = contentWidth.toFloat()
        var h = contentHeight.toFloat()
        if (w <= 0 || h <= 0 || fit == "fill") {
            w = areaWidth
            h = areaHeight
        } else {
            val scale = when (fit) {
                "meet" -> minOf(areaWidth / w, areaHeight / h)
                "meetbest" -> minOf(1f, areaWidth / w, areaHeight / h)
                "slice" -> maxOf(areaWidth / w, areaHeight / h)
                else -> 1f
            }
            w *= scale
            h *= scale
        }
        val fx = when (align) {
            "center", "topmid", "bottommid" -> 0.5f
            "topright", "midright", "bottomright" -> 1f
            else -> 0f
        }
        val fy = when (align) {
            "center", "midleft", "midright" -> 0.5f
            "bottomleft", "bottommid", "bottomright" -> 1f
            else -> 0f
        }
        val x = Math.round((areaWidth - w) * fx)
        val y = Math.round((areaHeight - h) * fy)
        val cw = Math.round(w)
        val ch = Math.round(h)
        for (i in 0 until childCount) {
            val child = getChildAt(i)
            child.measure(MeasureSpec.makeMeasureSpec(cw, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(ch, MeasureSpec.EXACTLY))
            child.layout(x, y, x + cw, y + ch)
        }
    }
}
