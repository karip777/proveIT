package com.proveit.app.core.models

import com.google.gson.annotations.SerializedName
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Capture model representing a verified capture.
 */
data class Capture(
    val id: String,
    @SerializedName("user_id")
    val userId: String,
    @SerializedName("file_url")
    val fileUrl: String,
    @SerializedName("file_hash")
    val fileHash: String,
    @SerializedName("word_code")
    val wordCode: String? = null,
    @SerializedName("word_code_version")
    val wordCodeVersion: Int? = null,
    @SerializedName("file_size")
    val fileSize: Int,
    @SerializedName("mime_type")
    val mimeType: String,
    @SerializedName("captured_at")
    val capturedAt: Date,
    @SerializedName("uploaded_at")
    val uploadedAt: Date,
    val verified: Boolean,
    @SerializedName("verification_status")
    val verificationStatus: VerificationStatus,
    @SerializedName("failure_reason")
    val failureReason: String? = null,
    val latitude: Double?,
    val longitude: Double?,
    @SerializedName("device_id")
    val deviceId: String?,
    @SerializedName("device_name")
    val deviceName: String?,
    val trust: TrustInfo? = null
) {
    /**
     * Formatted capture date.
     */
    val formattedDate: String
        get() {
            val formatter = SimpleDateFormat("MMM d, yyyy 'at' h:mm a", Locale.getDefault())
            return formatter.format(capturedAt)
        }
    
    /**
     * Relative time since capture.
     */
    val relativeTime: String
        get() {
            val now = System.currentTimeMillis()
            val diff = now - capturedAt.time
            
            val minutes = TimeUnit.MILLISECONDS.toMinutes(diff)
            val hours = TimeUnit.MILLISECONDS.toHours(diff)
            val days = TimeUnit.MILLISECONDS.toDays(diff)
            
            return when {
                minutes < 1 -> "Just now"
                minutes < 60 -> "${minutes}m ago"
                hours < 24 -> "${hours}h ago"
                days < 7 -> "${days}d ago"
                else -> formattedDate
            }
        }
    
    /**
     * Whether capture has location data.
     */
    val hasLocation: Boolean
        get() = latitude != null && longitude != null

    val isVideo: Boolean
        get() = mimeType.startsWith("video/")
}

/**
 * Verification status enum.
 */
enum class VerificationStatus {
    LOCAL,

    @SerializedName("pending")
    PENDING,
    
    @SerializedName("verified")
    VERIFIED,
    
    @SerializedName("failed")
    FAILED,
    
    @SerializedName("expired")
    EXPIRED;
    
    val displayName: String
        get() = when (this) {
            LOCAL -> "Local"
            PENDING -> "Pending"
            VERIFIED -> "Verified"
            FAILED -> "Failed"
            EXPIRED -> "Expired"
        }
}

/**
 * Response for single capture.
 */
data class CaptureResponse(
    val capture: Capture
)

/**
 * Paginated captures response.
 */
data class CapturesResponse(
    val captures: List<Capture>,
    val total: Int,
    val page: Int,
    val limit: Int,
    @SerializedName("has_more")
    val hasMore: Boolean
)

/**
 * Capture upload response.
 */
data class CaptureUploadResponse(
    val capture: Capture,
    @SerializedName("verification_status")
    val verificationStatus: VerificationStatus? = null,
    @SerializedName("failure_reason")
    val failureReason: String? = null,
    @SerializedName("verification_checks")
    val verificationChecks: List<VerificationCheck> = emptyList(),
    @SerializedName("verification_result")
    val verificationResult: VerificationResult,
    val trust: TrustInfo? = null,
    val c2pa: C2paInfo? = null
)

/**
 * Verification result from server.
 */
data class VerificationResult(
    val passed: Boolean,
    val checks: List<VerificationCheck>,
    @SerializedName("failure_reason")
    val failureReason: String? = null,
    @SerializedName("failure_reasons")
    val failureReasons: List<String>? = null
)

data class VerificationCheck(
    val name: String,
    val passed: Boolean
)

data class TrustInfo(
    val level: String,
    val label: String,
    val description: String,
    @SerializedName("equivalent_to_native")
    val equivalentToNative: Boolean
)

data class C2paInfo(
    val enabled: Boolean,
    val warning: String? = null
)

/**
 * Capture metadata for signing.
 */
data class CaptureMetadata(
    @SerializedName("captured_at")
    val capturedAt: String,
    @SerializedName("client_hash")
    val clientHash: String,
    @SerializedName("media_type")
    val mediaType: String?,
    @SerializedName("device_id")
    val deviceId: String,
    val latitude: Double?,
    val longitude: Double?,
    val signature: String?,
    @SerializedName("signature_algorithm")
    val signatureAlgorithm: String?,
    @SerializedName("signed_metadata")
    val signedMetadata: String?
)

data class SignedMetadata(
    @SerializedName("capture_id")
    val captureId: String,
    @SerializedName("captured_at")
    val capturedAt: String,
    @SerializedName("imageHash")
    val imageHash: String,
    val latitude: Double?,
    val longitude: Double?,
    @SerializedName("app_version")
    val appVersion: String
)
