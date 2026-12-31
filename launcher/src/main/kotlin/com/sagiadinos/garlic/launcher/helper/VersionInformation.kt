package com.sagiadinos.garlic.launcher.helper

import android.content.Context
import android.content.pm.PackageManager
import com.sagiadinos.garlic.launcher.BuildConfig
import com.sagiadinos.garlic.launcher.R

class VersionInformation(private val ctx: Context) {
    fun forLauncher() = determineVersion(DeviceOwner.LAUNCHER_PACKAGE_NAME) +
        if (BuildConfig.DEBUG) ctx.getString(R.string.version_debug_suffix) else ""

    fun forPlayer() = determineVersion(DeviceOwner.PLAYER_PACKAGE_NAME)

    @Suppress("DEPRECATION")
    private fun determineVersion(name: String) = try {
        ctx.packageManager.getPackageInfo(name, 0).versionName.orEmpty()
    } catch (_: PackageManager.NameNotFoundException) {
        ctx.getString(R.string.version_not_installed)
    }
}
