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

import android.os.Environment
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
    fun readConfigXml(file: File) = file.readText()

    fun parseConfigXml(xml: String) {
        try {
            val parser = XmlPullParserFactory.newInstance().apply { isNamespaceAware = true }.newPullParser()
            parser.setInput(StringReader(xml))
            while (parser.eventType != XmlPullParser.END_DOCUMENT) {
                if (parser.eventType == XmlPullParser.START_TAG && parser.name == "prop") parseProp(parser)
                parser.next()
            }
        } catch (error: XmlPullParserException) {
            Log.e(TAG, error.message.orEmpty())
        } catch (error: IOException) {
            Log.e(TAG, error.message.orEmpty())
        }
    }

    @Throws(IOException::class)
    fun copy(src: File, dst: File) {
        src.inputStream().use { input -> dst.outputStream().use { input.copyTo(it) } }
    }

    @Suppress("DEPRECATION")
    fun storeConfigXmlForPlayer() {
        try {
            val file = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "config.xml")
            file.writeText(generateConfigXML())
        } catch (error: IOException) {
            Log.e(TAG, error.message.orEmpty())
        }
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
            "content.serverUrl" -> config.storeSmilIndex(value)
            "info.playerName" -> config.storePlayerName(value)
        }
    }

    private fun generateConfigXML(): String {
        val url = config.getSmilIndex().orEmpty().replace("&amp;", "&").replace("&", "&amp;")
            .replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;")
        return "<configuration>\n\t<userPref>\n" +
            "\t\t<prop name=\"content.bootFromServer\" value=\"true\"/>\n" +
            "\t\t<prop name=\"content.serverUrl\" value=\"$url\"/>\n" +
            "\t</userPref>\n</configuration>"
    }

    private companion object { const val TAG = "config_xml" }
}
