package com.sagiadinos.garlic.launcher.configuration

import java.math.BigInteger
import java.security.NoSuchAlgorithmException
import java.security.SecureRandom
import java.security.spec.InvalidKeySpecException
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** Preserve the legacy service PIN format for in-place upgrades, including signed hexadecimal values. */
class PasswordHasher {
    fun generateSalt(): String = ByteArray(16).also { SecureRandom().nextBytes(it) }.contentToString()

    fun hashClearTextWithSalt(clearText: String, salt: String, iterations: Int): String? {
        val spec = PBEKeySpec(clearText.toCharArray(), salt.toByteArray(), iterations, 160)
        return try {
            val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1")
            BigInteger(key.generateSecret(spec).encoded).toString(16)
        } catch (_: InvalidKeySpecException) {
            null
        } catch (_: NoSuchAlgorithmException) {
            null
        } finally {
            spec.clearPassword()
        }
    }

    companion object {
        const val ITERATIONS = 100_000
        const val LEGACY_ITERATIONS = 1_000
    }
}
