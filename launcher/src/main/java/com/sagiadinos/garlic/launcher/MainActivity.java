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

package com.sagiadinos.garlic.launcher;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.admin.DevicePolicyManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ResolveInfo;
import android.net.ConnectivityManager;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;

import android.os.StatFs;
import android.text.InputType;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import java.util.List;

import com.sagiadinos.garlic.launcher.configuration.SharedPreferencesModel;
import com.sagiadinos.garlic.launcher.helper.DiscSpace;
import com.sagiadinos.garlic.launcher.helper.InfoLine;
import com.sagiadinos.garlic.launcher.helper.Installer;
import com.sagiadinos.garlic.launcher.helper.LauncherCountDownTimer;
import com.sagiadinos.garlic.launcher.helper.NavigationBar;
import com.sagiadinos.garlic.launcher.configuration.PasswordHasher;
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration;
import com.sagiadinos.garlic.launcher.helper.DeviceOwner;
import com.sagiadinos.garlic.launcher.helper.HomeLauncherManager;
import com.sagiadinos.garlic.launcher.helper.KioskManager;
import com.sagiadinos.garlic.launcher.helper.RootChecker;
import com.sagiadinos.garlic.launcher.helper.Screen;
import com.sagiadinos.garlic.launcher.helper.VersionInformation;
import com.sagiadinos.garlic.launcher.receiver.AdminReceiver;
import com.sagiadinos.garlic.launcher.receiver.ReceiverManager;
import com.sagiadinos.garlic.launcher.services.HUD;
import com.sagiadinos.garlic.launcher.services.WatchDogService;


public class MainActivity extends Activity
{
    public enum PlayerState {
        STOPPED,
        WAITING,
        PLAYING
    }
    private PlayerState current_player_state = PlayerState.STOPPED;

    private Button         btToggleServiceMode = null;
    private Button         btStartPlayer = null;
    private TextView       tvInformation   = null;
    private LauncherCountDownTimer PlayerCountDown        = null;
    private DeviceOwner         MyDeviceOwner          = null;
    private MainConfiguration   MyMainConfiguration = null;
    private boolean             managed;
    private boolean             managedReady;
    private boolean             resumed;
    private String              maintenanceAction;
    private long                lastLaunch;
    private int                 quickReturns;
    private ConnectivityManager networkMonitor;
    private KioskManager        MyKiosk               = null;
    private ReceiverManager     MyReceiverManager = null;
    private Screen              MyScreen;
    private ActivityManager     MyActivityManager;
    private DiscSpace           MyDiscSpace  = null;
    private InfoLine            MyInfoLine   = null;

    @Override
    public void onCreate(Bundle savedInstanceState)
    {
        super.onCreate(savedInstanceState);

        setContentView(R.layout.main);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        tvInformation       = findViewById(R.id.tvInformation);
        MyMainConfiguration = new MainConfiguration(new SharedPreferencesModel(this));

        if (MyMainConfiguration.isFirstStart())
            MyMainConfiguration.firstStart(new RootChecker());

        MyMainConfiguration.convertValues();

        // init screen area
        MyScreen = new Screen(getDisplayMetrics());
        MyActivityManager = (ActivityManager)  this.getSystemService(Context.ACTIVITY_SERVICE);

        MyDeviceOwner = new DeviceOwner((DevicePolicyManager) getSystemService(Context.DEVICE_POLICY_SERVICE),
                new ComponentName(this, AdminReceiver.class),
                new ComponentName(this, MainActivity.class),
                new IntentFilter(Intent.ACTION_MAIN)
        );
        // Observe this app's storage only. Player owns its resources and cache;
        // starting the launcher must never remove shared/offline player content.
        String storagePath = getFilesDir().getAbsolutePath();
        MyDiscSpace = new DiscSpace(new StatFs(storagePath), storagePath);
        MyKiosk = new KioskManager(MyDeviceOwner,
                new HomeLauncherManager(this, new Intent(Intent.ACTION_MAIN)),
                this,
                MyMainConfiguration
        );
        PlayerCountDown = new LauncherCountDownTimer(this);

        hideInformationText();
        MyReceiverManager = new ReceiverManager(this);
        MyReceiverManager.registerAllReceiver();
        // A new HOME session starts playback. Rotation must respect an explicit pause.
        if (savedInstanceState == null || savedInstanceState.getBoolean("autoPlay", true))
            current_player_state = PlayerState.WAITING;
        if (savedInstanceState == null)
            readMaintenanceAction(getIntent());
        if (savedInstanceState != null)
        {
            lastLaunch = savedInstanceState.getLong("lastLaunch");
            quickReturns = savedInstanceState.getInt("quickReturns");
        }
        checkForNetwork();
    }

