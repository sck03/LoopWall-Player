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
import android.util.Log
import android.widget.Toast
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.helper.CopyHandler
import com.sagiadinos.garlic.launcher.helper.DeviceOwner
import java.io.File
import java.io.IOException

class UsbConnectionReceiver : BroadcastReceiver() {
    private lateinit var ctx: Context

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_MEDIA_MOUNTED) return
        val path = intent.data?.path?.takeIf { it.isNotBlank() } ?: return
        ctx = context
        val smil = createFile("$path/SMIL")
        if (smil.accessible() && copyProgram(smil)) return
        val config = createFile("$path/config.xml")
        if (config.accessible()) {
            val update = createIntent("com.sagiadinos.garlic.launcher.receiver.ConfigXMLReceiver")
            update.setPackage(DeviceOwner.LAUNCHER_PACKAGE_NAME)
            update.putExtra("config_path", config.absolutePath)
            ctx.sendBroadcast(update)
            return
        }
        val apk = createFile("$path/garlic-player.apk")
        if (apk.accessible()) {
            val install = createIntent("com.sagiadinos.garlic.launcher.receiver.InstallAppReceiver")
            install.setPackage(DeviceOwner.LAUNCHER_PACKAGE_NAME)
            install.putExtra("apk_path", apk.absolutePath)
            install.putExtra("task_id", "via usb")
            ctx.sendBroadcast(install)
        }
    }

    private fun copyProgram(source: File): Boolean {
        val destination = ctx.getExternalFilesDir("/SMIL") ?: return false
        return try {
            val handler = createCopyHandler()
            handler.removeRecursively(destination)
            handler.copy(source, destination)
            val index = "${destination.absolutePath}/index.smil"
            createMainConfiguration().storeSmilIndex(index)
            val change = createIntent("com.sagiadinos.garlic.player.java.SmilIndexReceiver")
            change.setPackage(DeviceOwner.PLAYER_PACKAGE_NAME)
            change.putExtra("smil_index_path", index)
            ctx.sendBroadcast(change)
            true
        } catch (error: IOException) {
            Toast.makeText(ctx, "Error: ${error.message}", Toast.LENGTH_LONG).show()
            Log.e("UsbConnectionReceiver", error.message.orEmpty())
            false
        }
    }

    private fun File.accessible() = exists() && canRead()
    protected fun createIntent(action: String) = Intent(action)
    protected fun createFile(path: String) = File(path)
    protected fun createCopyHandler() = CopyHandler()
    protected fun createMainConfiguration() = MainConfiguration(createSharedPreferencesModel())
    protected fun createSharedPreferencesModel() = SharedPreferencesModel(ctx)
}
