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
package com.sagiadinos.garlic.launcher

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.UriMatcher
import android.content.pm.PackageManager
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process
import com.sagiadinos.garlic.launcher.configuration.ConfigApplier
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.PasswordHasher
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.helper.CommandExecutor
import com.sagiadinos.garlic.launcher.helper.VersionInformation

class SettingsProvider : ContentProvider() {
    private lateinit var config: MainConfiguration
    private lateinit var versions: VersionInformation

    override fun onCreate(): Boolean {
        val app = checkNotNull(context)
        config = MainConfiguration(SharedPreferencesModel(app))
        versions = VersionInformation(app)
        return true
    }

    override fun getType(uri: Uri) = "vnd.android.cursor.item/vnd.$PROVIDER_NAME.provider.string"

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("Not supported!")

    override fun insert(uri: Uri, values: ContentValues?): Uri =
        throw UnsupportedOperationException("Not supported!")

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("Not supported!")

    override fun query(
        uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?,
    ): Cursor {
        enforceCaller()
        val value = when (matcher.match(uri)) {
            SMIL_CONTENT_URL -> config.getSmilIndex()
            SERVICE_PASSWORD -> if (config.compareServicePassword(selection, PasswordHasher())) "valid" else "invalid"
            LAUNCHER_VERSION -> versions.forLauncher()
            LAUNCHER_UUID -> config.getUUID()
            PLAYER_NAME -> config.getPlayerName()
            TELEMETRY -> "none"
            else -> throw IllegalArgumentException("Unsupported uri $uri")
        }
        return MatrixCursor(arrayOf(uri.pathSegments.first())).apply { newRow().add(value) }
    }

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        enforceCaller()
        val identity = Binder.clearCallingIdentity()
        try {
            val accepted = when (method) {
                METHOD_APPLY_CONFIG -> if (arg.isNullOrBlank()) false else try {
                    ConfigApplier(checkNotNull(context), config).apply(arg)
                    true
                } catch (_: java.io.IOException) {
                    false
                }
                METHOD_COMMAND -> executeCommand(arg, extras)
                METHOD_PLAYER_LIFECYCLE -> if (arg != "closed") false else {
                    val app = checkNotNull(context)
                    app.sendBroadcast(Intent("com.sagiadinos.garlic.launcher.receiver.PlayerClosedReceiver")
                        .setPackage(app.packageName))
                    true
                }
                else -> throw IllegalArgumentException("Unsupported method $method")
            }
            return Bundle().apply { putString(RESULT_KEY, if (accepted) RESULT_ACCEPTED else RESULT_REJECTED) }
        } finally {
            Binder.restoreCallingIdentity(identity)
        }
    }

    fun executeCommand(command: String?, extras: Bundle?) = CommandExecutor(checkNotNull(context))
        .execute(command, extras?.getString("task_id"), extras?.getString("seconds_to_wakeup"))

    private fun enforceCaller() {
        if (!isCallerTrusted()) throw SecurityException("caller is not signed like the launcher")
    }

    fun isCallerTrusted(): Boolean {
        val caller = Binder.getCallingUid()
        val own = Process.myUid()
        return caller == own || checkNotNull(context).packageManager.checkSignatures(caller, own) == PackageManager.SIGNATURE_MATCH
    }

    companion object {
        private const val PROVIDER_NAME = "com.sagiadinos.garlic.launcher.SettingsProvider"
        private const val SMIL_CONTENT_URL = 1
        private const val SERVICE_PASSWORD = 2
        private const val LAUNCHER_UUID = 3
        private const val LAUNCHER_VERSION = 4
        private const val PLAYER_NAME = 5
        private const val TELEMETRY = 6
        const val METHOD_APPLY_CONFIG = "apply_config"
        const val METHOD_COMMAND = "command"
        const val METHOD_PLAYER_LIFECYCLE = "player_lifecycle"
        const val RESULT_KEY = "result"
        const val RESULT_ACCEPTED = "accepted"
        const val RESULT_REJECTED = "rejected"

        private val matcher = UriMatcher(UriMatcher.NO_MATCH).apply {
            addURI(PROVIDER_NAME, "smil_content_url", SMIL_CONTENT_URL)
            addURI(PROVIDER_NAME, "service_password", SERVICE_PASSWORD)
            addURI(PROVIDER_NAME, "uuid", LAUNCHER_UUID)
            addURI(PROVIDER_NAME, "launcher_version", LAUNCHER_VERSION)
            addURI(PROVIDER_NAME, "player_name", PLAYER_NAME)
            addURI(PROVIDER_NAME, "thermal_capability", TELEMETRY)
        }
    }
}
