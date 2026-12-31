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
package com.sagiadinos.garlic.player.java

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.TextUtils
import android.text.method.LinkMovementMethod
import android.text.style.ForegroundColorSpan
import android.text.util.Linkify
import android.util.DisplayMetrics
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.sagiadinos.garlic.player.NativeCore
import com.sagiadinos.garlic.player.R
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

object Dialogs {
    private const val PANEL_ALPHA = 217
    private const val DIALOG_THEME = android.R.style.Theme_Material_Dialog_Alert

    @Suppress("DEPRECATION")
    fun scaled(activity: Activity): Context {
        val screen = DisplayMetrics()
        activity.windowManager.defaultDisplay.getRealMetrics(screen)
        val scale = maxOf(1f, screen.density, screen.heightPixels / 900f)
        val config = Configuration().apply { densityDpi = Math.round(scale * DisplayMetrics.DENSITY_DEFAULT) }
        return ContextThemeWrapper(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen).apply {
            applyOverrideConfiguration(config)
        }
    }

    fun finish(dialog: AlertDialog, ui: Context, points: Int) {
        val metrics = ui.resources.displayMetrics
        dialog.window?.apply {
            setLayout(minOf(Math.round(points * metrics.density), metrics.widthPixels), ViewGroup.LayoutParams.WRAP_CONTENT)
            translucent(decorView)
        }
    }

    private fun translucent(view: View) {
        if (view !is Button && view !is EditText) view.background?.mutate()?.alpha = PANEL_ALPHA
        if (view is ViewGroup) for (i in 0 until view.childCount) translucent(view.getChildAt(i))
    }

    fun menu(activity: Activity, settings: () -> Unit, management: () -> Unit, debug: () -> Unit, exit: () -> Unit): AlertDialog {
        val ui = scaled(activity)
        val options = listOf(
            R.string.menu_settings to settings, R.string.menu_management to management,
            R.string.menu_information to debug, R.string.menu_exit to exit,
        )
        return AlertDialog.Builder(ui, DIALOG_THEME)
            .setTitle(R.string.app_name)
            .setItems(options.map { ui.getString(it.first) }.toTypedArray()) { _, which -> options[which].second() }
            .show()
    }

