package com.sagiadinos.garlic.player.java;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.*;

public class ProgramLibraryTest
{
    private static final String A = "0123456789abcdef0123456789abcdef";
    private static final String B = "123456789abcdef0123456789abcdef0";
    @Rule public final TemporaryFolder temp = new TemporaryFolder();
    private File old;
    private ProgramFiles storage;
    private ProgramLibrary library;
    private String current;
    private String original;
    private String legacyId;
    private boolean reject;
    private final Map<String, String> memory = new HashMap<>();
    private final ProgramLibrary.State state = new ProgramLibrary.State() {
        @Override public String get(String key) { return memory.getOrDefault(key, ""); }
        @Override public void set(String key, String value) { memory.put(key, value); }
    };
    private final ProgramLibrary.Player player = new ProgramLibrary.Player() {
        @Override public String current() { return current; }
        @Override public void select(String uri) throws Exception
        {
            if (reject) throw new IOException("播放器忙");
            current = uri;
        }
    };

    @Before public void setup() throws Exception
    {
        storage = new ProgramFiles(temp.newFolder("programs"));
        old = temp.newFolder("garlic-player");
        Files.write(new File(old, "bridge.smil").toPath(), "<smil/>".getBytes(StandardCharsets.UTF_8));
        original = current = "/sdcard/garlic-player/bridge.smil";
        library = new ProgramLibrary(storage, old, state, player);
        JSONObject existing = library.snapshot().getJSONArray("programs").getJSONObject(0);
        legacyId = existing.getString("id");
        assertTrue(existing.getBoolean("current"));
    }

    private static JSONObject file(String path, String data) throws Exception
    {
        return new JSONObject().put("path", path).put("size", data.getBytes(StandardCharsets.UTF_8).length)
            .put("sha256", ProgramFiles.hash(data));
    }

    private void upload(String id, String actual, String reference) throws Exception
    {
        String path = "media/01/图 片.jpg";
        String source = reference == null ? ProgramFiles.devicePath(new File(storage.getRoot(), id)) + "/" + path : reference;
        String xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><smil><head><meta name=\"title\" content=\"test\"/>" +
            "</head><body><par><seq><img src=\"" + source + "\"/></seq></par></body></smil>";
        JSONObject request = new JSONObject().put("id", id).put("name", "相同标题")
            .put("files", new JSONArray().put(file("index.smil", xml)).put(file(path, "image")));
        DataInputStream in = new DataInputStream(new ByteArrayInputStream((xml + actual).getBytes(StandardCharsets.UTF_8)));
        library.register(storage.receive(request, in, () -> { }));
    }

    @Test public void uploadArchiveRestoreAndPurgeAreIndependent() throws Exception
    {
        upload(A, "image", null);
        upload(B, "image", null);
        assertEquals(original, current);
        assertEquals(3, library.snapshot().getJSONArray("programs").length());
        File asset = library.resolve(A, "media/01/图 片.jpg");
        assertEquals(5, asset.length());
        assertThrows(IOException.class, () -> library.resolve(A, "../bridge.smil"));
        library.remove(A, false);
        assertTrue(asset.exists());
        assertThrows(IOException.class, () -> library.play(A, 0));
        library.restore(A);
        library.play(A, 0);
        assertThrows(IOException.class, () -> library.remove(A, false));
        assertThrows(IOException.class, () -> library.remove(A, true));
        assertThrows(IOException.class, () -> library.remove(legacyId, true));
        library.play(B, 0);
        library.remove(A, true);
        assertFalse(asset.exists());
        assertTrue(library.resolve(B, "index.smil").exists());
        assertTrue(new File(old, "bridge.smil").exists());
    }

    @Test public void timerSurvivesRestartAndNestedTemporaryPlay() throws Exception
    {
        upload(A, "image", null);
        upload(B, "image", null);
        long at = System.currentTimeMillis() + 60000;
        library.play(A, at);
        library.play(B, at + 1);
        assertThrows(IOException.class, () -> library.remove(legacyId, false));
        library = new ProgramLibrary(storage, old, state, player);
        library.tick(at);
        assertTrue(current.contains(B));
        reject = true;
        assertThrows(IOException.class, () -> library.tick(at + 2));
        reject = false;
        library.tick(at + 3);
        assertEquals(original, current);
        assertEquals(0, library.snapshot().getLong("returnAt"));
    }

