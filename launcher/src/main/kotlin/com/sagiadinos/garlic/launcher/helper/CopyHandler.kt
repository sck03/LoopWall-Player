/*
 garlic-launcher: Android Launcher for the Digital Signage Software garlic-player

 Copyright (C) 2021 Nikolaos Sagiadinos <ns@smil-control.com>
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

import android.os.StatFs
import java.io.File
import java.io.IOException

class CopyHandler {
    @Throws(IOException::class)
    fun copy(source: File, destination: File) {
        val parent = destination.absoluteFile.parentFile ?: throw IOException("Missing destination directory")
        val stat = StatFs(parent.absolutePath)
        val size = source.walkTopDown().filter { it.isFile }.sumOf { it.length() }
        if (size > stat.blockSizeLong * stat.availableBlocksLong) {
            throw IOException("${destination.absolutePath} has not enough space.")
        }
        copyEntry(source, destination)
    }

    private fun copyEntry(source: File, destination: File) {
        if (!source.isDirectory) {
            source.inputStream().use { input -> destination.outputStream().use { input.copyTo(it) } }
            return
        }
        if (!destination.exists() && !destination.mkdir()) {
            throw IOException("${destination.absolutePath} could not be created.")
        }
        val files = source.listFiles() ?: throw IOException("${source.absolutePath} could not be read.")
        for (file in files) copyEntry(file, destination.resolve(file.name))
    }

    @Throws(IOException::class)
    fun removeRecursively(file: File) {
        if (file.exists() && !file.deleteRecursively()) throw IOException("${file.absolutePath} could not be deleted.")
    }
}
