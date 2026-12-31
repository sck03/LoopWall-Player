/*
 garlic-launcher: Android Launcher for the Digital Signage Software garlic-player

 Copyright (C) 2020 Nikolaos Sagiadinos <ns@smil-control.com>
 This file is part of the garlic-launcher source code

 This program is free software: you can redistribute it and/or  modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

package com.sagiadinos.garlic.launcher.services

import android.app.Service
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.WindowManager
import android.widget.ImageView
import com.sagiadinos.garlic.launcher.R
import java.io.IOException

class HUD : Service() {
    private var overlay: ImageView? = null
    private var manager: WindowManager? = null
    override fun onBind(intent: Intent?): IBinder? = null

    @Suppress("DEPRECATION")
    override fun onCreate() {
        super.onCreate()
        val windows = getSystemService(WINDOW_SERVICE) as? WindowManager
        if (windows == null || !Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        val button = ImageView(this)
        button.setImageResource(R.drawable.back_btn)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else WindowManager.LayoutParams.TYPE_PHONE
        val params = WindowManager.LayoutParams(64, 64, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.BOTTOM or Gravity.START
            x = 10
            y = 10
        }
        try {
            windows.addView(button, params)
        } catch (error: RuntimeException) {
            Log.w("Launcher", "Cannot attach optional navigation overlay", error)
            stopSelf()
            return
        }
        manager = windows
        overlay = button
        button.setOnClickListener {
            try {
                Runtime.getRuntime().exec(arrayOf("su", "-c", "input keyevent KEYCODE_BACK"))
            } catch (error: IOException) {
                Log.w("Launcher", "Back button unavailable", error)
            }
        }
    }

    override fun onDestroy() {
        try {
            overlay?.let { manager?.removeView(it) }
        } catch (error: IllegalArgumentException) {
            Log.w("Launcher", "Overlay already detached", error)
        }
        overlay = null
        manager = null
        super.onDestroy()
    }
}
