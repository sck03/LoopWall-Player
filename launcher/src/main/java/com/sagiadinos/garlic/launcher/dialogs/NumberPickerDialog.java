package com.sagiadinos.garlic.launcher.dialogs;

import android.app.AlertDialog;
import android.app.Dialog;
import android.app.DialogFragment;
import android.content.DialogInterface;
import android.os.Bundle;
import android.widget.NumberPicker;
import com.sagiadinos.garlic.launcher.R;

import com.sagiadinos.garlic.launcher.configuration.MainConfiguration;
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel;

// android.app.DialogFragment is deprecated; the AndroidX replacement would add a dependency
@SuppressWarnings("deprecation")
public class NumberPickerDialog extends DialogFragment
{
    MainConfiguration MyMainConfiguration;
    private NumberPicker.OnValueChangeListener valueChangeListener;

    @Override
    public Dialog onCreateDialog(Bundle savedInstanceState)
    {
        MyMainConfiguration      = new MainConfiguration(new SharedPreferencesModel(getActivity()));

        final NumberPicker numberPicker = new NumberPicker(getActivity());

        numberPicker.setMinValue(5);
        numberPicker.setMaxValue(300);

        AlertDialog.Builder builder = new AlertDialog.Builder(getActivity());
        builder.setTitle(R.string.choose_delay_title);
        builder.setMessage(R.string.choose_delay_message);
        numberPicker.setValue(Math.max(5, Math.min(300, MyMainConfiguration.getPlayerStartDelay())));
        builder.setPositiveButton(R.string.confirm, new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialog, int which)
            {
                NumberPicker.OnValueChangeListener listener = valueChangeListener;
                if (listener == null && getActivity() instanceof NumberPicker.OnValueChangeListener)
                    listener = (NumberPicker.OnValueChangeListener) getActivity();
                if (listener != null)
                    listener.onValueChange(numberPicker, MyMainConfiguration.getPlayerStartDelay(), numberPicker.getValue());
            }
        });

        builder.setNegativeButton(R.string.cancel, new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialog, int which)
            {
            }
        });

        builder.setView(numberPicker);
        return builder.create();
    }

    public NumberPicker.OnValueChangeListener getValueChangeListener()
    {
        return valueChangeListener;
    }

    public void setValueChangeListener(NumberPicker.OnValueChangeListener valueChangeListener)
    {
        this.valueChangeListener = valueChangeListener;
    }
}
