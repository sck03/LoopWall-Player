package com.sagiadinos.garlic.launcher.deepstandby

import android.content.Context
import android.content.Intent
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import java.util.Calendar

class ChristiansenPlayer(configuration: MainConfiguration, context: Context) :
    AbstractBaseStandby(configuration, context) {

    override fun executeStandby() {
        // The controller works in whole minutes. Allow for its power-off lead time and rounding.
        schedule("rk.android.turnofftime.action", 121, "offHour", "offMin", "offWeek", "enable")
        schedule("rk.android.turnontime.action", wakeup_seconds + 10, "turnonhour", "turnonmin", "onWeek", "turnonenable")
    }

    private fun schedule(action: String, seconds: Int, hour: String, minute: String, day: String, enabled: String) {
        val time = Calendar.getInstance().apply { add(Calendar.SECOND, seconds) }
        MyCtx.sendBroadcast(Intent(action).apply {
            putExtra(hour, time.get(Calendar.HOUR_OF_DAY).toString())
            putExtra(minute, time.get(Calendar.MINUTE).toString())
            putExtra(day, time.get(Calendar.DAY_OF_WEEK).toString())
            putExtra(enabled, true)
        })
    }
}
