package com.sagiadinos.garlic.player.java

import android.app.Activity
import android.content.Context
import android.os.Environment
import android.os.Handler
import android.util.Log
import com.sagiadinos.garlic.player.R
import java.io.File
import java.io.IOException
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** Bound to the Player. Closing the port never stops a local return timer. */
class ManagementController(
    private val activity: Activity,
    private val ui: Handler,
    private val player: ProgramLibrary.Player,
    private val preview: PlaybackPreview,
) : AutoCloseable {
    private val prefs = activity.getSharedPreferences("loopwall-management", Context.MODE_PRIVATE)
    private val control = ScheduledThreadPoolExecutor(1).apply {
        setExecuteExistingDelayedTasksAfterShutdownPolicy(false)
        removeOnCancelPolicy = true
    }
    private val timer = Executors.newSingleThreadScheduledExecutor()
    private var dialog: ManagementDialog? = null
    @Volatile private var stopped = false
    @Volatile private var library: ProgramLibrary? = null
    @Volatile private var identity: ManagementIdentity? = null
    @Volatile var server: ManagementServer? = null
        private set
    @Volatile var busy = false
        private set
    @Volatile var error = ""
        private set
    @Volatile var addresses = ""
        private set
    val fingerprint get() = identity?.fingerprint.orEmpty()
    val port get() = prefs.getInt("port", 19876)

    private val state = object : ProgramLibrary.State {
        override fun get(key: String) = prefs.getString(key, "").orEmpty()

        override fun set(key: String, value: String) {
            val edit = prefs.edit()
            if (value.isEmpty()) edit.remove(key) else edit.putString(key, value)
            ensure(edit.commit(), "无法保存节目设置")
        }
    }

    init {
        ManagementProvisioning.active.set(this)
        control.execute { restoreStorage(2) }
        timer.scheduleWithFixedDelay(::tick, 1, 2, TimeUnit.SECONDS)
    }

    // Only the control executor initializes storage. Keep local return timers independent of LAN access.
    private fun restoreStorage(delay: Long) {
        if (stopped || library != null) return
        try {
            initialize()
            error = ""
            if (!stopped && prefs.getBoolean("enabled", false) && server?.open != true) start(port)
        } catch (_: Exception) {
            error = activity.getString(R.string.management_storage_error)
            if (!stopped) control.schedule({ restoreStorage(minOf(60, delay * 2)) }, delay, TimeUnit.SECONDS)
        }
    }

    private fun initialize(): ProgramLibrary {
        library?.let { return it }
        val base = activity.getExternalFilesDir(null) ?: throw IOException("本机存储暂不可用")
        val storage = ProgramFiles(base.resolve("loopwall-programs"))
        storage.cleanInterruptedTransfers()
        val old = File(Environment.getExternalStorageDirectory(), "garlic-player")
        return ProgramLibrary(storage, old, state, object : ProgramLibrary.Player {
            override fun current() = onUi { player.current() }
            override fun select(uri: String) {
                onUi {
                    player.select(uri)
                    dialog?.dismiss()
                }
            }
        }).also { library = it }
    }

    private fun <T> onUi(call: () -> T): T {
        val task = FutureTask {
            ensure(!stopped && !activity.isFinishing, "播放器已退出")
            call()
        }
        ensure(!stopped && ui.post(task), "播放器已退出")
        return try { task.get(12, TimeUnit.SECONDS) } finally { task.cancel(false) }
    }

    private fun tick() {
        if (stopped) return
        try {
            library?.tick(System.currentTimeMillis())
        } catch (_: Exception) {
            Log.w("LoopWall-LAN", "Could not restore the previous program, will retry")
        }
    }

    fun show() {
        if (stopped) return
        dialog?.dismiss()
        dialog = ManagementDialog(activity, this).also { it.show() }
        control.execute {
            addresses = runCatching {
                NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }
                    .filter { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }
                    .joinToString("  /  ") { it.hostAddress.orEmpty() }
            }.getOrDefault("")
        }
    }

    private fun start(number: Int) {
        busy = true
        error = ""
        try {
            val programs = initialize()
            val device = identity ?: ManagementIdentity().also { identity = it }
            if (stopped) return
            val next = ManagementServer(device.context, InetSocketAddress(number), programs, state, preview)
            if (stopped || !prefs.edit().putInt("port", number).putBoolean("enabled", true).commit()) {
                next.close()
                throw IOException("无法保存端口")
            }
            server = next
            if (stopped) next.close()
        } catch (failure: Exception) {
            val kind = failure.javaClass.simpleName
            Log.w("LoopWall-LAN", "LAN startup failed ($kind)")
            error = when {
                library == null -> activity.getString(R.string.management_storage_error)
                identity == null -> activity.getString(R.string.management_identity_error, kind)
                else -> activity.getString(R.string.management_port_error, kind)
            }
        } finally { busy = false }
    }

    fun enable(number: Int) {
        if (stopped || busy || server?.open == true) return
        busy = true
        control.execute { start(number) }
    }

    // Read-only confirmation over an already authorized Android shell. Never grants access.
    fun confirm(number: Int, pin: String): String = control.submit<String> {
        val current = server
        if (stopped || current?.open != true || state.get(ManagerAccess.AUTH).isEmpty()) return@submit "inactive"
        if (current.port() != number) return@submit "port_" + current.port()
        identity?.takeIf { it.recognizes(pin) }?.fingerprint ?: "mismatch"
    }.get(20, TimeUnit.SECONDS)

    fun provision(number: Int, digest: String, replace: Boolean): String = control.submit<String> {
        if (stopped) return@submit "not_running"
        if (!replace && state.get(ManagerAccess.AUTH).isNotEmpty()) return@submit "paired"
        val existing = server
        if (existing != null && existing.open && existing.port() != number) return@submit "port_" + existing.port()
        if (existing?.open != true) start(number)
        val current = server
        if (current == null || !current.open || stopped) return@submit "unavailable"
        current.grant(digest, null)
        fingerprint
    }.get(20, TimeUnit.SECONDS)

    fun disable() {
        if (stopped || busy) return
        busy = true
        control.execute {
            server?.close()
            server = null
            error = if (prefs.edit().putBoolean("enabled", false).commit()) ""
                else activity.getString(R.string.management_save_port_error)
            busy = false
        }
    }

    fun revoke() {
        if (stopped || busy) return
        busy = true
        control.execute {
            try {
                server?.revoke()
                error = ""
            } catch (_: IOException) {
                error = activity.getString(R.string.management_revoke_error)
            } finally { busy = false }
        }
    }

    override fun close() {
        if (stopped) return
        stopped = true
        ManagementProvisioning.active.compareAndSet(this, null)
        dialog?.dismiss()
        timer.shutdownNow()
        control.execute { server?.close() }
        control.shutdown()
    }
}