    @Test public void manualChangeAndCancellationWinOverTimer() throws Exception
    {
        upload(A, "image", null);
        long at = System.currentTimeMillis() + 60000;
        library.play(A, at);
        current = "/sdcard/other.smil";
        library.tick(at + 1);
        assertEquals("/sdcard/other.smil", current);
        assertThrows(IOException.class, () -> library.play(A, at));
        current = original;
        library.play(A, at);
        library.cancelReturn();
        library.tick(at + 1);
        assertTrue(current.contains(A));
    }

    @Test public void partialAndCorruptTransfersAreDiscarded() throws Exception
    {
        assertThrows(IOException.class, () -> upload(A, "im", null));
        assertThrows(IOException.class, () -> upload(A, "WRONG", null));
        assertThrows(Exception.class, () -> upload(A, "image", "/sdcard/garlic-player/unrelated"));
        assertEquals(0, storage.getRoot().list().length);
        upload(A, "image", null);
        assertThrows(IOException.class, () -> upload(A, "image", null));
        Files.delete(library.resolve(A, "media/01/图 片.jpg").toPath());
        assertThrows(IOException.class, () -> library.play(A, 0));
        assertEquals(original, current);
    }

    @Test public void interruptedRegistrationIsRecoveredOnlyAfterFullVerification() throws Exception
    {
        upload(A, "image", null);
        upload(B, "image", null);
        File asset = library.resolve(B, "media/01/图 片.jpg");
        Files.write(asset.toPath(), "WRONG".getBytes(StandardCharsets.UTF_8));
        memory.clear();
        library = new ProgramLibrary(storage, old, state, player);
        assertEquals(2, library.snapshot().getJSONArray("programs").length());
        assertEquals("相同标题", new JSONObject(memory.get("program." + A)).getString("name"));
        assertFalse(memory.containsKey("program." + B));
        assertTrue(asset.exists());
        library.play(A, 0);
        assertTrue(current.contains(A));
    }

    @Test public void partialPreferenceDoesNotLeakABrokenEntry() throws Exception
    {
        upload(A, "image", null);
        memory.put("program." + A, new JSONObject().put("id", A).toString());
        assertEquals(1, library.snapshot().getJSONArray("programs").length());
        library = new ProgramLibrary(storage, old, state, player);
        assertEquals(2, library.snapshot().getJSONArray("programs").length());
        assertEquals("相同标题", new JSONObject(memory.get("program." + A)).getString("name"));
    }

    @Test public void legacyDirectoryWithVerifiedManifestCanRecoverWithoutPreferences() throws Exception
    {
        upload(A, "image", null);
        Files.delete(new File(storage.getRoot(), A + "/.program.json").toPath());
        memory.clear();
        library = new ProgramLibrary(storage, old, state, player);
        assertEquals(2, library.snapshot().getJSONArray("programs").length());
        assertTrue(library.resolve(A, "index.smil").exists());
    }

    @Test public void validatePathsAndProtectSharedDirectories() throws Exception
    {
        for (String path : new String[]{"/sdcard/a", "media/../x", "media/a//b", "media/.", "media/x\\a",
              "media/dir:x", "x.smil", ".files.json", "media/a\nb", "media/"})
            assertFalse(path, ProgramFiles.validPath(path));
        assertTrue(ProgramFiles.validPath("media/html/res/主图.png"));
        File orphan = new File(storage.getRoot(), ".upload-" + A);
        File foreign = new File(storage.getRoot(), "other");
        assertTrue(orphan.mkdir() && foreign.mkdir());
        storage.cleanInterruptedTransfers();
        assertFalse(orphan.exists());
        assertTrue(foreign.exists());
    }
}
