package com.sagiadinos.garlic.launcher.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.widget.Toast
import com.sagiadinos.garlic.launcher.R
import com.sagiadinos.garlic.launcher.helper.TaskExecutionReport

/** An explicit, non-exported result survives the lifetime of the transfer job. */
class InstallResultReceiver : BroadcastReceiver() {
    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != "com.sagiadinos.garlic.launcher.ACTION_UPDATE") return
        val task = intent.getStringExtra("task_id").orEmpty()
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val prompt = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            if (prompt != null) {
                try {
                    context.startActivity(prompt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    Toast.makeText(context, R.string.installation_confirmation, Toast.LENGTH_LONG).show()
                    return
                } catch (_: RuntimeException) {
                    // This firmware cannot show the system confirmation from a background receiver.
                }
            }
        }
        TaskExecutionReport.append(task, if (status == PackageInstaller.STATUS_SUCCESS) "completed" else "aborted")
    }
}
