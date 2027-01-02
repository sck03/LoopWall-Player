package com.sagiadinos.garlic.player.java

import org.json.JSONArray
import org.json.JSONObject
import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.helpers.DefaultHandler
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.StringReader
import java.security.MessageDigest
import javax.xml.parsers.SAXParserFactory

internal fun ensure(condition: Boolean, message: String) {
    if (!condition) throw IOException(message)
}

internal fun File.checked(name: String): File = resolve(name).also {
    ensure(it.canonicalFile == it.absoluteFile, "节目目录不允许链接")
}

internal fun File.readLimited(maximum: Int): String {
    ensure(isFile && length() <= maximum, "节目清单不可读或过大")
    return inputStream().use { input ->
        val result = ByteArray(maximum.coerceAtMost(length().toInt()))
        DataInputStream(input).readFully(result)
        ensure(input.read() == -1, "清单内容已改变")
        result.toString(Charsets.UTF_8)
    }
}

/** Only an upload's own directory is writable. Staging, publication and cleanup stay on one volume. */
class ProgramFiles(base: File) {
    val root: File = base.canonicalFile.also { ensure(it.isDirectory || it.mkdirs(), "节目存储不可用") }

    companion object {
        const val MAX_JSON = 2 * 1024 * 1024
        const val MAX_FILES = 4096
        private const val MANIFEST = ".files.json"
        private const val DETAILS = ".program.json"
        private const val MAX_SMIL = 1024 * 1024
        private const val RESERVE = 64L * 1024 * 1024
        val idPattern = Regex("[a-f0-9]{32}")
        val digestPattern = Regex("[a-f0-9]{64}")
        private val orphanPattern = Regex("\\.(upload|trash)-[a-f0-9]{32}")

        fun hex(bytes: ByteArray): String = buildString {
            val digits = "0123456789abcdef"
            for (byte in bytes) {
                append(digits[(byte.toInt() and 255) shr 4])
                append(digits[byte.toInt() and 15])
            }
        }

        @JvmStatic fun hash(value: String) = hex(MessageDigest.getInstance("SHA-256").digest(value.toByteArray()))

        @JvmStatic fun devicePath(file: File): String =
            file.absoluteFile.invariantSeparatorsPath.let { if (it.startsWith('/')) it else "/$it" }

        @JvmStatic fun validPath(path: String): Boolean {
            if (path == "index.smil") return true
            if (!path.startsWith("media/") || path.length > 768 || '\\' in path || ':' in path) return false
            val parts = path.split('/')
            return parts.size <= 32 && parts.all {
                it.isNotEmpty() && it != "." && it != ".." && it.toByteArray().size <= 255 && it.none(Char::isISOControl)
            }
        }

        fun stream(input: InputStream, output: OutputStream?, size: Long): String {
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(65536)
            var remaining = size
            while (remaining > 0) {
                val count = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
                ensure(count > 0 && !Thread.currentThread().isInterrupted, "文件传输中断")
                output?.write(buffer, 0, count)
                digest.update(buffer, 0, count)
                remaining -= count
            }
            return hex(digest.digest())
        }

        // A link inserted by another process is unlinked, never traversed.
        fun erase(file: File) {
            if (file.isDirectory && file.canonicalFile == file.absoluteFile) {
                val children = file.listFiles() ?: throw IOException("无法读取节目目录")
                children.forEach(::erase)
            }
            ensure(file.delete() || !file.exists(), "有文件未能清理，请检查存储")
        }
    }

    fun list(dir: File): JSONArray {
        val entries = JSONArray(dir.checked(MANIFEST).readLimited(MAX_JSON))
        ensure(entries.length() in 1..MAX_FILES, "节目清单无效")
        repeat(entries.length()) { ensure(validPath(entries.getJSONObject(it).getString("path")), "节目文件名无效") }
        return entries
    }

    /** Accept the manager's generated SMIL only, with absolute paths to this package or online sources. */
    private fun validateSmil(stage: File, target: File, paths: Set<String>) {
        val xml = stage.checked("index.smil").readLimited(MAX_SMIL)
        ensure("<!" !in xml && '\u0000' !in xml, "不支持包含声明或实体的 SMIL")
        val prefix = devicePath(target) + "/"
        val media = setOf("img", "video", "ref")
        val tags = media + setOf("smil", "head", "meta", "layout", "root-layout", "region", "body", "par", "seq", "excl", "priorityClass")
        val handler = object : DefaultHandler() {
            var depth = 0
            var count = 0

            override fun startElement(uri: String?, local: String?, tag: String?, attrs: Attributes) {
                val name = tag?.takeIf(String::isNotEmpty) ?: local
                ensure((depth > 0 || name == "smil") && ++depth <= 32 && name in tags, "无效的节目结构")
                ensure(name != "meta" || attrs.getValue("name") == "title", "只支持节目标题")
                for (i in 0 until attrs.length) {
                    val key = attrs.getQName(i)
                    ensure(':' !in key && !key.equals("href", true) && !key.equals("base", true), "不支持的节目属性")
                }
                if (name !in media) return
                val src = attrs.getValue("src").orEmpty()
                ensure(src.startsWith("https://") || src.startsWith("http://") ||
                    src.startsWith(prefix + "media/") && src.removePrefix(prefix) in paths, "素材必须属于本节目或使用网页链接")
                count++
            }

            override fun endElement(uri: String?, local: String?, tag: String?) { depth-- }
            override fun endDocument() = ensure(count > 0, "节目没有可播放的素材")
            override fun resolveEntity(publicId: String?, systemId: String?): InputSource = throw SAXException("不支持外部实体")
        }
        SAXParserFactory.newInstance().apply { isNamespaceAware = false }
            .newSAXParser().parse(InputSource(StringReader(xml)), handler)
    }

