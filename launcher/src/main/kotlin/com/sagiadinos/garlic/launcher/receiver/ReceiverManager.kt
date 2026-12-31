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

package com.sagiadinos.garlic.launcher.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.os.Build
import com.sagiadinos.garlic.launcher.MainActivity

class ReceiverManager(private val activity: MainActivity) {
    private val receivers = mutableListOf<BroadcastReceiver>()

    fun registerAllReceiver() {
        if (receivers.isNotEmpty()) return
        register(InForegroundReceiver().apply { setMyActivity(activity) }, "InForegroundReceiver")
        register(PlayerClosedReceiver().apply { setMyActivity(activity) }, "PlayerClosedReceiver")
    }

    private fun register(receiver: BroadcastReceiver, action: String) {
        val filter = IntentFilter("com.sagiadinos.garlic.launcher.receiver.$action")
        val permission = "com.sagiadinos.garlic.launcher.permission.CONTROL"
        if (Build.VERSION.SDK_INT >= 33) {
            activity.registerReceiver(receiver, filter, permission, null, Context.RECEIVER_NOT_EXPORTED)
        } else activity.registerReceiver(receiver, filter, permission, null)
        receivers += receiver
    }

    fun unregisterAllReceiver() {
        receivers.forEach(activity::unregisterReceiver)
        receivers.clear()
    }
}
