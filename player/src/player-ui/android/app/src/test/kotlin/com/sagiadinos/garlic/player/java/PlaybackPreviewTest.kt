package com.sagiadinos.garlic.player.java

import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class PlaybackPreviewTest {
    @Test fun repeatedRefreshesAreBoundedAndResumeAfterTheInterval() {
        var nanos = 0L
        var captures = 0
        val gate = PreviewGate(PlaybackPreview { captures++; previewTestFrame() }) { nanos }
        gate.capture()
        assertThrows(IOException::class.java) { gate.capture() }
        nanos = TimeUnit.SECONDS.toNanos(1) - 1
        assertThrows(IOException::class.java) { gate.capture() }
        nanos++
        gate.capture()
        assertEquals(2, captures)
    }

    @Test fun aSecondRequestCannotQueueBehindASlowCapture() {
        val entered = CountDownLatch(1)
        val finish = CountDownLatch(1)
        val worker = Executors.newSingleThreadExecutor()
        val gate = PreviewGate(PlaybackPreview {
            entered.countDown()
            check(finish.await(2, TimeUnit.SECONDS))
            previewTestFrame()
        })
        try {
            val first = worker.submit<PreviewFrame> { gate.capture() }
            assertTrue(entered.await(2, TimeUnit.SECONDS))
            assertThrows(IOException::class.java) { gate.capture() }
            finish.countDown()
            assertEquals(6, first.get(2, TimeUnit.SECONDS).width)
        } finally {
            finish.countDown()
            worker.shutdownNow()
        }
    }

    @Test fun aFailedCaptureReleasesOwnershipAndKeepsTheRateLimit() {
        var nanos = 0L
        var failing = true
        val gate = PreviewGate(PlaybackPreview {
            if (failing) throw IOException("播放器暂不可见")
            previewTestFrame()
        }) { nanos }
        assertThrows(IOException::class.java) { gate.capture() }
        failing = false
        assertThrows(IOException::class.java) { gate.capture() }
        nanos = TimeUnit.SECONDS.toNanos(1)
        assertEquals(DisplayState.SHOWING, gate.capture().state)
    }

    @Test fun headerContainsOnlyTheDisplaySnapshotAndBoundedBinarySize() {
        val frame = previewTestFrame()
        val header = frame.header()
        assertEquals(setOf("ok", "capturedAt", "width", "height", "state", "missingLayers", "size", "video"),
            header.keys().asSequence().toSet())
        assertEquals(frame.jpeg.size, header.getInt("size"))
        assertEquals(6, header.getInt("width"))
        assertEquals(4, header.getInt("height"))
        assertEquals(2500, header.getJSONObject("video").getInt("positionMs"))
        assertEquals("showing", header.getString("state"))
        assertThrows(IOException::class.java) { frame.copy(jpeg = ByteArray(0)).header() }
        assertThrows(IOException::class.java) { frame.copy(jpeg = ByteArray(PreviewFrame.MAX_BYTES + 1)).header() }
    }
}
