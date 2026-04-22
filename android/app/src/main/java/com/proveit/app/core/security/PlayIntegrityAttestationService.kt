package com.proveit.app.core.security

import android.content.Context
import com.google.android.gms.tasks.Task
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityManager
import com.proveit.app.BuildConfig
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.suspendCancellableCoroutine
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

@Singleton
class PlayIntegrityAttestationService @Inject constructor(
    @ApplicationContext context: Context
) : DeviceAttestationService {

    private val integrityManager = IntegrityManagerFactory.createStandard(context)

    @Volatile
    private var tokenProvider: StandardIntegrityManager.StandardIntegrityTokenProvider? = null

    override suspend fun getRegistrationIntegrityToken(deviceId: String, publicKey: String): String {
        val requestHash = sha256Hex("proveit:android-register:$deviceId:$publicKey")
        return requestToken(requestHash)
    }

    override suspend fun getUploadIntegrityToken(metadataJson: String): String {
        val requestHash = sha256Hex("proveit:android-upload:$metadataJson")
        return requestToken(requestHash)
    }

    private suspend fun requestToken(requestHash: String): String {
        val provider = tokenProvider ?: prepareTokenProvider().also { tokenProvider = it }
        val request = StandardIntegrityManager.StandardIntegrityTokenRequest.builder()
            .setRequestHash(requestHash)
            .build()
        val token = awaitTask(provider.request(request))
        return token.token()
    }

    private suspend fun prepareTokenProvider(): StandardIntegrityManager.StandardIntegrityTokenProvider {
        val cloudProjectNumber = BuildConfig.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER.toLongOrNull()
            ?: throw IllegalStateException("Play Integrity is not configured for this build")

        val request = StandardIntegrityManager.PrepareIntegrityTokenRequest.builder()
            .setCloudProjectNumber(cloudProjectNumber)
            .build()
        return awaitTask(integrityManager.prepareIntegrityToken(request))
    }

    private fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}

private suspend fun <T> awaitTask(task: Task<T>): T =
    suspendCancellableCoroutine { continuation ->
        task.addOnSuccessListener { result ->
            continuation.resume(result)
        }
        task.addOnFailureListener { error ->
            continuation.resumeWithException(error)
        }
        task.addOnCanceledListener {
            continuation.cancel()
        }
    }
