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
import android.content.Intent
import com.sagiadinos.garlic.launcher.MainActivity

class InForegroundReceiver : BroadcastReceiver() {
    @JvmField var MyActivity: MainActivity? = null
    fun setMyActivity(act: MainActivity?) { MyActivity = act }

    override fun onReceive(context: Context?, intent: Intent?) {
        if (intent?.action != "com.sagiadinos.garlic.launcher.receiver.InForegroundReceiver") return
        val host = MyActivity ?: return
        if (context?.packageName == host.packageName && host.isPlayerPlaying()) host.startGarlicPlayerInstantly(null)
    }
}
