package com.sagiadinos.garlic.player.java

import org.junit.Assert.*
import org.junit.Test

class PixelBoundsTest {
    @Test fun usesTheRegionAndPreservesCropDetail() {
        val area = PixelBounds(480, 270)
        assertEquals(4, area.sample(1920, 1080, "meet", 4_194_304))
        assertEquals(4, area.sample(1920, 360, "meet", 4_194_304))
        assertEquals(1, area.sample(1920, 360, "slice", 4_194_304))
        assertEquals(1, area.sample(32, 32, "tile", 4_194_304))
    }

    @Test fun panoramasHugeTilesAndOverflowAreBounded() {
        val area = PixelBounds(1920, 1080)
        for ((w, h) in listOf(64000 to 64, 16000 to 16000, Int.MAX_VALUE to Int.MAX_VALUE)) {
            val sample = area.sample(w, h, "tile", 2_000_000)
            val width = (w.toLong() + sample - 1) / sample
            val height = (h.toLong() + sample - 1) / sample
            assertTrue(width <= 4096 && height <= 4096 && width * height <= 2_000_000)
        }
    }
}
