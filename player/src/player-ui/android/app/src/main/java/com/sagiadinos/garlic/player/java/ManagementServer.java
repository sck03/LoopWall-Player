package com.sagiadinos.garlic.player.java;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;

import static com.sagiadinos.garlic.player.java.ProgramFiles.require;

/** A TLS connection carries one operation. Credentials precede the larger, authenticated request. */
final class ManagementServer implements Closeable
{
    static final String AUTH = "managerDigest";
    private static final String PASSWORD = "passwordDigest";
    private int failures;
    private long retryAt;
    private final ProgramLibrary.State state;
    private final ProgramLibrary library;
    private final SecureRandom random = new SecureRandom();
    private final SSLServerSocket listener;
    private final ExecutorService workers = Executors.newFixedThreadPool(3);
    private final Set<Socket> clients = new HashSet<>();
    private final AtomicBoolean transferring = new AtomicBoolean();
    private String pairing = "";
    private long expires;
    private int attempts;

    ManagementServer(SSLContext tls, int port, ProgramLibrary library, ProgramLibrary.State state) throws IOException
    {
        this(tls, new InetSocketAddress(port), library, state);
    }

    ManagementServer(SSLContext tls, InetSocketAddress address, ProgramLibrary library, ProgramLibrary.State state) throws IOException
    {
        this.library = library;
        this.state = state;
        listener = (SSLServerSocket) tls.getServerSocketFactory().createServerSocket();
        try
        {
            ArrayList<String> protocols = new ArrayList<>();
            for (String name : listener.getSupportedProtocols())
                if ("TLSv1.2".equals(name) || "TLSv1.3".equals(name))
                    protocols.add(name);
            require(!protocols.isEmpty(), "设备不支持 TLS 1.2");
            listener.setEnabledProtocols(protocols.toArray(new String[0]));
            listener.setReuseAddress(true);
            listener.bind(address, 4);
        }
        catch (Exception error)
        {
            quietClose(listener);
            throw error;
        }
        new Thread(this::accept, "LoopWall-LAN").start();
    }

    int port() { return listener.getLocalPort(); }
    boolean open() { return !listener.isClosed(); }
    boolean paired() { return !state.get(AUTH).isEmpty() || !state.get(PASSWORD).isEmpty(); }

    synchronized String beginPairing()
    {
        pairing = String.format(Locale.ROOT, "%08d", random.nextInt(100000000));
        attempts = 5;
        expires = System.nanoTime() + TimeUnit.MINUTES.toNanos(5);
        return pairing;
    }

    synchronized String code()
    {
        if (System.nanoTime() - expires >= 0 || attempts <= 0)
            pairing = "";
        return pairing;
    }

    synchronized void cancelPairing() { pairing = ""; }

    synchronized void revoke() throws IOException
    {
        state.set(AUTH, "");
        state.set(PASSWORD, "");
        cancelPairing();
        disconnect(null);
    }

    private static boolean same(String first, String second)
    {
        return MessageDigest.isEqual(first.getBytes(StandardCharsets.UTF_8), second.getBytes(StandardCharsets.UTF_8));
    }

    private synchronized String pair(String input, Socket client) throws Exception
    {
        require(!code().isEmpty(), "请在播放器上生成新的配对码");
        --attempts;
        require(same(pairing, input), "配对码不正确，连续输错 5 次后需要重新生成");
        pairing = "";
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = ProgramFiles.hex(bytes);
        grant(ProgramFiles.hash(token), client);
        return token;
    }

    synchronized void grant(String digest, Socket client) throws IOException
    {
        require(digest.matches("[a-f0-9]{64}"), "无效授权");
        state.set(AUTH, digest);
        cancelPairing();
        disconnect(client);
    }

    private synchronized void authorize(String digest, boolean password) throws IOException
    {
        if (!password)
        {
            require(same(state.get(AUTH), digest), "管理授权已失效，请重新配对");
            return;
        }
        require(!state.get(PASSWORD).isEmpty(), "此设备未启用固定管理密码");
        require(retryAt == 0 || System.nanoTime() - retryAt >= 0, "密码尝试过多，请等待 5 分钟再试");
        if (!same(state.get(PASSWORD), digest))
        {
            if (++failures >= 5)
            {
                failures = 0;
                retryAt = System.nanoTime() + TimeUnit.MINUTES.toNanos(5);
            }
            throw new IOException("管理密码错误或已修改，请重新输入");
        }
        failures = 0;
        retryAt = 0;
    }

    private synchronized void setPassword(String digest, Socket client) throws IOException
    {
        require(digest.isEmpty() || digest.matches("[a-f0-9]{64}"), "密码设置无效");
        state.set(PASSWORD, digest);
        failures = 0;
        retryAt = 0;
        disconnect(client);
    }

