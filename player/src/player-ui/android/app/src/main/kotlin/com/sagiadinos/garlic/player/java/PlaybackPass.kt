package com.sagiadinos.garlic.player.java

/** A repeated SMIL item reuses its instance id. Only its current pass may finish it. */
internal class PlaybackPass {
    var generation = 0L
        private set
    private var complete = false

    fun next(): Long {
        complete = false
        return ++generation
    }

    fun finish(pass: Long = generation): Boolean {
        if (pass != generation || complete) return false
        complete = true
        return true
    }
}
