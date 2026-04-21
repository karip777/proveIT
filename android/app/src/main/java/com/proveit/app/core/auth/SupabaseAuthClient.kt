package com.proveit.app.core.auth

data class SupabaseSessionData(
    val accessToken: String,
    val refreshToken: String,
    val userId: String
)

interface SupabaseAuthClient {
    suspend fun signUp(email: String, password: String, displayName: String?): SupabaseSessionData
    suspend fun signIn(email: String, password: String): SupabaseSessionData
    suspend fun signInAnonymously(): SupabaseSessionData
    suspend fun updateAnonymousUser(email: String, password: String, displayName: String?): SupabaseSessionData
    suspend fun refreshSession(refreshToken: String): SupabaseSessionData
    suspend fun signOut()
}
