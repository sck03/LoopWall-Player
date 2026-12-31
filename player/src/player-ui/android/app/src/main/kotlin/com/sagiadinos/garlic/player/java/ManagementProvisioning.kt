package com.sagiadinos.garlic.player.java

import android.content.ContentProvider
import android.content.ContentValues
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import java.util.concurrent.atomic.AtomicReference

// Android 7's content command puts both :i: and :l: extras into a Long.
// Validate before narrowing so an oversized value cannot wrap to a valid port.
internal fun provisioningPort(value: Any?): Int {
    val number = when (value) {
        is Int -> value.toLong()
        is Long -> value
        else -> throw IllegalArgumentException("Expected an integer port")
    }
    require(number in 1024L..65535L)
    return number.toInt()
}

/** Only an authorized Android shell can register the digest. No credentials travel through ADB. */
class ManagementProvisioning : ContentProvider() {
    companion object {
        val active = AtomicReference<ManagementController?>()
    }

    override fun onCreate() = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        val uid = Binder.getCallingUid()
        if (uid != 2000 && uid != 0) throw SecurityException("Authorized Android shell required")
        require(arg != null && ProgramFiles.digestPattern.matches(arg))
        @Suppress("DEPRECATION") // Bundle has no typed getter accepting both integer widths.
        val port = provisioningPort(extras?.get("port"))
        val response = try {
            val controller = active.get()
            when (method) {
                "confirm" -> controller?.confirm(port, arg)
                "provision" -> controller?.provision(port, arg, extras?.getBoolean("replace", false) == true)
                else -> throw UnsupportedOperationException()
            } ?: "not_running"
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