    @Override
    protected void onSaveInstanceState(Bundle state)
    {
        state.putBoolean("autoPlay", current_player_state != PlayerState.STOPPED);
        state.putLong("lastLaunch", lastLaunch);
        state.putInt("quickReturns", quickReturns);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onNewIntent(Intent intent)
    {
        super.onNewIntent(intent);
        readMaintenanceAction(intent);
    }

    private void readMaintenanceAction(Intent intent)
    {
        maintenanceAction = null;
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0)
            return;
        // Do not accept actions or extras supplied to our unprotected MAIN/HOME.
        ComponentName entry = new ComponentName(this, getPackageName() + ".Maintenance");
        if (entry.equals(intent.getComponent()))
            maintenanceAction = intent.getAction();
    }

    private boolean allowOrdinaryMaintenance()
    {
        return !MyDeviceOwner.isDeviceOwner() && (MyActivityManager == null
                || MyActivityManager.getLockTaskModeState() == ActivityManager.LOCK_TASK_MODE_NONE);
    }

    @Override
    protected void onResume()
    {
        super.onResume();
        resumed = true;
        NavigationBar.show(this, MyMainConfiguration, new Intent(this, HUD.class));
        if (MyInfoLine != null)
            MyInfoLine.refreshFreeDiscSpace();

        boolean installed = Installer.isMediaPlayerInstalled(this);
        boolean added = installed && !MyMainConfiguration.isPlayerInstalled();
        MyMainConfiguration.togglePlayerInstalled(installed);
        refreshMode();
        initButtonViews();
        String action = maintenanceAction;
        maintenanceAction = null;
        if (action != null && allowOrdinaryMaintenance())
        {
            if (action.equals(getPackageName() + ".SYSTEM_HOME"))
            {
                openTemporaryHome(null);
                return;
            }
            if (action.equals(getPackageName() + ".PAUSE"))
            {
                stopPlayerRestart();
                displayInformationText(getString(installed ? R.string.maintenance_paused : R.string.no_garlic));
                return;
            }
            if (installed && action.equals(getPackageName() + ".RESUME"))
            {
                quickReturns = 0;
                startGarlicPlayerInstantly(null);
                return;
            }
        }
        if (!installed)
        {
            stopPlayer();
            displayInformationText(getString(R.string.no_garlic));
            return;
        }
        // This activity becomes visible again if Android removes the player task.
        // A deliberate exit is signalled by the signed provider and cancels this timer.
        if (current_player_state == PlayerState.PLAYING)
        {
            quickReturns = SystemClock.elapsedRealtime() - lastLaunch < 10000 ? quickReturns + 1 : 0;
            if (quickReturns >= 3)
            {
                stopPlayer();
                displayInformationText(getString(R.string.recovery_paused));
                return;
            }
            startGarlicPlayerDelayed();
        }
        else if (added || current_player_state == PlayerState.WAITING)
            startGarlicPlayer();
    }

    @Override
    protected void onPause()
    {
        resumed = false;
        PlayerCountDown.cancel();
        super.onPause();
    }

    private void refreshMode()
    {
        managed = MyDeviceOwner.isDeviceOwner();
        if (!managed)
            managedReady = false;
        try
        {
            if (managed && !managedReady)
            {
                MyKiosk.becomeHomeActivity();
                MyDeviceOwner.determinePermittedLockTaskPackages(this);
                managedReady = true;
            }
            if (managed && MyKiosk.isStrictKioskModeActive() && MyActivityManager != null
                    && MyActivityManager.getLockTaskModeState() == ActivityManager.LOCK_TASK_MODE_NONE)
                MyKiosk.pin();
        }
        catch (SecurityException | UnsupportedOperationException | IllegalStateException e)
        {
            managedReady = false;
            Log.w("Launcher", "Device policy not available on this firmware", e);
        }
        TextView mode = findViewById(R.id.tvMode);
        boolean home = MyKiosk.isHomeActivity();
        if (managed && MyKiosk.isTestOnly())
            mode.setText(home ? R.string.test_home : R.string.test_mode);
        else if (managed)
            mode.setText(managedReady && home ? R.string.managed_home : R.string.managed_limited);
        else
            mode.setText(home ? R.string.ordinary_home : R.string.ordinary_mode);
        boolean ordinary = allowOrdinaryMaintenance();
        findViewById(R.id.btTemporaryHome).setVisibility(ordinary ? View.VISIBLE : View.GONE);
        findViewById(R.id.tvHomeHelp).setVisibility(ordinary ? View.VISIBLE : View.GONE);
        boolean testMode = managed && MyKiosk.isTestOnly() && !MyKiosk.isStrictKioskModeActive();
        findViewById(R.id.btHomeSettings).setVisibility(ordinary || testMode ? View.VISIBLE : View.GONE);
    }

