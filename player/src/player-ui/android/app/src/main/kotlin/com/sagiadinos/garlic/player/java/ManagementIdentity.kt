package com.sagiadinos.garlic.player.java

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

/** Device TLS key kept by AndroidKeyStore, independent of the production APK signing key. */
class ManagementIdentity : X509ExtendedKeyManager() {
    private val alias = "loopwall-management-v1"
    private val key: PrivateKey
    private val certificate: X509Certificate
    val fingerprint: String
    val context: SSLContext

    init {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!store.containsAlias(alias)) {
            val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore")
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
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
        fingerprint = ProgramFiles.hex(MessageDigest.getInstance("SHA-256").digest(certificate.encoded))
        context = SSLContext.getInstance("TLS").apply { init(arrayOf(this@ManagementIdentity), null, null) }
    }

    override fun chooseServerAlias(type: String?, issuers: Array<out Principal>?, socket: Socket?) =
        alias.takeIf { type.equals("RSA", true) }

    override fun getServerAliases(type: String?, issuers: Array<out Principal>?) =
        arrayOf(alias).takeIf { type.equals("RSA", true) }

    override fun getPrivateKey(name: String?) = key.takeIf { alias == name }
    override fun getCertificateChain(name: String?) = arrayOf(certificate).takeIf { alias == name }
    override fun getClientAliases(type: String?, issuers: Array<out Principal>?): Array<String>? = null
    override fun chooseClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?): String? = null
}
