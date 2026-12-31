package com.sagiadinos.garlic.player.java

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Test-only host: no management port, native runtime, launcher, settings or user content. */
class PreviewFixtureActivity : Activity(), Media.Reports {
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var stage: Stage
    private lateinit var black: View
    private lateinit var loading: View
    private var video: Media.AudioVideo? = null
    private var stopped = false
    @Volatile var failure: String? = null
        private set
    internal lateinit var preview: PlaybackPreview
        private set

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_FULLSCREEN)
        val root = FrameLayout(this)
        val full = ViewGroup.LayoutParams.MATCH_PARENT
        stage = Stage(this)
        root.addView(stage, FrameLayout.LayoutParams(full, full))
        loading = View(this).apply { visibility = View.GONE }
        root.addView(loading, FrameLayout.LayoutParams(full, full))
        black = View(this).apply { setBackgroundColor(Color.BLACK); visibility = View.GONE }
        root.addView(black, FrameLayout.LayoutParams(full, full))
        setContentView(root)
        preview = PlayerPreviewSource(ui, stage, loading, black, PlaybackCompositor(root, ui)) { stopped }
    }

    internal fun play(fit: String) {
        check(Looper.myLooper() == Looper.getMainLooper())
        val file = File(filesDir, "test-h264.mp4")
        assets.open("test-h264.mp4").use { input -> file.outputStream().use(input::copyTo) }
        stage.newLayout(JSONObject().put("rootColor", Color.BLACK)
            .put("regions", JSONArray().put(JSONObject().put("name", "video")
                .put("left", 0.1).put("top", 0.1).put("width", 0.8).put("height", 0.8))))
        failure = null
        video = Media.AudioVideo(this, 1L, "video", "silent testsrc2", true, this,
            file.absolutePath, fit, "center", 0.0).also {
            stage.region(0)!!.add(it)
            it.start()
        }
    }

    internal fun progress(): VideoProgress? = video?.progress()
    internal fun pauseVideo() { video?.pause() }
    internal fun blank() { black.visibility = View.VISIBLE }
    override fun pictureShown() { stage.settle() }
    override fun finished(id: Long) = Unit
    override fun timeLeft(id: Long, leftMs: Long) = Unit
    override fun failed(id: Long, error: Int, reason: String) { failure = "$error: $reason" }
    override fun onDestroy() {
        stopped = true
        stage.clearAll()
        super.onDestroy()
    }
}

