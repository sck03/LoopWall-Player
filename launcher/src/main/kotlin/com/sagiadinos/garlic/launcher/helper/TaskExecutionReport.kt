package com.sagiadinos.garlic.launcher.helper

import android.util.Log
import java.io.File
import java.io.FileWriter
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object TaskExecutionReport {
    @JvmStatic @Synchronized fun initialize(path: String) {
        LogFile = null
        try {
            val folder = File(path)
            if (!folder.exists() && !folder.mkdirs()) throw IOException("$path could not be created")
            val file = folder.resolve("task_execution_log.xml")
            if (!file.exists() && !file.createNewFile()) throw IOException("$file could not be created")
            LogFile = file
        } catch (error: IOException) {
            Log.w(TAG, error.message.orEmpty())
        }
    }

    private const val TAG = "TaskExecutionReport"
    @Volatile private var LogFile: File? = null

    @JvmStatic @Synchronized fun append(taskId: String?, state: String?) {
        val file = LogFile ?: return
        val time = SimpleDateFormat("yyyy-MM-dd'T'HH:mmXXX", Locale.US).format(Date())
        try {
            FileWriter(file, true).buffered().use {
                it.append("<task id=\"${escapeXml(taskId)}\"><lastUpdateTime>$time</lastUpdateTime>")
                it.append("<state>${escapeXml(state)}</state></task>")
                it.newLine()
            }
        } catch (error: IOException) {
            Log.w(TAG, error.message.orEmpty())
        }
    }

    @JvmStatic fun escapeXml(value: String?) = buildString {
        value?.forEachIndexed { i, c ->
            when (c) {
                '&' -> append("&amp;")
                '<' -> append("&lt;")
                '>' -> append("&gt;")
                '"' -> append("&quot;")
                '\'' -> append("&apos;")
                '\t' -> append("&#9;")
                '\n' -> append("&#10;")
                '\r' -> append("&#13;")
                else -> when {
                    c.code < 0x20 || c.code >= 0xfffe -> Unit
                    c.isHighSurrogate() -> if (value.getOrNull(i + 1)?.isLowSurrogate() == true) append(c)
                    c.isLowSurrogate() -> if (value.getOrNull(i - 1)?.isHighSurrogate() == true) append(c)
                    else -> append(c)
                }
            }
        }
    }
}
