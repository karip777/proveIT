package com.proveit.app.features.verify

import com.google.gson.annotations.SerializedName
import com.proveit.app.core.models.TrustInfo
import com.proveit.app.core.models.VerificationStatus
import java.util.Date

data class VerificationLookupResponse(
    val query: String,
    val match: VerificationLookupMatch
)

data class VerificationLookupMatch(
    val id: String,
    @SerializedName("verification_url")
    val verificationUrl: String
)

data class PublicVerification(
    val id: String,
    @SerializedName("word_code")
    val wordCode: String,
    @SerializedName("file_hash")
    val fileHash: String,
    @SerializedName("file_url")
    val fileUrl: String,
    @SerializedName("media_available")
    val mediaAvailable: Boolean = true,
    @SerializedName("file_size")
    val fileSize: Int,
    @SerializedName("mime_type")
    val mimeType: String,
    @SerializedName("is_video")
    val isVideo: Boolean,
    val verified: Boolean,
    @SerializedName("verification_status")
    val verificationStatus: VerificationStatus,
    @SerializedName("captured_at")
    val capturedAt: Date,
    @SerializedName("uploaded_at")
    val uploadedAt: Date,
    @SerializedName("captured_by")
    val capturedBy: String?,
    @SerializedName("author_username")
    val authorUsername: String?,
    val latitude: Double?,
    val longitude: Double?,
    @SerializedName("depth_capability")
    val depthCapability: String? = null,
    @SerializedName("screen_detected")
    val screenDetected: Boolean? = null,
    @SerializedName("moire_score")
    val moireScore: Double? = null,
    @SerializedName("moire_detected")
    val moireDetected: Boolean? = null,
    val c2pa: PublicC2paInfo,
    val blockchain: PublicBlockchainInfo,
    @SerializedName("verification_checks")
    val verificationChecks: List<PublicVerificationCheck> = emptyList(),
    val trust: TrustInfo? = null
) {
    val displayVerified: Boolean
        get() = verified

    val mediaTypeLabel: String
        get() = if (isVideo) "Video" else "Photo"

    val subtitleText: String
        get() = if (displayVerified) {
            "Cryptographically verified ${mediaTypeLabel.lowercase()}"
        } else {
            "$mediaTypeLabel failed verification checks"
        }

    val mediaWarningTitle: String?
        get() = when {
            screenDetected == true -> "Screen detected - this may be a ${if (isVideo) "recording" else "photo"} of a display"
            moireDetected == true -> "Moire pattern detected - this may be a ${if (isVideo) "recording" else "photo"} of a screen"
            else -> null
        }

    val mediaWarningNote: String?
        get() = when {
            screenDetected == true && !depthCapability.isNullOrBlank() && depthCapability != "none" ->
                "Depth analysis indicates a flat surface at uniform distance, consistent with a screen or monitor."
            screenDetected == true && moireDetected == true ->
                "Frequency analysis found repeating interference patterns consistent with capturing a display."
            screenDetected == true ->
                "Analysis indicates this may have been captured from a screen or monitor."
            moireDetected == true ->
                "Frequency analysis found repeating interference patterns consistent with capturing a display."
            else -> null
        }

    val naturalSceneDepthLabel: String?
        get() = depthCapability
            ?.takeIf { it.isNotBlank() && it != "none" && screenDetected != true }
            ?.let { "Natural scene ($it)" }
}

data class PublicC2paInfo(
    val enabled: Boolean,
    @SerializedName("claim_generator")
    val claimGenerator: String?,
    @SerializedName("manifest_hash")
    val manifestHash: String?,
    @SerializedName("cert_issuer")
    val certIssuer: String?,
    @SerializedName("signed_at")
    val signedAt: Date?
)

data class PublicBlockchainInfo(
    val status: String,
    @SerializedName("tx_hash")
    val txHash: String?,
    @SerializedName("block_number")
    val blockNumber: Int?,
    val network: String,
    @SerializedName("explorer_url")
    val explorerUrl: String?,
    @SerializedName("registered_at")
    val registeredAt: Date?,
    @SerializedName("on_chain_verified")
    val onChainVerified: Boolean?
) {
    val networkLabel: String
        get() = if (network == "base-mainnet") "Base (Mainnet)" else "Base Sepolia (Testnet)"
}

data class PublicVerificationCheck(
    val check: String,
    val passed: Boolean,
    @SerializedName("checked_at")
    val checkedAt: Date
)
