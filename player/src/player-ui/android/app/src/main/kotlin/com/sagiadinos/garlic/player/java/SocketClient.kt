package com.sagiadinos.garlic.player.java

import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket

/** Local display firmware. Reassemble length-prefixed replies across TCP reads. */
class SocketClient(private val response: SocketResponse) {
    fun interface SocketResponse {
        fun sockResponse(ret: ByteArray)
    }

    private var socket: Socket? = null

    @Synchronized
    fun sendSICPCommand(data: ByteArray) {
        repeat(2) {
            val current = socket ?: connect() ?: return
            try {
                current.getOutputStream().apply {
                    write(data)
                    flush()
                }
                return
            } catch (error: IOException) {
                Log.w(TAG, "SICP write failed, connecting again", error)
                close(current)
            }
        }
    }

    private fun connect(): Socket? {
        val next = Socket()
        return try {
            next.connect(InetSocketAddress(address, port), CONNECT_MS)
            val input = next.getInputStream()
            socket = next
            Thread({ read(next, input) }, "SICP reader").start()
            next
        } catch (error: IOException) {
            Log.w(TAG, "SICP not connected", error)
            close(next)
            null
        }
    }

    @Synchronized
    private fun close(which: Socket) {
        runCatching { which.close() }
        if (which === socket) socket = null
    }

    private fun read(which: Socket, input: InputStream) {
        val chunk = ByteArray(256)
        val pending = ByteArrayOutputStream()
        try {
            while (true) {
                val count = input.read(chunk)
                if (count <= 0) break
                pending.write(chunk, 0, count)
                val bytes = pending.toByteArray()
                var offset = 0
                while (offset < bytes.size) {
                    val size = bytes[offset].toInt() and 0xFF
                    if (size < 4) {
                        Log.w(TAG, "SICP answer with size $size, dropped")
                        offset = bytes.size
                        break
                    }
                    if (offset + size > bytes.size) break
                    response.sockResponse(bytes.copyOfRange(offset, offset + size))
                    offset += size
                }
                pending.reset()
                pending.write(bytes, offset, bytes.size - offset)
            }
        } catch (error: IOException) {
            Log.w(TAG, "SICP connection lost", error)
        } finally {
            close(which)
        }
    }

    companion object {
        const val address = "127.0.0.1"
        const val port = 5000
        private const val CONNECT_MS = 2000
        private const val TAG = "SocketClient"
    }
}
