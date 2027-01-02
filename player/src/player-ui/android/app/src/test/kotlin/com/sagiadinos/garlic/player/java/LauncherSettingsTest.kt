package com.sagiadinos.garlic.player.java

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executor

class LauncherSettingsTest {
    @Test fun failureDoesNotPoisonCacheOrBlockSameValue() {
        var attempts = 0
        var failures = 0
        val sync = LauncherSettings(Executor { it.run() }, { _, _ -> ++attempts > 1 }, { failures++ })
        sync.set("brightness", "45")
        assertEquals("", sync.read("brightness"))
        sync.set("brightness", "45")
        sync.set("brightness", "45")
        assertEquals("45", sync.read("brightness"))
        assertEquals(2, attempts)
        assertEquals(1, failures)
    }

    @Test fun supersededValuesAreDroppedAndTransientFailureRetriesOnce() {
        val work = mutableListOf<Runnable>()
        val sent = mutableListOf<String>()
        val sync = LauncherSettings(Executor { work.add(it) }, { _, value ->
            sent.add(value)
            if (sent.size == 1) throw IllegalStateException()
            true
        }, { fail(it) })
        sync.seed("url", "before")
        sync.set("url", "a")
        sync.set("url", "b")
        sync.set("url", "b")
        assertEquals("before", sync.read("url"))
        work.forEach { it.run() }
        assertEquals(listOf("b", "b"), sent)
        assertEquals("b", sync.read("url"))
    }
}
