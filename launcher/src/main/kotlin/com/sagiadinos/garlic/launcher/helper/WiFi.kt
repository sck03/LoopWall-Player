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

package com.sagiadinos.garlic.launcher.helper

import android.annotation.SuppressLint
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import com.sagiadinos.garlic.launcher.configuration.NetworkData

@Suppress("DEPRECATION")
class WiFi(private val manager: WifiManager, private val config: WifiConfiguration) {
    fun prepareConnection(data: NetworkData) {
        config.SSID = "\"${data.wifiSSID}\""
        when (data.wifiAuthentication) {
            "WPA2PSK" -> prepareWpa(data.wifiPassword)
            "WEPAUTO", "WEP" -> prepareWep(data.wifiPassword)
        }
    }

    @SuppressLint("MissingPermission")
    fun connectToNetwork() {
        try {
            if (!manager.isWifiEnabled) manager.isWifiEnabled = true
            val existing = manager.configuredNetworks?.firstOrNull { it.SSID != null && it.SSID == config.SSID } ?: return
            manager.disconnect()
            manager.enableNetwork(existing.networkId, true)
            manager.reconnect()
        } catch (_: SecurityException) {
            // Managed Wi-Fi changes can be disabled on newer devices.
        }
    }

    private fun prepareWpa(password: String) {
        config.preSharedKey = "\"$password\""
        config.status = WifiConfiguration.Status.ENABLED
        config.priority = 40
        config.allowedGroupCiphers.set(WifiConfiguration.GroupCipher.TKIP)
        config.allowedPairwiseCiphers.set(WifiConfiguration.PairwiseCipher.TKIP)
        config.allowedGroupCiphers.set(WifiConfiguration.GroupCipher.CCMP)
        config.allowedPairwiseCiphers.set(WifiConfiguration.PairwiseCipher.CCMP)
        config.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.WPA_PSK)
        manager.addNetwork(config)
    }

    private fun prepareWep(password: String) {
        config.wepKeys[0] = "\"$password\""
        config.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE)
        config.allowedAuthAlgorithms.set(WifiConfiguration.AuthAlgorithm.OPEN)
        config.allowedAuthAlgorithms.set(WifiConfiguration.AuthAlgorithm.SHARED)
        if (manager.addNetwork(config) == -1) {
            config.wepKeys[0] = password
            manager.addNetwork(config)
        }
    }
}
