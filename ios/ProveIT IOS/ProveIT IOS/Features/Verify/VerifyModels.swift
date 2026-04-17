import Foundation

struct VerificationLookupResponse: Codable {
    let query: String
    let match: VerificationLookupMatch
}

struct VerificationLookupMatch: Codable {
    let id: String
    let verificationUrl: String
}

struct PublicVerification: Codable, Equatable {
    let id: String
    let wordCode: String
    let fileHash: String
    let fileUrl: String
    let fileSize: Int
    let mimeType: String
    let isVideo: Bool
    let verified: Bool
    let verificationStatus: VerificationStatus
    let failureReason: String?
    let capturedAt: Date
    let uploadedAt: Date
    let capturedBy: String?
    let authorUsername: String?
    let latitude: Double?
    let longitude: Double?
    let depthCapability: String?
    let screenDetected: Bool?
    let moireScore: Double?
    let moireDetected: Bool?
    let c2pa: PublicC2PAInfo
    let blockchain: PublicBlockchainInfo
    let verificationChecks: [PublicVerificationCheck]
    let trust: PublicTrustInfo?

    var displayVerified: Bool {
        verified
    }

    var mediaTypeLabel: String {
        isVideo ? "Video" : "Photo"
    }

    var subtitleText: String {
        displayVerified
            ? "Cryptographically verified \(mediaTypeLabel.lowercased())"
            : "\(mediaTypeLabel) failed verification checks"
    }

    var authorURL: URL? {
        guard let authorUsername else { return nil }
        return URL(string: AppConfiguration.appBaseURL)?
            .appendingPathComponent("author")
            .appendingPathComponent(authorUsername)
    }

    var downloadURL: URL? {
        guard verified else { return nil }
        return URL(string: AppConfiguration.appBaseURL)?
            .appendingPathComponent("download")
            .appendingPathComponent(id)
    }

    var mediaWarningTitle: String? {
        if screenDetected == true {
            return "Screen detected - this may be a \(isVideo ? "recording" : "photo") of a display"
        }

        if moireDetected == true {
            return "Moire pattern detected - this may be a \(isVideo ? "recording" : "photo") of a screen"
        }

        return nil
    }

    var mediaWarningNote: String? {
        if screenDetected == true {
            if let depthCapability, depthCapability != "none" {
                return "Depth analysis indicates a flat surface at uniform distance, consistent with a screen or monitor."
            }
            if moireDetected == true {
                return "Frequency analysis found repeating interference patterns consistent with capturing a display."
            }
            return "Analysis indicates this may have been captured from a screen or monitor."
        }

        if moireDetected == true {
            return "Frequency analysis found repeating interference patterns consistent with capturing a display."
        }

        return nil
    }

    var naturalSceneDepthLabel: String? {
        guard screenDetected != true,
              let depthCapability,
              !depthCapability.isEmpty,
              depthCapability != "none"
        else {
            return nil
        }

        return "Natural scene (\(depthCapability))"
    }
}

struct PublicC2PAInfo: Codable, Equatable {
    let enabled: Bool
    let claimGenerator: String?
    let manifestHash: String?
    let certIssuer: String?
    let signedAt: Date?
}

struct PublicBlockchainInfo: Codable, Equatable {
    let status: String
    let txHash: String?
    let blockNumber: Int?
    let network: String
    let explorerUrl: String?
    let registeredAt: Date?
    let onChainVerified: Bool?

    var networkLabel: String {
        network == "base-mainnet" ? "Base (Mainnet)" : "Base Sepolia (Testnet)"
    }

    var blockExplorerURL: URL? {
        guard let explorerUrl, let blockNumber else { return nil }
        return URL(string: explorerUrl.replacingOccurrences(of: "/tx/", with: "/block/").replacingOccurrences(of: txHash ?? "", with: String(blockNumber)))
    }
}

struct PublicVerificationCheck: Codable, Equatable {
    let check: String
    let passed: Bool
    let checkedAt: Date
}

struct PublicTrustInfo: Codable, Equatable {
    let level: String
    let label: String
    let description: String
    let equivalentToNative: Bool
}
