package com.sagiadinos.garlic.player.java

import org.junit.Assert.*
import org.junit.Test

class PlaybackPassTest {
    @Test fun everyPassReportsOnceAndLateCallbacksAreIgnored() {
        val pass = PlaybackPass()
        repeat(100) {
            val id = pass.generation
            assertTrue(pass.finish(id))
            assertFalse(pass.finish(id))
            pass.next()
            assertFalse(pass.finish(id))
        }
        assertTrue(pass.finish())
    }

    @Test fun overlappingBlankScreensWakeOnlyOnce() {
        val power = StandbyIntervals()
        for (deep in listOf(false, true)) {
            assertTrue(power.begin(1, deep))
            assertFalse(power.begin(2, deep))
            assertNull(power.end(1))
            assertNull(power.end(1))
            assertEquals(if (deep) StandbyIntervals.End.DEEP else StandbyIntervals.End.WAKE, power.end(2))
            assertNull(power.end(2))
        }
    }
}
