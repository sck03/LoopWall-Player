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

package com.sagiadinos.garlic.launcher.receiver;

import android.content.IntentFilter;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.os.Build;
import com.sagiadinos.garlic.launcher.MainActivity;

public class ReceiverManager
{
    private final MainActivity MyMainActivity;
    private InForegroundReceiver MyPlayerNotInForegroundReceiver = null;
    private PlayerClosedReceiver MyPlayerClosedReceiver = null;

    public ReceiverManager(MainActivity ma)
    {
        MyMainActivity = ma;
    }

    public void registerAllReceiver()
    {
        MyPlayerNotInForegroundReceiver =  new InForegroundReceiver();
        MyPlayerNotInForegroundReceiver.setMyActivity(MyMainActivity);
        registerInternalReceiver(
                MyPlayerNotInForegroundReceiver,
                createIntentFilter("InForegroundReceiver")
        );

        MyPlayerClosedReceiver =  new PlayerClosedReceiver();
        MyPlayerClosedReceiver.setMyActivity(MyMainActivity);
        registerInternalReceiver(
                MyPlayerClosedReceiver,
                createIntentFilter("PlayerClosedReceiver")
        );

    }

    private void registerInternalReceiver(BroadcastReceiver receiver, IntentFilter filter)
    {
        String permission = "com.sagiadinos.garlic.launcher.permission.CONTROL";
        if (Build.VERSION.SDK_INT >= 33)
            MyMainActivity.registerReceiver(receiver, filter, permission, null, Context.RECEIVER_NOT_EXPORTED);
        else
            MyMainActivity.registerReceiver(receiver, filter, permission, null);
    }

    public void unregisterAllReceiver()
    {
        if (MyPlayerNotInForegroundReceiver == null)
            return;

        MyMainActivity.unregisterReceiver(MyPlayerNotInForegroundReceiver);
        MyMainActivity.unregisterReceiver(MyPlayerClosedReceiver);
        // a second call must not unregister again, Android would throw
        MyPlayerNotInForegroundReceiver = null;
        MyPlayerClosedReceiver          = null;
    }

    private IntentFilter createIntentFilter(String action_name)
    {
        return new IntentFilter("com.sagiadinos.garlic.launcher.receiver." + action_name);
    }
}
