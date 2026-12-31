/*
 garlic-player: SMIL Player for Digital Signage
 Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 This file is part of the GarlicSignage source code

 This program is free software: you can redistribute it and/or modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/
package com.sagiadinos.garlic.player.java

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.sagiadinos.garlic.player.NativeCore
import com.sagiadinos.garlic.player.R
import java.io.FileOutputStream
import java.io.IOException
import java.util.ArrayDeque
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Android presentation layer. Only the main thread drains the native SMIL event queue. */
class GarlicActivity : Activity(), Media.Reports {
    private val ui = Handler(Looper.getMainLooper())
    private val events = ArrayDeque<JSONObject>()
    private var freezing = 0
    private val displayValues = Runnable(::refreshDisplayValues)
    private val lifetime = Any()
    @Volatile private var core: NativeCore? = null
    @Volatile private var stopped = false
    private var starting = false
    private var management: ManagementController? = null
    private var settingsDialog: AlertDialog? = null
    private var debugDialog: AlertDialog? = null
    private var menuDialog: AlertDialog? = null
    private lateinit var stage: Stage
    private lateinit var loading: LinearLayout
    private lateinit var loadingText: TextView
    private lateinit var loadingBar: ProgressBar
    private var downloads = JSONObject()
    private var mediaShown = false
    private var launcher: LauncherInterface? = null
    private val blankScreen = BlankScreen()
    private lateinit var black: View
    private val configReceiver = ConfigReceiver(::applyConfiguration)
    private val indexReceiver = SmilIndexReceiver(::playIndex)
    private val watchdog = Watchdog(::uiHangs)
    private var releasedAt = 0L
    private var fastTouches = 0
    private val hold = Runnable(::openMenu)

