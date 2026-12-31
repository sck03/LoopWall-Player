package com.sagiadinos.garlic.launcher.dialogs

import android.app.Dialog
import android.app.DialogFragment
import android.app.TimePickerDialog
import android.os.Bundle
import android.text.format.DateFormat
import java.util.Calendar

@Suppress("DEPRECATION")
class TimePickerDlg : DialogFragment() {
    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val host = checkNotNull(activity)
        val now = Calendar.getInstance()
        return TimePickerDialog(host, host as TimePickerDialog.OnTimeSetListener,
            now.get(Calendar.HOUR_OF_DAY), now.get(Calendar.MINUTE), DateFormat.is24HourFormat(host))
    }
}
