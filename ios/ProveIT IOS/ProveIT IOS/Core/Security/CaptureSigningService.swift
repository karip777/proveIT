import Foundation
import CryptoKit

/// Service responsible for cryptographically signing captures using ECDSA P-256.
/// The private key never leaves the device; only the public key is shared with the server.
final class CaptureSigningService {
    
    // MARK: - Singleton
    
    static let shared = CaptureSigningService()
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    private var signingKey: P256.Signing.PrivateKey?
    
    // MARK: - Initialization
    
    private init() {
        self.keychain = KeychainService.shared
        loadOrGenerateKey()
    }
    
    // MARK: - Public Methods
    
    /// Signs a capture with metadata using ECDSA P-256
    func signCapture(
        imageData: Data,
        captureId: String,
        timestamp: Date,
        location: CaptureLocation?
    ) throws -> SignedCapture {
        guard let key = signingKey else {
            throw SigningError.keyNotAvailable
        }
        
        let imageHash = SHA256.hash(data: imageData)
        let imageHashString = imageHash.compactMap { String(format: "%02x", $0) }.joined()
        
        let metadata = CaptureMetadata(
            captureId: captureId,
            timestamp: timestamp,
            deviceId: DeviceService.shared.deviceId,
            appVersion: AppConfiguration.appVersion,
            imageHash: imageHashString,
            latitude: location?.latitude,
            longitude: location?.longitude
        )
        
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = .sortedKeys
        let metadataData = try encoder.encode(metadata)
        
        let signature = try key.signature(for: metadataData)
        let signatureString = signature.derRepresentation.base64EncodedString()
        
        return SignedCapture(
            imageData: imageData,
            metadata: metadata,
            signature: signatureString,
            signatureAlgorithm: AppConfiguration.Capture.signatureAlgorithm
        )
    }
    
    /// Verifies a signed capture locally
    func verifyCapture(_ signedCapture: SignedCapture) -> Bool {
        guard let key = signingKey else { return false }
        
        do {
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = .sortedKeys
            let metadataData = try encoder.encode(signedCapture.metadata)
            
            guard let signatureData = Data(base64Encoded: signedCapture.signature) else {
                return false
            }
            
            let ecdsaSignature = try P256.Signing.ECDSASignature(derRepresentation: signatureData)
            return key.publicKey.isValidSignature(ecdsaSignature, for: metadataData)
        } catch {
            return false
        }
    }
    
    /// Returns the DER-encoded public key (base64) for server registration.
    /// Only the public key leaves the device; the private key stays in the Keychain.
    func getPublicKeyForRegistration() -> String? {
        guard let key = signingKey else { return nil }
        return key.publicKey.derRepresentation.base64EncodedString()
    }
    
    /// Regenerates the signing key pair (use with caution — invalidates existing signatures)
    func regenerateKey() {
        let newKey = P256.Signing.PrivateKey()
        signingKey = newKey
        try? keychain.save(
            newKey.rawRepresentation,
            forKey: AppConfiguration.StorageKeys.signingKey
        )
    }
    
    // MARK: - Private Methods
    
    private func loadOrGenerateKey() {
        if let keyData = try? keychain.load(forKey: AppConfiguration.StorageKeys.signingKey) {
            // Try loading as ECDSA P-256 private key first
            if let key = try? P256.Signing.PrivateKey(rawRepresentation: keyData) {
                signingKey = key
                return
            }
            // Key data exists but is not valid ECDSA (leftover HMAC key) — regenerate
        }
        
        let newKey = P256.Signing.PrivateKey()
        signingKey = newKey
        
        try? keychain.save(
            newKey.rawRepresentation,
            forKey: AppConfiguration.StorageKeys.signingKey
        )
    }
}

// MARK: - Supporting Types

struct CaptureMetadata: Codable {
    let captureId: String
    let timestamp: Date
    let deviceId: String
    let appVersion: String
    let imageHash: String
    let latitude: Double?
    let longitude: Double?
}

struct CaptureLocation: Codable {
    let latitude: Double
    let longitude: Double
}

struct SignedCapture {
    let imageData: Data
    let metadata: CaptureMetadata
    let signature: String
    let signatureAlgorithm: String
}

enum SigningError: LocalizedError {
    case keyNotAvailable
    case signingFailed
    case verificationFailed
    
    var errorDescription: String? {
        switch self {
        case .keyNotAvailable:
            return "Signing key not available"
        case .signingFailed:
            return "Failed to sign capture"
        case .verificationFailed:
            return "Capture verification failed"
        }
    }
}
