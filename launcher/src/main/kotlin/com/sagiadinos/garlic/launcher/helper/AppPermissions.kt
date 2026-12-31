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

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.util.Log
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration

@Suppress("DEPRECATION")
class AppPermissions(
    private val activity: Activity, private val config: MainConfiguration, private val shell: ShellExecute,
) {
    var errorText = ""
        private set

    fun handleAllPermissions() {
        val missing = storage.filterNot { granted(activity, it) }
        if (missing.isNotEmpty()) {
            if (config.isDeviceRooted()) {
                missing.forEach { handleOnePermission(it.substringAfterLast('.')) }
            } else {
                activity.requestPermissions(storage.copyOf(), REQUEST_PERMISSIONS)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            handleOnePermission("REQUEST_INSTALL_PACKAGES")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
            handleOnePermission("MANAGE_EXTERNAL_STORAGE")
        }
    }

    fun grantPlayerPermissions(): Boolean {
        if (!config.isDeviceRooted()) return false
        errorText = ""
        return storage.all {
            val result = shell.executeAsRoot("pm grant ${DeviceOwner.PLAYER_PACKAGE_NAME} $it")
            if (!result) Log.w(TAG, "Could not grant $it to the player")
            result
        }
    }

    fun handleOnePermission(permission: String) {
        if (!config.isDeviceRooted()) {
            when (permission) {
                "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE" ->
                    activity.requestPermissions(storage.copyOf(), REQUEST_PERMISSIONS)
                "MANAGE_EXTERNAL_STORAGE" -> requestStorageAccess()
            }
            return
        }
        errorText = ""
        val success = when (permission) {
            "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "SYSTEM_ALERT_WINDOW" ->
                shell.executeAsRoot("pm grant ${DeviceOwner.LAUNCHER_PACKAGE_NAME} android.permission.$permission")
            "REQUEST_INSTALL_PACKAGES", "MANAGE_EXTERNAL_STORAGE" ->
                shell.executeAsRoot("appops set --uid ${DeviceOwner.LAUNCHER_PACKAGE_NAME} $permission allow")
            else -> false
        }
        if (!success) {
            errorText = "Add Permission: $permission via Shell failed: ${shell.getErrorText()}\n"
            Log.e(TAG, errorText)
        }
    }

    fun verifyOverlayPermissions(intent: Intent): Boolean {
        if (config.isDeviceRooted() && !Settings.canDrawOverlays(activity)) {
            try {
                activity.startActivityForResult(intent, 12)
            } catch (error: RuntimeException) {
                Log.w(TAG, "Overlay settings unavailable", error)
                return false
            }
        }
        return Settings.canDrawOverlays(activity)
    }

    private fun requestStorageAccess() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val uri = Uri.fromParts("package", activity.packageName, null)
        try {
            activity.startActivityForResult(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, uri), 100)
        } catch (_: RuntimeException) {
            try {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            } catch (error: RuntimeException) {
                Log.w(TAG, "Storage settings unavailable", error)
            }
        }
    }

    companion object {
        private const val TAG = "AppPermissions"
        private const val REQUEST_PERMISSIONS = 1
        private val storage = arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE)

        @JvmStatic fun onRequestPermissionsResult(
            activity: Activity, code: Int, permissions: Array<String>, results: IntArray,
        ) {
            if (code == REQUEST_PERMISSIONS && results.isNotEmpty() && hasAllPermissions(activity)) activity.recreate()
        }

        @JvmStatic fun hasAllPermissions(activity: Activity): Boolean {
            if (!granted(activity, Manifest.permission.WRITE_EXTERNAL_STORAGE) ||
                !granted(activity, Manifest.permission.READ_EXTERNAL_STORAGE)) return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) return false
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager()
        }

        private fun granted(activity: Activity, permission: String) =
            activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    }
}
