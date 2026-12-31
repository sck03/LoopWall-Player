package com.sagiadinos.garlic.launcher.helper

/** A return to HOME is evidence of a failed start only while the last launch is fresh. */
internal class PlayerRecovery(lastLaunch: Long = 0, quickReturns: Int = 0) {
    var lastLaunch = lastLaunch
        private set
    var quickReturns = quickReturns.coerceIn(0, 3)
        private set
    val paused get() = quickReturns >= 3

    fun launched(now: Long) { lastLaunch = now }

    fun returned(now: Long) {
        if (!paused) quickReturns = if (now - lastLaunch in 0L until 10_000L) quickReturns + 1 else 0
    }

    fun retryDelayMs(configuredSeconds: Int): Long {
        val base = configuredSeconds.coerceIn(5, 300) * 1000L
        return (base + quickReturns * 500L).coerceAtMost(300_000L)
    }

    fun reset() { quickReturns = 0 }
}