    @Override
    protected void onDestroy()
    {
        PlayerCountDown.cancel();
        if (networkMonitor != null)
        {
            try
            {
                networkMonitor.unregisterNetworkCallback(MyInfoLine);
            }
            catch (IllegalArgumentException | SecurityException e)
            {
                Log.w("Launcher", "Network callback already removed or unavailable", e);
            }
        }
        if (MyReceiverManager != null)
        {
            MyReceiverManager.unregisterAllReceiver();
        }
        super.onDestroy();
    }

    @Override
    public boolean onTouchEvent(MotionEvent event)
    {
        if (shouldIgnoreTouchEvent())
            return super.onTouchEvent(event);

        if (isTouchInPermitArea(event))
        {
            stopPlayerAndExitKioskMode();
            launchOtherLauncher();
        }

        return super.onTouchEvent(event);
    }

    private boolean shouldIgnoreTouchEvent()
    {
        return !MyDeviceOwner.isDeviceOwner() ||
                (MyKiosk != null && MyKiosk.isStrictKioskModeActive());
    }

    private boolean isTouchInPermitArea(MotionEvent event)
    {
        return event.getActionMasked() == MotionEvent.ACTION_DOWN &&
                MyScreen.isEventInPermitUIArea((int) event.getX(), (int) event.getY());
    }

    private void stopPlayerAndExitKioskMode()
    {
        stopPlayerRestart();
        if (MyActivityManager != null && MyActivityManager.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE)
            stopLockTask();
    }

    public void openTemporaryHome(View view)
    {
        if (!allowOrdinaryMaintenance()) return;
        stopPlayerRestart();
        launchOtherLauncher();
    }

    private void launchOtherLauncher()
    {
        List<ResolveInfo> homes = Installer.systemHomes(getPackageManager());
        if (homes.isEmpty())
        {
            displayInformationText(getString(R.string.home_unavailable));
            return;
        }
        if (homes.size() == 1)
        {
            launchHome(homes.get(0));
            return;
        }
        String[] labels = new String[homes.size()];
        for (int i = 0; i < homes.size(); i++)
        {
            ResolveInfo home = homes.get(i);
            labels[i] = home.loadLabel(getPackageManager()) + " · " + home.activityInfo.packageName;
        }
        new AlertDialog.Builder(this).setTitle(R.string.choose_system_home)
                .setItems(labels, (dialog, which) -> launchHome(homes.get(which)))
                .setNegativeButton(R.string.cancel, null).show();
    }

    private void launchHome(ResolveInfo resolveInfo)
    {
        ComponentName name = new ComponentName(resolveInfo.activityInfo.packageName, resolveInfo.activityInfo.name);
        Intent intent = new Intent(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_HOME);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        intent.setComponent(name);

        try
        {
            startActivity(intent);
        }
        catch (ActivityNotFoundException | SecurityException e)
        {
            Log.e("Launcher", "Launcher activity not found", e);
            displayInformationText(getString(R.string.home_unavailable));
        }

    }

    private void checkForNetwork()
    {
        initUIElements();
        initInfoLine();

        ConnectivityManager connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivityManager == null)
        {
            Log.e("NetworkCheck", "ConnectivityManager not available");
            return;
        }

