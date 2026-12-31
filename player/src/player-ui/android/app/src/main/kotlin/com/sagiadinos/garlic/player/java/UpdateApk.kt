/*
 garlic-player: SMIL Player for Digital Signage
 Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 This file is part of the GarlicSignage source code

 This program is free software: you can redistribute it and/or modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/
package com.sagiadinos.garlic.player.java

import java.io.File
import java.io.IOException

class UpdateApk(private val folder: File) {
    @Throws(IOException::class)
    fun share(apk: File): File {
        cleanUp()
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("$folder could not be created")
        val copy = folder.resolve("$PREFIX${System.currentTimeMillis()}$SUFFIX")
        try {
            apk.inputStream().use { input -> copy.outputStream().use { input.copyTo(it, 65536) } }
        } catch (error: IOException) {
            copy.delete()
            throw error
        }
        apk.delete()
        return copy
    }

    fun cleanUp() {
        folder.listFiles { _, name -> name.startsWith(PREFIX) && name.endsWith(SUFFIX) }
            ?.forEach { it.delete() }
    }

    private companion object {
        const val PREFIX = "garlic-update-"
        const val SUFFIX = ".apk"
    }
}
