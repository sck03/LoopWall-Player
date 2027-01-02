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

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.util.Log
import java.io.File
import java.io.IOException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.function.Consumer

/** Commands and lifecycle notifications share a FIFO queue so an exit cannot overtake an update. */
class GarlicLauncher(
    private val context: Context,
    private val calls: Executor,
    private val warning: Consumer<String>?,
) : LauncherInterface, AutoCloseable {
    private var ownsQueue = false
    @JvmOverloads
    constructor(context: Context, warning: Consumer<String>? = null) :
        this(context, Executors.newSingleThreadExecutor(), warning) { ownsQueue = true }

    override fun close() {
        if (ownsQueue) (calls as java.util.concurrent.ExecutorService).shutdown()
    }

    private val provider = Uri.parse("content://$PACKAGE_NAME.SettingsProvider")
    private val update = UpdateApk(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS))
    private val client = LauncherProviderClient(calls, ::callProvider) { result ->
        if (result.accepted()) {
            Log.i(TAG, result.message())
        } else {
            Log.w(TAG, result.message())
            warning?.accept(result.message())
        }
    }
    private val settings = LauncherSettings(calls, ::applyConfig) { name ->
        val message = "SettingsProvider 未确认配置 $name，可稍后重试"
        Log.w(TAG, message)
        warning?.accept(message)
    }
    private var uuid = ""
    private var version = ""
    @Volatile private var temperature: Int? = null
    @Volatile private var throttle: Boolean? = null
    @Volatile private var thermalUnknown = false
    @Volatile private var temperatureUnknown = false
    @Volatile private var throttleUnknown = false
    @Volatile private var asking = false

    init {
        calls.execute(update::cleanUp)
    }

    override fun getLauncherName() = "garlic"

    override fun fetchDeviceInformation() {
        settings.seed(CONTENT_URL, askProvider("smil_content_url"))
        settings.seed(PLAYER_NAME, askProvider("player_name"))
        if (!thermalUnknown && askProvider("thermal_capability") == "none") {
            temperatureUnknown = true
            throttleUnknown = true
            thermalUnknown = true
        }
        uuid = askProvider("uuid")
        version = askProvider("launcher_version")
    }

    override fun getContentUrlFromLauncher() = settings.read(CONTENT_URL)
    override fun getPlayerNameFromLauncher() = settings.read(PLAYER_NAME)
    override fun getUUIDFromLauncher() = uuid
    override fun getLauncherVersion() = version
    override fun getDisplayHardware(): Array<String>? = null
    override fun getDeviceModel(): Array<String>? = null

    override fun fetchThermal() {
        if (thermalUnknown || asking) return
        asking = true
        Thread({
            try {
                val cpu = askTemperature()
                val throttling = askThrottling()
                thermalUnknown = cpu == null && throttling == null
            } finally {
                asking = false
            }
        }, "launcher thermal").start()
    }

    override fun getTemperatureCpu() = temperature
    override fun getThrottling() = throttle
    override fun setScreenOff() = client.command("screen_off", null)
    override fun setScreenOn() = client.command("screen_on", null)
    override fun activateDeepStandBy(seconds_to_wakeup: String) =
        client.command("deep_standby", mapOf("seconds_to_wakeup" to seconds_to_wakeup))

    override fun fetchOperatingHours(): Int? = null
    override fun fetchTemperatureCpuFallback() = askTemperature()
    override fun fetchThrottlingFallback() = askThrottling()

    private fun askThrottling(): Boolean? {
        if (throttleUnknown) return null
        val value = askProvider("throttling")
        throttleUnknown = value.isEmpty()
        throttle = if (value.isEmpty()) null else value.trim().toBoolean()
        return throttle
    }

    private fun askTemperature(): Int? {
        if (temperatureUnknown) return null
        val cpu = askProvider("temperature_cpu")
        temperatureUnknown = cpu.isEmpty()
        temperature = cpu.trim().toIntOrNull()
        return temperature
    }

    override fun deepStandbyEnded() = Unit
    override fun takeOverSchedule() = Unit
    override fun rebootOS(task_id: String) = client.command("reboot", mapOf("task_id" to task_id))

    override fun installSoftware(apk_path: String) {
        calls.execute {
            val path = try {
                update.share(File(apk_path)).absolutePath
            } catch (error: IOException) {
                Log.w(TAG, "update not copied to the download folder", error)
                apk_path
            }
            val intent = Intent("$PACKAGE_NAME.receiver.InstallAppReceiver")
                .putExtra("apk_path", path)
                .setPackage(PACKAGE_NAME)
            context.sendBroadcast(intent, "$PACKAGE_NAME.permission.CONTROL")
        }
    }

    override fun closedCorrectly() = client.playerClosed()

    override fun setBrightness(percent: Int) = settings.set("display.brightness", percent.toString())
    override fun setPlayerName(name: String) = settings.set(PLAYER_NAME, name)
    override fun setContentUrl(url: String) = settings.set(CONTENT_URL, url)

    private fun applyConfig(name: String, value: String): Boolean {
        val escaped = value.replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace("\"", "&quot;")
        val xml = """<configuration xmlns="http://schemas.adfotain.org/config-1.0"><userPref><prop name="$name" value="$escaped"/></userPref></configuration>"""
        return callProvider("apply_config", xml, null) == "accepted"
    }

    private fun callProvider(method: String, argument: String, extras: Map<String, String>?): String? {
        val data = extras?.let { map -> Bundle().apply { map.forEach { (k, v) -> putString(k, v) } } }
        return context.contentResolver.call(provider, method, argument, data)?.getString("result")
    }

    private fun askProvider(key: String): String {
        val uri = provider.buildUpon().appendPath(key).build()
        return try {
            context.contentResolver.query(uri, null, null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }.orEmpty()
        } catch (error: RuntimeException) {
            Log.w(TAG, "SettingsProvider $key: ${error.message}")
            ""
        }
    }

    companion object {
        const val PACKAGE_NAME = "com.sagiadinos.garlic.launcher"
        private const val TAG = "GarlicLauncher"
        private const val PLAYER_NAME = "info.playerName"
        private const val CONTENT_URL = "content.serverUrl"
    }
}
