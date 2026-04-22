package com.proveit.app.features.camera.data

import com.proveit.app.BuildConfig
import com.proveit.app.core.models.Capture
import com.proveit.app.core.models.CaptureUploadResponse
import com.proveit.app.core.network.productionApiBaseUrl
import com.proveit.app.core.network.ApiService
import com.proveit.app.core.security.DeviceAttestationService
import com.proveit.app.core.security.SignedCapture
import com.proveit.app.features.auth.data.AuthRepository
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Repository for capture operations.
 */
@Singleton
class CaptureRepository @Inject constructor(
    private val apiService: ApiService,
    private val authRepository: AuthRepository,
    private val deviceAttestationService: DeviceAttestationService,
) {
    
    /**
     * Uploads a signed capture to the server.
     */
    suspend fun uploadCapture(
        signedCapture: SignedCapture,
        showAttribution: Boolean? = null
    ): Result<CaptureUploadResponse> {
        return try {
            try {
                authRepository.ensureDeviceEnrollment()
            } catch (_: Exception) {
                return Result.failure(Exception("Verification unsuccessful. Device registration failed."))
            }

            val playIntegrityToken = try {
                deviceAttestationService.getUploadIntegrityToken(signedCapture.metadataJson)
            } catch (_: Exception) {
                if (allowLocalDevelopmentAttestationBypass()) {
                    null
                } else {
                    return Result.failure(Exception("Verification unsuccessful. Device attestation failed."))
                }
            }

            val requestParts = buildCaptureUploadRequestParts(
                signedCapture = signedCapture,
                playIntegrityToken = playIntegrityToken,
                showAttribution = showAttribution,
            )
            val imagePart = MultipartBody.Part.createFormData(
                requestParts.filePartName,
                requestParts.filename,
                signedCapture.fileData.toRequestBody(signedCapture.mimeType.toMediaType())
            )
            
            val metadataPart = requestParts.metadataJson
                .toRequestBody("application/json".toMediaType())
            val attestationPayloadPart = requestParts.attestationPayload
                .toRequestBody("application/json".toMediaType())
            
            val response = apiService.uploadCapture(
                file = imagePart,
                metadata = metadataPart,
                attestationPayload = attestationPayloadPart
            )
            
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!)
            } else {
                val errorBody = response.errorBody()?.string()
                val errorMessage = errorBody?.let {
                    runCatching { JSONObject(it).optString("error") }
                        .getOrNull()
                        ?.takeIf(String::isNotBlank)
                } ?: "Upload failed: ${response.code()}"
                Result.failure(Exception(errorMessage))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Fetches user captures with pagination.
     */
    suspend fun getCaptures(page: Int, limit: Int): Result<List<Capture>> {
        return try {
            val response = apiService.getCaptures(page, limit)
            
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!.captures)
            } else {
                Result.failure(Exception("Failed to fetch captures"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Fetches a single capture by ID.
     */
    suspend fun getCapture(id: String): Result<Capture> {
        return try {
            val response = apiService.getCapture(id)
            
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!.capture)
            } else {
                Result.failure(Exception("Capture not found"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Deletes a capture.
     */
    suspend fun deleteCapture(id: String): Result<Unit> {
        return try {
            val response = apiService.deleteCapture(id)
            
            if (response.isSuccessful) {
                Result.success(Unit)
            } else {
                Result.failure(Exception("Failed to delete capture"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun allowLocalDevelopmentAttestationBypass(): Boolean {
        return BuildConfig.DEBUG &&
            BuildConfig.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER.isBlank() &&
            BuildConfig.API_BASE_URL != productionApiBaseUrl
    }
}
