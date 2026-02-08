package com.proveit.app.features.auth.data

import android.os.Build
import com.proveit.app.BuildConfig
import com.proveit.app.core.models.DeviceInfo
import com.proveit.app.core.models.User
import com.proveit.app.core.network.ApiService
import com.proveit.app.core.network.LoginRequest
import com.proveit.app.core.network.SignUpRequest
import com.proveit.app.core.storage.TokenStorage
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Repository for authentication operations.
 */
@Singleton
class AuthRepository @Inject constructor(
    private val apiService: ApiService,
    private val tokenStorage: TokenStorage
) {
    
    /**
     * Checks current authentication state.
     */
    suspend fun checkAuthState(): Result<User> {
        if (!tokenStorage.hasValidTokens()) {
            return Result.failure(Exception("No valid tokens"))
        }
        
        return try {
            val response = apiService.getProfile()
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!)
            } else {
                // Try to refresh token
                refreshTokenAndRetry()
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Signs up a new user.
     */
    suspend fun signUp(
        email: String,
        password: String,
        displayName: String?
    ): Result<User> {
        return try {
            val response = apiService.signUp(
                SignUpRequest(email, password, displayName)
            )
            
            if (response.isSuccessful && response.body() != null) {
                val authResponse = response.body()!!
                saveTokens(authResponse.accessToken, authResponse.refreshToken, authResponse.user.id)
                registerDevice()
                Result.success(authResponse.user)
            } else {
                Result.failure(Exception("Sign up failed: ${response.code()}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Logs in an existing user.
     */
    suspend fun login(email: String, password: String): Result<User> {
        return try {
            val response = apiService.login(LoginRequest(email, password))
            
            if (response.isSuccessful && response.body() != null) {
                val authResponse = response.body()!!
                saveTokens(authResponse.accessToken, authResponse.refreshToken, authResponse.user.id)
                registerDevice()
                Result.success(authResponse.user)
            } else {
                Result.failure(Exception("Invalid credentials"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Logs out the current user.
     */
    suspend fun logout() {
        try {
            apiService.logout()
        } catch (_: Exception) {
            // Ignore logout errors
        }
        tokenStorage.clearAll()
    }
    
    // ==================== Private Methods ====================
    
    private fun saveTokens(accessToken: String, refreshToken: String, userId: String) {
        tokenStorage.saveAccessToken(accessToken)
        tokenStorage.saveRefreshToken(refreshToken)
        tokenStorage.saveUserId(userId)
    }
    
    private suspend fun refreshTokenAndRetry(): Result<User> {
        val refreshToken = tokenStorage.getRefreshToken()
            ?: return Result.failure(Exception("No refresh token"))
        
        return try {
            val refreshResponse = apiService.refreshToken(
                com.proveit.app.core.network.RefreshTokenRequest(refreshToken)
            )
            
            if (refreshResponse.isSuccessful && refreshResponse.body() != null) {
                tokenStorage.saveAccessToken(refreshResponse.body()!!.accessToken)
                
                // Retry getting profile
                val profileResponse = apiService.getProfile()
                if (profileResponse.isSuccessful && profileResponse.body() != null) {
                    Result.success(profileResponse.body()!!)
                } else {
                    tokenStorage.clearAll()
                    Result.failure(Exception("Failed to get profile"))
                }
            } else {
                tokenStorage.clearAll()
                Result.failure(Exception("Token refresh failed"))
            }
        } catch (e: Exception) {
            tokenStorage.clearAll()
            Result.failure(e)
        }
    }
    
    private suspend fun registerDevice() {
        try {
            val deviceInfo = DeviceInfo(
                deviceId = tokenStorage.getOrCreateDeviceId(),
                platform = "android",
                deviceName = Build.MODEL,
                deviceModel = Build.DEVICE,
                osVersion = Build.VERSION.RELEASE,
                appVersion = BuildConfig.VERSION_NAME,
                buildNumber = BuildConfig.VERSION_CODE.toString()
            )
            apiService.registerDevice(deviceInfo)
        } catch (_: Exception) {
            // Device registration failure is not critical
        }
    }
}