    @Suppress("DEPRECATION")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_FULLSCREEN)
        hideSystemBars()
        val root = FrameLayout(this)
        val match = ViewGroup.LayoutParams.MATCH_PARENT
        val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
        stage = Stage(this)
        root.addView(stage, FrameLayout.LayoutParams(match, match))
        root.addView(createLoading(), FrameLayout.LayoutParams(wrap, wrap, Gravity.CENTER))
        black = View(this).apply {
            setBackgroundColor(Color.BLACK)
            isClickable = true
            visibility = View.GONE
        }
        root.addView(black, FrameLayout.LayoutParams(match, match))
        setContentView(root)

        launcher = when {
            isPackageInstalled(GarlicLauncher.PACKAGE_NAME) -> GarlicLauncher(applicationContext, ::logLauncherWarning)
            isPackageInstalled(PhilipsLauncher.PACKAGE_NAME) -> PhilipsLauncher(applicationContext)
            else -> null
        }
        blankScreen.setControl(launcher)
        register(configReceiver, ConfigReceiver.ACTION)
        register(indexReceiver, SmilIndexReceiver.ACTION)
        watchdog.start()
        val storage = Manifest.permission.WRITE_EXTERNAL_STORAGE
        if (checkSelfPermission(storage) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(storage), STORAGE_REQUEST)
        } else startCore()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == STORAGE_REQUEST) startCore()
    }

    override fun onDestroy() {
        stopped = true
        watchdog.stop()
        management?.close()
        settingsDialog?.dismiss()
        menuDialog?.dismiss()
        debugDialog?.dismiss()
        ui.removeCallbacks(displayValues)
        ui.removeCallbacks(hold)
        unregisterReceiver(configReceiver)
        unregisterReceiver(indexReceiver)
        val old = synchronized(lifetime) { core.also { core = null } }
        stage.clearAll()
        events.clear()
        old?.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    @Suppress("DEPRECATION")
    private fun hideSystemBars() {
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
    }

    private fun startCore() {
        if (starting || stopped || isFinishing) return
        starting = true
        val asked = launcher ?: return createCore(null)
        Thread({
            val deadline = SystemClock.uptimeMillis() + 5000
            do {
                if (stopped) return@Thread
                asked.fetchDeviceInformation()
                if (asked.getUUIDFromLauncher().isNotEmpty()) break
                SystemClock.sleep(250)
            } while (SystemClock.uptimeMillis() < deadline)
            val values = DisplayValues(asked)
            ui.post { createCore(values) }
        }, "launcher").start()
    }

    private class DisplayValues(asked: LauncherInterface) {
        private val device = asked.getDeviceModel()
        private val display = asked.getDisplayHardware()
        private val hours = asked.fetchOperatingHours()
        private val celsius = asked.fetchTemperatureCpuFallback()
        private val throttling = asked.fetchThrottlingFallback()

        fun publish(player: NativeCore) {
            player.setDisplayOperatingHours(hours ?: -1)
            player.setTemperatureCpuFallback(celsius ?: -1)
            player.setThrottlingFallback(throttling)
            if (device != null && device.size >= 2) player.setDeviceModel(device[0], device[1])
            if (display != null && display.size >= 4) player.setDisplayHardware(display[0], display[1], display[2], display[3])
        }
    }

    private fun refreshDisplayValues() {
        val asked = launcher ?: return
        if (stopped || core == null) return
        Thread({
            if (asked.getDeviceModel()?.any { it.isEmpty() } == true) asked.fetchDeviceInformation()
            val values = DisplayValues(asked)
            ui.post { core?.let(values::publish) }
        }, "display values").start()
        ui.postDelayed(displayValues, DISPLAY_VALUES_MS)
    }

    private fun createCore(values: DisplayValues?) {
        if (core != null || isFinishing || stopped) return
        val paths = Paths(this)
        val companion = launcher
        val supervisor = companion?.let {
            object : NativeCore.Supervisor {
                override fun reboot(taskId: String) { if (!stopped) it.rebootOS(taskId) }
                override fun installSoftware(path: String) { if (!stopped) it.installSoftware(path) }
            }
        }
        val agent = companion?.let { "${it.getLauncherName()}-${it.getLauncherVersion()}" }.orEmpty()
        val player = NativeCore(paths.ini, paths.cache, paths.logs, "", companion?.getUUIDFromLauncher().orEmpty(),
            agent, Paths.caBundle(this), ::drain, supervisor)
        core = player
        tellDisplayMode()
        if (values != null) {
            values.publish(player)
            ui.postDelayed(displayValues, DISPLAY_VALUES_MS)
        } else {
            player.setDisplayOperatingHours(-1)
            player.setTemperatureCpuFallback(-1)
            player.setThrottlingFallback(null)
        }
        player.start()?.let { error ->
            Log.e(TAG, "garlic-player cannot start: $error")
            loadingText.text = getString(R.string.startup_failed, error)
            loadingBar.visibility = View.GONE
            loading.visibility = View.VISIBLE
            return
        }
        if (companion != null && player.standbyMode() == "deep") companion.takeOverSchedule()
        drain()
        if (companion != null) takeLauncherDefaults(player, companion)
        management = ManagementController(this, ui, object : ProgramLibrary.Player {
            override fun current(): String = JSONObject(player.settings()).getString("indexUri")
            override fun select(uri: String) {
                val next = JSONObject(player.settings()).put("indexUri", uri)
                if (player.changeSettings(next.toString()) != null) throw IOException("播放器拒绝了节目入口")
                settingsDialog?.dismiss()
            }
        })
        if (settings(player).optString("indexUri").isEmpty()) {
            settingsDialog = Dialogs.settings(this, player, true, ::finish, ::openManagement)
        }
    }

    private fun takeLauncherDefaults(player: NativeCore, companion: LauncherInterface) {
        val next = settings(player)
        val url = companion.getContentUrlFromLauncher()
        val name = companion.getPlayerNameFromLauncher()
        val takeUrl = next.optString("indexUri").isEmpty() && url.isNotEmpty()
        val takeName = name.isNotEmpty() && next.optString("playerName") == next.optString("uuid").substringAfterLast('-')
        if (!takeUrl && !takeName) return
        if (takeUrl) next.put("indexUri", url)
        if (takeName) next.put("playerName", name)
        player.changeSettings(next.toString())?.let { Log.w(TAG, "defaults of the launcher not taken: $it") }
    }

    private fun settings(player: NativeCore) = try { JSONObject(player.settings()) } catch (_: JSONException) { JSONObject() }

    private fun drain() {
        val player = core ?: return
        try {
            val taken = JSONArray(player.takeEvents())
            for (i in 0 until taken.length()) events.add(taken.getJSONObject(i))
        } catch (error: JSONException) {
            Log.e(TAG, "events of the core: ${error.message}")
        }
        handleEvents()
    }

    // Freeze all outgoing surfaces before releasing the decoder for another video.
    private fun handleEvents() {
        while (core != null && events.isNotEmpty()) {
            if (freezing > 0 && events.first.optString("type") != "freeze") return
            try {
                handle(events.remove())
            } catch (error: JSONException) {
                Log.e(TAG, "event of the core: ${error.message}")
            }
        }
        if (core == null || freezing > 0) return
        stage.settle()
        updateLoading()
    }

    private fun frozen() {
        --freezing
        ui.post(::handleEvents)
    }

    override fun pictureShown() {
        ui.post { if (core != null && freezing == 0) stage.settle() }
    }

    private fun handle(event: JSONObject) {
        val id = event.optLong("id")
        when (event.getString("type")) {
            "layout" -> {
                stage.newLayout(event)
                mediaShown = false
            }
            "background" -> stage.backgroundImage(event.optString("src"), event.optString("path"))
            "start" -> start(event)
            "fadeOut" -> stage.regions().forEach { it.fadeOut(id) }
            "freeze" -> for (region in stage.regions()) {
                if (region.find(id) != null) {
                    ++freezing
                    region.freeze(id, ::frozen)
                }
            }
            "stop" -> {
                blankScreen.end(id)
                updateBlack()
                stage.stop(id)
            }
            "repeat" -> {
                val media = stage.regions().mapNotNull { it.find(id) }
                media.forEach(Media::clearTint)
                media.forEach(Media::replay)
            }
            "pause", "resume" -> for (region in stage.regions()) {
                val medium = region.find(id) ?: continue
                if (event.getString("type") == "pause") {
                    medium.pause()
                    region.update()
                } else {
                    medium.resume()
                    region.raise(medium)
                }
            }
            "clearCaches" -> clearCaches(event.optBoolean("web"))
            "screenshot" -> screenshot(event.optString("path"))
            "screenPower" -> launcher?.let {
                if (event.optBoolean("on", true)) it.setScreenOn() else it.setScreenOff()
            }
            "downloads" -> downloads = event
            "deviceSettings" -> {
                if (!event.isNull("volume")) setMasterVolume(event.getInt("volume"))
                launcher?.let {
                    if (!event.isNull("brightness")) it.setBrightness(event.getInt("brightness"))
                    it.setPlayerName(event.optString("playerName"))
                    it.setContentUrl(event.optString("indexUri"))
                }
            }
        }
    }

    private fun start(event: JSONObject) {
        val player = core ?: return
        val id = event.getLong("id")
        val kind = event.getString("kind")
        val source = event.optString("source")
        val label = event.optString("label")
        if (kind == "command") {
            if (source.equals("adapi:blankScreen", ignoreCase = true)) {
                blankScreen.begin(id, player.standbyMode()) { player.remainingTime(id) }
                updateBlack()
            } else failed(id, Media.OPEN, "unknown command $source")
            return
        }
        val regions = event.optJSONArray("regions") ?: return
        var primary = true
        for (i in 0 until regions.length()) {
            val definition = regions.getJSONObject(i)
            val region = stage.region(definition.getInt("index")) ?: continue
            if (kind != "web" && kind != "brush" && Media.missing(source)) {
                if (primary) failed(id, Media.NOT_AVAILABLE, "missing in the cache")
                primary = false
                continue
            }
            val fit = definition.optString("fit")
            val align = definition.optString("align")
            val medium = when (kind) {
                "image" -> Media.Image(this, id, label, primary, this, source, fit, align)
                "video", "audio" -> Media.AudioVideo(this, id, kind, label, primary, this,
                    source, fit, align, definition.optDouble("volume", 1.0))
                "web" -> Media.Web(this, id, label, primary, this, source)
                "brush" -> Media.Brush(this, id, label, primary, this, event.color("color"))
                else -> continue
            }
            primary = false
            medium.transIn = event.optLong("transIn")
            medium.transOut = event.optLong("transOut")
            medium.transInColor = event.color("transInColor")
            medium.transOutColor = event.color("transOutColor")
            medium.transInWipe = event.optString("transInWipe")
            medium.transOutWipe = event.optString("transOutWipe")
            medium.transInEdge = definition.optDouble("transInEdge", 0.0).toFloat()
            medium.transOutEdge = definition.optDouble("transOutEdge", 0.0).toFloat()
            region.add(medium)
            medium.start()
        }
    }

    private fun JSONObject.color(key: String) = if (isNull(key)) null else optLong(key).toInt()

    @Suppress("DEPRECATION")
    private fun tellDisplayMode() {
        val display = windowManager.defaultDisplay
        val metrics = DisplayMetrics()
        display.getRealMetrics(metrics)
        core?.setDisplayMode(metrics.widthPixels, metrics.heightPixels, Math.round(display.refreshRate))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        tellDisplayMode()
    }

    override fun finished(id: Long) { core?.mediaFinished(id) }
    override fun timeLeft(id: Long, leftMs: Long) { core?.mediaTimeLeft(id, leftMs) }
    override fun failed(id: Long, error: Int, reason: String) { core?.mediaFailed(id, error, reason) }

    private fun setMasterVolume(percent: Int) {
        val audio = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        if (audio.isVolumeFixed) return
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val level = Math.round(max * percent.coerceIn(0, 100) / 100f)
        try {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, level, 0)
        } catch (refused: SecurityException) {
            Log.w(TAG, "master volume not set: ${refused.message}")
        }
    }

    private fun applyConfiguration(path: String) {
        if (core?.applyConfiguration(path) != true) Log.w(TAG, "configuration not applied: $path")
    }

    private fun playIndex(path: String) { core?.playIndex(path) }

    private fun quit() {
        launcher?.closedCorrectly()
        finishAndRemoveTask()
    }

    private fun logLauncherWarning(message: String) {
        ui.post { core?.logWarning("GarlicLauncher", message) }
    }

    private fun uiHangs() {
        if (stopped) return
        val action = if (launcher == null) "no launcher, no restart" else "restart of the device"
        val message = "UI thread hangs for ${Watchdog.TIMEOUT_MS / 1000} s, $action: ${Watchdog.uiStack()}"
        Log.e(TAG, message)
        synchronized(lifetime) { core?.logWarning("Watchdog", message) }
        if (!stopped) launcher?.rebootOS("Watchdog")
    }

    private fun register(receiver: BroadcastReceiver, action: String) {
        val filter = IntentFilter(action)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        else registerReceiver(receiver, filter)
    }

    @Suppress("DEPRECATION")
    private fun isPackageInstalled(name: String) = try {
        packageManager.getPackageInfo(name, 0)
        true
    } catch (_: PackageManager.NameNotFoundException) { false }

    private fun clearCaches(web: Boolean) {
        if (web) {
            WebStorage.getInstance().deleteAllData()
            CookieManager.getInstance().apply {
                removeAllCookies(null)
                flush()
            }
            WebView(this).apply {
                clearCache(true)
                destroy()
            }
        }
        core?.cachesCleared()
    }

    private fun screenshot(path: String) {
        val root = stage.rootView
        val width = maxOf(1, root.width)
        val height = maxOf(1, root.height)
        val overlay = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(overlay))
        val screen = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(screen).apply { drawColor(Color.BLACK) }
        val videos = mutableListOf<SurfaceView>()
        collectVideos(stage, videos)
        copyVideos(videos, 0, canvas) {
            try {
                if (!stopped) {
                    canvas.drawBitmap(overlay, 0f, 0f, null)
                    FileOutputStream(path).use { screen.compress(Bitmap.CompressFormat.JPEG, 60, it) }
                }
            } catch (error: IOException) {
                Log.w(TAG, "screenshot: ${error.message}")
            } finally {
                overlay.recycle()
                screen.recycle()
                core?.screenshotTaken(path)
            }
        }
    }

    private fun collectVideos(view: View, videos: MutableList<SurfaceView>) {
        if (view is SurfaceView && view.isShown && view.width > 0 && view.height > 0) videos.add(view)
        else if (view is ViewGroup) for (i in 0 until view.childCount) collectVideos(view.getChildAt(i), videos)
    }

    private fun copyVideos(videos: List<SurfaceView>, index: Int, canvas: Canvas, done: () -> Unit) {
        if (stopped || index >= videos.size) return done()
        val video = videos[index]
        if (video.width <= 0 || video.height <= 0) return copyVideos(videos, index + 1, canvas, done)
        val frame = Bitmap.createBitmap(video.width, video.height, Bitmap.Config.ARGB_8888)
        fun next() {
            frame.recycle()
            copyVideos(videos, index + 1, canvas, done)
        }
        try {
            PixelCopy.request(video, frame, { result ->
                if (!stopped && result == PixelCopy.SUCCESS) {
                    val at = IntArray(2)
                    video.getLocationInWindow(at)
                    canvas.drawBitmap(frame, at[0].toFloat(), at[1].toFloat(), null)
                }
                next()
            }, ui)
        } catch (_: IllegalArgumentException) {
            next() // The surface may disappear as playback ends.
        }
    }

    private fun createLoading(): View {
        val context = Dialogs.scaled(this)
        val density = context.resources.displayMetrics.density
        loading = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
        }
        loadingText = TextView(context).apply {
            setTextColor(Color.rgb(232, 232, 235))
            textSize = 20f
            gravity = Gravity.CENTER
        }
        loading.addView(loadingText, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        loadingBar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply { max = 1000 }
        loading.addView(loadingBar, LinearLayout.LayoutParams(Math.round(400 * density), Math.round(12 * density)))
        return loading
    }

    private fun updateLoading() {
        if (stage.showsMedia()) mediaShown = true
        val total = downloads.optLong("total")
        if (total == 0L || mediaShown) {
            loading.visibility = View.GONE
            return
        }
        val done = downloads.optLong("done")
        val bytesTotal = downloads.optLong("bytesTotal")
        loadingText.text = getString(R.string.loading_progress, minOf(done + 1, total), total)
        val fraction = if (bytesTotal > 0) downloads.optLong("bytesDone").toDouble() / bytesTotal else done.toDouble() / total
        loadingBar.progress = Math.round(1000 * fraction.coerceIn(0.0, 1.0)).toInt()
        loading.visibility = View.VISIBLE
    }

    private fun updateBlack() {
        black.visibility = if (blankScreen.covers()) View.VISIBLE else View.GONE
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                fastTouches = if (SystemClock.uptimeMillis() - releasedAt < 500) fastTouches + 1 else 1
                ui.removeCallbacks(hold)
                if (fastTouches >= 10) openMenu() else ui.postDelayed(hold, 10_000)
            }
            MotionEvent.ACTION_UP -> {
                releasedAt = SystemClock.uptimeMillis()
                ui.removeCallbacks(hold)
                activate(event.x, event.y)
            }
            MotionEvent.ACTION_CANCEL -> ui.removeCallbacks(hold)
        }
        return super.dispatchTouchEvent(event)
    }

    private fun activate(x: Float, y: Float) {
        val player = core ?: return
        if (blankScreen.covers()) return
        val place = Rect()
        for (i in stage.childCount - 1 downTo 0) {
            val child = stage.getChildAt(i) as? Stage.Region ?: continue
            val medium = child.topMedium() ?: continue
            child.getHitRect(place)
            if (place.contains(x.toInt(), y.toInt())) {
                player.activated(medium.id)
                return
            }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val player = core
        if (event.action != KeyEvent.ACTION_DOWN || player == null) return super.dispatchKeyEvent(event)
        if (event.keyCode == KeyEvent.KEYCODE_MENU && event.repeatCount == 0) {
            openMenu()
            return true
        }
        if (event.isCtrlPressed) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_S -> openSettings()
                KeyEvent.KEYCODE_D -> openDebug()
                KeyEvent.KEYCODE_Q -> quit()
                else -> return super.dispatchKeyEvent(event)
            }
            return true
        }
        val character = event.unicodeChar
        if (character in 33..126 && !event.isAltPressed) {
            player.accessKey(character.toChar())
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun openMenu() {
        fastTouches = 0
        if (stopped || isFinishing || menuDialog?.isShowing == true) return
        menuDialog = Dialogs.menu(this, ::openSettings, ::openManagement, ::openDebug, ::quit)
    }

    private fun openManagement() { management?.show() }

    private fun openSettings() {
        val player = core ?: return
        if (settingsDialog?.isShowing != true) {
            settingsDialog = Dialogs.settings(this, player, false, null, ::openManagement)
        }
    }

    private fun openDebug() {
        val player = core ?: return
        if (debugDialog?.isShowing != true) debugDialog = Dialogs.debug(this, player, stage::playing, launcher)
    }

    companion object {
        private const val TAG = "garlic-player"
        private const val STORAGE_REQUEST = 1
        private const val DISPLAY_VALUES_MS = 300_000L
    }
}
