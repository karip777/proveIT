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
    val c2pa: PublicC2paInfo,
    val blockchain: PublicBlockchainInfo,
    @SerializedName("verification_checks")
    val verificationChecks: List<PublicVerificationCheck> = emptyList(),
    val trust: TrustInfo? = null
) {
    val displayVerified: Boolean
        get() = verified || verificationStatus == VerificationStatus.PENDING

    val mediaTypeLabel: String
        get() = if (isVideo) "Video" else "Photo"

    val subtitleText: String
        get() = if (displayVerified) {
            "Cryptographically verified ${mediaTypeLabel.lowercase()}"
        } else {
            "$mediaTypeLabel failed verification checks"
        }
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
