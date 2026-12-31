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

/**
 * What stands over the player on Android: Garlic Launcher or the firmware of a Philips display.
 * GarlicActivity finds it and calls it; without one it does nothing.
 */
interface LauncherInterface {
    // "garlic" or "philips"
    fun getLauncherName(): String

    // Asks for uuid, content URL and version; the answers may come later (Philips: over the SICP socket).
    fun fetchDeviceInformation()

    // The player keeps its own settings: content URL and name of the launcher only for a new player, see
    // GarlicActivity.takeLauncherDefaults(); "" if the launcher has none
    fun getContentUrlFromLauncher(): String

    fun getPlayerNameFromLauncher(): String

    fun getUUIDFromLauncher(): String

    fun getLauncherVersion(): String

    // The screen for hardwareInfo of the system report: model, product id, serial, vendor; null if the launcher does
    // not know it (garlic-launcher)
    fun getDisplayHardware(): Array<String>?

    // The device for modelInfo of the system report: model and firmware; null if the launcher does not know it
    // (garlic-launcher: the core takes what Android tells)
    fun getDeviceModel(): Array<String>?

    // Hours the screen has run, null if the launcher does not know them; waits for the answer: not in the UI thread
    fun fetchOperatingHours(): Int?

    // A CPU temperature of the screen in °C, only a fallback where the core reads none; null if the launcher does
    // not know it; waits for the answer: not in the UI thread
    fun fetchTemperatureCpuFallback(): Int?

    // Throttling, the same: only a fallback where the core cannot tell it; null unknown; waits, not in the UI thread
    fun fetchThrottlingFallback(): Boolean?

    // Asks for CPU temperature and throttling; the answers may come later (Philips: over the SICP socket).
    fun fetchThermal()

    // °C; null: the launcher does not tell it, the player shows what the core reads itself
    fun getTemperatureCpu(): Int?

    // null: the launcher does not tell it, the player shows what the core reads itself
    fun getThrottling(): Boolean?

    fun setScreenOff()

    fun setScreenOn()

    fun activateDeepStandBy(seconds_to_wakeup: String)

    // The element that started the deep standby ended: the device is awake again
    fun deepStandbyEnded()

    // standby_mode deep at the start: the CMS alone switches the device, schedules of the device are cleared
    fun takeOverSchedule()

    fun rebootOS(task_id: String)

    fun installSoftware(apk_path: String)

    // The player ends on purpose: the launcher shall not start it again.
    fun closedCorrectly()

    // Brightness of the configuration, 0…100 (the master volume the player sets itself)
    fun setBrightness(percent: Int)

    // Player name of the player, "" if not set; at the start and whenever it changes (configuration, settings, REST)
    fun setPlayerName(name: String)

    // Content URL of the player, "" if not set; the same. The garlic-launcher keeps both for a new player.
    fun setContentUrl(url: String)
}
