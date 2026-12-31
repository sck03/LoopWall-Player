package com.sagiadinos.garlic.player.java;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Color;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.sagiadinos.garlic.player.R;

import java.util.Locale;

final class ManagementDialog
{
    private final ManagementController control;
    private final Context ui;
    private final AlertDialog dialog;
    private final TextView address, error, fingerprint, status, pairing, expiry;
    private final Button toggle, generate, revoke;
    private final EditText port;
    private final Runnable refresh = this::refresh;

    ManagementDialog(Activity activity, ManagementController control)
    {
        this.control = control;
        ui = Dialogs.scaled(activity);
        LinearLayout form = Dialogs.column(ui);
        label(form).setText(R.string.management_intro);
        address = label(form);
        address.setTextColor(Color.rgb(128, 222, 234));
        label(form).setText(R.string.management_port);
        port = new EditText(ui);
        port.setSingleLine();
        port.setInputType(InputType.TYPE_CLASS_NUMBER);
        port.setText(Integer.toString(control.port()));
        form.addView(port);
        error = label(form);
        error.setTextColor(Color.rgb(255, 140, 130));
        toggle = button(form, R.string.management_off);
        toggle.setOnClickListener(v -> {
            ManagementServer server = control.server();
            if (server != null && server.open())
                control.disable();
            else
            {
                int number = 0;
                try { number = Integer.parseInt(port.getText().toString()); }
                catch (NumberFormatException ignored) { }
                if (number < 1024 || number > 65535)
                {
                    port.setError(ui.getString(R.string.management_bad_port));
                    return;
                }
                control.enable(number);
            }
            refresh();
        });
        status = label(form);
        fingerprint = label(form);
        pairing = label(form);
        pairing.setTextSize(24);
        pairing.setTextColor(Color.rgb(128, 222, 234));
        expiry = label(form);
        expiry.setText(R.string.management_expiry);
        generate = button(form, R.string.management_pair);
        generate.setOnClickListener(v -> {
            ManagementServer server = control.server();
            if (server != null) server.beginPairing();
            refresh();
        });
        revoke = button(form, R.string.management_revoke);
        revoke.setOnClickListener(v -> new AlertDialog.Builder(ui, android.R.style.Theme_Material_Dialog_Alert)
            .setMessage(R.string.management_warning)
            .setPositiveButton(R.string.management_revoke, (d, w) -> control.revoke())
            .setNegativeButton(R.string.action_cancel, null).show());
        ScrollView scroll = new ScrollView(ui);
        scroll.addView(form);
        dialog = new AlertDialog.Builder(ui, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle(R.string.menu_management).setView(scroll).setPositiveButton(R.string.action_close, null).create();
        dialog.setOnDismissListener(d -> {
            address.removeCallbacks(refresh);
            ManagementServer server = control.server();
            if (server != null) server.cancelPairing();
        });
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
    }

    private TextView label(LinearLayout parent)
    {
        TextView value = new TextView(ui);
        value.setTextSize(15);
        value.setPadding(0, 6, 0, 6);
        parent.addView(value);
        return value;
    }

    private Button button(LinearLayout parent, int text)
    {
        Button button = new Button(ui);
        button.setText(text);
        parent.addView(button);
        return button;
    }

    void show()
    {
        dialog.show();
        Dialogs.finish(dialog, ui, 560);
        toggle.requestFocus();
        refresh();
    }

    void dismiss() { dialog.dismiss(); }

    private void refresh()
    {
        address.removeCallbacks(refresh);
        if (!dialog.isShowing()) return;
        ManagementServer server = control.server();
        boolean open = server != null && server.open();
        boolean paired = open && server.paired();
        boolean busy = control.busy();
        String code = open ? server.code() : "";
        address.setText(ui.getString(R.string.management_address, control.addresses().isEmpty() ? "—" : control.addresses()));
        error.setText(control.error());
        error.setVisibility(control.error().isEmpty() ? View.GONE : View.VISIBLE);
        port.setEnabled(!open && !busy);
        toggle.setEnabled(!busy);
        toggle.setText(busy ? R.string.management_busy : open ? R.string.management_on : R.string.management_off);
        generate.setVisibility(open ? View.VISIBLE : View.GONE);
        generate.setEnabled(!busy);
        revoke.setVisibility(paired ? View.VISIBLE : View.GONE);
        status.setVisibility(open ? View.VISIBLE : View.GONE);
        status.setText(paired ? R.string.management_paired : R.string.management_unpaired);
        fingerprint.setVisibility(open ? View.VISIBLE : View.GONE);
        if (open)
            fingerprint.setText(ui.getString(R.string.management_fingerprint,
                control.fingerprint().substring(0, 24).toUpperCase(Locale.ROOT).replaceAll("(.{4})(?!$)", "$1 ")));
        pairing.setVisibility(code.isEmpty() ? View.GONE : View.VISIBLE);
        expiry.setVisibility(pairing.getVisibility());
        pairing.setText(code.isEmpty() ? "" : ui.getString(R.string.management_code, code));
        address.postDelayed(refresh, 500);
    }
}
