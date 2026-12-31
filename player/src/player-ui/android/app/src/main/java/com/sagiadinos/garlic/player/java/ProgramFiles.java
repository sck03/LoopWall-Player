package com.sagiadinos.garlic.player.java;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import javax.xml.parsers.SAXParserFactory;

/** The network protocol never takes a device path. Each finished upload owns exactly one directory. */
final class ProgramFiles
{
    static final int MAX_JSON = 2 * 1024 * 1024;
    static final int MAX_FILES = 4096;
    static final Pattern ID = Pattern.compile("[a-f0-9]{32}");
    private static final String MANIFEST = ".files.json";
    private static final int MAX_SMIL = 1024 * 1024;
    private static final long RESERVE = 64L * 1024 * 1024;
    private static final Pattern DIGEST = Pattern.compile("[a-f0-9]{64}");
    final File root;

    ProgramFiles(File base) throws IOException
    {
        if (!base.isDirectory() && !base.mkdirs())
            throw new IOException("节目存储不可用");
        root = base.getCanonicalFile();
    }

    static void require(boolean condition, String message) throws IOException
    {
        if (!condition)
            throw new IOException(message);
    }

    static String hex(byte[] bytes)
    {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        String digits = "0123456789abcdef";
        for (byte b : bytes)
            result.append(digits.charAt((b & 255) >> 4)).append(digits.charAt(b & 15));
        return result.toString();
    }

