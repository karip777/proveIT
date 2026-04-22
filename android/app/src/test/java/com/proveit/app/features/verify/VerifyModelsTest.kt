package com.proveit.app.features.verify

import com.proveit.app.core.models.TrustInfo
import com.proveit.app.core.models.VerificationStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Date

class VerifyModelsTest {
    @Test
    fun `screen detected warning prefers the depth note`() {
        val verification = makeVerification(
            screenDetected = true,
            moireDetected = true,
            depthCapability = "lidar",
        )

        assertEquals(
            "Screen detected - this may be a photo of a display",
            verification.mediaWarningTitle,
        )
        assertEquals(
            "Depth analysis indicates a flat surface at uniform distance, consistent with a screen or monitor.",
            verification.mediaWarningNote,
        )
        assertNull(verification.naturalSceneDepthLabel)
    }

    @Test
    fun `moire-only warning stays visible when no screen is detected`() {
        val verification = makeVerification(
            screenDetected = false,
            moireDetected = true,
            depthCapability = "none",
        )

        assertEquals(
            "Moire pattern detected - this may be a photo of a screen",
            verification.mediaWarningTitle,
        )
        assertEquals(
            "Frequency analysis found repeating interference patterns consistent with capturing a display.",
            verification.mediaWarningNote,
        )
    }

    @Test
    fun `natural scene label is shown only for non-screen captures with depth`() {
        val verification = makeVerification(
            screenDetected = false,
            moireDetected = false,
            depthCapability = "dual-camera",
        )

        assertEquals("Natural scene (dual-camera)", verification.naturalSceneDepthLabel)
    }

    private fun makeVerification(
        screenDetected: Boolean?,
        moireDetected: Boolean?,
        depthCapability: String?,
    ) = PublicVerification(
        id = "verification-1",
        wordCode = "ocean-bright-summit",
        fileHash = "abc123",
        fileUrl = "https://proveit-app.com/download/verification-1",
        fileSize = 1024,
        mimeType = "image/jpeg",
        isVideo = false,
        verified = true,
        verificationStatus = VerificationStatus.VERIFIED,
        capturedAt = Date(0),
        uploadedAt = Date(0),
        capturedBy = "Test User",
        authorUsername = "tester",
        latitude = null,
        longitude = null,
        depthCapability = depthCapability,
        screenDetected = screenDetected,
        moireScore = if (moireDetected == true) 0.9 else null,
        moireDetected = moireDetected,
        c2pa = PublicC2paInfo(
            enabled = true,
            claimGenerator = "ProveIT",
            manifestHash = "manifest-1",
            certIssuer = "issuer",
            signedAt = Date(0),
        ),
        blockchain = PublicBlockchainInfo(
            status = "confirmed",
            txHash = "0x123",
            blockNumber = 42,
            network = "base-mainnet",
            explorerUrl = "https://basescan.org/tx/0x123",
            registeredAt = Date(0),
            onChainVerified = true,
        ),
        verificationChecks = listOf(
            PublicVerificationCheck(
                check = "hash_integrity",
                passed = true,
                checkedAt = Date(0),
            )
        ),
        trust = TrustInfo(
            level = "native_capture",
            label = "Native Capture",
            description = "Captured in-app.",
            equivalentToNative = true,
        ),
    )
}
