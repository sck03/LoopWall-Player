/*
 * Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 * SPDX-License-Identifier: AGPL-3.0-only
 */
package com.sagiadinos.garlic.player.java

import java.util.Collections
import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException

/** Keep command and lifecycle ordering, including explicit failures on older launchers. */
class LauncherProviderClient(
    private val executor: Executor,
    private val transport: Transport,
    private val observer: ResultObserver,
) {
    fun interface Transport {
        fun call(method: String, argument: String, extras: Map<String, String>?): String?
    }

    fun interface ResultObserver {
        fun onResult(result: Result)
    }

    enum class Status {
        ACCEPTED, REJECTED, INVALID_RESPONSE, PERMISSION_DENIED,
        UNAVAILABLE_OR_UNSUPPORTED, FAILED, QUEUE_REJECTED,
    }

    class Result(
        @JvmField val method: String,
        @JvmField val argument: String,
        @JvmField val status: Status,
        @JvmField val error: RuntimeException? = null,
    ) {
        fun accepted() = status == Status.ACCEPTED
        fun message() = "SettingsProvider $method/$argument: $status" +
            (error?.let { " (${it.javaClass.simpleName}: ${it.message})" } ?: "")
    }

    fun command(command: String, extras: Map<String, String>?) = submit(METHOD_COMMAND, command, extras)
    fun playerClosed() = submit(METHOD_LIFECYCLE, "closed", null)

    private fun submit(method: String, argument: String, extras: Map<String, String>?) {
        val snapshot = extras?.let { Collections.unmodifiableMap(HashMap(it)) }
        try {
            executor.execute { observer.onResult(perform(method, argument, snapshot)) }
        } catch (error: RejectedExecutionException) {
            observer.onResult(Result(method, argument, Status.QUEUE_REJECTED, error))
        }
    }

    private fun perform(method: String, argument: String, extras: Map<String, String>?): Result {
        return try {
            val status = when (transport.call(method, argument, extras)) {
                "accepted" -> Status.ACCEPTED
                "rejected" -> Status.REJECTED
                else -> Status.INVALID_RESPONSE
            }
            Result(method, argument, status)
        } catch (error: RuntimeException) {
            val status = when (error) {
                is SecurityException -> Status.PERMISSION_DENIED
                is IllegalArgumentException, is UnsupportedOperationException -> Status.UNAVAILABLE_OR_UNSUPPORTED
                else -> Status.FAILED
            }
            Result(method, argument, status, error)
        }
    }

    companion object {
        const val METHOD_COMMAND = "command"
        const val METHOD_LIFECYCLE = "player_lifecycle"
    }
}