    fun interface Ready { fun send() }

    @Synchronized fun receive(request: JSONObject, input: DataInputStream, ready: Ready): JSONObject {
        val id = request.getString("id")
        val name = request.getString("name").trim()
        ensure(idPattern.matches(id) && name.length in 1..100, "节目编号或名称无效")
        val target = root.checked(id)
        val stage = root.checked(".upload-$id")
        ensure(!target.exists(), "节目已存在，请刷新列表")
        val files = request.getJSONArray("files")
        ensure(files.length() in 1..MAX_FILES, "每个节目最多 4096 个文件")
        val paths = mutableSetOf<String>()
        val folded = mutableSetOf<String>()
        var total = 0L
        val available = (root.usableSpace - RESERVE).coerceAtLeast(0L)
        val manifest = JSONArray()
        repeat(files.length()) { i ->
            val item = files.getJSONObject(i)
            val path = item.getString("path")
            val size = item.getLong("size")
            val sha = item.getString("sha256")
            ensure(validPath(path) && folded.add(path.lowercase()) && digestPattern.matches(sha), "文件名、校验值无效或存在同名文件")
            ensure(size >= 0 && size <= available - total, "广告机空间不足，需预留 64 MiB")
            if (path == "index.smil") ensure(size in 1..MAX_SMIL.toLong(), "SMIL 文件为空或超过 1 MiB")
            paths.add(path)
            total += size
            manifest.put(JSONObject().put("path", path).put("size", size).put("sha256", sha))
        }
        ensure("index.smil" in paths, "缺少 index.smil")
        val metadata = manifest.toString().toByteArray()
        ensure(metadata.size <= MAX_JSON - 1024, "文件清单过大")
        ensure(stage.mkdir(), "无法创建暂存目录")
        try {
            ready.send()
            repeat(manifest.length()) { i ->
                val item = manifest.getJSONObject(i)
                val file = stage.checked(item.getString("path"))
                val parent = checkNotNull(file.parentFile)
                ensure((parent.isDirectory || parent.mkdirs()) && !file.exists(), "无法创建素材文件")
                file.outputStream().use { out ->
                    val actual = stream(input, out, item.getLong("size"))
                    ensure(actual == item.getString("sha256"), "素材校验不通过，请重新投送")
                    out.fd.sync()
                }
            }
            validateSmil(stage, target, paths)
            val details = JSONObject().put("id", id).put("name", name).put("createdAt", System.currentTimeMillis())
                .put("bytes", total).put("count", manifest.length())
            stage.checked(MANIFEST).outputStream().use { it.write(metadata); it.fd.sync() }
            stage.checked(DETAILS).outputStream().use { it.write(details.toString().toByteArray()); it.fd.sync() }
            ensure(!target.exists() && stage.renameTo(target), "无法保存新节目")
            return details
        } finally {
            if (stage.exists()) erase(stage)
        }
    }

    /** Only called for missing catalog records. Validate every byte before re-registering a directory. */
    fun recover(dir: File): JSONObject {
        val id = dir.name
        ensure(idPattern.matches(id) && root.checked(id) == dir && dir.isDirectory, "节目路径无效")
        val files = list(dir)
        val paths = mutableSetOf<String>()
        val folded = mutableSetOf<String>()
        var total = 0L
        repeat(files.length()) { index ->
            val item = files.getJSONObject(index)
            val path = item.getString("path")
            val file = dir.checked(path)
            val size = item.getLong("size")
            ensure(folded.add(path.lowercase()) && file.isFile && file.length() == size, "节目文件缺失或重复")
            val digest = file.inputStream().use { stream(it, null, size) }
            ensure(digest == item.getString("sha256"), "恢复校验失败")
            total = Math.addExact(total, size)
            paths.add(path)
        }
        ensure("index.smil" in paths, "缺少入口")
        validateSmil(dir, dir, paths)
        val details = dir.checked(DETAILS)
        if (!details.exists()) {
            // Releases predating directory-local metadata still have the verified file manifest.
            return JSONObject().put("id", id).put("name", "已恢复节目 " + id.take(8))
                .put("createdAt", dir.lastModified()).put("bytes", total).put("count", files.length())
        }
        val data = JSONObject(details.readLimited(4096))
        ensure(data.getString("id") == id && data.getString("name").trim().length in 1..100 &&
            data.getLong("bytes") == total && data.getInt("count") == files.length() &&
            data.getLong("createdAt") > 0, "节目元数据与清单不一致")
        return data
    }

    fun cleanInterruptedTransfers() {
        root.listFiles()?.filter { orphanPattern.matches(it.name) }?.forEach(::erase)
    }
}
