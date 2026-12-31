package com.sagiadinos.garlic.player.java

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.math.BigInteger
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.Date
import javax.net.ssl.SSLContext
import javax.net.ssl.X509ExtendedKeyManager
import javax.security.auth.x500.X500Principal

private const val ORIGINAL = "loopwall-management-v1"
private const val TLS_KEY = "loopwall-management-tls-v2"

// API 25's Conscrypt signs a pre-hashed TLS transcript. A key's digest authorizations
// cannot be changed in place. Keep working identities on newer devices and never roll back.
internal fun managementAlias(sdk: Int, original: Boolean, updated: Boolean) =
    if (original && !updated && sdk > Build.VERSION_CODES.O_MR1) ORIGINAL else TLS_KEY

private fun X509Certificate.pin() =
    ProgramFiles.hex(MessageDigest.getInstance("SHA-256").digest(encoded))

/** Device TLS key kept by AndroidKeyStore, independent of the production APK signing key. */
class ManagementIdentity : X509ExtendedKeyManager() {
    private val alias: String
    private val previousPin: String?
    private val key: PrivateKey
    private val certificate: X509Certificate
    val fingerprint: String
    val context: SSLContext

    init {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val original = store.getCertificate(ORIGINAL) as? X509Certificate
        alias = managementAlias(Build.VERSION.SDK_INT, original != null, store.containsAlias(TLS_KEY))
        previousPin = original?.pin()
        if (!store.containsAlias(alias)) {
            val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore")
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setKeySize(2048)
                // Conscrypt requests NONEwithRSA after hashing the TLS 1.2 transcript itself.
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256,
                    KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                .setCertificateSubject(X500Principal("CN=LoopWall Player"))
                .setCertificateSerialNumber(BigInteger.ONE)
                .setCertificateNotBefore(Date(0))
                .setCertificateNotAfter(Date(4102444800000L))
                .build()
            generator.initialize(spec)
            generator.generateKeyPair()
        }
        certificate = store.getCertificate(alias) as X509Certificate
        key = store.getKey(alias, null) as PrivateKey
        fingerprint = certificate.pin()
        context = SSLContext.getInstance("TLS").apply { init(arrayOf(this@ManagementIdentity), null, null) }
    }

    fun recognizes(pin: String) = pin == fingerprint || pin == previousPin

    override fun chooseServerAlias(type: String?, issuers: Array<out Principal>?, socket: Socket?) =
        alias.takeIf { type.equals("RSA", true) }

    override fun getServerAliases(type: String?, issuers: Array<out Principal>?) =
        arrayOf(alias).takeIf { type.equals("RSA", true) }

    override fun getPrivateKey(name: String?) = key.takeIf { alias == name }
    override fun getCertificateChain(name: String?) = arrayOf(certificate).takeIf { alias == name }
    override fun getClientAliases(type: String?, issuers: Array<out Principal>?): Array<String>? = null
    override fun chooseClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?): String? = null
}
