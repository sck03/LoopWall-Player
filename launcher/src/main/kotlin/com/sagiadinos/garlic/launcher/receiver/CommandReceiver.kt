package com.sagiadinos.garlic.launcher.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.sagiadinos.garlic.launcher.helper.CommandExecutor

class CommandReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == null) return
        val command = intent.getStringExtra("command") ?: return
        CommandExecutor(context).execute(command, intent.getStringExtra("task_id"), intent.getStringExtra("seconds_to_wakeup"))
    }
}
