package com.sagiadinos.garlic.player.java

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import com.sagiadinos.garlic.player.R

class ManagementDialog(activity: Activity, private val control: ManagementController) {
    private val ui = Dialogs.scaled(activity)
    private val form = Dialogs.column(ui)
    private val accent = Color.rgb(128, 222, 234)
    private val theme = android.R.style.Theme_Material_Dialog_Alert
    private fun dp(value: Int) = Math.round(ui.resources.displayMetrics.density * value)
    private fun label() = TextView(ui).apply {
        textSize = 16f
        setPadding(0, dp(4), 0, dp(4))
        form.addView(this)
    }
    private fun button(title: Int, action: () -> Unit) = Button(ui).apply {
        minHeight = dp(48)
        setText(title)
        setOnClickListener { action() }
        form.addView(this)
    }

    init { label().setText(R.string.management_intro) }
    private val address = label().apply { setTextColor(accent) }
    private val portLabel = label().apply { setText(R.string.management_port) }
    private val port = EditText(ui).apply {
        id = View.generateViewId()
        portLabel.labelFor = id
        minHeight = dp(48)
        isSingleLine = true
        inputType = InputType.TYPE_CLASS_NUMBER
        setText(control.port.toString())
        form.addView(this)
    }
    private val error = label().apply { setTextColor(Color.rgb(255, 140, 130)) }
    private val toggle = button(R.string.management_off) {
        val number = port.text.toString().toIntOrNull()
        when {
            control.server?.open == true -> control.disable()
            number == null || number !in 1024..65535 -> port.error = ui.getString(R.string.management_bad_port)
            else -> control.enable(number)
        }
        refresh()
    }
    private val status = label()
    private val fingerprint = label()
    private val pairing = label().apply { textSize = 24f; setTextColor(accent) }
    private val expiry = label().apply { setText(R.string.management_expiry) }
    private val generate = button(R.string.management_pair) { control.server?.beginPairing(); refresh() }
    private val revoke = button(R.string.management_revoke) {
        AlertDialog.Builder(ui, theme).setMessage(R.string.management_warning)
            .setPositiveButton(R.string.management_revoke) { _, _ -> control.revoke() }
            .setNegativeButton(R.string.action_cancel, null).show()
    }
    private val update = Runnable { refresh() }
    private val dialog = AlertDialog.Builder(ui, theme).setTitle(R.string.menu_management)
        .setView(ScrollView(ui).apply { addView(form) }).setPositiveButton(R.string.action_close, null)
        .create().apply {
            setOnDismissListener {
                address.removeCallbacks(update)
                control.server?.access?.cancelPairing()
            }
            window?.apply {
                addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
            }
        }

    fun show() {
        dialog.show()
        Dialogs.finish(dialog, ui, 560)
        toggle.requestFocus()
        refresh()
    }

    fun dismiss() = dialog.dismiss()

    private fun View.visible(condition: Boolean) { visibility = if (condition) View.VISIBLE else View.GONE }

    private fun refresh() {
        address.removeCallbacks(update)
        if (!dialog.isShowing) return
        val server = control.server?.takeIf { it.open }
        val open = server != null
        val paired = server?.access?.paired == true
        val busy = control.busy
        val code = server?.access?.code().orEmpty()
        address.text = ui.getString(R.string.management_address, control.addresses.ifBlank { "—" })
        error.text = control.error
        error.visible(control.error.isNotEmpty())
        port.isEnabled = !open && !busy
        toggle.isEnabled = !busy
        toggle.setText(when {
            busy -> R.string.management_busy
            open -> R.string.management_on
            else -> R.string.management_off
        })
        generate.visible(open)
        generate.isEnabled = !busy
        revoke.visible(paired)
        revoke.isEnabled = !busy
        status.visible(open)
        status.setText(if (paired) R.string.management_paired else R.string.management_unpaired)
        fingerprint.visible(open)
        if (open) fingerprint.text = ui.getString(R.string.management_fingerprint,
            control.fingerprint.uppercase().chunked(8).joinToString("  "))
        pairing.visible(code.isNotEmpty())
        expiry.visible(code.isNotEmpty())
        pairing.text = if (code.isEmpty()) "" else ui.getString(R.string.management_code, code)
        address.postDelayed(update, 500)
    }
}
