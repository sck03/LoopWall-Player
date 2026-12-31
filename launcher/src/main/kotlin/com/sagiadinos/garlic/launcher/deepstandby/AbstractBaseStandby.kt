package com.sagiadinos.garlic.launcher.deepstandby

import android.content.Context
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration

abstract class AbstractBaseStandby(
    protected val MyMainConfiguration: MainConfiguration,
    protected val MyCtx: Context,
) {
    @JvmField val min_wakeup_seconds = 600
    @JvmField var wakeup_seconds = min_wakeup_seconds
    fun setSecondsToWakup(seconds: Int) { wakeup_seconds = maxOf(seconds, min_wakeup_seconds) }
    abstract fun executeStandby()
}
