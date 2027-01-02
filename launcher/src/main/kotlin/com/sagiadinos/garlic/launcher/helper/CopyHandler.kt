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

internal fun java.io.InputStream.copyTransferTo(output: java.io.OutputStream, buffer: ByteArray = ByteArray(64 * 1024)): Long {
    var written = 0L
    while (true) {
        if (Thread.currentThread().isInterrupted) throw java.io.InterruptedIOException("Transfer cancelled")
        val count = read(buffer)
        if (count < 0) return written
        output.write(buffer, 0, count)
        written += count
    }
}

class CopyHandler {
    @Throws(IOException::class)
    fun copy(source: File, destination: File) {
        val parent = destination.absoluteFile.parentFile ?: throw IOException("Missing destination directory")
        val stat = StatFs(parent.absolutePath)
        // Android mounts may have a /sdcard alias. Resolve the parent once, reject links inside the source.
        val root = source.absoluteFile.parentFile?.canonicalFile?.resolve(source.name) ?: throw IOException("Invalid source")
        val size = root.walkTopDown().onEnter { dir ->
            if (Thread.currentThread().isInterrupted || dir.canonicalFile != dir.absoluteFile)
                throw IOException("Unreadable or interrupted copy")
            true
        }.onFail { _, failure -> throw failure }.filter { it.isFile }.sumOf { it.length() }
        if (size > stat.blockSizeLong * stat.availableBlocksLong) {
            throw IOException("${destination.absolutePath} has not enough space.")
        }
        copyEntry(root, destination, ByteArray(64 * 1024))
    }

    private fun copyEntry(source: File, destination: File, buffer: ByteArray) {
        if (Thread.currentThread().isInterrupted || source.canonicalFile != source.absoluteFile)
            throw IOException("Invalid or interrupted transfer")
        if (!source.isDirectory) {
            val expected = source.length()
            source.inputStream().use { input ->
                destination.outputStream().use { output ->
                    val written = input.copyTransferTo(output, buffer)
                    if (written != expected) throw IOException("File changed during copy")
                    output.fd.sync()
                }
            }
            return
        }
        if (!destination.exists() && !destination.mkdir()) {
            throw IOException("${destination.absolutePath} could not be created.")
        }
        val files = source.listFiles() ?: throw IOException("${source.absolutePath} could not be read.")
        for (file in files) copyEntry(file, destination.resolve(file.name), buffer)
    }

    @Throws(IOException::class)
    fun removeRecursively(file: File) {
        if (file.isDirectory && file.canonicalFile == file.absoluteFile) {
            val entries = file.listFiles() ?: throw IOException("Cannot read staging directory")
            entries.forEach(::removeRecursively)
        }
        if (!file.delete() && file.exists()) throw IOException("${file.absolutePath} could not be deleted.")
    }
}
