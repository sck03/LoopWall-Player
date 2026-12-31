package com.sagiadinos.garlic.launcher.helper

import android.util.DisplayMetrics

class Screen(metrics: DisplayMetrics) {
    private val activateX = (metrics.widthPixels * 0.9).toInt()
    private val activateY = (metrics.heightPixels * 0.9).toInt()
    private var clicks = 0

    fun isEventInPermitUIArea(x: Int, y: Int): Boolean {
        if (x < activateX && y < activateY) return false
        if (++clicks < 10) return false
        clicks = 0
        return true
    }
}
