package com.sagiadinos.garlic.launcher.configuration

import android.content.Context
import android.content.SharedPreferences
import com.sagiadinos.garlic.launcher.helper.DeviceOwner

class SharedPreferencesModel(context: Context) {
    private val pref = context.getSharedPreferences(DeviceOwner.LAUNCHER_PACKAGE_NAME, Context.MODE_PRIVATE)
    private var error = ""

    fun hasParameter(key: String) = pref.contains(key)
    fun removeParameter(key: String) = update { remove(key) }
    fun getErrorText() = error

    fun getString(param: String) = getString(param, null)
    fun getString(param: String, fallback: String?): String? = pref.getString(param, fallback)
    fun getInt(param: String) = getInt(param, 0)
    fun getInt(param: String, fallback: Int) = pref.getInt(param, fallback)
    fun getBoolean(param: String) = getBoolean(param, false)
    fun getBoolean(param: String, fallback: Boolean) = pref.getBoolean(param, fallback)
    fun getStringSet(param: String): Set<String> = pref.getStringSet(param, emptySet()).orEmpty()

    fun storeString(param: String, value: String?) = update { putString(param, value) }
    fun storeInt(param: String, value: Int) = update { putInt(param, value) }
    fun storeBoolean(param: String, value: Boolean) = update { putBoolean(param, value) }
    fun storeStringSet(param: String, value: Set<String>?) = update { putStringSet(param, value) }

    private inline fun update(change: SharedPreferences.Editor.() -> Unit) {
        if (!pref.edit().apply(change).commit()) error = "commit of SharedPreferences failed"
    }
}
