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
import android.app.ActivityManager
import android.app.AlertDialog
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ResolveInfo
import android.net.ConnectivityManager
import android.os.Build
import android.os.Bundle
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.util.DisplayMetrics
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration
import com.sagiadinos.garlic.launcher.configuration.PasswordHasher
import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel
import com.sagiadinos.garlic.launcher.helper.DeviceOwner
import com.sagiadinos.garlic.launcher.helper.DiscSpace
import com.sagiadinos.garlic.launcher.helper.HomeLauncherManager
import com.sagiadinos.garlic.launcher.helper.InfoLine
import com.sagiadinos.garlic.launcher.helper.Installer
import com.sagiadinos.garlic.launcher.helper.KioskManager
import com.sagiadinos.garlic.launcher.helper.LauncherCountDownTimer
import com.sagiadinos.garlic.launcher.helper.NavigationBar
import com.sagiadinos.garlic.launcher.helper.PlayerRecovery
import com.sagiadinos.garlic.launcher.helper.RootChecker
import com.sagiadinos.garlic.launcher.helper.Screen
import com.sagiadinos.garlic.launcher.helper.VersionInformation
import com.sagiadinos.garlic.launcher.receiver.AdminReceiver
import com.sagiadinos.garlic.launcher.receiver.ReceiverManager
import com.sagiadinos.garlic.launcher.services.HUD
import com.sagiadinos.garlic.launcher.services.WatchDogService

@Suppress("DEPRECATION", "UNUSED_PARAMETER")
class MainActivity : Activity() {
    enum class PlayerState { STOPPED, WAITING, PLAYING }

    private var state = PlayerState.STOPPED
    private lateinit var modeButton: Button
    private lateinit var playButton: Button
    private lateinit var information: TextView
    private lateinit var countdown: LauncherCountDownTimer
    private lateinit var recovery: PlayerRecovery
    private lateinit var owner: DeviceOwner
    private lateinit var config: MainConfiguration
    private lateinit var kiosk: KioskManager
    private lateinit var receivers: ReceiverManager
    private lateinit var screen: Screen
    private lateinit var infoLine: InfoLine
    private var managed = false
    private var managedReady = false
    private var resumed = false
    private var maintenanceAction: String? = null
    private var networkMonitor: ConnectivityManager? = null
    private var activities: ActivityManager? = null

    private fun <T : View> view(id: Int): T = checkNotNull(findViewById<T>(id))

