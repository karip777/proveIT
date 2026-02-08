package com.proveit.app.core.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.google.gson.Gson
import com.proveit.app.BuildConfig
import com.proveit.app.core.models.CaptureMetadata
import com.proveit.app.core.storage.TokenStorage
import dagger.hilt.android.qualifiers.ApplicationContext
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.util.Base64
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Service for cryptographically signing captures.
 */
@Singleton
class CaptureSigningService @Inject constructor(
    @ApplicationContext private val context: Context,
    private val tokenStorage: TokenStorage,
    private val gson: Gson
) {
    
    companion object {
        private const val KEY_ALIAS = "proveit_signing_key"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val SIGNATURE_ALGORITHM = "SHA256withECDSA"
    }
    
    private val keyStore: KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply {
        load(null)
    }
    
    init {
        generateKeyIfNeeded()
    }
    
    /**
     * Signs a capture and returns the signed capture data.
     */
    fun signCapture(
        imageData: ByteArray,
        captureId: String,
        timestamp: Long,
        latitude: Double?,
        longitude: Double?
    ): SignedCapture {
        // 1. Compute image hash
        val imageHash = computeHash(imageData)
        
        // 2. Create metadata
        val metadata = CaptureMetadata(
            captureId = captureId,
            timestamp = timestamp,
            deviceId = tokenStorage.getOrCreateDeviceId(),
            appVersion = BuildConfig.VERSION_NAME,
            imageHash = imageHash,
            latitude = latitude,
            longitude = longitude
        )
        
        // 3. Encode metadata to JSON
        val metadataJson = gson.toJson(metadata)
        val metadataBytes = metadataJson.toByteArray(Charsets.UTF_8)
        
        // 4. Sign metadata
        val signature = sign(metadataBytes)
        
        return SignedCapture(
            imageData = imageData,
            metadata = metadata,
            metadataJson = metadataJson,
            signature = signature,
            signatureAlgorithm = SIGNATURE_ALGORITHM
        )
    }
    
    /**
     * Verifies a signed capture locally.
     */
    fun verifyCapture(signedCapture: SignedCapture): Boolean {
        return try {
            val metadataBytes = signedCapture.metadataJson.toByteArray(Charsets.UTF_8)
            val signatureBytes = Base64.getDecoder().decode(signedCapture.signature)
            
            verify(metadataBytes, signatureBytes)
        } catch (e: Exception) {
            false
        }
    }
    
    /**
     * Gets the public key for server registration.
     */
    fun getPublicKey(): String? {
        return try {
            val publicKey = keyStore.getCertificate(KEY_ALIAS)?.publicKey
            publicKey?.encoded?.let { Base64.getEncoder().encodeToString(it) }
        } catch (e: Exception) {
            null
        }
    }
    
    // ==================== Private Methods ====================
    
    private fun generateKeyIfNeeded() {
        if (keyStore.containsAlias(KEY_ALIAS)) return
        
        val keyPairGenerator = KeyPairGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_EC,
            ANDROID_KEYSTORE
        )
        
        val keyGenParameterSpec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
        )
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(false)
            .build()
        
        keyPairGenerator.initialize(keyGenParameterSpec)
        keyPairGenerator.generateKeyPair()
    }
    
    private fun computeHash(data: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val hashBytes = digest.digest(data)
        return hashBytes.joinToString("") { "%02x".format(it) }
    }
    
    private fun sign(data: ByteArray): String {
        val privateKey = keyStore.getKey(KEY_ALIAS, null) as java.security.PrivateKey
        
        val signature = Signature.getInstance(SIGNATURE_ALGORITHM).apply {
            initSign(privateKey)
            update(data)
        }
        
        val signatureBytes = signature.sign()
        return Base64.getEncoder().encodeToString(signatureBytes)
    }
    
    private fun verify(data: ByteArray, signatureBytes: ByteArray): Boolean {
        val publicKey = keyStore.getCertificate(KEY_ALIAS)?.publicKey
            ?: return false
        
        val signature = Signature.getInstance(SIGNATURE_ALGORITHM).apply {
            initVerify(publicKey)
            update(data)
        }
        
        return signature.verify(signatureBytes)
    }
}

/**
 * Data class representing a signed capture.
 */
data class SignedCapture(
    val imageData: ByteArray,
    val metadata: CaptureMetadata,
    val metadataJson: String,
    val signature: String,
    val signatureAlgorithm: String
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (javaClass != other?.javaClass) return false
        
        other as SignedCapture
        
        if (!imageData.contentEquals(other.imageData)) return false
        if (metadata != other.metadata) return false
        if (signature != other.signature) return false
        
        return true
    }
    
    override fun hashCode(): Int {
        var result = imageData.contentHashCode()
        result = 31 * result + metadata.hashCode()
        result = 31 * result + signature.hashCode()
        return result
    }
}

