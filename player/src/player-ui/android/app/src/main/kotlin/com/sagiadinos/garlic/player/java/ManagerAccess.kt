package com.sagiadinos.garlic.player.java

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.TimeUnit

/** One revocable primary manager, plus optional password-based operators. Stored values are digests only. */
class ManagerAccess(private val state: ProgramLibrary.State) {
    companion object {
        const val AUTH = "managerDigest"
        const val PASSWORD = "passwordDigest"
        private val window = TimeUnit.MINUTES.toNanos(5)
    }

    private val random = SecureRandom()
    private var pairing = ""
    private var expires = 0L
    private var attempts = 0
    private var failures = 0
    private var retryAt = 0L

    val passwordEnabled get() = state.get(PASSWORD).isNotEmpty()
    val paired get() = state.get(AUTH).isNotEmpty() || passwordEnabled

    @Synchronized fun beginPairing(): String {
        pairing = String.format(Locale.ROOT, "%08d", random.nextInt(100000000))
        attempts = 5
        expires = System.nanoTime() + window
        return pairing
    }

    @Synchronized fun code(): String {
        if (System.nanoTime() - expires >= 0 || attempts <= 0) pairing = ""
        return pairing
    }

    @Synchronized fun cancelPairing() { pairing = "" }

    @Synchronized fun revoke() {
        state.set(AUTH, "")
        setPassword("")
        cancelPairing()
    }

    private fun same(first: String, second: String) = MessageDigest.isEqual(first.toByteArray(), second.toByteArray())

    @Synchronized fun pair(input: String): String {
        ensure(code().isNotEmpty(), "请在播放器或主管理器上生成新的配对码")
        --attempts
        ensure(same(pairing, input), "配对码不正确，连续输错 5 次后需要重新生成")
        val token = ProgramFiles.hex(ByteArray(32).also(random::nextBytes))
        grant(ProgramFiles.hash(token))
        return token
    }

    @Synchronized fun grant(digest: String) {
        ensure(ProgramFiles.digestPattern.matches(digest), "无效授权")
        state.set(AUTH, digest)
        cancelPairing()
    }

    fun matches(digest: String, password: Boolean) = same(state.get(if (password) PASSWORD else AUTH), digest)

    @Synchronized fun authorize(digest: String, password: Boolean) {
        if (!password) {
            ensure(matches(digest, false), "管理授权已失效，请重新配对")
            return
        }
        ensure(passwordEnabled, "此设备未启用固定管理密码")
        ensure(retryAt == 0L || System.nanoTime() - retryAt >= 0, "密码尝试过多，请等待 5 分钟再试")
        if (!matches(digest, true)) {
            if (++failures >= 5) {
                failures = 0
                retryAt = System.nanoTime() + window
            }
            throw java.io.IOException("管理密码错误或已修改，请重新输入")
        }
        failures = 0
        retryAt = 0
    }

    @Synchronized fun setPassword(digest: String) {
        ensure(digest.isEmpty() || ProgramFiles.digestPattern.matches(digest), "密码设置无效")
        state.set(PASSWORD, digest)
        failures = 0
        retryAt = 0
    }
}