    private void accept()
    {
        try
        {
            while (open())
            {
                SSLSocket socket = (SSLSocket) listener.accept();
                synchronized (this)
                {
                    if (clients.size() >= 3 || !open())
                    {
                        quietClose(socket);
                        continue;
                    }
                    clients.add(socket);
                    workers.execute(() -> handle(socket));
                }
            }
        }
        catch (IOException ignored) { }
        finally { close(); }
    }

    private static JSONObject read(DataInputStream input, int max) throws Exception
    {
        int length = input.readInt();
        require(length > 0 && length <= max, "消息长度无效");
        byte[] bytes = new byte[length];
        input.readFully(bytes);
        return new JSONObject(new String(bytes, StandardCharsets.UTF_8));
    }

    private static void send(DataOutputStream output, JSONObject message) throws Exception
    {
        byte[] bytes = message.toString().getBytes(StandardCharsets.UTF_8);
        require(bytes.length <= ProgramFiles.MAX_JSON, "返回清单过大");
        output.writeInt(bytes.length);
        output.write(bytes);
        output.flush();
    }

    private static JSONObject ok() throws Exception { return new JSONObject().put("ok", true); }

    private void handle(SSLSocket socket)
    {
        try
        {
            socket.setSoTimeout(10000);
            socket.startHandshake();
            DataInputStream input = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
            DataOutputStream output = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream(), 65536));
            try
            {
                JSONObject hello = read(input, 1024);
                require(hello.optInt("version") == 1, "请升级播放器或管理器");
                String op = hello.optString("op");
                if ("probe".equals(op))
                {
                    send(output, ok().put("service", "LoopWall").put("version", 1));
                    return;
                }
                if ("pair".equals(op))
                {
                    send(output, ok().put("token", pair(hello.optString("code"), socket)));
                    return;
                }
                String digest = ProgramFiles.hash(hello.optString("token"));
                require("auth".equals(op), "需要授权");
                boolean password = hello.optBoolean("password");
                authorize(digest, password);
                send(output, ok());
                socket.setSoTimeout(45000);
                JSONObject request = read(input, ProgramFiles.MAX_JSON);
                require(same(state.get(password ? PASSWORD : AUTH), digest), "管理授权已撤销");
                execute(request, input, output, socket, password);
            }
            catch (Exception error)
            {
                // Never echo credentials, malformed input, platform paths or a Java stack to a client.
                String message = error instanceof IOException ? error.getMessage() : null;
                if (message == null || message.isEmpty() || message.length() > 180 || message.charAt(0) < 128)
                    message = "设备无法处理请求，请检查节目格式、连接和存储空间";
                send(output, new JSONObject().put("ok", false).put("error", message));
            }
        }
        catch (Exception ignored) { /* disconnect, invalid TLS, timeout or cancellation */ }
        finally
        {
            quietClose(socket);
            synchronized (this) { clients.remove(socket); }
        }
    }

    private void execute(JSONObject request, DataInputStream input, DataOutputStream output,
                         Socket socket, boolean password) throws Exception
    {
        String id = request.optString("id");
        switch (request.getString("op"))
        {
            case "list": break;
            case "invite":
                require(!password, "只有主管理器可以转移长期授权");
                send(output, ok().put("code", beginPairing()));
                return;
            case "setPassword":
                require(!password, "请用主管理器修改固定密码");
                setPassword(request.getString("digest"), socket);
                break;
            case "play": library.play(id, request.optLong("until")); break;
            case "cancelReturn": library.cancelReturn(); break;
            case "remove": library.remove(id, request.optBoolean("purge")); break;
            case "restore": library.restore(id); break;
            case "files":
                send(output, ok().put("files", library.files(id)));
                return;
            case "fetch":
                File file = library.resolve(id, request.getString("path"));
                try (FileInputStream fileInput = new FileInputStream(file))
                {
                    long size = file.length();
                    send(output, ok().put("size", size));
                    ProgramFiles.stream(fileInput, output, size);
                    output.flush();
                }
                return;
            case "upload":
                require(transferring.compareAndSet(false, true), "另一个节目正在传输，请稍后再试");
                try
                {
                    JSONObject metadata = library.storage.receive(request, input,
                        () -> send(output, ok().put("ready", true)));
                    library.register(metadata);
                }
                finally { transferring.set(false); }
                break;
            default: throw new IOException("未知的管理操作");
        }
        send(output, ok().put("library", library.snapshot()
            .put("passwordEnabled", !state.get(PASSWORD).isEmpty()).put("primary", !password)));
    }

    private static void quietClose(Closeable value)
    {
        try { value.close(); }
        catch (IOException ignored) { }
    }

    private void disconnect(Socket except)
    {
        for (Socket socket : clients)
            if (socket != except)
                quietClose(socket);
    }

    @Override
    public synchronized void close()
    {
        cancelPairing();
        quietClose(listener);
        disconnect(null);
        workers.shutdownNow();
    }
}
