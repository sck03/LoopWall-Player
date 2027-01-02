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

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

internal class SmilIndexReceiver(private val requests: IndexRequests) : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION) return
        val query = intent.getStringExtra("loopwall_check_index")
        val status = if (query != null) requests.check(query) else {
            val path = intent.getStringExtra("smil_index_path") ?: return
            requests.submit(path)
        }
        if (isOrderedBroadcast) resultCode = status.code
    }

    companion object {
        const val ACTION = "com.sagiadinos.garlic.player.java.SmilIndexReceiver"
    }
}
