package com.sagiadinos.garlic.player.java;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Environment;
import android.os.Handler;
import android.util.Log;

import java.io.File;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Lifecycle is bound to the running Player. Closing the port leaves the local return timer alive. */
final class ManagementController implements AutoCloseable
{
    static final int PORT = 19876;
    private static final String TAG = "LoopWall-LAN";
    private final Activity activity;
    private final Handler ui;
    private final ProgramLibrary.Player player;
    private final SharedPreferences preferences;
    private final ScheduledExecutorService control = Executors.newSingleThreadScheduledExecutor();
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean stopped;
    private volatile ProgramLibrary library;
    private volatile ManagementServer server;
    private volatile ManagementIdentity identity;
    private volatile boolean busy;
    private volatile String error = "";
    private volatile String addresses = "";
    private ManagementDialog dialog;

    private final ProgramLibrary.State state = new ProgramLibrary.State() {
        @Override public String get(String key) { return preferences.getString(key, ""); }
        @Override public void set(String key, String value) throws IOException
        {
            SharedPreferences.Editor editor = preferences.edit();
            if (value.isEmpty()) editor.remove(key); else editor.putString(key, value);
            if (!editor.commit())
                throw new IOException("无法保存节目设置");
        }
    };

    ManagementController(Activity activity, Handler ui, ProgramLibrary.Player player)
    {
        this.activity = activity;
        this.ui = ui;
        this.player = player;
        preferences = activity.getSharedPreferences("loopwall-management", Context.MODE_PRIVATE);
        ManagementProvisioning.active.set(this);
        control.execute(() -> {
            try
            {
                initialize();
                if (preferences.getBoolean("enabled", false))
                    start(port());
            }
            catch (Exception failure) { error = "节目存储不可用，请检查广告机存储"; }
        });
        timer.scheduleWithFixedDelay(this::tick, 1, 2, TimeUnit.SECONDS);
    }

    private void initialize() throws Exception
    {
        if (library != null)
            return;
        File base = activity.getExternalFilesDir(null);
        if (base == null)
            throw new IOException("本机存储暂不可用");
        ProgramFiles storage = new ProgramFiles(new File(base, "loopwall-programs"));
        storage.cleanInterruptedTransfers();
        File old = new File(Environment.getExternalStorageDirectory(), "garlic-player");
        library = new ProgramLibrary(storage, old, state, new ProgramLibrary.Player() {
            @Override public String current() throws Exception { return onUi(player::current); }
            @Override public void select(String uri) throws Exception
            {
                onUi(() -> {
                    player.select(uri);
                    if (dialog != null) dialog.dismiss();
                    return null;
                });
            }
        });
    }

    private <T> T onUi(Callable<T> call) throws Exception
    {
        FutureTask<T> task = new FutureTask<>(() -> {
            if (stopped || activity.isFinishing())
                throw new IOException("播放器已退出");
            return call.call();
        });
        if (stopped || !ui.post(task))
            throw new IOException("播放器已退出");
        try { return task.get(12, TimeUnit.SECONDS); }
        finally { task.cancel(false); }
    }

    private void tick()
    {
        try
        {
            if (!stopped && library != null)
                library.tick(System.currentTimeMillis());
        }
        catch (Exception failure) { Log.w(TAG, "Could not restore the previous program, will retry"); }
    }

    void show()
    {
        if (stopped) return;
        if (dialog != null) dialog.dismiss();
        dialog = new ManagementDialog(activity, this);
        dialog.show();
        control.execute(() -> {
            StringBuilder result = new StringBuilder();
            try
            {
                for (NetworkInterface nic : Collections.list(NetworkInterface.getNetworkInterfaces()))
                    for (InetAddress address : Collections.list(nic.getInetAddresses()))
                        if (address instanceof Inet4Address && !address.isLoopbackAddress() && !address.isLinkLocalAddress())
                        {
                            if (result.length() > 0) result.append("  /  ");
                            result.append(address.getHostAddress());
                        }
            }
            catch (Exception ignored) { }
            addresses = result.toString();
        });
    }

    String addresses() { return addresses; }
    String error() { return error; }
    boolean busy() { return busy; }
    int port() { return preferences.getInt("port", PORT); }
    ManagementServer server() { return server; }
    String fingerprint() { return identity != null ? identity.fingerprint : ""; }

    private void start(int port)
    {
        busy = true;
        error = "";
        try
        {
            initialize();
            if (identity == null)
                identity = new ManagementIdentity();
            if (stopped) return;
            ManagementServer next = new ManagementServer(identity.context, port, library, state);
            if (stopped || !preferences.edit().putInt("port", port).putBoolean("enabled", true).commit())
            {
                next.close();
                throw new IOException("无法保存端口");
            }
            server = next;
            if (stopped) next.close();
        }
        catch (Exception failure)
        {
            String kind = failure.getClass().getSimpleName();
            Log.w(TAG, "LAN startup failed (" + kind + ")");
            error = identity == null ? "无法初始化设备存储或 TLS 证书（" + kind + "）" : "端口不可用，请检查是否被占用（" + kind + "）";
        }
        finally { busy = false; }
    }

    void enable(int port)
    {
        if (busy || server != null && server.open()) return;
        busy = true;
        control.execute(() -> start(port));
    }

    String provision(int port, String digest, boolean replace) throws Exception
    {
        return control.submit(() -> {
            if (stopped) return "not_running";
            if (!replace && !state.get(ManagementServer.AUTH).isEmpty()) return "paired";
            if (server != null && server.open() && server.port() != port) return "port_" + server.port();
            if (server == null || !server.open()) start(port);
            if (server == null || !server.open() || stopped) return "unavailable";
            server.grant(digest, null);
            return identity.fingerprint;
        }).get(20, TimeUnit.SECONDS);
    }

    void disable()
    {
        busy = true;
        control.execute(() -> {
            if (server != null) server.close();
            server = null;
            error = preferences.edit().putBoolean("enabled", false).commit() ? "" : "无法保存端口设置";
            busy = false;
        });
    }

    void revoke()
    {
        busy = true;
        control.execute(() -> {
            try
            {
                if (server != null) server.revoke();
                error = "";
            }
            catch (IOException failure) { error = "无法撤销授权，请关闭端口"; }
            finally { busy = false; }
        });
    }

    @Override public void close()
    {
        stopped = true;
        ManagementProvisioning.active.compareAndSet(this, null);
        if (dialog != null) dialog.dismiss();
        timer.shutdownNow();
        control.execute(() -> { if (server != null) server.close(); });
        control.shutdown();
    }
}
