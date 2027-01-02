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
import android.os.Environment
import com.sagiadinos.garlic.launcher.services.TransferJobService
import android.util.Log
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.helper.DeviceOwner
import com.sagiadinos.garlic.launcher.helper.Installer
import com.sagiadinos.garlic.launcher.helper.copyTransferTo
import com.sagiadinos.garlic.launcher.helper.ShellExecute
import com.sagiadinos.garlic.launcher.helper.SignatureVerifier
import com.sagiadinos.garlic.launcher.helper.TaskExecutionReport
import java.io.File
import java.io.IOException

class InstallAppReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != "com.sagiadinos.garlic.launcher.receiver.InstallAppReceiver" ||
            context.packageName != DeviceOwner.LAUNCHER_PACKAGE_NAME) return
        val path = intent.getStringExtra("apk_path")
        val task = intent.getStringExtra("task_id").orEmpty()
        if (path == null) {
            TaskExecutionReport.append(task, "aborted")
            return
        }
        TransferJobService.enqueue(context, TransferJobService.APK, path, task)
    }

    fun install(context: Context, path: String, task: String) {
        val config = MainConfiguration(SharedPreferencesModel(context))
        val installer = Installer(context)
        val source = File(path)
        val copy = File(context.cacheDir, "install/install.apk")
        try {
            copyApk(source, copy, config)
            val verifier = SignatureVerifier(context.packageManager, context.packageName)
            if (!verifier.isSignedLikeReference(copy.absolutePath)) {
                Log.w(TAG, "Rejected APK with an untrusted signature")
                TaskExecutionReport.append(task, "aborted")
                return
            }
            if (Thread.currentThread().isInterrupted) throw IOException("Installation cancelled")
            if (config.isDeviceRooted()) {
                val ok = installer.installViaRootedShell(ShellExecute(Runtime.getRuntime()), copy.absolutePath)
                TaskExecutionReport.append(task, if (ok) "completed" else "aborted")
            } else installer.installPackage(task, copy.absolutePath)
        } catch (error: IOException) {
            Log.w(TAG, "Package update failed: ${error.message}")
            TaskExecutionReport.append(task, "aborted")
        } finally {
            copy.delete()
            if (inside(File(Environment.getExternalStorageDirectory(), "garlic-player/cache"), source) ||
                inside(context.externalCacheDir, source)) source.delete()
        }
    }

    private fun copyApk(source: File, target: File, config: MainConfiguration) {
        val dir = target.parentFile ?: throw IOException("Missing destination directory")
        if (!dir.isDirectory && !dir.mkdirs()) throw IOException("Cannot create private install folder")
        try {
            source.inputStream().use { input -> target.outputStream().use { input.copyTransferTo(it) } }
        } catch (error: IOException) {
            if (Thread.currentThread().isInterrupted || !config.isDeviceRooted() || !copyFromPlayer(source, target)) throw error
        }
    }

    private fun copyFromPlayer(source: File, target: File): Boolean {
        val folder = File(Environment.getExternalStorageDirectory(), "Android/data/${DeviceOwner.PLAYER_PACKAGE_NAME}")
        val path = source.canonicalPath
        if (!inside(folder, source) || !path.matches(Regex("[A-Za-z0-9._/-]+"))) return false
        target.outputStream().close()
        return ShellExecute(Runtime.getRuntime()).executeAsRoot(
            "[ -f '$path' ] && cat '$path' > '${target.absolutePath}'")
    }

    private fun inside(folder: File?, file: File) = try {
        folder != null && file.canonicalPath.startsWith(folder.canonicalPath + File.separator)
    } catch (_: IOException) { false }

    private companion object { const val TAG = "InstallAppReceiver" }
}
