package com.proveit.app.core.network

import com.proveit.app.core.models.AuthResponse
import com.proveit.app.core.models.CaptureResponse
import com.proveit.app.core.models.CapturesResponse
import com.proveit.app.core.models.CaptureUploadResponse
import com.proveit.app.core.models.DeviceInfo
import com.proveit.app.core.models.User
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.*

/**
 * Retrofit API service interface defining all API endpoints.
 */
interface ApiService {
    
    // ==================== Auth ====================
    
    @POST("auth/signup")
    suspend fun signUp(
        @Body request: SignUpRequest
    ): Response<AuthResponse>
    
    @POST("auth/login")
    suspend fun login(
        @Body request: LoginRequest
    ): Response<AuthResponse>
    
    @POST("auth/logout")
    suspend fun logout(): Response<Unit>
    
    @POST("auth/refresh")
    suspend fun refreshToken(
        @Body request: RefreshTokenRequest
    ): Response<TokenRefreshResponse>
    
    @POST("auth/device")
    suspend fun registerDevice(
        @Body deviceInfo: DeviceInfo
    ): Response<Unit>
    
    // ==================== User ====================
    
    @GET("users/me")
    suspend fun getProfile(): Response<User>
    
    @PATCH("users/me")
    suspend fun updateProfile(
        @Body request: UpdateProfileRequest
    ): Response<User>
    
    @DELETE("users/me")
    suspend fun deleteAccount(): Response<Unit>
    
    // ==================== Captures ====================
    
    @Multipart
    @POST("captures")
    suspend fun uploadCapture(
        @Part image: MultipartBody.Part,
        @Part("metadata") metadata: RequestBody,
        @Part("signature") signature: RequestBody,
        @Part("signatureAlgorithm") signatureAlgorithm: RequestBody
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
    
    @DELETE("captures/{id}")
    suspend fun deleteCapture(
        @Path("id") id: String
    ): Response<Unit>
}

// ==================== Request Models ====================

data class SignUpRequest(
    val email: String,
    val password: String,
    val displayName: String?
)

data class LoginRequest(
    val email: String,
    val password: String
)

data class RefreshTokenRequest(
    val refreshToken: String
)

data class UpdateProfileRequest(
    val displayName: String?,
    val avatarUrl: String?
)

// ==================== Response Models ====================

data class TokenRefreshResponse(
    val accessToken: String,
    val expiresIn: Int
)

