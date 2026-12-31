package com.sagiadinos.garlic.player.java

import android.content.ContentProvider
import android.content.ContentValues
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import java.util.concurrent.atomic.AtomicReference

/** Only an authorized Android shell can register the digest. No credentials travel through ADB. */
class ManagementProvisioning : ContentProvider() {
    companion object {
        val active = AtomicReference<ManagementController?>()
    }

    override fun onCreate() = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        val uid = Binder.getCallingUid()
        if (uid != 2000 && uid != 0) throw SecurityException("Authorized Android shell required")
        val port = extras?.getInt("port", 0) ?: 0
        require(method == "provision" && arg != null && ProgramFiles.digestPattern.matches(arg) && port in 1024..65535)
        val response = try {
            active.get()?.provision(port, arg, extras?.getBoolean("replace", false) == true) ?: "not_running"
        } catch (_: Exception) { "unavailable" }
        return Bundle().apply { putString("loopwall", response) }
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, order: String?) =
        throw UnsupportedOperationException()
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?) = throw UnsupportedOperationException()
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = throw UnsupportedOperationException()
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = throw UnsupportedOperationException()
}
