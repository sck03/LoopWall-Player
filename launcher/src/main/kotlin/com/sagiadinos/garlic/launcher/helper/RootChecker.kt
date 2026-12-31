package com.sagiadinos.garlic.launcher.helper

import java.io.File

class RootChecker @JvmOverloads constructor(private val paths: Array<String> = BINARY_PATHS) {
    private val rooted by lazy {
        listOf("su", "busybox").any { name -> paths.any { path -> File(path, name).exists() } }
    }

    fun isDeviceRooted() = rooted

    private companion object {
        val BINARY_PATHS = arrayOf(
            "/data/local/", "/data/local/bin/", "/data/local/xbin/", "/sbin/", "/su/bin/",
            "/system/bin/", "/system/bin/.ext/", "/system/bin/failsafe/", "/system/sd/xbin/",
            "/system/usr/we-need-root/", "/system/xbin/", "/system/app/Superuser.apk", "/cache", "/data", "/dev",
        )
    }
}
