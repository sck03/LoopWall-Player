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

import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.widget.ProgressBar
import android.widget.TextView
import com.sagiadinos.garlic.launcher.R
import java.io.File
import java.net.URL

/** A deployment may provide its own package URL. There is no built-in upstream APK channel. */
class PlayerDownloader @JvmOverloads constructor(
    private val activity: Activity, private val progress: ProgressBar, private val information: TextView,
    private val url: String? = null, private val waitMillis: Long = 0L,
) : ConnectivityManager.NetworkCallback() {
    val apkPath = "${activity.externalCacheDir}/garlic-player.apk"

    override fun onAvailable(network: Network) {
        val source = url?.takeIf { it.isNotBlank() } ?: return
        message(activity.getString(R.string.download_player_in_progress))
        try {
            val target = File(apkPath)
            if (target.exists() && !target.delete()) error("$apkPath could not be deleted")
            if (waitMillis > 0) Thread.sleep(waitMillis)
            val connection = URL(source).openConnection().apply {
                connectTimeout = 15_000
                readTimeout = 30_000
                connect()
            }
            val size = connection.contentLengthLong
            connection.getInputStream().use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(16384)
                    var downloaded = 0L
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        output.write(buffer, 0, n)
                        downloaded += n
                        if (size > 0) {
                            val percent = (downloaded * 100 / size).toInt()
                            activity.runOnUiThread { progress.setProgress(percent, true) }
                        }
                    }
                }
            }
            if (Installer.getAppNameFromPkgName(activity, apkPath) == DeviceOwner.PLAYER_PACKAGE_NAME) {
                message(activity.getString(R.string.install_player_in_progress))
                val install = Intent("com.sagiadinos.garlic.launcher.receiver.InstallAppReceiver")
                install.setPackage(activity.packageName)
                install.putExtra("apk_path", apkPath)
                activity.sendBroadcast(install)
            }
        } catch (error: Exception) {
            message(error.message.orEmpty())
        }
    }

    override fun onLost(network: Network) {
        if (!url.isNullOrBlank()) message(activity.getString(R.string.no_network))
    }

    private fun message(text: String) {
        activity.runOnUiThread { information.text = text }
    }
}
