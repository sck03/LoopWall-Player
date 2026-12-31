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
import android.os.SystemClock
import android.util.Log
import com.sagiadinos.garlic.player.java.SICPDef.SICPCommand
import java.util.Calendar
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Philips Android firmware uses the local SICP service, with one outstanding request at a time. */
class PhilipsLauncher(private val context: Context) : LauncherInterface {
    private enum class Reply { ACK, NACK, NAV, NONE }

    @Volatile private var serialNumber = ""
    @Volatile private var modelNumber = ""
    @Volatile private var firmware = ""
    @Volatile private var displayModel = ""
    @Volatile private var sicpVersion = 0
    private val sicp = Executors.newSingleThreadExecutor()
    private val answers = LinkedBlockingQueue<ByteArray>()
    private val unavailable = mutableSetOf<String>()
    private val socket = SocketClient { packet ->
        if (packet.size < 4 || packet.last() != SICPDef.getDataCheckSum(packet)) {
            Log.w(TAG, "SICP answer with wrong checksum")
        } else {
            answers.offer(packet)
        }
    }

    override fun getLauncherName() = "philips"

    override fun fetchDeviceInformation() {
        await {
            serialNumber = text(get(SICPCommand.SICP_COMMAND_GET_SERIAL_CODE)) ?: return@await
            text(get(SICPCommand.SICP_COMMAND_GET_MODEL_NUMBER))?.let {
                displayModel = it.trim()
                modelNumber = displayModel.substringBefore('/')
            }
            text(get(SICPCommand.SICP_COMMAND_GET_FIRMWARE_BUILD))?.let { firmware = it.trim() }
            if (sicpVersion == 0) {
                sicpVersion = version(text(get(SICPDef.command(0xA2.toByte(), 0))))
                Log.i(TAG, "SICP version $sicpVersion")
            }
        }
    }

    override fun getContentUrlFromLauncher() = "https://indexes.smil-control.com"
    override fun getPlayerNameFromLauncher() = ""

    override fun getUUIDFromLauncher(): String {
        val serial = serialNumber.trim()
        return if (modelNumber.isEmpty() || serial.isEmpty()) "" else "$modelNumber-$serial"
    }

    override fun getLauncherVersion() = firmware
    override fun getDisplayHardware() = arrayOf(displayModel, "", serialNumber.trim(), "Philips")
    override fun getDeviceModel() = arrayOf(displayModel, firmware)

    override fun fetchOperatingHours(): Int? {
        var hours: Int? = null
        await {
            val report = get(SICPDef.command(0x0F, 0x02)) ?: return@await
            if (report.size >= 7 && report[3].toInt() == 0x0F) {
                hours = ((report[4].toInt() and 255) shl 8) or (report[5].toInt() and 255)
            }
        }
        return hours
    }

    override fun fetchTemperatureCpuFallback(): Int? {
        var temperature: Int? = null
        await {
            val report = get(SICPDef.command(0x2F)) ?: return@await
            if (report.size >= 6 && report[3].toInt() == 0x2F) temperature = report[4].toInt() and 255
        }
        return temperature
    }

    override fun fetchThrottlingFallback(): Boolean? = null
    override fun fetchThermal() = Unit
    override fun getTemperatureCpu(): Int? = null
    override fun getThrottling(): Boolean? = null
    override fun setScreenOff() = sicp.execute {
        set(SICPDef.getSICPCommand(SICPCommand.SICP_COMMAND_SET_BACKLIGHT_DISABLE))
    }
    override fun setScreenOn() = sicp.execute {
        set(SICPDef.getSICPCommand(SICPCommand.SICP_COMMAND_SET_BACKLIGHT_ENABLE))
    }
    override fun setPlayerName(name: String) = Unit
    override fun setContentUrl(url: String) = Unit

