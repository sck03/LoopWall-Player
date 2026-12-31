package com.sagiadinos.garlic.launcher.configuration

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.util.Log
import com.sagiadinos.garlic.launcher.helper.DeviceOwner
import com.sagiadinos.garlic.launcher.helper.ShellExecute
import com.sagiadinos.garlic.launcher.receiver.AdminReceiver

class SystemSettings @JvmOverloads constructor(
    private val context: Context,
    private val config: MainConfiguration,
    private val shell: ShellExecute,
    private val sdk: Int = Build.VERSION.SDK_INT,
) {
    fun configMasterVolume(percent: Int) {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        val volume = (audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC) * fraction(percent)).toInt()
        try {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, volume, 0)
        } catch (error: SecurityException) {
            Log.w(TAG, "Volume not set: ${error.message}")
        }
    }

    fun configBrightness(percent: Int) {
        val brightness = (255 * fraction(percent)).toInt()
        if (sdk >= Build.VERSION_CODES.P) {
            try {
                DeviceOwner.setScreenBrightness(context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager,
                    ComponentName(context, AdminReceiver::class.java), brightness, sdk)
            } catch (error: SecurityException) {
                Log.w(TAG, "Brightness not set: ${error.message}")
            }
        } else if (config.isDeviceRooted()) {
            if (!shell.executeAsRoot("settings put system screen_brightness_mode 0\nsettings put system screen_brightness $brightness")) {
                Log.w(TAG, "Brightness not set via shell: ${shell.getErrorText()}")
            }
        } else Log.w(TAG, "Brightness can be set only from Android 9 or on rooted devices")
    }

    private fun fraction(percent: Int) = percent.coerceIn(0, 100) / 100f
    private companion object { const val TAG = "SystemSettings" }
}
