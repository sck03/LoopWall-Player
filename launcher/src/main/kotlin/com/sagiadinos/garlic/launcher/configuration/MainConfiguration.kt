/*
 garlic-launcher: Android Launcher for the Digital Signage Software garlic-player

 Copyright (C) 2020 Nikolaos Sagiadinos <ns@smil-control.com>
 This file is part of the garlic-launcher source code

 This program is free software: you can redistribute it and/or  modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

package com.sagiadinos.garlic.launcher.configuration

import com.sagiadinos.garlic.launcher.helper.RootChecker
import java.security.MessageDigest
import java.util.UUID

class MainConfiguration(private val model: SharedPreferencesModel) {
    enum class STANDBY_MODE { no_standby, partially, deep }

    fun firstStart(rootChecker: RootChecker) {
        model.storeString("uuid", UUID.randomUUID().toString())
        if (getSmilIndex() == null) storeSmilIndex("")
        model.storeBoolean("is_device_rooted", rootChecker.isDeviceRooted())
    }

    fun convertValues() = Unit
    fun isFirstStart() = getUUID() == null
    fun getUUID() = model.getString("uuid")
    fun storeSmilIndex(uri: String?) = model.storeString("smil_index_uri", uri)
    fun getSmilIndex() = model.getString("smil_index_uri")
    fun storePlayerName(name: String?) = model.storeString("player_name", name)
    fun getPlayerName() = model.getString("player_name")
    fun storePlayerStartDelay(seconds: Int) = model.storeInt("player_start_delay", seconds)
    fun getPlayerStartDelay() = if (model.hasParameter("player_start_delay")) model.getInt("player_start_delay") else 15
    fun toggleNoPlayerStartDelayAfterBoot(value: Boolean) = model.storeBoolean("no_player_start_delay_after_boot", value)
    fun hasNoPlayerStartDelayAfterBoot() = model.getBoolean("no_player_start_delay_after_boot")
    fun toogleRebootAfterInstall(value: Boolean) = model.storeBoolean("reboot_after_install", value)
    fun hasRebootAfterInstall() = model.getBoolean("reboot_after_install", false)
    fun storeVolume(value: Int) = model.storeInt("volume", value)
    fun getVolume() = model.getInt("volume", 100)
    fun storeBrightness(value: Int) = model.storeInt("brightness", value)
    fun getBrightness() = model.getInt("brightness", 100)
    fun toggleJustBooted(value: Boolean) = model.storeBoolean("just_booted", value)
    fun isJustBooted() = model.getBoolean("just_booted")
    fun toggleOwnBackButton(value: Boolean) = model.storeBoolean("own_back_button", value)
    fun hasOwnBackButton() = model.getBoolean("own_back_button")
    fun toggleActiveServicePassword(value: Boolean) = model.storeBoolean("active_service_password", value)
    fun hasActiveServicePassword() = model.getBoolean("active_service_password")
    fun isStrictKioskModeActive() = model.getBoolean("is_strict_kiosk_mode")
    fun setStrictKioskMode(value: Boolean) = model.storeBoolean("is_strict_kiosk_mode", value)
    fun isPlayerInstalled() = model.getBoolean("is_player_installed")
    fun togglePlayerInstalled(value: Boolean) = model.storeBoolean("is_player_installed", value)
    fun isDeviceRooted() = model.getBoolean("is_device_rooted")

    fun setServicePassword(password: String, hasher: PasswordHasher) {
        val salt = hasher.generateSalt()
        val digest = hasher.hashClearTextWithSalt(password, salt, PasswordHasher.ITERATIONS) ?: return
        model.storeString("service_password_salt", salt)
        model.storeString("service_password_hash", digest)
        model.storeInt("service_password_iterations", PasswordHasher.ITERATIONS)
    }

    fun compareServicePassword(password: String?, hasher: PasswordHasher): Boolean {
        val salt = model.getString("service_password_salt") ?: return false
        val stored = model.getString("service_password_hash") ?: return false
        if (password == null) return false
        val iterations = model.getInt("service_password_iterations", PasswordHasher.LEGACY_ITERATIONS)
        val digest = hasher.hashClearTextWithSalt(password, salt, iterations) ?: return false
        val valid = MessageDigest.isEqual(digest.toByteArray(), stored.toByteArray())
        if (valid && iterations < PasswordHasher.ITERATIONS) setServicePassword(password, hasher)
        return valid
    }
}
