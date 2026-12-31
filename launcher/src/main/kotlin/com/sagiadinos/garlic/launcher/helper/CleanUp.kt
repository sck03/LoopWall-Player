package com.sagiadinos.garlic.launcher.helper

import java.io.File

class CleanUp(externalDirectory: String, private val disk: DiscSpace) {
    private val cache = File(externalDirectory, "garlic-player/cache")

    fun removeAll() {
        removePlayerApks()
        removeXMLFiles()
        removeCache()
    }

    fun removePlayerApks() = removeFiles("garlic-player.apk")
    fun removeXMLFiles() = removeFiles(".xml")

    fun removeCache() {
        if (disk.getFreePercent() < 15) cache.deleteRecursively()
    }

    private fun removeFiles(pattern: String) {
        cache.listFiles()?.filter { !it.isDirectory && it.name.contains(pattern) }?.forEach { it.delete() }
    }
}
