package com.proveit.app.core.models

import com.google.gson.annotations.SerializedName
import java.util.Date

/**
 * User model representing authenticated user.
 */
data class User(
    val id: String,
    val email: String?,
    val username: String?,
    @SerializedName("display_name")
    val displayName: String?,
    @SerializedName("avatar_url")
    val avatarUrl: String?,
    @SerializedName("is_anonymous")
    val isAnonymous: Boolean = false,
    @SerializedName("attribution_default")
    val attributionDefault: Boolean = false,
    @SerializedName("created_at")
    val createdAt: Date,
    @SerializedName("updated_at")
    val updatedAt: Date
) {
    /**
     * Display name or email prefix.
     */
    val displayNameOrEmail: String
        get() = displayName ?: username ?: email?.substringBefore("@") ?: "User"
    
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

data class UserStats(
    @SerializedName("total_captures")
    val totalCaptures: Int,
    @SerializedName("verified_captures")
    val verifiedCaptures: Int,
    val quota: CaptureQuotaSummary? = null
)

data class CaptureQuotaSummary(
    @SerializedName("window_days")
    val windowDays: Int,
    @SerializedName("max_video_duration_seconds")
    val maxVideoDurationSeconds: Int,
    val photos: MediaQuotaSnapshot,
    val videos: MediaQuotaSnapshot
)

data class MediaQuotaSnapshot(
    val limit: Int,
    val used: Int,
    val remaining: Int,
    @SerializedName("next_reset_at")
    val nextResetAt: Date? = null
)

data class UserProfileResponse(
    val user: User,
    val stats: UserStats
)

data class UserEnvelope(
    val user: User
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
    val buildNumber: String,
    @SerializedName("public_key")
    val publicKey: String? = null,
    @SerializedName("play_integrity_token")
    val playIntegrityToken: String? = null
)
