package com.sagiadinos.garlic.player.java

import org.json.JSONObject
import java.io.Closeable
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import kotlin.concurrent.thread

/** One authenticated operation per connection, with bounded messages and streaming binary transfers. */
class ManagementServer @JvmOverloads constructor(
    tls: SSLContext,
    address: InetSocketAddress,
    private val library: ProgramLibrary,
    state: ProgramLibrary.State,
    preview: PlaybackPreview? = null,
) : Closeable {
    val access = ManagerAccess(state)
    private val frames = preview?.let { PreviewGate(it) }
    private val listener = tls.serverSocketFactory.createServerSocket() as SSLServerSocket
    private val workers = Executors.newFixedThreadPool(3)
    private val clients = mutableSetOf<Socket>()
    private val transferring = AtomicBoolean()

    init {
        try {
            val protocols = listener.supportedProtocols.filter { it == "TLSv1.2" || it == "TLSv1.3" }
            ensure(protocols.isNotEmpty(), "设备不支持 TLS 1.2")
            listener.enabledProtocols = protocols.toTypedArray()
            listener.reuseAddress = true
            listener.bind(address, 4)
        } catch (error: Exception) {
            listener.close()
            throw error
        }
        thread(name = "LoopWall-LAN") { accept() }
    }

    fun port() = listener.localPort
    val open get() = !listener.isClosed
    fun beginPairing() = access.beginPairing()

    @Synchronized fun revoke() {
        access.revoke()
        disconnect(null)
    }

    @Synchronized fun grant(digest: String, client: Socket?) {
        access.grant(digest)
        disconnect(client)
    }

    @Synchronized private fun pair(input: String, client: Socket): String {
        val token = access.pair(input)
        disconnect(client)
        return token
    }

    private fun accept() {
        try {
            while (open) {
                val socket = listener.accept() as SSLSocket
                synchronized(this) {
                    if (clients.size >= 3 || !open) socket.close()
                    else {
                        clients.add(socket)
                        workers.execute { handle(socket) }
                    }
                }
            }
        } catch (_: IOException) {
            // Port closed.
        } finally { close() }
    }

    private fun DataInputStream.readMessage(maximum: Int): JSONObject {
        val length = readInt()
        ensure(length in 1..maximum, "消息长度无效")
        val bytes = ByteArray(length)
        readFully(bytes)
        return JSONObject(bytes.toString(Charsets.UTF_8))
    }

    private fun DataOutputStream.send(message: JSONObject) {
        val bytes = message.toString().toByteArray()
        ensure(bytes.size <= ProgramFiles.MAX_JSON, "返回清单过大")
        writeInt(bytes.size)
        write(bytes)
        flush()
    }

    private fun ok() = JSONObject().put("ok", true)

    private fun handle(socket: SSLSocket) {
        try {
            socket.soTimeout = 10000
            socket.startHandshake()
            val input = DataInputStream(socket.inputStream.buffered())
            val output = DataOutputStream(socket.outputStream.buffered(65536))
            try {
                val hello = input.readMessage(1024)
                ensure(hello.optInt("version") == 1, "请升级播放器或管理器")
                when (hello.optString("op")) {
                    "probe" -> output.send(ok().put("service", "LoopWall").put("version", 1))
                    "pair" -> output.send(ok().put("token", pair(hello.optString("code"), socket)))
                    "auth" -> {
                        val digest = ProgramFiles.hash(hello.optString("token"))
                        val password = hello.optBoolean("password", false)
                        access.authorize(digest, password)
                        output.send(ok())
                        socket.soTimeout = 45000
                        val request = input.readMessage(ProgramFiles.MAX_JSON)
                        ensure(access.matches(digest, password), "管理授权已撤销")
                        execute(request, input, output, socket, password)
                    }
                    else -> throw IOException("需要授权")
                }
            } catch (error: Exception) {
                val message = (error as? IOException)?.message?.takeIf {
                    it.length in 1..180 && it.first().code >= 128
                } ?: "设备无法处理请求，请检查节目格式、连接和存储空间"
                output.send(JSONObject().put("ok", false).put("error", message))
            }
        } catch (_: Exception) {
            // Disconnect, invalid TLS or cancellation. Never log the request.
        } finally {
            runCatching { socket.close() }
            synchronized(this) { clients.remove(socket) }
        }
    }

    private fun execute(request: JSONObject, input: DataInputStream, output: DataOutputStream, socket: Socket, password: Boolean) {
        val id = request.optString("id")
        when (request.getString("op")) {
            "list" -> Unit
            "preview" -> {
                val source = frames ?: throw IOException("此播放器不支持画面预览，请升级播放器")
                val frame = source.capture(request.optBoolean("thumbnail", false))
                output.send(frame.header())
                output.write(frame.jpeg)
                output.flush()
                return
            }
            "invite" -> {
                ensure(!password, "只有主管理器可以转移长期授权")
                return output.send(ok().put("code", beginPairing()))
            }
            "setPassword", "disablePassword" -> synchronized(this) {
                ensure(!password, "请用主管理器修改固定密码")
                if (request.getString("op") == "disablePassword") {
                    access.setPassword("")
                } else {
                    val digest = request.getString("digest")
                    ensure(ProgramFiles.digestPattern.matches(digest), "密码设置无效")
                    access.setPassword(digest)
                }
                disconnect(socket)
            }
            "play" -> library.play(id, request.optLong("until", 0L))
            "cancelReturn" -> library.cancelReturn()
            "remove" -> library.remove(id, request.optBoolean("purge", false))
            "restore" -> library.restore(id)
            "files" -> return output.send(ok().put("files", library.files(id)))
            "fetch" -> {
                val file = library.resolve(id, request.getString("path"))
                file.inputStream().use { source ->
                    val size = file.length()
                    output.send(ok().put("size", size))
                    ProgramFiles.stream(source, output, size)
                    output.flush()
                }
                return
            }
            "upload" -> {
                ensure(transferring.compareAndSet(false, true), "另一个节目正在传输，请稍后再试")
                try {
                    val record = library.storage.receive(request, input) { output.send(ok().put("ready", true)) }
                    library.register(record)
                } finally { transferring.set(false) }
            }
            else -> throw IOException("未知的管理操作")
        }
        val snapshot = library.snapshot().put("passwordEnabled", access.passwordEnabled)
            .put("primary", !password).put("previewSupported", frames != null)
        output.send(ok().put("library", snapshot))
    }

    private fun disconnect(except: Socket?) {
        clients.filter { it != except }.forEach { runCatching { it.close() } }
    }

    @Synchronized override fun close() {
        access.cancelPairing()
        runCatching { listener.close() }
        disconnect(null)
        workers.shutdownNow()
    }
}
