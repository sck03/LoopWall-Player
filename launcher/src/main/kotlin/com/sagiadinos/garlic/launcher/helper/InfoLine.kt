package com.sagiadinos.garlic.launcher.helper

import android.app.Activity
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.widget.TextView
import com.sagiadinos.garlic.launcher.R
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.SocketException

class InfoLine(
    private val activity: Activity, private val versions: VersionInformation, private val config: MainConfiguration,
    private val disk: DiscSpace, private val versionView: TextView, private val spaceView: TextView,
    private val ipView: TextView,
) : ConnectivityManager.NetworkCallback() {
    private val handler = Handler(Looper.getMainLooper())
    @Volatile private var closed = false
    private val update = object : Runnable {
        override fun run() {
            if (closed) return
            val ip = getLocalIpAddress()
            if (ip == null) handler.postDelayed(this, 2000)
            else ipView.text = activity.getString(R.string.ip_format, ip)
        }
    }

    override fun onAvailable(network: Network) {
        if (closed) return
        displayAppInformation()
        handler.removeCallbacks(update)
        handler.postDelayed(update, 2000)
    }

    override fun onLost(network: Network) {
        handler.removeCallbacks(update)
    }

    fun close() {
        closed = true
        handler.removeCallbacks(update)
    }

    fun displayAppInformation() {
        Thread({
            val value = activity.getString(R.string.device_info_format, android.os.Build.MODEL,
                versions.forLauncher(), versions.forPlayer(), config.getUUID())
            activity.runOnUiThread { if (!closed) versionView.text = value }
        }, "launcher-info").start()
    }

    fun refreshFreeDiscSpace() {
        Thread({
            disk.refresh()
            val value = activity.getString(R.string.free_space_format, disk.getFreePercent())
            activity.runOnUiThread { if (!closed) spaceView.text = value }
        }, "launcher-space").start()
    }

    companion object {
        @JvmStatic fun getLocalIpAddress(): String? = try {
            NetworkInterface.getNetworkInterfaces()?.toList()?.asSequence()
                ?.flatMap { it.inetAddresses.toList() }
                ?.firstOrNull { it is Inet4Address && !it.isLoopbackAddress }?.hostAddress
        } catch (_: SocketException) { null }
    }
}
