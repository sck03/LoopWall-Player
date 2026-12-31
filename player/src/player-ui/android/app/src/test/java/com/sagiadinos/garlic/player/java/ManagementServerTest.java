package com.sagiadinos.garlic.player.java;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;

import static org.junit.Assert.*;

public class ManagementServerTest
{
    @Rule public final TemporaryFolder temp = new TemporaryFolder();
    ManagementServer server;
    SSLContext tls;
    ProgramLibrary library;
    PlaybackPreview preview;
    private final Map<String, String> values = new ConcurrentHashMap<>();

    @Before public void start() throws Exception
    {
        File store = new File(temp.getRoot(), "fixture.p12");
        String password = UUID.randomUUID().toString();
        ProcessBuilder generator = new ProcessBuilder(new File(System.getProperty("java.home"), "bin/keytool").getPath(),
            "-genkeypair", "-alias", "fixture", "-keyalg", "RSA", "-keysize", "2048", "-dname", "CN=localhost",
            "-keystore", store.getPath(), "-storetype", "PKCS12", "-storepass:env", "TEST_STORE", "-validity", "1");
        generator.environment().put("TEST_STORE", password);
        assertEquals(0, generator.start().waitFor());
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(store)) { keys.load(in, password.toCharArray()); }
        KeyManagerFactory key = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        key.init(keys, password.toCharArray());
        TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(keys);
        tls = SSLContext.getInstance("TLS");
        tls.init(key.getKeyManagers(), trust.getTrustManagers(), null);
        ProgramLibrary.State state = new ProgramLibrary.State() {
            @Override public String get(String name) { return values.getOrDefault(name, ""); }
            @Override public void set(String name, String value) { values.put(name, value); }
        };
        File old = temp.newFolder("garlic-player");
        assertTrue(new File(old, "bridge.smil").createNewFile());
        library = new ProgramLibrary(new ProgramFiles(temp.newFolder("programs")), old, state, new ProgramLibrary.Player() {
            private String current = "/sdcard/garlic-player/bridge.smil";
            @Override public String current() { return current; }
            @Override public void select(String uri) { current = uri; }
        });
        server = new ManagementServer(tls, new InetSocketAddress("127.0.0.1", 0), library, state, preview);
    }

    @After public void stop() { if (server != null) server.close(); }

    private static JSONObject exchange(SSLSocket socket, JSONObject request) throws Exception
    {
        DataOutputStream out = new DataOutputStream(socket.getOutputStream());
        byte[] bytes = request.toString().getBytes(StandardCharsets.UTF_8);
        out.writeInt(bytes.length);
        out.write(bytes);
        out.flush();
        DataInputStream in = new DataInputStream(socket.getInputStream());
        byte[] reply = new byte[in.readInt()];
        in.readFully(reply);
        return new JSONObject(new String(reply, StandardCharsets.UTF_8));
    }

    private JSONObject request(String op, String value, String command) throws Exception
    {
        return request(op, value, false, command == null ? null : new JSONObject().put("op", command));
    }

    private JSONObject request(String op, String value, boolean password, JSONObject command) throws Exception
    {
        try (SSLSocket socket = (SSLSocket) tls.getSocketFactory().createSocket("127.0.0.1", server.port()))
        {
            socket.setSoTimeout(5000);
            socket.setEnabledProtocols(new String[]{"TLSv1.2"});
            JSONObject result = exchange(socket, new JSONObject().put("version", 1).put("op", op).put("password", password)
                .put(op.equals("pair") ? "code" : "token", value));
            return result.getBoolean("ok") && command != null ?
                exchange(socket, command) : result;
        }
    }

    @Test public void primaryCanRotatePasswordAndTransferAuthority() throws Exception
    {
        String owner = UUID.randomUUID().toString();
        String derived = UUID.randomUUID().toString();
        server.grant(ProgramFiles.hash(owner), null);
        JSONObject set = new JSONObject().put("op", "setPassword").put("digest", ProgramFiles.hash(derived));
        JSONObject list = new JSONObject().put("op", "list");
        assertTrue(request("auth", owner, false, set).getBoolean("ok"));
        assertFalse(request("auth", derived, true, list).getJSONObject("library").getBoolean("primary"));
        assertFalse(request("auth", derived, true, set).getBoolean("ok"));
        assertFalse(request("auth", derived, "invite").getBoolean("ok"));
        for (int i = 0; i < 5; ++i)
            assertFalse(request("auth", "invalid", true, list).getBoolean("ok"));
        assertFalse(request("auth", derived, true, list).getBoolean("ok"));
        String rotated = UUID.randomUUID().toString();
        request("auth", owner, false, set.put("digest", ProgramFiles.hash(rotated)));
        assertFalse(request("auth", derived, true, list).getBoolean("ok"));
        assertTrue(request("auth", rotated, true, list).getBoolean("ok"));
        String invitation = request("auth", owner, "invite").getString("code");
        String next = request("pair", invitation, null).getString("token");
        assertFalse(request("auth", owner, "list").getBoolean("ok"));
        assertTrue(request("auth", next, "list").getBoolean("ok"));
        server.revoke();
        assertFalse(request("auth", rotated, true, list).getBoolean("ok"));
    }

    @Test public void pairingIsLocalSingleUseAndRevocable() throws Exception
    {
        assertEquals("LoopWall", request("probe", "", null).getString("service"));
        String first = server.beginPairing();
        for (int i = 0; i < 5; ++i)
            assertFalse(request("pair", "invalid", null).getBoolean("ok"));
        assertFalse(request("pair", first, null).getBoolean("ok"));
        String pin = server.beginPairing();
        String token = request("pair", pin, null).getString("token");
        assertFalse(values.containsValue(token));
        assertFalse(request("pair", pin, null).getBoolean("ok"));
        assertFalse(request("auth", "invalid", "list").getBoolean("ok"));
        assertEquals(1, request("auth", token, "list").getJSONObject("library").getJSONArray("programs").length());
        assertFalse(request("auth", token, "list").getJSONObject("library").getBoolean("previewSupported"));
        assertFalse(request("auth", token, "preview").getBoolean("ok"));
        assertFalse(request("auth", token, "unknown").getBoolean("ok"));
        String replacement = request("pair", server.beginPairing(), null).getString("token");
        assertFalse(request("auth", token, "list").getBoolean("ok"));
        server.revoke();
        assertFalse(request("auth", replacement, "list").getBoolean("ok"));
    }
}
