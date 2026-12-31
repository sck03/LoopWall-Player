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

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.UserManager
import android.provider.Settings
import android.util.Log

class DeviceOwner(
    private val manager: DevicePolicyManager?, private val admin: ComponentName, private val activity: ComponentName,
    private val filter: IntentFilter,
) {
    fun makeDeviceOwner(shell: ShellExecute): Boolean {
        val success = shell.executeAsRoot("dpm set-device-owner $LAUNCHER_PACKAGE_NAME/.receiver.AdminReceiver")
        if (!success) Log.e(TAG, shell.getErrorText())
        return success
    }

    fun activateRestrictions() { for (key in restrictions) manager?.addUserRestriction(admin, key) }
    fun deactivateRestrictions() { for (key in restrictions) manager?.clearUserRestriction(admin, key) }

    fun grandPermissions(permission: String) = manager?.setPermissionGrantState(
        admin, LAUNCHER_PACKAGE_NAME, permission, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED,
    ) == true

    fun isLockTaskPermitted() = manager?.isLockTaskPermitted(LAUNCHER_PACKAGE_NAME) == true
    fun isAdminActive() = manager?.isAdminActive(admin) == true
    fun isDeviceOwner() = try {
        manager?.isDeviceOwnerApp(LAUNCHER_PACKAGE_NAME) == true
    } catch (error: RuntimeException) {
        Log.w(TAG, "Device policy unavailable", error)
        false
    }

    fun addPersistentPreferredActivity() {
        filter.addCategory(Intent.CATEGORY_DEFAULT)
        filter.addCategory(Intent.CATEGORY_HOME)
        manager?.addPersistentPreferredActivity(admin, filter, activity)
    }

    fun clearMainPackageFromPersistent() {
        if (isDeviceOwner()) manager?.clearPackagePersistentPreferredActivities(admin, LAUNCHER_PACKAGE_NAME)
    }

    @Suppress("DEPRECATION")
    fun determinePermittedLockTaskPackages(ctx: Context) {
        val packages = linkedSetOf(LAUNCHER_PACKAGE_NAME, PLAYER_PACKAGE_NAME)
        for (pkg in ctx.packageManager.getInstalledPackages(0)) {
            if (pkg.packageName.startsWith("com.anydesk")) packages.add(pkg.packageName)
        }
        manager?.setLockTaskPackages(admin, packages.toTypedArray())
    }

    companion object {
        private const val TAG = "DeviceAdmin"
        const val LAUNCHER_PACKAGE_NAME = "com.sagiadinos.garlic.launcher"
        const val PLAYER_PACKAGE_NAME = "com.sagiadinos.garlic.player"
        private val restrictions = listOf(
            UserManager.DISALLOW_CONFIG_CREDENTIALS, UserManager.DISALLOW_REMOVE_USER,
            UserManager.DISALLOW_ADD_USER, UserManager.DISALLOW_MODIFY_ACCOUNTS, UserManager.DISALLOW_FUN,
        )

        @JvmStatic fun lockNow(dpm: DevicePolicyManager) = dpm.lockNow()

        @JvmStatic fun disableKeyguard(dpm: DevicePolicyManager, admin: ComponentName) = try {
            dpm.setKeyguardDisabled(admin, true).also { disabled ->
                if (!disabled) Log.w(TAG, "keyguard not disabled: a secure lock is set")
            }
        } catch (_: SecurityException) {
            Log.w(TAG, "keyguard not disabled: not device owner")
            false
        }

        @JvmStatic @JvmOverloads fun setScreenBrightness(
            dpm: DevicePolicyManager, admin: ComponentName, value: Int, sdk: Int = Build.VERSION.SDK_INT,
        ) {
            if (sdk >= Build.VERSION_CODES.P) {
                dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL.toString())
                dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS, value.toString())
            }
        }

        @JvmStatic fun reboot(dpm: DevicePolicyManager?, admin: ComponentName) {
            if (dpm?.isDeviceOwnerApp(LAUNCHER_PACKAGE_NAME) == true) dpm.reboot(admin)
        }
    }
}
