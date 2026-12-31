package com.sagiadinos.garlic.launcher.deepstandby

import android.content.Context
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration

class StandbyFactory(private val configuration: MainConfiguration, private val context: Context) {
    fun determinePlayerModel(): AbstractBaseStandby? =
        if (android.os.Build.MODEL.orEmpty().startsWith("BT-") && configuration.isDeviceRooted()) {
            ChristiansenPlayer(configuration, context)
        } else null
}
