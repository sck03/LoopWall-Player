package com.sagiadinos.garlic.launcher.configuration

import android.content.Context
import com.sagiadinos.garlic.launcher.helper.ShellExecute
import java.io.File
import java.io.IOException

class ConfigApplier(private val context: Context, private val config: MainConfiguration) {
    fun apply(xml: String) = NetworkData().also { apply(ConfigXMLModel(it, config), xml) }

    @Throws(IOException::class)
    fun applyFile(file: File) = NetworkData().also {
        val model = ConfigXMLModel(it, config)
        apply(model, model.readConfigXml(file))
    }

    private fun apply(model: ConfigXMLModel, xml: String) {
        if (!model.parseConfigXml(xml)) throw IOException("Invalid configuration document")
        val system = SystemSettings(context, config, ShellExecute(Runtime.getRuntime()))
        if (model.hasVolume()) {
            config.storeVolume(model.volume)
            system.configMasterVolume(model.volume)
        }
        if (model.hasBrightness()) {
            config.storeBrightness(model.brightness)
            system.configBrightness(model.brightness)
        }
    }
}
