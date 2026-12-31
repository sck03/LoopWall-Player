/*
 * LoopWall Launcher information page, modified 2026-12-30.
 * Based on Garlic Launcher, Copyright (C) 2020 Nikolaos Sagiadinos.
 * This program is free software under GNU Affero General Public License version 3.
 * It is distributed without any warranty. See LICENSE.
 */
package com.sagiadinos.garlic.launcher

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.io.IOException

object LauncherAboutDialog {
    @JvmStatic fun show(activity: Activity) {
        AlertDialog.Builder(activity)
            .setTitle(R.string.about_title)
            .setView(scrollableText(activity, activity.getString(R.string.about_body, BuildConfig.VERSION_NAME)))
            .setPositiveButton(R.string.close, null)
            .setNeutralButton(R.string.copy_source_url) { _, _ ->
                val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                if (clipboard != null) {
                    clipboard.setPrimaryClip(ClipData.newPlainText(activity.getString(R.string.copy_source_url),
                        activity.getString(R.string.source_url)))
                    Toast.makeText(activity, R.string.source_url_copied, Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton(R.string.view_license) { _, _ -> showLicense(activity) }
            .show()
    }

    @JvmStatic fun showLicense(activity: Activity) {
        val license = try {
            activity.resources.openRawResource(R.raw.agpl_v3).bufferedReader().use { it.readText() }
        } catch (_: IOException) {
            activity.getString(R.string.license_unavailable)
        }
        AlertDialog.Builder(activity)
            .setTitle(R.string.license_title)
            .setView(scrollableText(activity, license))
            .setPositiveButton(R.string.close, null)
            .show()
    }

    private fun scrollableText(activity: Activity, value: String): ScrollView {
        val body = TextView(activity).apply {
            text = value
            textSize = 17f
            setTextIsSelectable(true)
            val padding = Math.round(24 * resources.displayMetrics.density)
            setPadding(padding, padding, padding, padding)
        }
        return ScrollView(activity).apply {
            isFillViewport = true
            addView(body)
        }
    }
}
