/*
 garlic-launcher: Android Launcher for the Digital Signage Software garlic-player

 Copyright (C) 2020 Nikolaos Sagiadinos <ns@smil-control.com>
 This file is part of the garlic-launcher source code

 This program is free software: you can redistribute it and/or  modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

package com.sagiadinos.garlic.launcher

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.WindowManager
import android.widget.CheckBox
import android.widget.EditText
import android.widget.NumberPicker
import android.widget.TextView
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.PasswordHasher
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.dialogs.NumberPickerDialog
import com.sagiadinos.garlic.launcher.helper.AppPermissions
import com.sagiadinos.garlic.launcher.helper.ShellExecute
import com.sagiadinos.garlic.launcher.services.HUD

@Suppress("DEPRECATION", "UNUSED_PARAMETER")
class ActivityConfigAdmin : Activity(), NumberPicker.OnValueChangeListener {
    private lateinit var config: MainConfiguration
    private lateinit var information: TextView
    private lateinit var delayLabel: TextView
    private lateinit var ownBackButton: CheckBox
    private lateinit var rebootAfterInstall: CheckBox
    private lateinit var skipDelayOnBoot: CheckBox
    private lateinit var enablePassword: CheckBox
    private lateinit var servicePassword: EditText
    private lateinit var contentUrl: EditText
    private var passwordChanged = false
    private var delaySeconds = 5

    private fun <T : View> view(id: Int): T = checkNotNull(findViewById<T>(id))

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_config_admin)
        config = MainConfiguration(SharedPreferencesModel(this))
        ownBackButton = view(R.id.cbOwnBackButton)
        enablePassword = view(R.id.cbActiveServicePassword)
        servicePassword = view(R.id.editServicePassword)
        information = view(R.id.textViewInformation)
        contentUrl = view(R.id.editContentUrl)
        delayLabel = view(R.id.editPlayerStartDelay)
        rebootAfterInstall = view(R.id.cbRebootAfterInstall)
        skipDelayOnBoot = view(R.id.cbNoPlayerStartDelayAfterBoot)
        contentUrl.setText(config.getSmilIndex())
        delaySeconds = savedInstanceState?.getInt("loopwall.player_delay", config.getPlayerStartDelay())
            ?: config.getPlayerStartDelay()
        passwordChanged = savedInstanceState?.getBoolean("loopwall.password_changed") == true
        delayLabel.text = getString(R.string.start_delay_text, delaySeconds.toString())
        rebootAfterInstall.isChecked = config.hasRebootAfterInstall()
        skipDelayOnBoot.isChecked = config.hasNoPlayerStartDelayAfterBoot()

        val permissions = AppPermissions(this, config, ShellExecute(Runtime.getRuntime()))
        val overlay = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))
        val available = config.isDeviceRooted() && permissions.verifyOverlayPermissions(overlay)
        ownBackButton.visibility = if (available) View.VISIBLE else View.GONE
        ownBackButton.isEnabled = available
        ownBackButton.isChecked = available && config.hasOwnBackButton()
        enablePassword.isChecked = config.hasActiveServicePassword()
        prepareVisibilityOfEditServicePassword(enablePassword.isChecked)
        servicePassword.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun afterTextChanged(s: Editable?) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (before > 0 || count > 0) passwordChanged = true
            }
        })
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putInt("loopwall.player_delay", delaySeconds)
        outState.putBoolean("loopwall.password_changed", passwordChanged)
        super.onSaveInstanceState(outState)
    }

    fun saveAndClose(view: View?) {
        val password = servicePassword.text.toString()
        val enabled = enablePassword.isChecked
        val updating = enabled && (passwordChanged || !config.hasActiveServicePassword())
        if (updating && password.isEmpty()) {
            information.setText(R.string.missing_password)
            information.visibility = View.VISIBLE
            return
        }
        information.visibility = View.INVISIBLE
        if (updating) config.setServicePassword(password, PasswordHasher())
        config.toggleActiveServicePassword(enabled)
        config.toggleOwnBackButton(ownBackButton.isChecked)
        val service = Intent(this, HUD::class.java)
        if (ownBackButton.isChecked) startService(service) else stopService(service)
        config.storePlayerStartDelay(delaySeconds.coerceIn(5, 300))
        config.toogleRebootAfterInstall(rebootAfterInstall.isChecked)
        config.toggleNoPlayerStartDelayAfterBoot(skipDelayOnBoot.isChecked)
        config.storeSmilIndex(contentUrl.text.toString().trim())
        finish()
    }

    fun closeActivity(view: View?) = finish()

    fun onServicePassWordClicked(view: View?) {
        prepareVisibilityOfEditServicePassword(enablePassword.isChecked)
    }

    fun prepareVisibilityOfEditServicePassword(checked: Boolean) {
        servicePassword.visibility = if (checked) View.VISIBLE else View.GONE
    }

    override fun onValueChange(picker: NumberPicker?, oldValue: Int, newValue: Int) {
        delaySeconds = newValue
        delayLabel.text = getString(R.string.start_delay_text, newValue.toString())
    }

    fun onClickPlayerStartDelay(view: View?) {
        val dialog = NumberPickerDialog()
        dialog.valueChangeListener = this
        dialog.show(fragmentManager, "loopwall.start_delay")
    }
}
