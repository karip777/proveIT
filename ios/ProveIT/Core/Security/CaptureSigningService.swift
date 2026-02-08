import Foundation
import CryptoKit

/// Service responsible for cryptographically signing captures
final class CaptureSigningService {
    
    // MARK: - Singleton
    
    static let shared = CaptureSigningService()
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    private var signingKey: SymmetricKey?
    
    // MARK: - Initialization
    
    private init() {
        self.keychain = KeychainService.shared
        loadOrGenerateKey()
    }
    
    // MARK: - Public Methods
    
    /// Signs a capture with metadata
    func signCapture(
        imageData: Data,
        captureId: String,
        timestamp: Date,
        location: CaptureLocation?
    ) throws -> SignedCapture {
        guard let key = signingKey else {
            throw SigningError.keyNotAvailable
        }
        
        // 1. Compute image hash
        let imageHash = SHA256.hash(data: imageData)
        let imageHashString = imageHash.compactMap { String(format: "%02x", $0) }.joined()
        
        // 2. Create metadata
        let metadata = CaptureMetadata(
            captureId: captureId,
            timestamp: timestamp,
            deviceId: DeviceService.shared.deviceId,
            appVersion: AppConfiguration.appVersion,
            imageHash: imageHashString,
            latitude: location?.latitude,
            longitude: location?.longitude
        )
        
        // 3. Encode metadata to JSON
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = .sortedKeys  // Deterministic output
        let metadataData = try encoder.encode(metadata)
        
        // 4. Create HMAC signature
        let signature = HMAC<SHA256>.authenticationCode(for: metadataData, using: key)
        let signatureString = Data(signature).base64EncodedString()
        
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
            
            return HMAC<SHA256>.isValidAuthenticationCode(
                signatureData,
                authenticating: metadataData,
                using: key
            )
        } catch {
            return false
        }
    }
    
    /// Gets the public key for server registration
    func getPublicKeyForRegistration() -> String? {
        // For HMAC, we share the key securely during device registration
        // In production, use asymmetric keys (ECDSA) for better security
        guard let key = signingKey else { return nil }
        return key.withUnsafeBytes { Data($0).base64EncodedString() }
    }
    
    /// Regenerates the signing key (use with caution)
    func regenerateKey() {
        let newKey = SymmetricKey(size: .bits256)
        signingKey = newKey
        try? keychain.save(
            Data(newKey.withUnsafeBytes { Array($0) }),
            forKey: AppConfiguration.StorageKeys.signingKey
        )
    }
    
    // MARK: - Private Methods
    
    private func loadOrGenerateKey() {
        // Try to load existing key
        if let keyData = try? keychain.load(forKey: AppConfiguration.StorageKeys.signingKey) {
            signingKey = SymmetricKey(data: keyData)
            return
        }
        
        // Generate new key
        let newKey = SymmetricKey(size: .bits256)
        signingKey = newKey
        
        // Save to keychain
        try? keychain.save(
            Data(newKey.withUnsafeBytes { Array($0) }),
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

