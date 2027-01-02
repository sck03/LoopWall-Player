package com.sagiadinos.garlic.player.java

import com.sagiadinos.garlic.player.java.IndexRequests.Status.*
import org.junit.Assert.*
import org.junit.Test

class IndexRequestsTest {
    @Test fun coldStartKeepsLatestIntentAndQueriesNeverReplay() {
        val gate = IndexRequests()
        assertEquals(QUEUED, gate.submit("/a"))
        assertEquals(QUEUED, gate.submit("/b"))
        val calls = mutableListOf<String>()
        gate.ready { calls.add(it) }
        assertEquals(REJECTED, gate.check("/a"))
        repeat(3) { assertEquals(CONFIRMED, gate.check("/b")) }
        assertEquals(listOf("/b"), calls)
    }

    @Test fun startupFailureAndNativeRejectionAreVisible() {
        val gate = IndexRequests()
        gate.ready { false }
        assertEquals(REJECTED, gate.submit("invalid"))
        assertEquals(REJECTED, gate.check("invalid"))
        gate.close()
        assertEquals(REJECTED, gate.submit("/after"))
        gate.ready { fail("closed"); true }
    }
}
