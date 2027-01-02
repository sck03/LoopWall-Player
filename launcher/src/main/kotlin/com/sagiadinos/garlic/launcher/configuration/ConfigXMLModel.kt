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

import android.util.Log
import java.io.File
import java.io.IOException
import java.io.StringReader
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserException
import org.xmlpull.v1.XmlPullParserFactory

class ConfigXMLModel(private val network: NetworkData, private val config: MainConfiguration) {
    var volume = 100
        private set
    var brightness = 100
        private set
    var standbyMode = ""
        private set
    var rebootDays: Set<String>? = null
        private set
    var rebootTime = ""
        private set
    private var volumeProvided = false
    private var brightnessProvided = false
    fun hasVolume() = volumeProvided
    fun hasBrightness() = brightnessProvided

    @Throws(IOException::class)
    fun readConfigXml(file: File): String {
        if (file.length() > MAX_XML) throw IOException("Configuration exceeds 2 MiB")
        return file.readText()
    }

    fun parseConfigXml(xml: String): Boolean {
        if (xml.isBlank() || xml.length > MAX_XML || xml.contains("<!DOCTYPE", ignoreCase = true)) return false
        var root = false
        var playerName: String? = null
        var contentUrl: String? = null
        try {
            val parser = XmlPullParserFactory.newInstance().apply { isNamespaceAware = true }.newPullParser()
            parser.setInput(StringReader(xml))
            while (parser.eventType != XmlPullParser.END_DOCUMENT) {
                if (parser.eventType == XmlPullParser.START_TAG) {
                    if (parser.depth == 1) {
                        if (root || parser.name != "configuration") return false
                        root = true
                    } else if (parser.name == "prop") {
                        val value = parser.getAttributeValue(null, "value")
                        when (parser.getAttributeValue(null, "name")) {
                            "content.serverUrl" -> if (value != null) contentUrl = value
                            "info.playerName" -> if (value != null) playerName = value
                            else -> parseProp(parser)
                        }
                    }
                }
                parser.next()
            }
        } catch (error: XmlPullParserException) {
            Log.e(TAG, "Invalid configuration XML")
            return false
        } catch (error: IOException) {
            Log.e(TAG, "Cannot read configuration XML")
            return false
        }
        if (!root) return false
        contentUrl?.let(config::storeSmilIndex)
        playerName?.let(config::storePlayerName)
        return true
    }

    private fun parseProp(parser: XmlPullParser) {
        val name = parser.getAttributeValue(null, "name") ?: return
        val value = parser.getAttributeValue(null, "value")
        if (name == "net.ethernet.dhcp.enabled") {
            network.isEthernetDHCP = value.toBoolean()
            return
        }
        if (value == null) return
        when (name) {
            "net.wifi.ssid" -> network.wifiSSID = value
            "net.wifi.authentication" -> network.wifiAuthentication = value
            "net.wifi.encryption" -> network.wifiEncryption = value
            "net.wifi.password" -> network.wifiPassword = value
            "net.ethernet.ip" -> network.ethernetIP = value
            "net.ethernet.netmask" -> network.ethernetNetmask = value
            "net.ethernet.gateway" -> network.ethernetGateway = value
            "net.ethernet.domain" -> network.ethernetDomain = value
            "net.ethernet.dnsServers" -> network.ethernetDNS = value
            "audio.soundLevel", "volume", "hardware.audioOut.0.masterSoundLevel" -> {
                volume = value.replace("%", "").toIntOrNull() ?: return
                volumeProvided = true
            }
            "display.brightness", "brightness" -> {
                brightness = value.replace("%", "").toIntOrNull() ?: return
                brightnessProvided = true
            }
            "standby_mode" -> standbyMode = value
            "schedule.reboot.time" -> rebootTime = value
            "schedule.reboot.days" -> rebootDays = value.lowercase().trim().split(' ').toSet()
        }
    }

    private companion object {
        const val TAG = "config_xml"
        const val MAX_XML = 2 * 1024 * 1024
    }
}
