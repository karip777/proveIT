package com.proveit.app.core.data

import com.proveit.app.core.models.UserProfileResponse
import com.proveit.app.core.network.ApiService
import com.proveit.app.core.network.DeleteAccountRequest
import com.proveit.app.core.network.UpdateProfileRequest
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class UserProfileRepository @Inject constructor(
    private val apiService: ApiService
) {
    suspend fun getProfile(): Result<UserProfileResponse> {
        return try {
            val response = apiService.getProfile()
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!)
            } else {
                Result.failure(Exception("Failed to load profile"))
            }
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    suspend fun updateAttributionDefault(enabled: Boolean): Result<Unit> {
        return try {
            val response = apiService.updateProfile(
                UpdateProfileRequest(
                    displayName = null,
                    avatarUrl = null,
                    attributionDefault = enabled,
                )
            )
            if (response.isSuccessful) {
                Result.success(Unit)
            } else {
                Result.failure(Exception("Failed to update profile"))
            }
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    suspend fun deleteAccount(password: String): Result<Unit> {
        return try {
            val response = apiService.deleteAccount(DeleteAccountRequest(password))
            if (response.isSuccessful) {
                Result.success(Unit)
            } else {
                Result.failure(Exception("Failed to delete account"))
            }
        } catch (error: Exception) {
            Result.failure(error)
        }
    }
}
