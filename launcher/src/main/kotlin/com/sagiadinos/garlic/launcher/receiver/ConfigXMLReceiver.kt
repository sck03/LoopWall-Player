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
import com.sagiadinos.garlic.launcher.services.TransferJobService
import com.sagiadinos.garlic.launcher.helper.WiFi
import java.io.File
import java.io.IOException

@Suppress("DEPRECATION")
class ConfigXMLReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != "com.sagiadinos.garlic.launcher.receiver.ConfigXMLReceiver") return
        val taskId = intent.getStringExtra("task_id").orEmpty()
        val path = intent.getStringExtra("config_path")
        if (path.isNullOrBlank()) {
            TaskExecutionReport.append(taskId, "aborted")
            return
        }
        TransferJobService.enqueue(context, TransferJobService.CONFIG, path, taskId)
    }

    fun applyConfig(context: Context, path: String, taskId: String) {
        val config = MainConfiguration(SharedPreferencesModel(context))
        try {
            if (Thread.currentThread().isInterrupted) throw IOException("Configuration cancelled")
            val data = ConfigApplier(context, config).applyFile(File(path))
            if (data.wifiSSID.isNotEmpty()) {
                val wifi = WiFi(context.getSystemService(Context.WIFI_SERVICE) as WifiManager, WifiConfiguration())
                wifi.prepareConnection(data)
                wifi.connectToNetwork()
            }
            val reboot = Intent("com.sagiadinos.garlic.launcher.receiver.CommandReceiver")
            reboot.setPackage(context.packageName)
            if (Thread.currentThread().isInterrupted) throw IOException("Configuration cancelled")
            reboot.putExtra("command", "reboot")
            reboot.putExtra("task_id", taskId)
            context.sendBroadcast(reboot)
        } catch (error: IOException) {
            Log.e("Usb config_xml", error.message.orEmpty())
            TaskExecutionReport.append(taskId, "aborted")
        }
    }
}
