package com.proveit.app.features.auth.data

import android.os.Build
import com.proveit.app.BuildConfig
import com.proveit.app.core.auth.SupabaseAuthClient
import com.proveit.app.core.models.DeviceInfo
import com.proveit.app.core.models.User
import com.proveit.app.core.network.ApiService
import com.proveit.app.core.network.SyncProfileRequest
import com.proveit.app.core.network.productionApiBaseUrl
import com.proveit.app.core.security.DeviceAttestationService
import com.proveit.app.core.security.SigningKeyProvider
import com.proveit.app.core.storage.TokenStore
import com.proveit.app.features.camera.data.DraftCaptureManager
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Repository for authentication operations.
 */
@Singleton
class AuthRepository @Inject constructor(
    private val apiService: ApiService,
    private val tokenStorage: TokenStore,
    private val supabaseAuthClient: SupabaseAuthClient,
    private val deviceAttestationService: DeviceAttestationService,
    private val signingKeyProvider: SigningKeyProvider,
    private val draftCaptureStore: DraftCaptureManager,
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
            if (response.isSuccessful && response.body()?.user != null) {
                Result.success(response.body()!!.user)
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
            val session = supabaseAuthClient.signUp(email, password, displayName)
            saveTokens(session.accessToken, session.refreshToken, session.userId)
            syncProfile(displayName = displayName, isAnonymous = false)
            registerDevice(strict = false)
            fetchProfileResult()
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Logs in an existing user.
     */
    suspend fun login(email: String, password: String): Result<User> {
        return try {
            val session = supabaseAuthClient.signIn(email, password)
            saveTokens(session.accessToken, session.refreshToken, session.userId)
            syncProfile(displayName = null, isAnonymous = false)
            registerDevice(strict = false)
            fetchProfileResult()
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Starts an anonymous session.
     */
    suspend fun signInAnonymously(): Result<User> {
        return try {
            val session = supabaseAuthClient.signInAnonymously()
            saveTokens(session.accessToken, session.refreshToken, session.userId)
            syncProfile(displayName = null, isAnonymous = true)
            registerDevice(strict = false)
            fetchProfileResult()
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun linkAnonymousAccount(
        email: String,
        password: String,
        displayName: String?,
    ): Result<User> {
        return try {
            val session = supabaseAuthClient.updateAnonymousUser(email, password, displayName)
            saveTokens(session.accessToken, session.refreshToken, session.userId)
            syncProfile(displayName = displayName, isAnonymous = false)
            registerDevice(strict = false)
            fetchProfileResult()
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun startFreshAccount(
        email: String,
        password: String,
        displayName: String?,
    ): Result<User> {
        return try {
            try {
                supabaseAuthClient.signOut()
            } catch (_: Exception) {
                // Ignore sign-out failures before starting fresh.
            }
            draftCaptureStore.clearCurrentUserCaptures()
            tokenStorage.clearAll()
            val session = supabaseAuthClient.signUp(email, password, displayName)
            saveTokens(session.accessToken, session.refreshToken, session.userId)
            syncProfile(displayName = displayName, isAnonymous = false)
            registerDevice(strict = false)
            fetchProfileResult()
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    /**
     * Logs out the current user.
     */
    suspend fun logout() {
        try {
            supabaseAuthClient.signOut()
        } catch (_: Exception) {
            // Ignore logout errors
        }
        tokenStorage.clearAll()
    }

    suspend fun resetApp() {
        try {
            supabaseAuthClient.signOut()
        } catch (_: Exception) {
            // Ignore reset sign-out errors
        }
        tokenStorage.clearAll(clearDeviceId = true)
        signingKeyProvider.resetSigningKey()
        draftCaptureStore.reset()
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
            val session = supabaseAuthClient.refreshSession(refreshToken)
            saveTokens(session.accessToken, session.refreshToken, session.userId)
            fetchProfileResult()
        } catch (e: Exception) {
            tokenStorage.clearAll()
            Result.failure(e)
        }
    }

    private suspend fun fetchProfileResult(): Result<User> {
        val profileResponse = apiService.getProfile()
        return if (profileResponse.isSuccessful && profileResponse.body()?.user != null) {
            Result.success(profileResponse.body()!!.user)
        } else {
            Result.failure(Exception("Failed to get profile"))
        }
    }

    private suspend fun syncProfile(displayName: String?, isAnonymous: Boolean) {
        val response = apiService.syncProfile(
            SyncProfileRequest(
                displayName = displayName,
                isAnonymous = isAnonymous,
                username = null,
            )
        )
        if (!response.isSuccessful) {
            throw Exception("Failed to sync profile")
        }
    }
    
    suspend fun ensureDeviceEnrollment() {
        registerDevice(strict = true)
    }

    private suspend fun registerDevice(strict: Boolean) {
        try {
            val deviceId = tokenStorage.getOrCreateDeviceId()
            val publicKey = signingKeyProvider.getPublicKey()
                ?: throw IllegalStateException("Device registration failed.")
            val playIntegrityToken = try {
                deviceAttestationService.getRegistrationIntegrityToken(
                    deviceId = deviceId,
                    publicKey = publicKey,
                )
            } catch (error: Exception) {
                if (allowLocalDevelopmentAttestationBypass()) {
                    null
                } else {
                    throw error
                }
            }
            val deviceInfo = DeviceInfo(
                deviceId = deviceId,
                platform = "android",
                deviceName = Build.MODEL,
                deviceModel = Build.DEVICE,
                osVersion = Build.VERSION.RELEASE,
                appVersion = BuildConfig.VERSION_NAME,
                buildNumber = BuildConfig.VERSION_CODE.toString(),
                publicKey = publicKey,
                playIntegrityToken = playIntegrityToken,
            )
            val response = apiService.registerDevice(deviceInfo)
            if (strict && !response.isSuccessful) {
                throw IllegalStateException("Device registration failed.")
            }
        } catch (error: Exception) {
            if (strict) {
                throw error
            }
        }
    }

    private fun allowLocalDevelopmentAttestationBypass(): Boolean {
        return BuildConfig.DEBUG &&
            BuildConfig.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER.isBlank() &&
            BuildConfig.API_BASE_URL != productionApiBaseUrl
    }
}
