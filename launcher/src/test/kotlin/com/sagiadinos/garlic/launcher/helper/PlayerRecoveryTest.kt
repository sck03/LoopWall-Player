package com.sagiadinos.garlic.launcher.helper

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class PlayerRecoveryTest {
    @Test fun boundedRetriesAndManualReset() {
        val guard = PlayerRecovery()
        assertEquals(5000L, guard.retryDelayMs(-1))
        assertEquals(300000L, guard.retryDelayMs(Int.MAX_VALUE))
        repeat(3) { index ->
            guard.launched(1000L)
            guard.returned(10999L)
            assertEquals(5500L + index * 500L, guard.retryDelayMs(5))
            assertEquals(index == 2, guard.paused)
        }
        guard.returned(60000L)
        assertTrue(guard.paused)
        guard.reset()
        assertFalse(guard.paused)
        assertEquals(5000L, guard.retryDelayMs(5))
    }

    @Test fun stablePlaybackOrRebootBreaksAStreak() {
        val guard = PlayerRecovery(1000L, 2)
        guard.returned(11000L)
        assertEquals(0, guard.quickReturns)
        guard.launched(2000L)
        guard.returned(3000L)
        guard.launched(4000L)
        guard.returned(500L)
        assertEquals(0, guard.quickReturns)
    }
}
