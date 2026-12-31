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

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.os.Build
import java.io.File
import java.io.IOException

@Suppress("DEPRECATION")
class Installer(private val context: Context) {
    private val installer = context.packageManager.packageInstaller

    fun installViaRootedShell(shell: ShellExecute, path: String): Boolean {
        if (!path.matches(Regex("[A-Za-z0-9._/-]+"))) return false
        return shell.executeAsRoot("pm install -r $path\n")
    }

    @Throws(IOException::class)
    fun installPackage(taskId: String?, path: String) {
        val name = getAppNameFromPkgName(context, path)
        if (name.isEmpty()) return
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(name)
        val id = installer.createSession(params)
        val callback = object : PackageInstaller.SessionCallback() {
            override fun onCreated(sessionId: Int) = Unit
            override fun onBadgingChanged(sessionId: Int) = Unit
            override fun onActiveChanged(sessionId: Int, active: Boolean) = Unit
            override fun onProgressChanged(sessionId: Int, progress: Float) = Unit
            override fun onFinished(sessionId: Int, success: Boolean) {
                if (sessionId != id) return
                installer.unregisterSessionCallback(this)
                TaskExecutionReport.append(taskId, if (success) "completed" else "aborted")
            }
        }
        installer.registerSessionCallback(callback)
        try {
            installer.openSession(id).use { session ->
                File(path).inputStream().use { input ->
                    session.openWrite(name, 0, -1).use { output ->
                        input.copyTo(output, 16384)
                        session.fsync(output)
                    }
                }
                val result = Intent("com.sagiadinos.garlic.launcher.ACTION_UPDATE")
                result.setPackage(context.packageName)
                val pending = PendingIntent.getBroadcast(context, id, result, statusIntentFlags())
                session.commit(pending.intentSender)
            }
        } catch (error: Exception) {
            installer.unregisterSessionCallback(callback)
            runCatching { installer.abandonSession(id) }
            throw error
        }
    }

    fun uninstall(name: String) {
        if (!isPackageInstalled(context, name)) return
        val intent = Intent(context, context.javaClass)
        val sender = PendingIntent.getActivity(context, 0, intent, statusIntentFlags())
        installer.uninstall(name, sender.intentSender)
    }

    private fun statusIntentFlags() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0

    companion object {
        @JvmStatic fun isMediaPlayerInstalled(context: Context) = isPackageInstalled(context, DeviceOwner.PLAYER_PACKAGE_NAME)

        @JvmStatic fun hasPlayerPermissions(context: Context): Boolean {
            val info = try {
                context.packageManager.getPackageInfo(DeviceOwner.PLAYER_PACKAGE_NAME, PackageManager.GET_PERMISSIONS)
            } catch (_: PackageManager.NameNotFoundException) { return false }
            val requested = info.requestedPermissions ?: return false
            val flags = info.requestedPermissionsFlags ?: return false
            return listOf("READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE").all { permission ->
                val index = requested.indexOf("android.permission.$permission")
                index in flags.indices && flags[index] and PackageInfo.REQUESTED_PERMISSION_GRANTED != 0
            }
        }

        @JvmStatic fun systemHomes(pm: PackageManager): List<ResolveInfo> {
            val intent = Intent(Intent.ACTION_MAIN)
            intent.addCategory(Intent.CATEGORY_HOME)
            return pm.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).filter { candidate ->
                val activity = candidate?.activityInfo ?: return@filter false
                val app = activity.applicationInfo ?: return@filter false
                val name = activity.name ?: return@filter false
                val pkg = activity.packageName ?: return@filter false
                activity.exported && activity.enabled && app.enabled &&
                    pkg != DeviceOwner.LAUNCHER_PACKAGE_NAME && pkg != "android" && !name.endsWith(".FallbackHome") &&
                    app.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
            }
        }

        @JvmStatic fun isPackageInstalled(context: Context, name: String) = try {
            context.packageManager.getPackageInfo(name, PackageManager.GET_META_DATA)
            true
        } catch (_: PackageManager.NameNotFoundException) { false }

        @JvmStatic fun getAppNameFromPkgName(context: Context, path: String) =
            context.packageManager.getPackageArchiveInfo(path, 0)?.packageName.orEmpty()
    }
}
