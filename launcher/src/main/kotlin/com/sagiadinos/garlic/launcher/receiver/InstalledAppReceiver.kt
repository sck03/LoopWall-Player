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
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.helper.DeviceOwner

class InstalledAppReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val uri = intent.data?.toString() ?: return
        val config = MainConfiguration(SharedPreferencesModel(context))
        val changed = action == Intent.ACTION_PACKAGE_ADDED || action == Intent.ACTION_PACKAGE_REMOVED
        if (changed && intent.extras?.containsKey(Intent.EXTRA_REPLACING) == true) return
        if (uri == "package:${DeviceOwner.PLAYER_PACKAGE_NAME}") {
            config.togglePlayerInstalled(action != Intent.ACTION_PACKAGE_REMOVED)
        }
        if (config.hasRebootAfterInstall() && (changed || action == Intent.ACTION_PACKAGE_REPLACED)) {
            val reboot = Intent("com.sagiadinos.garlic.launcher.receiver.CommandReceiver")
            reboot.putExtra("command", "reboot")
            reboot.putExtra("task_id", "app_installed")
            context.sendBroadcast(reboot)
        }
    }
}
