package com.sagiadinos.garlic.player.java

import kotlin.concurrent.thread

/** Loopback-only fixture for the Windows client's opt-in interoperability test. */
object LibraryIntegration {
    @JvmStatic fun main(args: Array<String>) {
        val fixture = ManagementServerTest()
        fixture.preview = PlaybackPreview(::previewTestFrame)
        fixture.temp.create()
        try {
            fixture.start()
            thread(isDaemon = true) {
                while (true) {
                    fixture.library.tick(System.currentTimeMillis())
                    Thread.sleep(100)
                }
            }
            // stdout is a private pipe to the test process. Never use a field device.
            println("${fixture.server.port()} ${fixture.server.beginPairing()}")
            System.`in`.read()
        } finally {
            fixture.stop()
            fixture.temp.delete()
        }
    }
}
