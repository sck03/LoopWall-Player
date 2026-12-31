package com.sagiadinos.garlic.launcher.helper

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.util.Log
import com.sagiadinos.garlic.launcher.BuildConfig
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.deepstandby.StandbyFactory
import com.sagiadinos.garlic.launcher.receiver.AdminReceiver

class CommandExecutor(private val context: Context) {
    private val config = MainConfiguration(SharedPreferencesModel(context))

    fun execute(command: String?, taskId: String?, secondsToWake: String?): Boolean {
        when (command) {
            "reboot" -> {
                TaskExecutionReport.append(taskId.orEmpty(), "completed")
                if (!BuildConfig.DEBUG) DeviceOwner.reboot(
                    context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager,
                    ComponentName(context, AdminReceiver::class.java),
                )
            }
            "screen_off" -> setScreenOff()
            "screen_on" -> setScreenOn()
            "deep_standby" -> {
                StandbyFactory(config, context).determinePlayerModel()?.let { standby ->
                    val seconds = secondsToWake?.trim()?.toIntOrNull()
                    if (seconds == null && secondsToWake != null) Log.w("CommandReceiver", "Invalid wake interval")
                    standby.setSecondsToWakup(seconds ?: 0)
                    standby.executeStandby()
                }
            }
            else -> return false
        }
        return true
    }

    private fun setScreenOff() {
        if (standbyLock?.isHeld != true) {
            val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            standbyLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Launcher:WakeLockTag")
            standbyLock?.setReferenceCounted(false)
        }
        standbyLock?.acquire(2 * 24 * 60 * 60 * 1000L)
        val policy = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        DeviceOwner.disableKeyguard(policy, ComponentName(context, AdminReceiver::class.java))
        DeviceOwner.lockNow(policy)
    }

    @Suppress("DEPRECATION")
    private fun setScreenOn() {
        standbyLock?.takeIf { it.isHeld }?.release()
        standbyLock = null
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "Launcher:WakeUpTag").acquire(5000)
        val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent("com.sagiadinos.garlic.launcher.receiver.InForegroundReceiver")
        intent.setPackage(DeviceOwner.LAUNCHER_PACKAGE_NAME)
        intent.addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES)
        val pending = PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val trigger = System.currentTimeMillis() + 10000
        try {
            alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending)
        } catch (_: SecurityException) {
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending)
        }
        if (config.isDeviceRooted()) ShellExecute(Runtime.getRuntime()).executeAsRoot("input keyevent KEYCODE_WAKEUP")
    }

    companion object {
        private var standbyLock: PowerManager.WakeLock? = null
    }
}
