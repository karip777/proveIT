package com.proveit.app.core.network

import com.google.gson.annotations.SerializedName
import com.proveit.app.core.models.CaptureResponse
import com.proveit.app.core.models.CapturesResponse
import com.proveit.app.core.models.CaptureUploadResponse
import com.proveit.app.core.models.DeviceInfo
import com.proveit.app.core.models.UserEnvelope
import com.proveit.app.core.models.UserProfileResponse
import com.proveit.app.features.verify.PublicVerification
import com.proveit.app.features.verify.VerificationLookupResponse
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.*

/**
 * Retrofit API service interface defining all API endpoints.
 */
interface ApiService {
    @GET("auth/check-username/{username}")
    suspend fun checkUsername(
        @Path("username") username: String
    ): Response<UsernameAvailabilityResponse>

    @POST("auth/sync-profile")
    suspend fun syncProfile(
        @Body request: SyncProfileRequest
    ): Response<SyncProfileResponse>

    @POST("auth/device")
    suspend fun registerDevice(
        @Body deviceInfo: DeviceInfo
    ): Response<DeviceRegistrationResponse>
    
    // ==================== User ====================
    
    @GET("users/me")
    suspend fun getProfile(): Response<UserProfileResponse>
    
    @PATCH("users/me")
    suspend fun updateProfile(
        @Body request: UpdateProfileRequest
    ): Response<UserEnvelope>

    @POST("report")
    suspend fun reportContent(
        @Body request: ReportRequest
    ): Response<ReportResponse>

    @HTTP(method = "DELETE", path = "users/me", hasBody = true)
    suspend fun deleteAccount(
        @Body request: DeleteAccountRequest
    ): Response<Unit>
    
    // ==================== Captures ====================
    
    @Multipart
    @POST("captures")
    suspend fun uploadCapture(
        @Part file: MultipartBody.Part,
        @Part("metadata") metadata: RequestBody,
        @Part("attestation_payload") attestationPayload: RequestBody?
    ): Response<CaptureUploadResponse>
    
    @GET("captures")
    suspend fun getCaptures(
        @Query("page") page: Int,
        @Query("limit") limit: Int
    ): Response<CapturesResponse>
    
    @GET("captures/{id}")
    suspend fun getCapture(
        @Path("id") id: String
    ): Response<CaptureResponse>

    @GET("lookup")
    suspend fun lookupVerification(
        @Query("q") query: String
    ): Response<VerificationLookupResponse>

    @GET("verify/{id}")
    suspend fun getPublicVerification(
        @Path("id") id: String
    ): Response<PublicVerification>
    
    @DELETE("captures/{id}")
    suspend fun deleteCapture(
        @Path("id") id: String
    ): Response<Unit>
}

// ==================== Request Models ====================

data class SyncProfileRequest(
    @SerializedName("display_name")
    val displayName: String?,
    @SerializedName("is_anonymous")
    val isAnonymous: Boolean,
    val username: String? = null
)

data class UpdateProfileRequest(
    @SerializedName("display_name")
    val displayName: String?,
    @SerializedName("avatar_url")
    val avatarUrl: String?,
    val username: String? = null,
    @SerializedName("attribution_default")
    val attributionDefault: Boolean? = null
)

data class DeleteAccountRequest(
    @SerializedName("password")
    val password: String
)

enum class ReportTargetType {
    @SerializedName("CAPTURE")
    CAPTURE,

    @SerializedName("PROFILE")
    PROFILE
}

enum class ReportReason(val displayName: String) {
    @SerializedName("INAPPROPRIATE")
    INAPPROPRIATE("Inappropriate Content"),

    @SerializedName("SPAM")
    SPAM("Spam"),

    @SerializedName("IMPERSONATION")
    IMPERSONATION("Impersonation"),

    @SerializedName("COPYRIGHT")
    COPYRIGHT("Copyright Violation"),

    @SerializedName("OTHER")
    OTHER("Other"),
}

data class ReportRequest(
    @SerializedName("target_type")
    val targetType: ReportTargetType,
    @SerializedName("target_id")
    val targetId: String,
    val reason: ReportReason,
    val details: String? = null
)

data class ReportResponse(
    val id: String,
    val status: String
)

data class UsernameAvailabilityResponse(
    val available: Boolean,
    val reason: String?
)

data class SyncProfileResponse(
    val profile: SyncedProfile
)

data class SyncedProfile(
    val id: String,
    @SerializedName("display_name")
    val displayName: String?,
    @SerializedName("avatar_url")
    val avatarUrl: String?,
    val username: String?,
    @SerializedName("is_anonymous")
    val isAnonymous: Boolean
)

data class DeviceRegistrationResponse(
    val device: RegisteredDevice,
    @SerializedName("attest_challenge")
    val attestChallenge: String?
)

data class RegisteredDevice(
    val id: String,
    @SerializedName("device_id")
    val deviceId: String,
    val platform: String,
    @SerializedName("device_name")
    val deviceName: String?,
    @SerializedName("registered_at")
    val registeredAt: String
)