    fun settings(
        activity: Activity, core: NativeCore, required: Boolean, cancelled: (() -> Unit)?, management: () -> Unit,
    ): AlertDialog {
        val current = try { JSONObject(core.settings()) } catch (_: JSONException) { JSONObject() }
        val ui = scaled(activity)
        val form = column(ui)
        paragraph(ui, form, R.string.settings_description)
        val name = field(ui, form, ui.getString(R.string.settings_player_name), current.optString("playerName"))
        val index = field(ui, form, ui.getString(R.string.settings_content_url), current.optString("indexUri"))
        index.setHint(R.string.settings_content_hint)
        paragraph(ui, form, R.string.settings_content_help)
        val server = CheckBox(ui).apply {
            setText(R.string.settings_http_server)
            isChecked = current.optBoolean("httpdEnabled", true)
        }
        form.addView(server)
        paragraph(ui, form, R.string.settings_http_help)
        val port = field(ui, form, ui.getString(R.string.settings_port), current.optInt("httpdPort", 8080).toString(), true)
        val error = TextView(ui).apply {
            setTextColor(Color.rgb(235, 90, 90))
            visibility = View.GONE
        }
        form.addView(error)
        val dialog = AlertDialog.Builder(ui, DIALOG_THEME)
            .setTitle(R.string.settings_title)
            .setView(ScrollView(ui).apply { addView(form) })
            .setNeutralButton(R.string.menu_management, null)
            .setPositiveButton(R.string.action_save, null)
            .setNegativeButton(R.string.action_cancel) { _, _ -> cancelled?.invoke() }
            .setCancelable(!required)
            .show()
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener { management() }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (activity.isFinishing || activity.isDestroyed) return@setOnClickListener
            val chosenPort = port.text.toString().trim().toIntOrNull() ?: 0
            if (chosenPort !in 1..65535) {
                error.setText(R.string.error_port)
                error.visibility = View.VISIBLE
                return@setOnClickListener
            }
            val next = JSONObject()
                .put("playerName", name.text.toString().trim())
                .put("indexUri", index.text.toString().trim())
                .put("httpdEnabled", server.isChecked)
                .put("httpdPort", chosenPort)
            val failure = core.changeSettings(next.toString())
            if (failure == null) dialog.dismiss() else {
                error.text = settingsError(ui, failure)
                error.visibility = View.VISIBLE
            }
        }
        finish(dialog, ui, 640)
        return dialog
    }

    fun debug(activity: Activity, core: NativeCore, playing: () -> List<String>, launcher: LauncherInterface?): AlertDialog {
        val ui = scaled(activity)
        val content = column(ui)
        paragraph(ui, content, R.string.information_attribution)
        paragraph(ui, content, R.string.information_original_author)
        paragraph(ui, content, R.string.information_source_url).apply {
            autoLinkMask = Linkify.WEB_URLS
            setText(R.string.information_source_url)
            movementMethod = LinkMovementMethod.getInstance()
            setLinkTextColor(Color.rgb(130, 222, 202))
        }
        paragraph(ui, content, R.string.information_menu_help)
        val values = LinearLayout(ui).apply { orientation = LinearLayout.VERTICAL }
        content.addView(values)
        val version = try { JSONObject(core.debugInfo()).optString("version") } catch (_: JSONException) { "" }
        val dialog = AlertDialog.Builder(ui, DIALOG_THEME)
            .setTitle(if (version.isEmpty()) ui.getString(R.string.information_title)
                else ui.getString(R.string.information_title_version, version))
            .setView(ScrollView(ui).apply { addView(content) })
            .setPositiveButton(R.string.action_close, null)
            .show()
        val timer = Handler(Looper.getMainLooper())
        val tick = object : Runnable {
            var seconds = 0
            override fun run() {
                if (!dialog.isShowing || activity.isFinishing || activity.isDestroyed) return
                values.removeAllViews()
                if (seconds++ % 5 == 0) launcher?.fetchThermal()
                val rows = debugRows(ui, core.debugInfo(), playing(), launcher?.getTemperatureCpu(), launcher?.getThrottling())
                for (row in rows) values.addView(debugRow(ui, row))
                timer.postDelayed(this, 1000)
            }
        }
        dialog.setOnDismissListener { timer.removeCallbacks(tick) }
        tick.run()
        finish(dialog, ui, 760)
        return dialog
    }

    fun debugRows(
        ui: Context, json: String, playing: List<String>, launcherCpu: Int?, launcherThrottling: Boolean?,
    ): List<Array<String>> {
        val rows = mutableListOf<Array<String>>()
        fun row(label: Int, value: String, extra: String = "") {
            rows.add(arrayOf(if (label == 0) "" else ui.getString(label), value, extra))
        }
        try {
            val info = JSONObject(json)
            row(R.string.information_playlist, info.optString("title").ifEmpty { "-" })
            row(R.string.information_user_agent, info.optString("userAgent"))
            row(R.string.information_disk, freeOf(ui, info, "diskFree", "diskTotal"))
            row(R.string.information_system_memory, freeOf(ui, info, "memoryFree", "memoryTotal"))
            val used = info.optLong("memoryUsed")
            row(R.string.information_player_memory, if (used == 0L) "-" else ui.getString(
                R.string.information_memory_peak, bytes(used), bytes(info.optLong("memoryMax")), info.optString("memoryMaxTime"),
            ))
            val threads = info.optInt("threads")
            row(R.string.information_threads, if (threads == 0) "-" else
                ui.getString(R.string.information_thread_peak, threads, info.optInt("threadsMax")))
            val playerCpu = when {
                info.isNull("cpu") -> "-"
                info.isNull("cpuMax") -> "${info.optInt("cpu")} %"
                else -> ui.getString(R.string.information_cpu_peak, info.optInt("cpu"),
                    info.optInt("cpuMax"), info.optString("cpuMaxTime"))
            }
            row(R.string.information_cpu, ui.getString(R.string.information_player_system, playerCpu,
                if (info.isNull("cpuSystem")) "-" else "${info.optInt("cpuSystem")} %"))
            val cpu = if (info.isNull("temperatureCpu") && launcherCpu != null) "$launcherCpu °C"
                else celsius(info, "temperatureCpu")
            val throttling = if (info.isNull("throttling")) launcherThrottling else info.optBoolean("throttling")
            val temperatures = ui.getString(R.string.information_temperatures, cpu,
                celsius(info, "temperatureRam"), celsius(info, "temperatureSsd"))
            if (throttling == null) row(R.string.information_temperature, "$temperatures-")
            else rows.add(arrayOf(ui.getString(R.string.information_temperature), "$temperatures●", "",
                if (throttling) "red" else "green"))
            row(R.string.information_uptime, ui.getString(R.string.information_player_system,
                duration(ui, info, "uptimePlayer"), duration(ui, info, "uptimeSystem")))
            val downloads = info.optJSONArray("downloads")
            var label = R.string.information_downloading
            if (downloads != null) for (i in 0 until downloads.length()) {
                val download = downloads.getJSONObject(i)
                val received = download.optLong("received")
                val total = download.optLong("total")
                val amount = if (total == 0L) "${mib(received)} MiB"
                    else "${received * 100 / total} % ${mib(received)} / ${mib(total)} MiB"
                row(label, download.optString("name"), amount)
                label = 0
            }
            val waiting = info.optLong("downloadsWaiting")
            if (waiting > 0) row(label, ui.getString(R.string.information_download_waiting, waiting))
            else if (label != 0) row(label, "-")
        } catch (error: JSONException) {
            row(R.string.information_error, error.message.orEmpty())
        }
        playing.ifEmpty { listOf("-") }.forEachIndexed { i, item ->
            row(if (i == 0) R.string.information_playing else 0, item)
        }
        return rows
    }

    private fun duration(ui: Context, info: JSONObject, key: String): String {
        if (info.isNull(key)) return "-"
        val minutes = info.optLong(key) / 60
        val days = minutes / (24 * 60)
        val hours = minutes / 60 % 24
        var text = ui.getString(R.string.information_minutes, minutes % 60)
        if (days > 0 || hours > 0) text = ui.getString(R.string.information_hours, hours, text)
        if (days > 0) text = ui.getString(R.string.information_days, days, text)
        return text
    }

    private fun celsius(info: JSONObject, key: String) = if (info.isNull(key)) "-" else "${info.optInt(key)} °C"

    private fun debugRow(ui: Context, row: Array<String>): View {
        val density = ui.resources.displayMetrics.density
        val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
        val line = LinearLayout(ui).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = Math.round(30 * density)
        }
        val label = debugText(ui, row[0], Color.rgb(150, 152, 158))
        line.addView(label, LinearLayout.LayoutParams(Math.round(150 * density), wrap))
        val value = debugText(ui, row[1], Color.rgb(232, 232, 235))
        if (row.size > 3) {
            val colored = SpannableString(row[1])
            val color = if (row[3] == "red") Color.rgb(235, 90, 90) else Color.rgb(0, 190, 90)
            colored.setSpan(ForegroundColorSpan(color), colored.length - 1, colored.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            value.text = colored
        }
        value.ellipsize = TextUtils.TruncateAt.END
        line.addView(value, LinearLayout.LayoutParams(0, wrap, 1f))
        if (row[2].isNotEmpty()) {
            val params = LinearLayout.LayoutParams(wrap, wrap).apply { leftMargin = Math.round(16 * density) }
            line.addView(debugText(ui, row[2], Color.rgb(232, 232, 235)), params)
        }
        return line
    }

    private fun debugText(ui: Context, value: String, color: Int) = TextView(ui).apply {
        text = value
        setTextColor(color)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setSingleLine(true)
    }

    private fun freeOf(ui: Context, info: JSONObject, free: String, total: String): String {
        if (info.isNull(free) || info.isNull(total)) return "-"
        return ui.getString(R.string.information_free_total, bytes(info.optLong(free)), bytes(info.optLong(total)))
    }

    fun bytes(value: Long): String {
        val units = arrayOf("字节", "KiB", "MiB", "GiB", "TiB")
        var size = value.toDouble()
        var unit = 0
        while (size >= 1024 && unit < units.lastIndex) {
            size /= 1024
            ++unit
        }
        return if (unit == 0) "$value 字节" else String.format(Locale.ROOT, "%.2f %s", size, units[unit])
    }

    private fun mib(value: Long) = String.format(Locale.ROOT, "%.1f", value / (1024.0 * 1024.0))

    fun column(context: Context) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        val padding = Math.round(20 * context.resources.displayMetrics.density)
        setPadding(padding, padding / 2, padding, 0)
    }

    private fun settingsError(ui: Context, message: String) = when {
        message == "invalid port" -> ui.getString(R.string.error_port)
        message == "invalid settings" -> ui.getString(R.string.error_settings_invalid)
        message == "A content-url is necessary" -> ui.getString(R.string.error_content_required)
        message.startsWith("Url scheme is not valid!") -> ui.getString(R.string.error_content_scheme)
        message.startsWith("Relative path to SMIL-Index is not allowed!") -> ui.getString(R.string.error_content_relative)
        else -> ui.getString(R.string.error_settings_failed, message)
    }

    private fun field(context: Context, form: ViewGroup, label: String, value: String, number: Boolean = false): EditText {
        form.addView(TextView(context).apply { text = label })
        return EditText(context).apply {
            setText(value)
            setSingleLine(true)
            gravity = Gravity.START
            if (number) inputType = InputType.TYPE_CLASS_NUMBER
            form.addView(this)
        }
    }

    private fun paragraph(context: Context, parent: ViewGroup, resource: Int) = TextView(context).apply {
        setText(resource)
        setTextColor(Color.rgb(190, 196, 201))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        val gap = Math.round(8 * context.resources.displayMetrics.density)
        setPadding(0, gap, 0, gap)
        parent.addView(this)
    }
}
