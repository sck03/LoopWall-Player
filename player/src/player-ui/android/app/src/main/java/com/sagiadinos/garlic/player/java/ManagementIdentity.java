package com.sagiadinos.garlic.player.java;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.math.BigInteger;
import java.net.Socket;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Date;

import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.security.auth.x500.X500Principal;

/** A unique, non-exportable identity for this installation, independent of the APK release key. */
final class ManagementIdentity extends X509ExtendedKeyManager
{
    private static final String ALIAS = "loopwall-management-v1";
    private final PrivateKey key;
    private final X509Certificate certificate;
    final String fingerprint;
    final SSLContext context;

    ManagementIdentity() throws Exception
    {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(ALIAS))
        {
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                .setCertificateSubject(new X500Principal("CN=LoopWall Player"))
                .setCertificateSerialNumber(BigInteger.ONE)
                .setCertificateNotBefore(new Date(0))
                .setCertificateNotAfter(new Date(4102444800000L))
                .build());
            generator.generateKeyPair();
        }
        certificate = (X509Certificate) store.getCertificate(ALIAS);
        key = (PrivateKey) store.getKey(ALIAS, null);
        fingerprint = ProgramFiles.hex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
        context = SSLContext.getInstance("TLS");
        context.init(new KeyManager[]{this}, null, null);
    }

    @Override public String chooseServerAlias(String type, Principal[] issuers, Socket socket)
    {
        return "RSA".equalsIgnoreCase(type) ? ALIAS : null;
    }
    @Override public String[] getServerAliases(String type, Principal[] issuers)
    {
        return "RSA".equalsIgnoreCase(type) ? new String[]{ALIAS} : null;
    }
    @Override public PrivateKey getPrivateKey(String alias) { return ALIAS.equals(alias) ? key : null; }
    @Override public X509Certificate[] getCertificateChain(String alias)
    {
        return ALIAS.equals(alias) ? new X509Certificate[]{certificate} : null;
    }
    @Override public String[] getClientAliases(String type, Principal[] issuers) { return null; }
    @Override public String chooseClientAlias(String[] types, Principal[] issuers, Socket socket) { return null; }
}
