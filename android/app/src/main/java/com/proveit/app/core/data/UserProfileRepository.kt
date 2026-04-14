package com.proveit.app.core.data

import com.proveit.app.core.models.UserProfileResponse
import com.proveit.app.core.network.ApiService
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
}