    override fun setBrightness(percent: Int) {
        val level: Byte = when {
            percent < 33 -> 3
            percent < 66 -> 2
            else -> 0
        }
        sicp.execute {
            if (set(SICPDef.command(0xDD.toByte(), level)) == Reply.ACK) {
                Log.i(TAG, "brightness $percent %: Smart Power $level")
            }
        }
    }

    override fun activateDeepStandBy(seconds_to_wakeup: String) {
        val seconds = seconds_to_wakeup.trim().toLongOrNull()
        if (seconds == null || seconds > Int.MAX_VALUE) {
            Log.w(TAG, "deep standby without a wake time, the screen goes off instead")
            setScreenOff()
            return
        }
        val wake = Calendar.getInstance().apply {
            add(Calendar.SECOND, maxOf(seconds, MIN_SLEEP_S).toInt())
            if (get(Calendar.SECOND) > 0 || get(Calendar.MILLISECOND) > 0) add(Calendar.MINUTE, 1)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val page = SICPDef.command(
            0x5A, ((SCHEDULE_PAGE.toInt() shl 4) or 1).toByte(),
            wake.get(Calendar.HOUR_OF_DAY).toByte(), wake.get(Calendar.MINUTE).toByte(),
            NULL_HOUR, NULL_MINUTE, SOURCE_CUSTOM, weekdays(wake),
        )
        sicp.execute {
            if (set(page) != Reply.ACK || !scheduled(page)) {
                Log.e(TAG, "deep standby: page $SCHEDULE_PAGE was not verified, switching off backlight only")
                set(SICPDef.getSICPCommand(SICPCommand.SICP_COMMAND_SET_BACKLIGHT_DISABLE))
                return@execute
            }
            Log.i(TAG, "deep standby until %tF %<tR".format(wake))
            set(SICPDef.command(0x18, 1))
        }
    }

    override fun deepStandbyEnded() {
        setScreenOn()
        takeOverSchedule()
    }

    override fun takeOverSchedule() {
        sicp.execute {
            if (sicpVersion >= 209 && set(SICPDef.command(0x60, 0)) == Reply.ACK && allDisabled()) {
                Log.i(TAG, "standby_mode deep: scheduling pages reset (0x60)")
                return@execute
            }
            for (page in 1..7) {
                val command = SICPDef.command(
                    0x5A, (page shl 4).toByte(), NULL_HOUR, NULL_MINUTE, NULL_HOUR, NULL_MINUTE, 0, 0,
                )
                if (set(command) != Reply.ACK) Log.w(TAG, "page $page not acknowledged")
            }
        }
    }

    private fun allDisabled(): Boolean = (1..7).all { page ->
        val report = get(SICPDef.command(0x5B, page.toByte()))
        report != null && report.size >= 6 && report[3].toInt() == 0x5B && report[4].toInt() == 0
    }

    private fun scheduled(page: ByteArray): Boolean {
        val report = get(SICPDef.command(0x5B, SCHEDULE_PAGE)) ?: return false
        return report.size >= 12 && report[3].toInt() == 0x5B && report[4].toInt() == 1 &&
            report.copyOfRange(5, 11).contentEquals(page.copyOfRange(5, 11))
    }

    private fun set(command: ByteArray): Reply {
        if (key(command, false) in unavailable) return Reply.NAV
        val answer = exchange(command, 0)
        return when (answer?.takeIf { it.size >= 6 }?.get(4)?.toInt()) {
            0x06 -> Reply.ACK
            0x15 -> Reply.NACK.also { Log.e(TAG, "SICP NACK: ${hex(command)}") }
            0x18 -> Reply.NAV.also { remember(command, false) }
            else -> Reply.NONE.also { Log.w(TAG, "SICP no answer: ${hex(command)}") }
        }
    }

    private fun get(command: SICPCommand) = get(SICPDef.getSICPCommand(command))

    private fun get(command: ByteArray): ByteArray? {
        if (key(command, true) in unavailable) return null
        val answer = exchange(command, command[3]) ?: return null
        if (answer.size == 6 && answer[4].toInt() == 0x18 &&
            (answer[3].toInt() == 0 || answer[3] == 0xA1.toByte())) {
            remember(command, true)
            return null
        }
        if (answer[3].toInt() == 0) {
            Log.w(TAG, "SICP NACK: ${hex(command)}")
            return null
        }
        return answer
    }

    private fun remember(command: ByteArray, get: Boolean) {
        if (unavailable.add(key(command, get))) Log.w(TAG, "SICP NAV: ${hex(command)}")
    }

    private fun exchange(command: ByteArray, code: Byte): ByteArray? {
        answers.clear()
        socket.sendSICPCommand(command)
        val deadline = SystemClock.uptimeMillis() + ANSWER_MS
        try {
            while (true) {
                val left = deadline - SystemClock.uptimeMillis()
                if (left <= 0) return null
                val answer = answers.poll(left, TimeUnit.MILLISECONDS) ?: return null
                if (answer.size <= 4) continue
                val control = answer[3].toInt() == 0
                // A late ACK for a set command cannot answer a get command.
                if (control && code.toInt() != 0 && answer[4].toInt() == 0x06) continue
                if (answer[3] == code || control) return answer
            }
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            return null
        }
    }

    private fun await(work: Runnable) {
        try {
            sicp.submit(work).get()
        } catch (error: Exception) {
            if (error is InterruptedException) Thread.currentThread().interrupt()
            Log.w(TAG, "SICP", error)
        }
    }

    override fun rebootOS(task_id: String) {
        context.sendBroadcast(Intent("php.intent.action.REBOOT").addFlags(FLAG_RECEIVER_INCLUDE_BACKGROUND))
    }

    override fun installSoftware(apk_path: String) {
        context.sendBroadcast(Intent("php.intent.action.UPDATE_APK").apply {
            putExtra("filePath", apk_path)
            putExtra("keep", false)
            putExtra("packageName", context.packageName)
            putExtra("activityName", GarlicActivity::class.java.name)
            putExtra("isAllowDowngrade", true)
            addFlags(FLAG_RECEIVER_INCLUDE_BACKGROUND)
        })
    }

    override fun closedCorrectly() = Unit

    companion object {
        const val PACKAGE_NAME = "com.tpv.app.tpvlauncher"
        private const val TAG = "PhilipsLauncher"
        private const val FLAG_RECEIVER_INCLUDE_BACKGROUND = 0x1000000
        private const val SCHEDULE_PAGE: Byte = 7
        private const val SOURCE_CUSTOM: Byte = 0x18
        private const val MIN_SLEEP_S = 120L
        private const val NULL_HOUR: Byte = 24
        private const val NULL_MINUTE: Byte = 60
        private const val ANSWER_MS = 1000L

        @JvmStatic fun version(text: String?): Int {
            val match = Regex("""(\d+)\.(\d+)""").find(text.orEmpty()) ?: return 0
            val major = match.groupValues[1].toIntOrNull() ?: return 0
            val minor = match.groupValues[2].toIntOrNull() ?: return 0
            return major * 100 + minor
        }

        @JvmStatic fun weekdays(day: Calendar): Byte {
            val weekday = day.get(Calendar.DAY_OF_WEEK)
            val bit = if (weekday == Calendar.SUNDAY) 7 else weekday - 1
            return (1 or (1 shl bit)).toByte()
        }

        private fun text(report: ByteArray?): String? {
            if (report == null || (report.size == 6 && report[3] == 0xA1.toByte() && report[4].toInt() == 0x18)) return null
            return SICPDef.convertBytesToString(report)
        }

        private fun hex(bytes: ByteArray) = bytes.joinToString(" ", transform = SICPDef::convertByteToHexString)
        private fun key(command: ByteArray, get: Boolean) =
            hex(command.copyOfRange(3, if (get && command.size >= 6) 5 else 4))
    }
}
