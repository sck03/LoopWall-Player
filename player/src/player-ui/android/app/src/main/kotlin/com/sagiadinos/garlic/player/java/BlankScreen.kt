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

import android.util.Log

/** Track overlapping blankScreen elements independently of standby support. */
class BlankScreen {
    private var control: LauncherInterface? = null
    private val covering = mutableSetOf<Long>()
    private val active = mutableMapOf<Long, Boolean>()

    fun setControl(launcher: LauncherInterface?) {
        control = launcher
    }

    fun begin(instance: Long, mode: String, remaining: () -> Long) {
        covering.add(instance)
        if (mode != "partially" && mode != "deep") return
        val launcher = control ?: run {
            Log.i(TAG, "blankScreen: no launcher, the screen stays on, only black")
            return
        }
        if (mode == "deep") {
            val seconds = remaining()
            if (seconds >= 0) {
                launcher.activateDeepStandBy(seconds.toString())
                active[instance] = false
                return
            }
            Log.w(TAG, "blankScreen: deep standby without a planned end, the screen goes off instead")
        }
        launcher.setScreenOff()
        active[instance] = true
    }

    fun end(instance: Long) {
        covering.remove(instance)
        val switchedOff = active.remove(instance) ?: return
        if (switchedOff) control?.setScreenOn() else control?.deepStandbyEnded()
    }

    fun covers() = covering.isNotEmpty()

    private companion object {
        const val TAG = "garlic-player"
    }
}
