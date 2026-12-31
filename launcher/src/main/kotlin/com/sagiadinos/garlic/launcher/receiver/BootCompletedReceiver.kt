package com.sagiadinos.garlic.launcher.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) {
            MainConfiguration(SharedPreferencesModel(context)).toggleJustBooted(true)
        }
    }
}
