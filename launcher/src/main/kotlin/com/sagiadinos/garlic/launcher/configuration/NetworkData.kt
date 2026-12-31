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

class NetworkData {
    var wifiSSID = ""
    var wifiAuthentication = "WPA2PSK"
    var wifiEncryption = "TKIP"
    var wifiPassword = ""
    var wifiIP = ""
    var wifiNetmask = "255.255.255.0"
    var wifiGateway = ""
    var wifiDomain = ""
    var wifiDNS = ""
    var isWifiDHCP = true
    var isEthernetDHCP = true
    var ethernetIP = ""
    var ethernetNetmask = "255.255.255.0"
    var ethernetGateway = ""
    var ethernetDomain = ""
    var ethernetDNS = ""
}
