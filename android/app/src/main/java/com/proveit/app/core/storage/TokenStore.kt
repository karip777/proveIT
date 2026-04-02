package com.proveit.app.core.storage

interface TokenStore {
    fun getAccessToken(): String?
    fun saveAccessToken(token: String)
    fun getRefreshToken(): String?
    fun saveRefreshToken(token: String)
    fun getUserId(): String?
    fun saveUserId(userId: String)
    fun getDeviceId(): String?
    fun saveDeviceId(deviceId: String)
    fun getOrCreateDeviceId(): String
    fun clearAll(clearDeviceId: Boolean = false)
    fun hasValidTokens(): Boolean
}
