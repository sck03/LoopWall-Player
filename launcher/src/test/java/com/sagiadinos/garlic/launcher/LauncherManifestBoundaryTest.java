package com.sagiadinos.garlic.launcher;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.pm.PermissionInfo;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Guards exported Android entry points rather than only testing direct Java calls. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {25, 35})
public class LauncherManifestBoundaryTest {
    private static final String CONTROL = "com.sagiadinos.garlic.launcher.permission.CONTROL";

    @Test
    public void launcherDoesNotRequestSilentDownloadPermission() throws Exception {
        Context context = RuntimeEnvironment.getApplication();
        String[] requested = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions;
        assertFalse(java.util.Arrays.asList(requested).contains("android.permission.DOWNLOAD_WITHOUT_NOTIFICATION"));
    }

    @Test
    public void legacyCommandsAndInstallerRequireMatchingSigner() throws Exception {
        Context context = RuntimeEnvironment.getApplication();
        PackageManager pm = context.getPackageManager();
        assertEquals(PermissionInfo.PROTECTION_SIGNATURE,
                pm.getPermissionInfo(CONTROL, 0).protectionLevel & PermissionInfo.PROTECTION_MASK_BASE);
        for (String name : new String[]{"CommandReceiver", "InstallAppReceiver"}) {
            android.content.pm.ActivityInfo info = pm.getReceiverInfo(new ComponentName(context,
                    "com.sagiadinos.garlic.launcher.receiver." + name), 0);
            assertTrue(info.exported);
            assertEquals(CONTROL, info.permission);
        }
    }

    @Test
    public void internalReceiversAndWatchdogAreNotExported() throws Exception {
        Context context = RuntimeEnvironment.getApplication();
        PackageManager pm = context.getPackageManager();
        for (String name : new String[]{"PlayerClosedReceiver", "InForegroundReceiver", "ConfigXMLReceiver", "RebootReceiver"})
            assertFalse(pm.getReceiverInfo(new ComponentName(context,
                    "com.sagiadinos.garlic.launcher.receiver." + name), 0).exported);
        assertFalse(pm.getServiceInfo(new ComponentName(context,
                "com.sagiadinos.garlic.launcher.services.WatchDogService"), 0).exported);
    }
}
