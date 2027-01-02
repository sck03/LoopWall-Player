package com.sagiadinos.garlic.player.java

/** Activity main-thread state. The latest explicit selection supersedes an earlier cold start. */
internal class IndexRequests {
    enum class Status(val code: Int) { CONFIRMED(210), QUEUED(211), REJECTED(212) }

    private var last: String? = null
    private var status = Status.REJECTED
    private var select: ((String) -> Boolean)? = null
    private var closed = false

    fun submit(path: String): Status {
        if (closed || path.isBlank()) return Status.REJECTED
        last = path
        val apply = select
        status = when {
            apply == null -> Status.QUEUED
            apply(path) -> Status.CONFIRMED
            else -> Status.REJECTED
        }
        return status
    }

    fun check(path: String) = if (last == path) status else Status.REJECTED

    fun ready(apply: (String) -> Boolean) {
        if (closed) return
        select = apply
        if (status == Status.QUEUED) last?.let(::submit)
    }

    fun close() {
        closed = true
        last = null
        select = null
        status = Status.REJECTED
    }
}
