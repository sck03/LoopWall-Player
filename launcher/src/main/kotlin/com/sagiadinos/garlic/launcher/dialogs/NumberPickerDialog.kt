package com.sagiadinos.garlic.launcher.dialogs

import android.app.AlertDialog
import android.app.Dialog
import android.app.DialogFragment
import android.os.Bundle
import android.widget.NumberPicker
import com.sagiadinos.garlic.launcher.R
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel

@Suppress("DEPRECATION")
class NumberPickerDialog : DialogFragment() {
    var valueChangeListener: NumberPicker.OnValueChangeListener? = null

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val host = checkNotNull(activity)
        val config = MainConfiguration(SharedPreferencesModel(host))
        val picker = NumberPicker(host).apply {
            minValue = 5
            maxValue = 300
            value = config.getPlayerStartDelay().coerceIn(minValue, maxValue)
        }
        return AlertDialog.Builder(host)
            .setTitle(R.string.choose_delay_title)
            .setMessage(R.string.choose_delay_message)
            .setPositiveButton(R.string.confirm) { _, _ ->
                val listener = valueChangeListener ?: activity as? NumberPicker.OnValueChangeListener
                listener?.onValueChange(picker, config.getPlayerStartDelay(), picker.value)
            }
            .setNegativeButton(R.string.cancel, null)
            .setView(picker)
            .create()
    }
}