    static String hash(String value) throws Exception
    {
        return hex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    static File child(File parent, String name) throws IOException
    {
        File file = new File(parent, name);
        require(file.getCanonicalFile().equals(file.getAbsoluteFile()), "节目目录不允许链接");
        return file;
    }

    static String devicePath(File file)
    {
        String path = file.getAbsolutePath().replace(File.separatorChar, '/');
        return path.startsWith("/") ? path : "/" + path;
    }

    static boolean validPath(String path)
    {
        if (path.equals("index.smil"))
            return true;
        if (!path.startsWith("media/") || path.length() > 768 || path.contains("\\") || path.contains(":"))
            return false;
        String[] parts = path.split("/", -1);
        if (parts.length > 32)
            return false;
        for (String part : parts)
        {
            if (part.isEmpty() || part.equals(".") || part.equals("..") || part.getBytes(StandardCharsets.UTF_8).length > 255)
                return false;
            for (int i = 0; i < part.length(); ++i)
                if (Character.isISOControl(part.charAt(i)))
                    return false;
        }
        return true;
    }

    private static String read(File file, int limit) throws IOException
    {
        require(file.isFile() && file.length() <= limit, "节目清单不可读或过大");
        try (InputStream in = new FileInputStream(file))
        {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) != -1)
            {
                require(bytes.size() + n <= limit, "节目清单过大");
                bytes.write(buffer, 0, n);
            }
            return bytes.toString("UTF-8");
        }
    }

    static String stream(InputStream source, OutputStream dest, long size) throws Exception
    {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[65536];
        while (size > 0)
        {
            int n = source.read(buffer, 0, (int) Math.min(buffer.length, size));
            require(n > 0 && !Thread.currentThread().isInterrupted(), "文件传输中断");
            if (dest != null)
                dest.write(buffer, 0, n);
            digest.update(buffer, 0, n);
            size -= n;
        }
        return hex(digest.digest());
    }

    JSONArray list(File dir) throws Exception
    {
        JSONArray entries = new JSONArray(read(child(dir, MANIFEST), MAX_JSON));
        require(entries.length() <= MAX_FILES, "节目清单过大");
        for (int i = 0; i < entries.length(); ++i)
            require(validPath(entries.getJSONObject(i).getString("path")), "节目文件名无效");
        return entries;
    }

    /** Only the manager's generated, self-contained SMIL subset is accepted here. */
    private static void validateSmil(File stage, File target, Set<String> paths) throws Exception
    {
        String xml = read(child(stage, "index.smil"), MAX_SMIL);
        require(!xml.contains("<!") && !xml.contains("\u0000"), "不支持包含声明或实体的 SMIL");
        String prefix = devicePath(target) + "/";
        DefaultHandler handler = new DefaultHandler() {
            int depth;
            int media;

            @Override
            public void startElement(String uri, String local, String tag, Attributes attrs) throws SAXException
            {
                String name = tag.isEmpty() ? local : tag;
                if ((depth == 0 && !"smil".equals(name)) || ++depth > 32 ||
                    !" smil head meta layout root-layout region body par seq excl priorityClass img video ref ".contains(" " + name + " "))
                    throw new SAXException("无效的节目结构");
                if ("meta".equals(name) && !"title".equals(attrs.getValue("name")))
                    throw new SAXException("只支持节目标题");
                for (int i = 0; i < attrs.getLength(); ++i)
                {
                    String key = attrs.getQName(i);
                    if ("href".equalsIgnoreCase(key) || key.contains(":") || "base".equalsIgnoreCase(key))
                        throw new SAXException("不支持的节目属性");
                }
                if (!" img video ref ".contains(" " + name + " "))
                    return;
                String src = attrs.getValue("src");
                if (src == null || !(src.startsWith("https://") || src.startsWith("http://") ||
                    (src.startsWith(prefix + "media/") && paths.contains(src.substring(prefix.length())))))
                    throw new SAXException("素材必须属于本节目或使用网页链接");
                media++;
            }

            @Override
            public void endElement(String uri, String local, String tag) { depth--; }

            @Override
            public void endDocument() throws SAXException
            {
                if (media == 0)
                    throw new SAXException("节目没有可播放的素材");
            }

            @Override
            public InputSource resolveEntity(String publicId, String systemId) throws SAXException
            {
                throw new SAXException("不支持外部实体");
            }
        };
        SAXParserFactory factory = SAXParserFactory.newInstance();
        factory.setNamespaceAware(false);
        factory.newSAXParser().parse(new InputSource(new StringReader(xml)), handler);
    }

    interface Ready { void send() throws Exception; }

    // Only one writer may reserve space and stage a transfer. Playback and the return timer stay independent.
    synchronized JSONObject receive(JSONObject request, DataInputStream input, Ready ready) throws Exception
    {
        String id = request.getString("id");
        String name = request.getString("name").trim();
        require(ID.matcher(id).matches() && !name.isEmpty() && name.length() <= 100, "节目编号或名称无效");
        File target = child(root, id);
        File stage = child(root, ".upload-" + id);
        require(!target.exists(), "节目已存在，请刷新列表");
        JSONArray files = request.getJSONArray("files");
        require(files.length() > 0 && files.length() <= MAX_FILES, "每个节目最多 4096 个文件");
        Set<String> paths = new HashSet<>();
        Set<String> folded = new HashSet<>();
        long total = 0;
        long available = Math.max(0, root.getUsableSpace() - RESERVE);
        JSONArray manifest = new JSONArray();
        for (int i = 0; i < files.length(); ++i)
        {
            JSONObject item = files.getJSONObject(i);
            String path = item.getString("path");
            long size = item.getLong("size");
            String sha = item.getString("sha256");
            require(validPath(path) && folded.add(path.toLowerCase(Locale.ROOT)) && DIGEST.matcher(sha).matches(),
                    "文件名、校验值无效或存在同名文件");
            require(size >= 0 && size <= available - total, "广告机空间不足，需预留 64 MiB");
            if (path.equals("index.smil"))
                require(size > 0 && size <= MAX_SMIL, "SMIL 文件为空或超过 1 MiB");
            paths.add(path);
            total += size;
            manifest.put(new JSONObject().put("path", path).put("size", size).put("sha256", sha));
        }
        require(paths.contains("index.smil"), "缺少 index.smil");
        byte[] metadata = manifest.toString().getBytes(StandardCharsets.UTF_8);
        require(metadata.length <= MAX_JSON - 1024, "文件清单过大");
        require(stage.mkdir(), "无法创建暂存目录");
        try
        {
            ready.send();
            for (int i = 0; i < manifest.length(); ++i)
            {
                JSONObject item = manifest.getJSONObject(i);
                File file = child(stage, item.getString("path"));
                File parent = file.getParentFile();
                require((parent.isDirectory() || parent.mkdirs()) && !file.exists(), "无法创建素材文件");
                try (FileOutputStream out = new FileOutputStream(file))
                {
                    String actual = stream(input, out, item.getLong("size"));
                    require(actual.equals(item.getString("sha256")), "素材校验不通过，请重新投送");
                }
            }
            validateSmil(stage, target, paths);
            try (FileOutputStream out = new FileOutputStream(child(stage, MANIFEST)))
            {
                out.write(metadata);
                out.getFD().sync();
            }
            require(!target.exists() && stage.renameTo(target), "无法保存新节目");
            return new JSONObject().put("id", id).put("name", name).put("createdAt", System.currentTimeMillis())
                    .put("bytes", total).put("count", manifest.length());
        }
        finally
        {
            if (stage.exists())
                erase(stage);
        }
    }

    static void erase(File file) throws IOException
    {
        // Never recurse through a link, including a link placed after the upload.
        if (file.isDirectory() && file.getCanonicalFile().equals(file.getAbsoluteFile()))
        {
            File[] children = file.listFiles();
            require(children != null, "无法读取节目目录");
            for (File entry : children)
                erase(entry);
        }
        require(file.delete() || !file.exists(), "有文件未能清理，请检查存储");
    }

    void cleanInterruptedTransfers() throws IOException
    {
        File[] entries = root.listFiles();
        if (entries != null)
            for (File entry : entries)
                if (entry.getName().matches("\\.(upload|trash)-[a-f0-9]{32}"))
                    erase(entry);
    }
}