        try
        {
            connectivityManager.registerDefaultNetworkCallback(MyInfoLine);
            networkMonitor = connectivityManager;
        }
        catch (RuntimeException e)
        {
            Log.w("Launcher", "Network monitoring unavailable", e);
        }
    }

    private void initUIElements() {
        TextView tvFreeDiscSpace = findViewById(R.id.tvFreeDiscSpace);
        TextView tvIP = findViewById(R.id.tvIP);

        tvIP.setVisibility(View.VISIBLE);
        tvFreeDiscSpace.setVisibility(View.VISIBLE);
    }

    private void initInfoLine()
    {
        TextView tvAppVersion = findViewById(R.id.tvAppVersion);
        TextView tvFreeDiscSpace = findViewById(R.id.tvFreeDiscSpace);
        TextView tvIP = findViewById(R.id.tvIP);

        VersionInformation myVersionInformation = new VersionInformation(this);
        MyInfoLine = new InfoLine(this, myVersionInformation, MyMainConfiguration, MyDiscSpace, tvAppVersion, tvFreeDiscSpace, tvIP);
        MyInfoLine.displayAppInformation();
        MyInfoLine.refreshFreeDiscSpace();
    }


    private void initButtonViews()
    {
        btToggleServiceMode  = findViewById(R.id.btToggleServiceMode);
        btStartPlayer        = findViewById(R.id.btStartPlayer);

        Button btAdminConfiguration = findViewById(R.id.btAdminConfiguration);
        Button btAndroidSettings    = findViewById(R.id.btAndroidSettings);

        if (MyMainConfiguration.isPlayerInstalled())
        {
            btStartPlayer.setVisibility(View.VISIBLE);
            hideInformationText();
        }
        else
        {
            btStartPlayer.setVisibility(View.INVISIBLE);
        }

        toogleServiceModeVisibility();

        if (managed && MyKiosk.isStrictKioskModeActive())
        {
            btStartPlayer.setEnabled(false);
            btToggleServiceMode.setText(R.string.enter_service_mode);
            btAdminConfiguration.setVisibility(View.GONE);
            btAndroidSettings.setVisibility(View.GONE);
        }
        else
        {
            btAdminConfiguration.setVisibility(View.VISIBLE);
            btStartPlayer.setEnabled(true);
            btToggleServiceMode.setText(R.string.enter_strict_mode);
            btAndroidSettings.setVisibility(View.VISIBLE);
        }
    }

    public void setPlayerStatus(PlayerState state)
    {
        current_player_state = state;
        Log.d("PlayerStatus", "Current state set to: " + current_player_state);
    }

    public boolean isPlayerPlaying()
    {
        Log.d("PlayerStatus", "Checking if player is playing. Current state: " + current_player_state);
        return current_player_state == PlayerState.PLAYING;
    }

    public void toggleServiceMode(View view)
    {
        if (!managed)
            return;
        stopPlayerRestart(); // otherwise we start the countdown multiple times when recreate

        final AlertDialog.Builder alert = new AlertDialog.Builder(this);
        alert.setTitle(R.string.service_login_title);
        alert.setMessage(R.string.service_login_message);
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        input.setTextSize(18);
        input.setHint(R.string.service_password);
        alert.setView(input);

        alert.setPositiveButton(R.string.confirm, (dialog, whichButton) ->
        {
            String value = input.getText().toString();
            if (value.isEmpty())
            {
                startGarlicPlayerDelayed();
                return;
            }

            // we need temporary for testing an alternative for those one who forget passwords
            // so we get maybe the device UUID via
            // String alt_password = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
            // or set something own
            // String alt_password = "heidewitzka";

            if (MyMainConfiguration.compareServicePassword(value, new PasswordHasher())/* || value.equals(alt_password)*/)
            {
                if (MyKiosk.isStrictKioskModeActive())
                {
                    MyKiosk.toggleServiceMode(true);
                    btToggleServiceMode.setText(R.string.enter_strict_mode);
                    MyDeviceOwner.deactivateRestrictions();
                    if (MyActivityManager != null && MyActivityManager.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE)
                        MyKiosk.unpin();
                }
                else
                {
                    MyKiosk.toggleServiceMode(false);
                    btToggleServiceMode.setText(R.string.enter_service_mode);
                    MyDeviceOwner.activateRestrictions();
                }
                current_player_state = PlayerState.WAITING;
                recreate();
            }
            else
            {
                displayInformationText(getString(R.string.password_incorrect));
                startGarlicPlayerDelayed();
            }
        });
        alert.setNegativeButton(R.string.cancel, (dialog, which) -> startGarlicPlayerDelayed());
        alert.setOnCancelListener(dialog -> startGarlicPlayerDelayed());
        alert.show();
    }

    public void showAbout(View view)
    {
        LauncherAboutDialog.show(this);
    }

    public void startGarlicPlayer()
    {
         if (MyMainConfiguration.hasNoPlayerStartDelayAfterBoot() && MyMainConfiguration.isJustBooted())
        {
            startGarlicPlayerInstantly(null);
        }
        else
        {
            startGarlicPlayerDelayed();
        }
    }

    public void setBtStartPlayerText(String s)
    {
        btStartPlayer.setText(s);
    }

    public void startGarlicPlayerDelayed()
    {
        if (!MyMainConfiguration.isPlayerInstalled())
        {
            btStartPlayer.setText(R.string.play);
            return;
        }

        current_player_state = PlayerState.WAITING;
        long seconds = Math.max(5, Math.min(300, MyMainConfiguration.getPlayerStartDelay()));
        PlayerCountDown.setCountDown(seconds * 1000L, 1000);
        if (resumed)
            PlayerCountDown.start();

    }

    public void stopPlayer()
    {
        stopPlayerRestart();
    }



    public void handleGarlicPlayerStartTimer(View view)
    {
        if (current_player_state == PlayerState.WAITING)
        {
            if (PlayerCountDown != null)
            {
                stopPlayerRestart();
                displayInformationText(getString(R.string.maintenance_paused));
            }
        }
        else
        {
            quickReturns = 0;
            startGarlicPlayerInstantly(view);
        }
    }

    public void configAdmin(View view)
    {
        stopPlayerRestart();
        startActivity(new Intent(this, ActivityConfigAdmin.class));
    }

    public void openAndroidSettings(View view)
    {
        stopPlayerRestart();
        openSettings(Settings.ACTION_SETTINGS);
    }

    public void openHomeSettings(View view)
    {
        stopPlayerRestart();
        if (!openSettings(Settings.ACTION_HOME_SETTINGS))
            openSettings(Settings.ACTION_SETTINGS);
    }

    private boolean openSettings(String action)
    {
        try
        {
            startActivityForResult(new Intent(action), 0);
            return true;
        }
        catch (ActivityNotFoundException | SecurityException e)
        {
            displayInformationText(getString(R.string.settings_unavailable));
            return false;
        }
    }

    public void startGarlicPlayerInstantly(View view)
    {
        if (!resumed)
            return;
        PlayerCountDown.cancel();
        MyMainConfiguration.toggleJustBooted(false);
        String package_name = DeviceOwner.PLAYER_PACKAGE_NAME;
        Intent intent = getPackageManager().getLaunchIntentForPackage(package_name);
        if (intent == null)
            intent = getPackageManager().getLeanbackLaunchIntentForPackage(package_name);
        if (intent == null)
        {
            stopPlayer();
            displayInformationText(getString(R.string.player_missing, package_name));
            return;
        }
        try
        {
            hideInformationText();
            NavigationBar.hide(this, MyMainConfiguration, new Intent(this, HUD.class));
            startActivity(intent);
            lastLaunch = SystemClock.elapsedRealtime();
            current_player_state = PlayerState.PLAYING;
        }
        catch (ActivityNotFoundException | SecurityException | IllegalStateException e)
        {
            Log.w("Launcher", "Unable to launch player", e);
            stopPlayer();
            NavigationBar.show(this, MyMainConfiguration, new Intent(this, HUD.class));
            displayInformationText(getString(R.string.player_unavailable));
            return;
        }
        // Background service restrictions must not turn a successful launch into a failure.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O)
        {
            try
            {
                startService(new Intent(this, WatchDogService.class));
            }
            catch (SecurityException | IllegalStateException e)
            {
                Log.w("Launcher", "Legacy watchdog unavailable, relying on HOME", e);
            }
        }
    }

    private void stopPlayerRestart()
    {
        current_player_state   = PlayerState.STOPPED;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O)
            stopService(new Intent(this, WatchDogService.class));
        PlayerCountDown.cancel();

        if (btStartPlayer != null) // prevent crash if exit launcher without rights
            btStartPlayer.setText(R.string.play);
    }

    private void toogleServiceModeVisibility()
    {
        if (managed && MyMainConfiguration.hasActiveServicePassword())
        {
            btToggleServiceMode.setVisibility(View.VISIBLE);
        }
        else
        {
            btToggleServiceMode.setVisibility(View.GONE);
        }
    }

    private void displayInformationText(String error_text)
    {
        tvInformation.setText(error_text);
        tvInformation.setVisibility(View.VISIBLE);
    }

    private void hideInformationText()
    {
        tvInformation.setText("");
        tvInformation.setVisibility(View.INVISIBLE);
    }

    // getDefaultDisplay/getMetrics are deprecated since API 30; the replacement WindowMetrics does not exist on API 25
    @SuppressWarnings("deprecation")
    private DisplayMetrics getDisplayMetrics()
    {
        DisplayMetrics displayMetrics = new DisplayMetrics();
        getWindowManager().getDefaultDisplay().getMetrics(displayMetrics);
        return displayMetrics;
    }
}
