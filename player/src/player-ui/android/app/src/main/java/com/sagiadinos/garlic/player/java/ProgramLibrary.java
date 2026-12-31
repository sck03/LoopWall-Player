package com.sagiadinos.garlic.player.java;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import static com.sagiadinos.garlic.player.java.ProgramFiles.child;
import static com.sagiadinos.garlic.player.java.ProgramFiles.require;

/** Device-owned program metadata and the single active SMIL. No ADB or Launcher dependency. */
final class ProgramLibrary
{
    interface State
    {
        String get(String key);
        void set(String key, String value) throws IOException;
    }

    interface Player
    {
        String current() throws Exception;
        void select(String uri) throws Exception;
    }

    private static final String PLAN = "returnPlan";
    private final State state;
    private final Player player;
    private final File legacy;
    final ProgramFiles storage;

    ProgramLibrary(ProgramFiles storage, File legacy, State state, Player player)
    {
        this.storage = storage;
        this.legacy = legacy;
        this.state = state;
        this.player = player;
    }

    private static String key(String id) { return "program." + id; }
    private boolean hidden(String id) { return !state.get("hidden." + id).isEmpty(); }

    private static final class Entry
    {
        final String id;
        final File file;
        final boolean managed;

        Entry(String id, File file, boolean managed)
        {
            this.id = id;
            this.file = file;
            this.managed = managed;
        }
    }

    private List<Entry> entries() throws Exception
    {
        List<Entry> result = new ArrayList<>();
        File[] programs = storage.root.listFiles();
        require(programs != null, "节目存储不可用");
        for (File dir : programs)
        {
            String id = dir.getName();
            if (!ProgramFiles.ID.matcher(id).matches() || state.get(key(id)).isEmpty() || !dir.isDirectory() ||
                !dir.getCanonicalFile().equals(dir))
                continue;
            result.add(new Entry(id, new File(dir, "index.smil"), true));
        }
        // Old deployments often share one directory. They can be selected and hidden, never purged.
        File old = legacy.getCanonicalFile();
        File[] files = old.listFiles();
        if (files != null)
            for (File file : files)
                if (file.getName().toLowerCase(Locale.ROOT).endsWith(".smil") && file.isFile() && file.canRead() &&
                    file.getCanonicalFile().equals(file))
                    result.add(new Entry("old-" + ProgramFiles.hash(file.getName()), file, false));
        return result;
    }

    private Entry find(String id) throws Exception
    {
        for (Entry entry : entries())
            if (entry.id.equals(id))
                return entry;
        throw new IOException("节目不存在，请刷新设备列表");
    }

    private String normalized(String uri)
    {
        if (uri.startsWith("file:"))
        {
            try { uri = URI.create(uri).getPath(); }
            catch (IllegalArgumentException ignored) { uri = uri.substring(5).replaceFirst("^/+", "/"); }
        }
        if (uri == null || !new File(uri).isAbsolute() && !uri.startsWith("/"))
            return "";
        if (File.separatorChar == '\\' && uri.matches("^/[A-Za-z]:/.*"))
            uri = uri.substring(1);
        if (uri.startsWith("/sdcard/garlic-player/"))
            uri = new File(legacy, uri.substring("/sdcard/garlic-player/".length())).getPath();
        try { return new File(uri).getCanonicalPath(); }
        catch (IOException ignored) { return uri; }
    }

    private Entry current(String uri) throws Exception
    {
        String path = normalized(uri);
        for (Entry entry : entries())
            if (entry.file.getPath().equals(path))
                return entry;
        return null;
    }

    private JSONObject plan(String uri) throws Exception
    {
        String json = state.get(PLAN);
        if (json.isEmpty())
            return null;
        JSONObject value = new JSONObject(json);
        if (value.getString("temporary").equals(normalized(uri)))
            return value;
        // Manual changes in Player settings, via ADB or another manager take priority.
        if (!uri.isEmpty())
            state.set(PLAN, "");
        return null;
    }

    synchronized void register(JSONObject metadata) throws Exception
    {
        String id = metadata.getString("id");
        try { state.set(key(id), metadata.toString()); }
        catch (IOException error)
        {
            ProgramFiles.erase(child(storage.root, id));
            throw error;
        }
    }

    synchronized JSONObject snapshot() throws Exception
    {
        String uri = player.current();
        String path = normalized(uri);
        JSONObject plan = plan(uri);
        JSONArray programs = new JSONArray();
        for (Entry entry : entries())
        {
            File file = entry.file;
            JSONObject item = entry.managed ? new JSONObject(state.get(key(entry.id))) :
                new JSONObject().put("id", entry.id).put("name", file.getName()).put("bytes", file.length())
                    .put("count", 1).put("createdAt", file.lastModified());
            item.put("index", ProgramFiles.devicePath(file)).put("managed", entry.managed).put("hidden", hidden(entry.id))
                .put("current", file.getPath().equals(path)).put("available", file.isFile() && file.canRead() &&
                     file.getCanonicalFile().equals(file))
                .put("returnTarget", plan != null && entry.id.equals(plan.getString("target")));
            programs.put(item);
        }
        // Do not expose query strings / embedded credentials from a remote CMS address.
        String display = path.isEmpty() && !uri.isEmpty() ? "外部播放地址" : uri;
        return new JSONObject().put("programs", programs).put("currentIndex", display)
            .put("root", ProgramFiles.devicePath(storage.root)).put("freeBytes", storage.root.getUsableSpace())
            .put("deviceTime", System.currentTimeMillis()).put("returnAt", plan == null ? 0 : plan.getLong("at"));
    }

