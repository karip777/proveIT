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
    let capturedAt: Date
    let uploadedAt: Date
    let capturedBy: String?
    let authorUsername: String?
    let latitude: Double?
    let longitude: Double?
    let c2pa: PublicC2PAInfo
    let blockchain: PublicBlockchainInfo
    let verificationChecks: [PublicVerificationCheck]
    let trust: PublicTrustInfo?

    var displayVerified: Bool {
        verified || verificationStatus == .pending
    }

    var mediaTypeLabel: String {
        isVideo ? "Video" : "Photo"
    }

    var subtitleText: String {
        displayVerified
            ? "Cryptographically verified \(mediaTypeLabel.lowercased())"
            : "\(mediaTypeLabel) failed verification checks"
    }

    var downloadUrl: URL? {
        URL(string: "\(AppConfiguration.appBaseURL)/download/\(id)")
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