    public override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.main)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        information = view(R.id.tvInformation)
        modeButton = view(R.id.btToggleServiceMode)
        playButton = view(R.id.btStartPlayer)
        config = MainConfiguration(SharedPreferencesModel(this))
        if (config.isFirstStart()) config.firstStart(RootChecker())
        config.convertValues()
        screen = Screen(DisplayMetrics().also { windowManager.defaultDisplay.getMetrics(it) })
        activities = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        owner = DeviceOwner(
            getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager,
            ComponentName(this, AdminReceiver::class.java), ComponentName(this, MainActivity::class.java),
            IntentFilter(Intent.ACTION_MAIN),
        )
        kiosk = KioskManager(owner, HomeLauncherManager(this, Intent(Intent.ACTION_MAIN)), this, config)
        countdown = LauncherCountDownTimer(this)
        hideInformationText()
        receivers = ReceiverManager(this)
        receivers.registerAllReceiver()
        state = when {
            savedInstanceState?.getBoolean("autoPlay", true) == false -> PlayerState.STOPPED
            savedInstanceState?.getBoolean("playing") == true -> PlayerState.PLAYING
            else -> PlayerState.WAITING
        }
        recovery = PlayerRecovery(savedInstanceState?.getLong("lastLaunch") ?: 0L,
            savedInstanceState?.getInt("quickReturns") ?: 0)
        if (savedInstanceState == null) readMaintenanceAction(intent)
        setupInfoLine()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("autoPlay", state != PlayerState.STOPPED)
        outState.putBoolean("playing", state == PlayerState.PLAYING)
        outState.putLong("lastLaunch", recovery.lastLaunch)
        outState.putInt("quickReturns", recovery.quickReturns)
        super.onSaveInstanceState(outState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readMaintenanceAction(intent)
    }

    private fun readMaintenanceAction(intent: Intent?) {
        maintenanceAction = null
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        if (intent.component == ComponentName(this, "$packageName.Maintenance")) maintenanceAction = intent.action
    }

    private fun locked() = (activities?.lockTaskModeState ?: ActivityManager.LOCK_TASK_MODE_NONE) !=
        ActivityManager.LOCK_TASK_MODE_NONE

    private fun allowOrdinaryMaintenance() = !owner.isDeviceOwner() && !locked()

    override fun onResume() {
        super.onResume()
        resumed = true
        NavigationBar.show(this, config, Intent(this, HUD::class.java))
        infoLine.refreshFreeDiscSpace()
        val installed = Installer.isMediaPlayerInstalled(this)
        val added = installed && !config.isPlayerInstalled()
        config.togglePlayerInstalled(installed)
        refreshMode()
        initButtonViews()
        val action = maintenanceAction
        maintenanceAction = null
        if (action != null && allowOrdinaryMaintenance()) {
            when (action) {
                "$packageName.SYSTEM_HOME" -> return openTemporaryHome(null)
                "$packageName.PAUSE" -> {
                    stopPlayer()
                    displayInformationText(getString(if (installed) R.string.maintenance_paused else R.string.no_garlic))
                    return
                }
                "$packageName.RESUME" -> if (installed) return retryManually()
            }
        }
        when {
            !installed -> {
                stopPlayer()
                displayInformationText(getString(R.string.no_garlic))
            }
            recovery.paused -> pauseRecovery()
            state == PlayerState.PLAYING -> {
                recovery.returned(SystemClock.elapsedRealtime())
                startGarlicPlayerDelayed()
            }
            added || state == PlayerState.WAITING -> startGarlicPlayer()
        }
    }

    override fun onPause() {
        resumed = false
        countdown.cancel()
        super.onPause()
    }

    override fun onDestroy() {
        countdown.cancel()
        infoLine.close()
        try {
            networkMonitor?.unregisterNetworkCallback(infoLine)
        } catch (error: RuntimeException) {
            Log.w("Launcher", "Network callback already removed or unavailable", error)
        }
        receivers.unregisterAllReceiver()
        super.onDestroy()
    }

    private fun refreshMode() {
        managed = owner.isDeviceOwner()
        if (!managed) managedReady = false
        try {
            if (managed && !managedReady) {
                kiosk.becomeHomeActivity()
                owner.determinePermittedLockTaskPackages(this)
                managedReady = true
            }
            if (managed && kiosk.isStrictKioskModeActive() && activities != null && !locked()) kiosk.pin()
        } catch (error: RuntimeException) {
            managedReady = false
            Log.w("Launcher", "Device policy not available on this firmware", error)
        }
        val home = kiosk.isHomeActivity()
        val test = managed && kiosk.isTestOnly()
        view<TextView>(R.id.tvMode).setText(when {
            test -> if (home) R.string.test_home else R.string.test_mode
            managed -> if (managedReady && home) R.string.managed_home else R.string.managed_limited
            else -> if (home) R.string.ordinary_home else R.string.ordinary_mode
        })
        val ordinary = allowOrdinaryMaintenance()
        view<View>(R.id.btTemporaryHome).visibility = if (ordinary) View.VISIBLE else View.GONE
        view<View>(R.id.tvHomeHelp).visibility = if (ordinary) View.VISIBLE else View.GONE
        view<View>(R.id.btHomeSettings).visibility =
            if (ordinary || (test && !kiosk.isStrictKioskModeActive())) View.VISIBLE else View.GONE
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (owner.isDeviceOwner() && !kiosk.isStrictKioskModeActive() &&
            event.actionMasked == MotionEvent.ACTION_DOWN &&
            screen.isEventInPermitUIArea(event.x.toInt(), event.y.toInt())) {
            stopPlayer()
            if (locked()) stopLockTask()
            launchOtherLauncher()
        }
        return super.onTouchEvent(event)
    }

    fun openTemporaryHome(view: View?) {
        if (!allowOrdinaryMaintenance()) return
        stopPlayer()
        launchOtherLauncher()
    }

    private fun launchOtherLauncher() {
        val homes = Installer.systemHomes(packageManager)
        when (homes.size) {
            0 -> displayInformationText(getString(R.string.home_unavailable))
            1 -> launchHome(homes.first())
            else -> {
                val labels = homes.map { "${it.loadLabel(packageManager)} · ${it.activityInfo.packageName}" }
                AlertDialog.Builder(this).setTitle(R.string.choose_system_home)
                    .setItems(labels.toTypedArray()) { _, which -> launchHome(homes[which]) }
                    .setNegativeButton(R.string.cancel, null).show()
            }
        }
    }

    private fun launchHome(home: ResolveInfo) {
        val request = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
            component = ComponentName(home.activityInfo.packageName, home.activityInfo.name)
        }
        try {
            startActivity(request)
        } catch (error: RuntimeException) {
            Log.w("Launcher", "Launcher activity not found", error)
            displayInformationText(getString(R.string.home_unavailable))
        }
    }

    private fun setupInfoLine() {
        val disk = view<TextView>(R.id.tvFreeDiscSpace)
        val ip = view<TextView>(R.id.tvIP)
        disk.visibility = View.VISIBLE
        ip.visibility = View.VISIBLE
        val path = filesDir.absolutePath
        infoLine = InfoLine(this, VersionInformation(this), config, DiscSpace(StatFs(path), path),
            view(R.id.tvAppVersion), disk, ip)
        infoLine.displayAppInformation()
        val connectivity = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        try {
            connectivity.registerDefaultNetworkCallback(infoLine)
            networkMonitor = connectivity
        } catch (error: RuntimeException) {
            Log.w("Launcher", "Network monitoring unavailable", error)
        }
    }

    private fun initButtonViews() {
        val installed = config.isPlayerInstalled()
        playButton.visibility = if (installed) View.VISIBLE else View.INVISIBLE
        if (installed) hideInformationText()
        modeButton.visibility = if (managed && config.hasActiveServicePassword()) View.VISIBLE else View.GONE
        val strict = managed && kiosk.isStrictKioskModeActive()
        playButton.isEnabled = !strict
        modeButton.setText(if (strict) R.string.enter_service_mode else R.string.enter_strict_mode)
        val visibility = if (strict) View.GONE else View.VISIBLE
        view<Button>(R.id.btAdminConfiguration).visibility = visibility
        view<Button>(R.id.btAndroidSettings).visibility = visibility
    }

    fun setPlayerStatus(value: PlayerState) { state = value }
    fun isPlayerPlaying() = state == PlayerState.PLAYING

    fun toggleServiceMode(view: View?) {
        if (!managed) return
        stopPlayer()
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            textSize = 18f
            setHint(R.string.service_password)
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.service_login_title)
            .setMessage(R.string.service_login_message)
            .setView(input)
            .setPositiveButton(R.string.confirm) { _, _ ->
                val password = input.text.toString()
                if (password.isNotEmpty() && config.compareServicePassword(password, PasswordHasher())) {
                    val enteringService = kiosk.isStrictKioskModeActive()
                    kiosk.toggleServiceMode(enteringService)
                    if (enteringService) {
                        modeButton.setText(R.string.enter_strict_mode)
                        owner.deactivateRestrictions()
                        if (locked()) kiosk.unpin()
                    } else {
                        modeButton.setText(R.string.enter_service_mode)
                        owner.activateRestrictions()
                    }
                    state = PlayerState.WAITING
                    recreate()
                } else {
                    if (password.isNotEmpty()) displayInformationText(getString(R.string.password_incorrect))
                    startGarlicPlayerDelayed()
                }
            }
            .setNegativeButton(R.string.cancel) { _, _ -> startGarlicPlayerDelayed() }
            .setOnCancelListener { startGarlicPlayerDelayed() }
            .show()
    }

    fun showAbout(view: View?) { LauncherAboutDialog.show(this) }

    fun startGarlicPlayer() {
        if (config.hasNoPlayerStartDelayAfterBoot() && config.isJustBooted()) startGarlicPlayerInstantly(null)
        else startGarlicPlayerDelayed()
    }

    fun setBtStartPlayerText(text: String) { playButton.text = text }

    fun startGarlicPlayerDelayed() {
        if (recovery.paused) return pauseRecovery()
        if (!config.isPlayerInstalled()) {
            playButton.setText(R.string.play)
            return
        }
        state = PlayerState.WAITING
        countdown.setCountDown(recovery.retryDelayMs(config.getPlayerStartDelay()), 1000)
        if (resumed) countdown.start()
    }

    fun stopPlayer() {
        state = PlayerState.STOPPED
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) stopService(Intent(this, WatchDogService::class.java))
        countdown.cancel()
        playButton.setText(R.string.play)
    }

    private fun pauseRecovery() {
        stopPlayer()
        displayInformationText(getString(R.string.recovery_paused))
    }

    private fun retryManually() {
        recovery.reset()
        state = PlayerState.WAITING
        startGarlicPlayerInstantly(null)
    }

    fun handleGarlicPlayerStartTimer(view: View?) {
        if (state == PlayerState.WAITING) {
            stopPlayer()
            displayInformationText(getString(R.string.maintenance_paused))
        } else retryManually()
    }

    fun configAdmin(view: View?) {
        stopPlayer()
        startActivity(Intent(this, ActivityConfigAdmin::class.java))
    }

    fun openAndroidSettings(view: View?) {
        stopPlayer()
        openSettings(Settings.ACTION_SETTINGS)
    }

    fun openHomeSettings(view: View?) {
        stopPlayer()
        if (!openSettings(Settings.ACTION_HOME_SETTINGS)) openSettings(Settings.ACTION_SETTINGS)
    }

    private fun openSettings(action: String) = try {
        startActivityForResult(Intent(action), 0)
        true
    } catch (error: RuntimeException) {
        displayInformationText(getString(R.string.settings_unavailable))
        false
    }

    fun startGarlicPlayerInstantly(view: View?) {
        if (!resumed) return
        // An Android 7 watchdog broadcast can arrive while HOME is still visible.
        // Count this return once, just like onResume, before making another attempt.
        if (state == PlayerState.PLAYING) recovery.returned(SystemClock.elapsedRealtime())
        if (recovery.paused) return pauseRecovery()
        countdown.cancel()
        config.toggleJustBooted(false)
        val player = DeviceOwner.PLAYER_PACKAGE_NAME
        val request = packageManager.getLaunchIntentForPackage(player)
            ?: packageManager.getLeanbackLaunchIntentForPackage(player)
        if (request == null) {
            stopPlayer()
            displayInformationText(getString(R.string.player_missing, player))
            return
        }
        try {
            hideInformationText()
            NavigationBar.hide(this, config, Intent(this, HUD::class.java))
            startActivity(request)
            recovery.launched(SystemClock.elapsedRealtime())
            state = PlayerState.PLAYING
        } catch (error: RuntimeException) {
            Log.w("Launcher", "Unable to launch player", error)
            stopPlayer()
            NavigationBar.show(this, config, Intent(this, HUD::class.java))
            displayInformationText(getString(R.string.player_unavailable))
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            try {
                startService(Intent(this, WatchDogService::class.java))
            } catch (error: RuntimeException) {
                Log.w("Launcher", "Legacy watchdog unavailable, relying on HOME", error)
            }
        }
    }

    private fun displayInformationText(message: String) {
        information.text = message
        information.visibility = View.VISIBLE
    }

    private fun hideInformationText() {
        information.text = ""
        information.visibility = View.INVISIBLE
    }
}
