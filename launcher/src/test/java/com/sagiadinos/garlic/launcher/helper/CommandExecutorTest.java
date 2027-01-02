package com.sagiadinos.garlic.launcher.helper;

import android.content.ComponentName;
import android.content.Context;

import com.sagiadinos.garlic.launcher.testutil.FakeSharedPreferences;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedConstruction;
import org.mockito.MockedStatic;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockConstruction;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

/**
 * Dispatch of the commands. The single commands are tested in CommandReceiverTest,
 * which uses the CommandExecutor too.
 */
class CommandExecutorTest
{
    Context ContextMocked;

    @BeforeEach
    void setUp()
    {
        ContextMocked = mock(Context.class);
        FakeSharedPreferences.attachTo(ContextMocked);
    }

    @Test
    void nullCommandIsRejected()
    {
        assertFalse(new CommandExecutor(ContextMocked).execute(null, null, null));
        verify(ContextMocked, never()).getSystemService(anyString());
    }

    @Test
    void unknownCommandIsRejected()
    {
        assertFalse(new CommandExecutor(ContextMocked).execute("format_disk", "t1", null));
        verify(ContextMocked, never()).getSystemService(anyString());
    }

    @Test
    void unavailableRebootReportsAborted()
    {
        try (MockedStatic<TaskExecutionReport> report = mockStatic(TaskExecutionReport.class);
             MockedStatic<DeviceOwner> ignoredOwner = mockStatic(DeviceOwner.class);
             MockedConstruction<ComponentName> ignored = mockConstruction(ComponentName.class))
        {
            assertFalse(new CommandExecutor(ContextMocked).execute("reboot", null, null));

            report.verify(() -> TaskExecutionReport.append("", "aborted"), times(1));
        }
    }
    @Test
    void unsupportedStandbyAndLockFailureAreRejected() {
        assertFalse(new CommandExecutor(ContextMocked).execute("deep_standby", null, "3600"));
        var dpm = mock(android.app.admin.DevicePolicyManager.class);
        var power = mock(android.os.PowerManager.class);
        var wake = mock(android.os.PowerManager.WakeLock.class);
        when(ContextMocked.getSystemService(Context.DEVICE_POLICY_SERVICE)).thenReturn(dpm);
        when(ContextMocked.getSystemService(Context.POWER_SERVICE)).thenReturn(power);
        when(power.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "Launcher:WakeLockTag")).thenReturn(wake);
        when(wake.isHeld()).thenReturn(true);
        when(dpm.isAdminActive(org.mockito.ArgumentMatchers.any())).thenReturn(true);
        when(dpm.setKeyguardDisabled(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(true))).thenReturn(true);
        org.mockito.Mockito.doThrow(new SecurityException()).when(dpm).lockNow();
        try (var ignored = mockConstruction(ComponentName.class)) {
            assertFalse(new CommandExecutor(ContextMocked).execute("screen_off", null, null));
            verify(wake).release();
        }
    }
}
