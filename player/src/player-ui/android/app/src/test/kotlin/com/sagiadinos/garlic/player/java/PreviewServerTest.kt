package com.sagiadinos.garlic.player.java

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLSocket

class PreviewServerTest {
    private val fixture = ManagementServerTest()
    private val captures = AtomicInteger()
    private val owner = UUID.randomUUID().toString()
    private var source = PlaybackPreview { captures.incrementAndGet(); previewTestFrame() }

    @Before fun start() {
        fixture.temp.create()
        fixture.preview = PlaybackPreview { source.capture() }
        fixture.start()
        fixture.server.grant(ProgramFiles.hash(owner), null)
    }

    @After fun stop() {
        fixture.stop()
        fixture.temp.delete()
    }

    private fun socket() = (fixture.tls.socketFactory.createSocket("127.0.0.1", fixture.server.port()) as SSLSocket)
        .apply { soTimeout = 5000; enabledProtocols = arrayOf("TLSv1.2") }

    private fun send(socket: SSLSocket, message: JSONObject): JSONObject {
        val bytes = message.toString().toByteArray(Charsets.UTF_8)
        DataOutputStream(socket.outputStream).apply {
            writeInt(bytes.size)
            write(bytes)
            flush()
        }
        val input = DataInputStream(socket.inputStream)
        val length = input.readInt()
        assertTrue(length in 1..ProgramFiles.MAX_JSON)
        val answer = ByteArray(length)
        input.readFully(answer)
        return JSONObject(answer.toString(Charsets.UTF_8))
    }

    private fun auth(socket: SSLSocket, token: String = owner, password: Boolean = false): JSONObject =
        send(socket, JSONObject().put("version", 1).put("op", "auth").put("token", token).put("password", password))

    private fun request(op: String): JSONObject = socket().use {
        assertTrue(auth(it).getBoolean("ok"))
        send(it, JSONObject().put("op", op))
    }

    @Test fun unauthenticatedRequestsCannotCaptureOrReadPreviewMetadata() {
        socket().use {
            val denied = send(it, JSONObject().put("version", 1).put("op", "preview"))
            assertFalse(denied.getBoolean("ok"))
            assertFalse(denied.has("size"))
        }
        socket().use {
            assertFalse(auth(it, "invalid").getBoolean("ok"))
        }
        assertEquals(0, captures.get())
        val library = request("list").getJSONObject("library")
        assertTrue(library.getBoolean("previewSupported"))
        assertEquals(1, library.getJSONArray("programs").length())
    }

    @Test fun passwordOperatorCanReadTheJpegWithoutChangingPlaybackOrLibrary() {
        val before = request("list").getJSONObject("library")
        val operator = UUID.randomUUID().toString()
        socket().use {
            assertTrue(auth(it).getBoolean("ok"))
            assertTrue(send(it, JSONObject().put("op", "setPassword").put("digest", ProgramFiles.hash(operator)))
                .getBoolean("ok"))
        }
        socket().use {
            assertTrue(auth(it, operator, true).getBoolean("ok"))
            val header = send(it, JSONObject().put("op", "preview"))
            assertTrue(header.getBoolean("ok"))
            val image = ByteArray(header.getInt("size"))
            DataInputStream(it.inputStream).readFully(image)
            assertArrayEquals(previewTestFrame().jpeg, image)
            assertEquals(6, header.getInt("width"))
            assertEquals("showing", header.getString("state"))
            assertEquals(-1, it.inputStream.read())
        }
        val after = request("list").getJSONObject("library")
        assertEquals(before.getJSONArray("programs").toString(), after.getJSONArray("programs").toString())
        assertEquals(before.getString("currentIndex"), after.getString("currentIndex"))
        assertEquals(1, captures.get())
    }

    @Test fun unavailableCaptureReturnsAnActionableFailureAndLibraryRemainsAvailable() {
        source = PlaybackPreview { throw IOException("播放器暂不可见，请返回播放画面后重试") }
        val result = request("preview")
        assertFalse(result.getBoolean("ok"))
        assertTrue(result.getString("error").contains("返回播放画面"))
        assertFalse(result.has("size"))
        assertTrue(request("list").getBoolean("ok"))
    }

    @Test fun oversizedFramesAreRejectedBeforeAnySuccessfulBinaryHeader() {
        source = PlaybackPreview { previewTestFrame().copy(jpeg = ByteArray(PreviewFrame.MAX_BYTES + 1)) }
        val result = request("preview")
        assertFalse(result.getBoolean("ok"))
        assertFalse(result.has("size"))
        assertTrue(request("list").getBoolean("ok"))
    }
}
