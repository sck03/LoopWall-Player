package com.sagiadinos.garlic.launcher.helper

import android.os.CountDownTimer
import com.sagiadinos.garlic.launcher.MainActivity
import com.sagiadinos.garlic.launcher.R

class LauncherCountDownTimer(private val activity: MainActivity) {
    private var countdown: CountDownTimer? = null
    private var duration = 0L
    private var interval = 0L

    fun setCountDown(startTimeMillis: Long, intervalMillis: Long) {
        duration = startTimeMillis
        interval = intervalMillis
    }

    fun start() {
        if (isRunning()) return
        countdown = object : CountDownTimer(duration, interval) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = ((millisUntilFinished + 999) / 1000).toString()
                activity.setBtStartPlayerText(activity.getString(R.string.count_down, seconds))
            }

            override fun onFinish() {
                countdown = null
                activity.setBtStartPlayerText(activity.getString(R.string.play))
                activity.startGarlicPlayerInstantly(null)
            }
        }
        countdown?.start()
    }

    fun cancel() {
        countdown?.cancel()
        countdown = null
    }

    fun isRunning() = countdown != null
}
