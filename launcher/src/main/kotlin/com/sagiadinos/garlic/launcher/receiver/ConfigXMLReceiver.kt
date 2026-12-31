package com.sagiadinos.garlic.launcher.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import android.util.Log
import com.sagiadinos.garlic.launcher.configuration.ConfigApplier
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.helper.TaskExecutionReport
import com.sagiadinos.garlic.launcher.helper.WiFi
import java.io.File
import java.io.IOException

@Suppress("DEPRECATION")
class ConfigXMLReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == null) return
        val config = MainConfiguration(SharedPreferencesModel(context))
        val taskId = intent.getStringExtra("task_id").orEmpty()
        val path = intent.getStringExtra("config_path")
        if (path == null) {
            TaskExecutionReport.append(taskId, "aborted")
            return
        }
        try {
            val data = ConfigApplier(context, config).applyFile(File(path))
            if (data.wifiSSID.isNotEmpty()) {
                val wifi = WiFi(context.getSystemService(Context.WIFI_SERVICE) as WifiManager, WifiConfiguration())
                wifi.prepareConnection(data)
                wifi.connectToNetwork()
            }
            val reboot = Intent("com.sagiadinos.garlic.launcher.receiver.CommandReceiver")
            reboot.putExtra("command", "reboot")
            reboot.putExtra("task_id", taskId)
            context.sendBroadcast(reboot)
        } catch (error: IOException) {
            Log.e("Usb config_xml", error.message.orEmpty())
            TaskExecutionReport.append(taskId, "aborted")
        }
    }
}
