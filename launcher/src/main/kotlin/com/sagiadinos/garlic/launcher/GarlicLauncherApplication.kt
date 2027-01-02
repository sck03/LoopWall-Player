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

package com.sagiadinos.garlic.launcher

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import com.sagiadinos.garlic.launcher.helper.TaskExecutionReport
import java.lang.ref.WeakReference

class GarlicLauncherApplication : Application(), Application.ActivityLifecycleCallbacks {
    private var foreground_activity: WeakReference<Context>? = null

    override fun onCreate() {
        super.onCreate()
        TaskExecutionReport.initialize(filesDir.resolve("logs").absolutePath)
        registerActivityLifecycleCallbacks(this)
        com.sagiadinos.garlic.launcher.services.TransferJobService.recover(this)
    }

    override fun onTerminate() {
        unregisterActivityLifecycleCallbacks(this)
        super.onTerminate()
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit

    override fun onActivityResumed(activity: Activity) {
        foreground_activity = WeakReference(activity)
    }

    override fun onActivityPaused(activity: Activity) {
        val foreground = foreground_activity?.get()
        if (foreground == null || foreground.javaClass.canonicalName == activity.javaClass.canonicalName) {
            foreground_activity = null
        }
    }

    fun isOnForeground() = foreground_activity?.get() != null
}
