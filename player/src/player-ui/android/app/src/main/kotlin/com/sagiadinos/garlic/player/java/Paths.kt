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

import android.content.Context
import android.util.Log
import java.io.File
import java.io.IOException

/** Keep the Qt-era ini, cache and logs across package updates. */
class Paths(context: Context) {
    private val files = context.filesDir
    private val root = context.getExternalFilesDir(null)?.resolve("garlic-player") ?: files
    val ini = files.resolve(".config/SmilControl/garlic-player.ini").apply { parentFile?.mkdirs() }.absolutePath
    val cache = root.resolve("cache").absolutePath
    val logs = root.resolve("logs").absolutePath

    companion object {
        /** libcurl needs a single PEM file. Prefer the updatable Android CA store. */
        fun caBundle(context: Context): String {
            val bundle = context.filesDir.resolve("ca-bundle.pem")
            for (folder in listOf("/apex/com.android.conscrypt/cacerts", "/system/etc/security/cacerts")) {
                val certificates = File(folder).listFiles()
                if (certificates.isNullOrEmpty()) continue
                try {
                    bundle.outputStream().buffered().use { output ->
                        for (file in certificates.sorted()) {
                            file.inputStream().use { it.copyTo(output, 16384) }
                            output.write('\n'.code)
                        }
                    }
                    return bundle.absolutePath
                } catch (error: IOException) {
                    Log.w("garlic-player", "cannot write the CA bundle", error)
                }
            }
            return ""
        }
    }
}
