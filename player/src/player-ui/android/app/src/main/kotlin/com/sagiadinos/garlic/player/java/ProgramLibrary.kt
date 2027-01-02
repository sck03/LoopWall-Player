package com.sagiadinos.garlic.player.java

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.URI

/** Persistent program metadata and the single active SMIL, independent of ADB and Launcher. */
class ProgramLibrary(
    val storage: ProgramFiles,
    private val legacy: File,
    private val state: State,
    private val player: Player,
) {
    interface State {
        fun get(key: String): String
        @Throws(IOException::class) fun set(key: String, value: String)
    }

    interface Player {
        @Throws(Exception::class) fun current(): String
        @Throws(Exception::class) fun select(uri: String)
    }

    private data class Entry(val id: String, val file: File, val metadata: JSONObject? = null) {
        val managed get() = metadata != null
        val available get() = file.isFile && file.canRead() && file.canonicalFile == file
    }

    private val planKey = "returnPlan"
    private fun key(id: String) = "program.$id"
    private fun hidden(id: String) = state.get("hidden.$id").isNotEmpty()

    /** Parse once per catalog view. Never return a partial record to the manager. */
    private fun metadata(id: String): JSONObject? {
        val saved = state.get(key(id))
        if (saved.isEmpty()) return null
        return try {
            JSONObject(saved).takeIf {
                it.getString("id") == id && it.getString("name").isNotBlank() &&
                    it.getLong("bytes") >= 0L && it.getLong("createdAt") > 0L &&
                    it.getInt("count") in 1..ProgramFiles.MAX_FILES
            }
        } catch (_: org.json.JSONException) {
            null
        }
    }

    init {
        // A process can stop after the directory rename but before SharedPreferences.commit().
        val directories = storage.root.listFiles() ?: throw IOException("节目存储不可用")
        for (dir in directories) {
            if (!ProgramFiles.idPattern.matches(dir.name)) continue
            if (metadata(dir.name) != null) continue
            val recovered = try {
                storage.recover(dir)
            } catch (_: Exception) {
                // Keep unverified data outside the live catalog for manual recovery.
                continue
            }
            register(recovered)
        }
    }

    private fun entries(): List<Entry> {
        val result = mutableListOf<Entry>()
        val programs = storage.root.listFiles() ?: throw IOException("节目存储不可用")
        for (dir in programs) {
            val id = dir.name
            if (!ProgramFiles.idPattern.matches(id) || !dir.isDirectory || dir.canonicalFile != dir) continue
            val details = metadata(id) ?: continue
            result.add(Entry(id, dir.resolve("index.smil"), details))
        }
        // Older deployments can share media. Never purge anything in the shared directory.
        for (file in legacy.canonicalFile.listFiles().orEmpty()) {
            if (file.extension.equals("smil", true) && file.isFile && file.canRead() && file.canonicalFile == file)
                result.add(Entry("old-" + ProgramFiles.hash(file.name), file))
        }
        return result
    }

    private fun find(id: String, catalog: List<Entry> = entries()) = catalog.firstOrNull { it.id == id } ?: throw IOException("节目不存在，请刷新设备列表")

    private fun normalized(uri: String): String {
        var path = if (uri.startsWith("file:")) {
            runCatching { URI.create(uri).path }.getOrNull() ?: "/" + uri.removePrefix("file:").trimStart('/')
        } else uri
        if (!File(path).isAbsolute && !path.startsWith('/')) return ""
        if (File.separatorChar == '\\' && path.matches(Regex("^/[A-Za-z]:/.*"))) path = path.drop(1)
        val prefix = "/sdcard/garlic-player/"
        if (path.startsWith(prefix)) path = legacy.resolve(path.removePrefix(prefix)).path
        return runCatching { File(path).canonicalPath }.getOrDefault(path)
    }

    private fun plan(uri: String): JSONObject? {
        val json = state.get(planKey)
        if (json.isEmpty()) return null
        val value = JSONObject(json)
        if (value.getString("temporary") == normalized(uri)) return value
        // An explicit change from another controller or Player settings takes precedence.
        if (uri.isNotEmpty()) state.set(planKey, "")
        return null
    }

    @Synchronized fun register(metadata: JSONObject) {
        val id = metadata.getString("id")
        ensure(ProgramFiles.idPattern.matches(id), "节目编号无效")
        state.set(key(id), metadata.toString())
    }

    @Synchronized fun snapshot(): JSONObject {
        val uri = player.current()
        val path = normalized(uri)
        val plan = plan(uri)
        val programs = JSONArray()
        for (entry in entries()) {
            val file = entry.file
            val item = entry.metadata ?:
                JSONObject().put("id", entry.id).put("name", file.name).put("bytes", file.length())
                    .put("count", 1).put("createdAt", file.lastModified())
            item.put("index", ProgramFiles.devicePath(file)).put("managed", entry.managed)
                .put("hidden", hidden(entry.id)).put("current", file.path == path).put("available", entry.available)
                .put("returnTarget", entry.id == plan?.getString("target"))
            programs.put(item)
        }
        val display = if (path.isEmpty() && uri.isNotEmpty()) "外部播放地址" else uri
        return JSONObject().put("programs", programs).put("currentIndex", display)
            .put("root", ProgramFiles.devicePath(storage.root)).put("freeBytes", storage.root.usableSpace)
            .put("deviceTime", System.currentTimeMillis()).put("returnAt", plan?.getLong("at") ?: 0L)
    }

    private fun checkPlayable(entry: Entry) {
        ensure(!hidden(entry.id), "请先从已移除列表恢复这个节目")
        ensure(entry.available, "节目入口不可用")
        if (!entry.managed) return
        val directory = checkNotNull(entry.file.parentFile)
        val files = storage.list(directory)
        repeat(files.length()) { i ->
            val item = files.getJSONObject(i)
            val file = directory.checked(item.getString("path"))
            ensure(file.isFile && file.length() == item.getLong("size"), "节目素材缺失或大小已改变")
        }
    }

    private fun change(uri: String, entry: Entry) {
        player.select(uri)
        ensure(entry.file.path == normalized(player.current()), "播放器未确认节目入口，请刷新")
    }

    @Synchronized fun play(id: String, until: Long) {
        val catalog = entries()
        val next = find(id, catalog)
        checkPlayable(next)
        val uri = player.current()
        val previous = plan(uri)
        val nextPlan = if (until != 0L) {
            ensure(until > System.currentTimeMillis(), "临时播放结束时间已过，请检查设备时钟")
            val path = normalized(uri)
            val before = catalog.firstOrNull { it.file.path == path && it.id != id }
                ?: throw IOException("临时播放前请先选择另一个可恢复的本机节目")
            checkPlayable(before)
            val target = previous?.getString("target") ?: before.id
            ensure(target != id, "要提前切回原节目，请使用立即播放")
            JSONObject().put("at", until).put("temporary", next.file.path)
                .put("target", target).put("uri", previous?.getString("uri") ?: uri).toString()
        } else ""
        state.set(planKey, nextPlan)
        try {
            change(next.file.absolutePath, next)
        } catch (failure: Exception) {
            state.set(planKey, previous?.toString().orEmpty())
            throw failure
        }
    }

    @Synchronized fun cancelReturn() = state.set(planKey, "")

    /** Runs locally even with networking disabled, and retries any failed return on the next tick. */
    @Synchronized fun tick(now: Long) {
        if (state.get(planKey).isEmpty()) return
        val value = plan(player.current()) ?: return
        if (now < value.getLong("at")) return
        val entry = find(value.getString("target"))
        checkPlayable(entry)
        change(value.getString("uri"), entry)
        cancelReturn()
    }

    @Synchronized fun remove(id: String, purge: Boolean) {
        val entry = find(id)
        val uri = player.current()
        val plan = plan(uri)
        ensure(entry.file.path != normalized(uri), "请先切换到其他节目")
        ensure(id != plan?.getString("target"), "这是定时切回的节目，请先取消定时")
        if (!purge) {
            state.set("hidden.$id", "1")
            return
        }
        ensure(entry.managed && ProgramFiles.idPattern.matches(id), "旧节目可能共享素材，只允许从列表移除")
        val dir = storage.root.checked(id)
        val trash = storage.root.checked(".trash-$id")
        ensure(!trash.exists() && dir.renameTo(trash), "无法移除节目目录")
        state.set(key(id), "")
        state.set("hidden.$id", "")
        ProgramFiles.erase(trash)
    }

    @Synchronized fun restore(id: String) {
        find(id)
        state.set("hidden.$id", "")
    }

    @Synchronized fun files(id: String): JSONArray = files(find(id))

    private fun files(entry: Entry): JSONArray {
        if (entry.managed) return storage.list(checkNotNull(entry.file.parentFile))
        val length = entry.file.length()
        ensure(length <= ProgramFiles.MAX_JSON, "旧节目入口过大")
        val digest = entry.file.inputStream().use { ProgramFiles.stream(it, null, length) }
        return JSONArray().put(JSONObject().put("path", "index.smil").put("size", length).put("sha256", digest))
    }

    @Synchronized fun resolve(id: String, path: String): File {
        val entry = find(id)
        val files = files(entry)
        repeat(files.length()) { i ->
            val item = files.getJSONObject(i)
            if (path == item.getString("path")) {
                val file = if (entry.managed) checkNotNull(entry.file.parentFile).checked(path) else entry.file
                ensure(file.isFile && file.length() == item.getLong("size"), "素材已改变")
                return file
            }
        }
        throw IOException("节目内没有此文件")
    }
}
