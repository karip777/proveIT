import Foundation
import CryptoKit

/// Service responsible for cryptographically signing captures using ECDSA P-256.
///
/// Prefers the Secure Enclave (hardware-bound, non-exportable key). Falls back to a
/// software key on simulators or devices without a Secure Enclave.
final class CaptureSigningService {
    
    // MARK: - Singleton
    
    static let shared = CaptureSigningService()
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    private var enclaveKey: SecureEnclave.P256.Signing.PrivateKey?
    private var softwareKey: P256.Signing.PrivateKey?
    
    private var hasKey: Bool { enclaveKey != nil || softwareKey != nil }
    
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
        location: CaptureLocation?,
        sceneAnalysis: SceneAnalysis? = nil
    ) throws -> SignedCapture {
        guard hasKey else {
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
            longitude: location?.longitude,
            depthCapability: sceneAnalysis?.depthCapability.rawValue,
            depthVariance: sceneAnalysis?.depthVariance,
            flatSurfaceRatio: sceneAnalysis?.flatSurfaceRatio,
            moireScore: sceneAnalysis?.moireScore,
            moireDetected: sceneAnalysis?.moireDetected,
            screenDetected: sceneAnalysis?.screenDetected
        )
        
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = .sortedKeys
        let metadataData = try encoder.encode(metadata)
        
        let signature: P256.Signing.ECDSASignature
        if let enclaveKey {
            signature = try enclaveKey.signature(for: metadataData)
        } else if let softwareKey {
            signature = try softwareKey.signature(for: metadataData)
        } else {
            throw SigningError.keyNotAvailable
        }
        
        return SignedCapture(
            imageData: imageData,
            metadata: metadata,
            signature: signature.derRepresentation.base64EncodedString(),
            signatureAlgorithm: AppConfiguration.Capture.signatureAlgorithm
        )
    }
    
    /// Verifies a signed capture locally
    func verifyCapture(_ signedCapture: SignedCapture) -> Bool {
        guard let publicKey = getPublicKey() else { return false }
        
        do {
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = .sortedKeys
            let metadataData = try encoder.encode(signedCapture.metadata)
            
            guard let signatureData = Data(base64Encoded: signedCapture.signature) else {
                return false
            }
            
            let ecdsaSignature = try P256.Signing.ECDSASignature(derRepresentation: signatureData)
            return publicKey.isValidSignature(ecdsaSignature, for: metadataData)
        } catch {
            return false
        }
    }
    
    /// Returns the DER-encoded public key (base64) for server registration.
    func getPublicKeyForRegistration() -> String? {
        guard let publicKey = getPublicKey() else { return nil }
        return publicKey.derRepresentation.base64EncodedString()
    }
    
    /// Regenerates the signing key pair (use with caution — invalidates existing signatures)
    func regenerateKey() {
        enclaveKey = nil
        softwareKey = nil
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.signingKey)
        loadOrGenerateKey()
    }
    
    // MARK: - Private Methods
    
    private func getPublicKey() -> P256.Signing.PublicKey? {
        if let enclaveKey { return enclaveKey.publicKey }
        if let softwareKey { return softwareKey.publicKey }
        return nil
    }
    
    private func loadOrGenerateKey() {
        // Try loading an existing Secure Enclave key via its stored dataRepresentation
        if let enclaveData = try? keychain.load(forKey: AppConfiguration.StorageKeys.signingKey + ".enclave") {
            if let key = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: enclaveData) {
                enclaveKey = key
                return
            }
        }
        
        // Try loading a legacy software key
        if let keyData = try? keychain.load(forKey: AppConfiguration.StorageKeys.signingKey) {
            if let key = try? P256.Signing.PrivateKey(rawRepresentation: keyData) {
                softwareKey = key
                return
            }
        }
        
        // Generate a new key — prefer Secure Enclave
        if SecureEnclave.isAvailable {
            do {
                let key = try SecureEnclave.P256.Signing.PrivateKey()
                enclaveKey = key
                try? keychain.save(
                    key.dataRepresentation,
                    forKey: AppConfiguration.StorageKeys.signingKey + ".enclave"
                )
                return
            } catch {
                // Secure Enclave unavailable at runtime — fall through to software key
            }
        }
        
        let newKey = P256.Signing.PrivateKey()
        softwareKey = newKey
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
    let depthCapability: String?
    let depthVariance: Float?
    let flatSurfaceRatio: Float?
    let moireScore: Float?
    let moireDetected: Bool?
    let screenDetected: Bool?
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
