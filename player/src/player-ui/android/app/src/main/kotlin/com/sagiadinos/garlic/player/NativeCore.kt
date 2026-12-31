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
package com.sagiadinos.garlic.player

import android.os.Handler
import android.os.Looper

/** Owns one C++ playback thread. Keep the class and callback descriptors in sync with native/jni.cpp. */
class NativeCore(
    ini: String, cache: String, logs: String, index: String, uuid: String, launcher: String,
    caBundle: String, private val wake: Runnable, private val supervisor: Supervisor?,
) {
    interface Supervisor {
        fun reboot(taskId: String)
        fun installSoftware(path: String)
    }

    private val ui = Handler(Looper.getMainLooper())
    private var handle = create(
        ini, cache, logs, index, uuid, launcher, caBundle, System.nanoTime().toInt(), supervisor != null,
    )

    fun start(): String? = start(handle).ifEmpty { null }
    fun takeEvents(): String = takeEvents(handle)
    fun mediaFinished(id: Long) = mediaFinished(handle, id)
    fun mediaTimeLeft(id: Long, left_ms: Long) = mediaTimeLeft(handle, id, left_ms)
    fun mediaFailed(id: Long, error: Int, reason: String) = mediaFailed(handle, id, error, reason)
    fun activated(id: Long) = activated(handle, id)
    fun accessKey(key: Char) = accessKey(handle, key)
    fun screenshotTaken(path: String) = screenshotTaken(handle, path)
    fun setDisplayMode(width: Int, height: Int, refresh: Int) = setDisplayMode(handle, width, height, refresh)
    fun setDisplayHardware(model: String, productId: String, serial: String, vendor: String) = setDisplayHardware(handle, model, productId, serial, vendor)
    fun setDeviceModel(model: String, firmware: String) = setDeviceModel(handle, model, firmware)
    fun setDisplayOperatingHours(hours: Int) = setDisplayOperatingHours(handle, hours)
    fun setTemperatureCpuFallback(celsius: Int) = setTemperatureCpuFallback(handle, celsius)
    fun cachesCleared() = cachesCleared(handle)
    fun playIndex(uri: String) = playIndex(handle, uri)
    fun applyConfiguration(path: String): Boolean = applyConfiguration(handle, path)
    fun settings(): String = settings(handle)
    fun changeSettings(json: String): String? = changeSettings(handle, json).ifEmpty { null }
    fun debugInfo(): String = debugInfo(handle)
    fun remainingTime(id: Long): Long = remainingTime(handle, id)
    fun standbyMode(): String = standbyMode(handle)
    fun stopPlayback() = stopPlayback(handle)
    fun logWarning(category: String, message: String) = logWarning(handle, category, message)

    fun setThrottlingFallback(throttling: Boolean?) {
        setThrottlingFallback(handle, when (throttling) {
            null -> -1
            true -> 1
            false -> 0
        })
    }

    fun destroy() {
        if (handle == 0L) return
        destroy(handle)
        handle = 0L
    }

    @Suppress("unused")
    private fun onWake() {
        ui.post(wake)
    }

    @Suppress("unused")
    private fun onReboot(taskId: String) {
        supervisor?.let { ui.post { it.reboot(taskId) } }
    }

    @Suppress("unused")
    private fun onInstall(path: String) {
        supervisor?.let { ui.post { it.installSoftware(path) } }
    }

    // The instance is the receiver of JNI callbacks, so create must remain an instance method.
    private external fun create(
        ini: String, cache: String, logs: String, index: String, uuid: String, launcher: String,
        caBundle: String, seed: Int, supervised: Boolean,
    ): Long

    companion object {
        init {
            System.loadLibrary("c++_shared")
            System.loadLibrary("core")
            System.loadLibrary("garlic-player")
        }

        @JvmStatic external fun wipeMap(wipe: String, aspect: Double): CharArray
        @JvmStatic private external fun start(handle: Long): String
        @JvmStatic private external fun takeEvents(handle: Long): String
        @JvmStatic private external fun destroy(handle: Long)
        @JvmStatic private external fun mediaFinished(handle: Long, id: Long)
        @JvmStatic private external fun mediaTimeLeft(handle: Long, id: Long, left_ms: Long)
        @JvmStatic private external fun mediaFailed(handle: Long, id: Long, error: Int, reason: String)
        @JvmStatic private external fun activated(handle: Long, id: Long)
        @JvmStatic private external fun accessKey(handle: Long, key: Char)
        @JvmStatic private external fun screenshotTaken(handle: Long, path: String)
        @JvmStatic private external fun setDisplayMode(handle: Long, width: Int, height: Int, refresh: Int)
        @JvmStatic private external fun setDisplayHardware(handle: Long, model: String, productId: String, serial: String, vendor: String)
        @JvmStatic private external fun setDeviceModel(handle: Long, model: String, firmware: String)
        @JvmStatic private external fun setDisplayOperatingHours(handle: Long, hours: Int)
        @JvmStatic private external fun setTemperatureCpuFallback(handle: Long, celsius: Int)
        @JvmStatic private external fun setThrottlingFallback(handle: Long, throttling: Int)
        @JvmStatic private external fun cachesCleared(handle: Long)
        @JvmStatic private external fun playIndex(handle: Long, uri: String)
        @JvmStatic private external fun applyConfiguration(handle: Long, path: String): Boolean
        @JvmStatic private external fun settings(handle: Long): String
        @JvmStatic private external fun changeSettings(handle: Long, json: String): String
        @JvmStatic private external fun debugInfo(handle: Long): String
        @JvmStatic private external fun remainingTime(handle: Long, id: Long): Long
        @JvmStatic private external fun standbyMode(handle: Long): String
        @JvmStatic private external fun stopPlayback(handle: Long)
        @JvmStatic private external fun logWarning(handle: Long, category: String, message: String)
    }
}
