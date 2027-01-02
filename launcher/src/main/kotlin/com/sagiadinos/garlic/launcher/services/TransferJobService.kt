package com.sagiadinos.garlic.launcher.services

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.util.Log
import android.widget.Toast
import com.sagiadinos.garlic.launcher.R
import com.sagiadinos.garlic.launcher.helper.CopyHandler
import com.sagiadinos.garlic.launcher.helper.TaskExecutionReport
import com.sagiadinos.garlic.launcher.helper.UsbProgramStore
import com.sagiadinos.garlic.launcher.receiver.ConfigXMLReceiver
import com.sagiadinos.garlic.launcher.receiver.InstallAppReceiver
import com.sagiadinos.garlic.launcher.receiver.UsbConnectionReceiver
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicInteger

/** JobScheduler owns the process lifetime beyond the short broadcast window (API 25+). */
class TransferJobService : JobService() {
    private val running = mutableMapOf<Int, Future<*>>()
    private val ui = Handler(Looper.getMainLooper())

    override fun onStartJob(params: JobParameters): Boolean {
        val path = params.extras.getString("path") ?: return false
        val task = params.extras.getString("task").orEmpty()
        running[params.jobId] = worker.submit {
            try {
                when (params.extras.getString("kind")) {
                    CONFIG -> ConfigXMLReceiver().applyConfig(applicationContext, path, task)
                    USB -> UsbConnectionReceiver().importMount(applicationContext, path)
                    APK -> InstallAppReceiver().install(applicationContext, path, task)
                }
            } catch (failure: Exception) {
                report(applicationContext, task, failure)
            } finally {
                ui.post { if (running.remove(params.jobId) != null) jobFinished(params, false) }
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running.remove(params.jobId)?.cancel(true)
        return false // Do not replay an installation or read a newly mounted, different stick.
    }

    companion object {
        const val CONFIG = "config"
        const val USB = "usb"
        const val APK = "apk"
        private val worker = Executors.newSingleThreadExecutor()
        private val ids = AtomicInteger((System.currentTimeMillis() and 0x3fffffff).toInt())

        fun recover(context: Context) {
            worker.execute {
                try {
                    val base = context.getExternalFilesDir(null) ?: return@execute
                    UsbProgramStore(base.resolve("SMIL"), CopyHandler()).recover()
                } catch (error: Exception) {
                    Log.w("LoopWall-USB", "Recovery deferred", error)
                }
            }
        }

        fun enqueue(context: Context, kind: String, path: String, task: String = "") {
            try {
                val extras = PersistableBundle().apply {
                    putString("kind", kind)
                    putString("path", path)
                    putString("task", task)
                }
                val job = JobInfo.Builder(ids.incrementAndGet(), ComponentName(context, TransferJobService::class.java))
                    .setExtras(extras).setMinimumLatency(0).build()
                val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
                check(scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS)
            } catch (error: RuntimeException) {
                report(context, task, error)
            }
        }

        fun report(context: Context, task: String, error: Exception) {
            Log.w("LoopWall-Transfer", "Transfer failed", error)
            if (task.isNotEmpty()) TaskExecutionReport.append(task, "aborted")
            Handler(Looper.getMainLooper()).post {
                Toast.makeText(context, R.string.transfer_failed, Toast.LENGTH_LONG).show()
            }
        }
    }
}
