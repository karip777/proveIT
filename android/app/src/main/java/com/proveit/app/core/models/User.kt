package com.proveit.app.core.models

import com.google.gson.annotations.SerializedName
import java.util.Date

/**
 * User model representing authenticated user.
 */
data class User(
    val id: String,
    val email: String,
    @SerializedName("display_name")
    val displayName: String?,
    @SerializedName("avatar_url")
    val avatarUrl: String?,
    @SerializedName("created_at")
    val createdAt: Date,
    @SerializedName("updated_at")
    val updatedAt: Date
) {
    /**
     * Display name or email prefix.
     */
    val displayNameOrEmail: String
        get() = displayName ?: email.substringBefore("@")
    
    /**
     * Initials for avatar placeholder.
     */
    val initials: String
        get() {
            val name = displayNameOrEmail
            val parts = name.split(" ")
            return if (parts.size >= 2) {
                "${parts.first().firstOrNull() ?: ""}${parts.last().firstOrNull() ?: ""}".uppercase()
            } else {
                name.take(2).uppercase()
            }
        }
}

/**
 * Authentication response containing user and tokens.
 */
data class AuthResponse(
    val user: User,
    @SerializedName("access_token")
    val accessToken: String,
    @SerializedName("refresh_token")
    val refreshToken: String,
    @SerializedName("expires_in")
    val expiresIn: Int
)

/**
 * Device information for registration.
 */
data class DeviceInfo(
    @SerializedName("device_id")
    val deviceId: String,
    val platform: String = "android",
    @SerializedName("device_name")
    val deviceName: String,
    @SerializedName("device_model")
    val deviceModel: String,
    @SerializedName("os_version")
    val osVersion: String,
    @SerializedName("app_version")
    val appVersion: String,
    @SerializedName("build_number")
    val buildNumber: String
)

