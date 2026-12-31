package com.sagiadinos.garlic.player.java;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;

import java.util.concurrent.atomic.AtomicReference;

/** Authenticated local Android shell only. The Windows-generated secret never enters the shell. */
public final class ManagementProvisioning extends ContentProvider
{
    static final AtomicReference<ManagementController> active = new AtomicReference<>();

    @Override public boolean onCreate() { return true; }

    @Override public Bundle call(String method, String arg, Bundle extras)
    {
        int uid = Binder.getCallingUid();
        if (uid != 2000 && uid != 0) // AID_SHELL, AID_ROOT
            throw new SecurityException("Authorized Android shell required");
        int port = extras == null ? 0 : extras.getInt("port", 0);
        if (!"provision".equals(method) || arg == null || !arg.matches("[a-f0-9]{64}") || port < 1024 || port > 65535)
            throw new IllegalArgumentException("Invalid management request");
        ManagementController controller = active.get();
        Bundle result = new Bundle();
        try
        {
            result.putString("loopwall", controller == null ? "not_running" :
                controller.provision(port, arg, extras.getBoolean("replace", false)));
        }
        catch (Exception failure) { result.putString("loopwall", "unavailable"); }
        return result;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order)
    { throw new UnsupportedOperationException(); }
    @Override public String getType(Uri uri) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args)
    { throw new UnsupportedOperationException(); }
}
