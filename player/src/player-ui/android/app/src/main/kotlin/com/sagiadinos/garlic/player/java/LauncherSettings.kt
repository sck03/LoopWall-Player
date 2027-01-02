package com.sagiadinos.garlic.player.java

import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException

/** Only provider-acknowledged values are cached. All writes share the lifecycle command FIFO. */
internal class LauncherSettings(
    private val executor: Executor,
    private val send: (String, String) -> Boolean,
    private val failed: (String) -> Unit,
) {
    private val confirmed = mutableMapOf<String, String>()
    private val queued = mutableMapOf<String, String>()

    @Synchronized fun read(name: String) = confirmed[name].orEmpty()
    @Synchronized fun seed(name: String, value: String) { confirmed[name] = value }

    @Synchronized fun set(name: String, value: String) {
        if (value.isEmpty() || (queued[name] ?: confirmed[name]) == value) return
        queued[name] = value
        try {
            executor.execute {
                try {
                    if (!current(name, value)) return@execute
                    val accepted = try {
                        send(name, value)
                    } catch (_: RuntimeException) {
                        // One retry for transient provider failure, never replay superseded values.
                        current(name, value) && send(name, value)
                    }
                    if (accepted) seed(name, value) else if (current(name, value)) failed(name)
                } catch (_: RuntimeException) {
                    failed(name)
                } finally {
                    clear(name, value)
                }
            }
        } catch (_: RejectedExecutionException) {
            clear(name, value)
            failed(name)
        }
    }

    @Synchronized private fun current(name: String, value: String) = queued[name] == value
    @Synchronized private fun clear(name: String, value: String) {
        if (current(name, value)) queued.remove(name)
    }
}
