package com.tsekpointmobile

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.spec.ECGenParameterSpec

class TsekpointKeystoreModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val KEY_ALIAS = "tsekpoint_enforcer_ecdsa_key"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    }

    override fun getName(): String = "TsekpointKeystore"

    private fun ensureKeyPair(): KeyStore.PrivateKeyEntry {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getEntry(KEY_ALIAS, null) as? KeyStore.PrivateKeyEntry
        if (existing != null) return existing

        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
        )
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .build()

        kpg.initialize(spec)
        kpg.generateKeyPair()
        return ks.getEntry(KEY_ALIAS, null) as KeyStore.PrivateKeyEntry
    }

    @ReactMethod
    fun getOrCreatePublicKeyPem(promise: Promise) {
        try {
            val entry = ensureKeyPair()
            val encoded = Base64.encodeToString(entry.certificate.publicKey.encoded, Base64.NO_WRAP)
            val lines = encoded.chunked(64).joinToString("\n")
            val pem = "-----BEGIN PUBLIC KEY-----\n$lines\n-----END PUBLIC KEY-----"
            promise.resolve(pem)
        } catch (e: Exception) {
            promise.reject("KEYSTORE_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun signPayload(canonicalPayload: String, promise: Promise) {
        try {
            val entry = ensureKeyPair()
            val signature = Signature.getInstance("SHA256withECDSA").apply {
                initSign(entry.privateKey)
                update(canonicalPayload.toByteArray(Charsets.UTF_8))
            }
            val sigBytes = signature.sign()
            promise.resolve(Base64.encodeToString(sigBytes, Base64.NO_WRAP))
        } catch (e: Exception) {
            promise.reject("SIGN_ERROR", e.message, e)
        }
    }
}
