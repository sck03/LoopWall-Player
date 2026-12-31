package com.sagiadinos.garlic.launcher.helper

import android.os.StatFs

class DiscSpace(private val stats: StatFs, private val path: String) {
    @JvmField var total = 0L
    @JvmField var free = 0L
    @JvmField var free_percent = 0

    init { determineFreeSpace() }
    fun getFreePercent() = free_percent

    fun refresh() {
        stats.restat(path)
        determineFreeSpace()
    }

    private fun determineFreeSpace() {
        total = stats.totalBytes
        free = stats.freeBytes
        free_percent = if (total > 0) (100.0 / total * free).toInt() else 0
    }
}
