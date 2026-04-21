import XCTest
@testable import ProveIT_IOS

final class VerifyModelTests: XCTestCase {
    func testScreenDetectedWarningPrefersDepthNote() {
        let verification = makeVerification(
            screenDetected: true,
            moireDetected: true,
            depthCapability: "lidar"
        )

        XCTAssertEqual(
            verification.mediaWarningTitle,
            "Screen detected - this may be a photo of a display"
        )
        XCTAssertEqual(
            verification.mediaWarningNote,
            "Depth analysis indicates a flat surface at uniform distance, consistent with a screen or monitor."
        )
        XCTAssertNil(verification.naturalSceneDepthLabel)
    }

    func testMoireOnlyWarningStaysVisibleWithoutScreenDetection() {
        let verification = makeVerification(
            screenDetected: false,
            moireDetected: true,
            depthCapability: "none"
        )

        XCTAssertEqual(
            verification.mediaWarningTitle,
            "Moire pattern detected - this may be a photo of a screen"
        )
        XCTAssertEqual(
            verification.mediaWarningNote,
            "Frequency analysis found repeating interference patterns consistent with capturing a display."
        )
    }

    func testNaturalSceneLabelRequiresDepthWithoutScreenDetection() {
        let verification = makeVerification(
            screenDetected: false,
            moireDetected: false,
            depthCapability: "dual-camera"
        )

        XCTAssertEqual(verification.naturalSceneDepthLabel, "Natural scene (dual-camera)")
    }

    private func makeVerification(
        screenDetected: Bool?,
        moireDetected: Bool?,
        depthCapability: String?
    ) -> PublicVerification {
        PublicVerification(
            id: "verification-1",
            wordCode: "ocean-bright-summit",
            fileHash: "abc123",
            fileUrl: "https://proveit-app.com/download/verification-1",
            fileSize: 1024,
            mimeType: "image/jpeg",
            isVideo: false,
            verified: true,
            verificationStatus: .verified,
            failureReason: nil,
            capturedAt: Date(timeIntervalSince1970: 0),
            uploadedAt: Date(timeIntervalSince1970: 0),
            capturedBy: "Test User",
            authorUsername: "tester",
            latitude: nil,
            longitude: nil,
            depthCapability: depthCapability,
            screenDetected: screenDetected,
            moireScore: moireDetected == true ? 0.9 : nil,
            moireDetected: moireDetected,
            c2pa: PublicC2PAInfo(
                enabled: true,
                claimGenerator: "ProveIT",
                manifestHash: "manifest-1",
                certIssuer: "issuer",
                signedAt: Date(timeIntervalSince1970: 0)
            ),
            blockchain: PublicBlockchainInfo(
                status: "confirmed",
                txHash: "0x123",
                blockNumber: 42,
                network: "base-mainnet",
                explorerUrl: "https://basescan.org/tx/0x123",
                registeredAt: Date(timeIntervalSince1970: 0),
                onChainVerified: true
            ),
            verificationChecks: [
                PublicVerificationCheck(
                    check: "hash_integrity",
                    passed: true,
                    checkedAt: Date(timeIntervalSince1970: 0)
                )
            ],
            trust: PublicTrustInfo(
                level: "native_capture",
                label: "Native Capture",
                description: "Captured in-app.",
                equivalentToNative: true
            )
        )
    }
}