    private void checkPlayable(Entry entry) throws Exception
    {
        require(!hidden(entry.id), "请先从已移除列表恢复这个节目");
        require(entry.file.isFile() && entry.file.canRead() && entry.file.getCanonicalFile().equals(entry.file),
                "节目入口不可用");
        if (!entry.managed)
            return;
        JSONArray files = storage.list(entry.file.getParentFile());
        for (int i = 0; i < files.length(); ++i)
        {
            JSONObject item = files.getJSONObject(i);
            File file = child(entry.file.getParentFile(), item.getString("path"));
            require(file.isFile() && file.length() == item.getLong("size"), "节目素材缺失或大小已改变");
        }
    }

    private void change(String uri, Entry entry) throws Exception
    {
        player.select(uri);
        require(entry.file.getPath().equals(normalized(player.current())), "播放器未确认节目入口，请刷新");
    }

    synchronized void play(String id, long until) throws Exception
    {
        Entry next = find(id);
        checkPlayable(next);
        String uri = player.current();
        JSONObject previous = plan(uri);
        String nextPlan = "";
        if (until != 0)
        {
            require(until > System.currentTimeMillis(), "临时播放结束时间已过，请检查设备时钟");
            Entry before = current(uri);
            require(before != null && !before.id.equals(id), "临时播放前请先选择另一个可恢复的本机节目");
            checkPlayable(before);
            // Replacing an existing temporary program keeps its original return target.
            String target = previous == null ? before.id : previous.getString("target");
            require(!target.equals(id), "要提前切回原节目，请使用立即播放");
            nextPlan = new JSONObject().put("at", until).put("temporary", next.file.getPath())
                .put("target", target).put("uri", previous == null ? uri : previous.getString("uri")).toString();
        }
        state.set(PLAN, nextPlan);
        try { change(next.file.getAbsolutePath(), next); }
        catch (Exception failure)
        {
            state.set(PLAN, previous == null ? "" : previous.toString());
            throw failure;
        }
    }

    synchronized void cancelReturn() throws IOException { state.set(PLAN, ""); }

    /** Runs even with networking disabled. A failed return is retried, including after a restart. */
    synchronized void tick(long now) throws Exception
    {
        if (state.get(PLAN).isEmpty())
            return;
        JSONObject value = plan(player.current());
        if (value == null || now < value.getLong("at"))
            return;
        Entry entry = find(value.getString("target"));
        checkPlayable(entry);
        change(value.getString("uri"), entry);
        state.set(PLAN, "");
    }

    synchronized void remove(String id, boolean purge) throws Exception
    {
        Entry entry = find(id);
        String uri = player.current();
        JSONObject plan = plan(uri);
        require(!entry.file.getPath().equals(normalized(uri)), "请先切换到其他节目");
        require(plan == null || !id.equals(plan.getString("target")), "这是定时切回的节目，请先取消定时");
        if (!purge)
        {
            state.set("hidden." + id, "1");
            return;
        }
        require(entry.managed && ProgramFiles.ID.matcher(id).matches(), "旧节目可能共享素材，只允许从列表移除");
        File dir = child(storage.root, id);
        File trash = child(storage.root, ".trash-" + id);
        require(!trash.exists() && dir.renameTo(trash), "无法移除节目目录");
        state.set(key(id), "");
        state.set("hidden." + id, "");
        ProgramFiles.erase(trash);
    }

    synchronized void restore(String id) throws Exception
    {
        find(id);
        state.set("hidden." + id, "");
    }

    synchronized JSONArray files(String id) throws Exception
    {
        Entry entry = find(id);
        if (entry.managed)
            return storage.list(entry.file.getParentFile());
        require(entry.file.length() <= ProgramFiles.MAX_JSON, "旧节目入口过大");
        try (FileInputStream in = new FileInputStream(entry.file))
        {
            long length = entry.file.length();
            return new JSONArray().put(new JSONObject().put("path", "index.smil").put("size", length)
                .put("sha256", ProgramFiles.stream(in, null, length)));
        }
    }

    synchronized File resolve(String id, String path) throws Exception
    {
        Entry entry = find(id);
        JSONArray files = files(id);
        for (int i = 0; i < files.length(); ++i)
        {
            JSONObject item = files.getJSONObject(i);
            if (path.equals(item.getString("path")))
            {
                File file = entry.managed ? child(entry.file.getParentFile(), path) : entry.file;
                require(file.isFile() && file.length() == item.getLong("size"), "素材已改变");
                return file;
            }
        }
        throw new IOException("节目内没有此文件");
    }
}
