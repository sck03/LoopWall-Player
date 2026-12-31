/*
 garlic-player: SMIL Player for Digital Signage
 Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 This file is part of the GarlicSignage source code

 This program is free software: you can redistribute it and/or modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/
package com.sagiadinos.garlic.player.java

import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/** The UI heartbeat uses uptime, so display sleep does not count as a hang. */
class Watchdog(private val hung: Runnable) {
    private val ui = Handler(Looper.getMainLooper())
    @Volatile private var lastBeat = 0L
    private var thread: Thread? = null

    fun start() {
        if (thread != null) return
        lastBeat = SystemClock.uptimeMillis()
        thread = Thread(::watch, "watchdog").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        thread?.interrupt()
        thread = null
    }

    private fun watch() {
        while (!Thread.currentThread().isInterrupted) {
            ui.post { lastBeat = SystemClock.uptimeMillis() }
            try {
                Thread.sleep(BEAT_MS)
            } catch (_: InterruptedException) {
                return
            }
            if (SystemClock.uptimeMillis() - lastBeat > TIMEOUT_MS) {
                hung.run()
                return
            }
        }
    }

    companion object {
        const val BEAT_MS = 5000L
        const val TIMEOUT_MS = 30000L

        fun uiStack(): String = Looper.getMainLooper().thread.stackTrace.take(8).joinToString(" < ") {
            "${it.className}.${it.methodName}:${it.lineNumber}"
        }
    }
}
