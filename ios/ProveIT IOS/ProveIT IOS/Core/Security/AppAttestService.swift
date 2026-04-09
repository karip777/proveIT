import Foundation
import DeviceCheck
import CryptoKit
import OSLog

/// Manages Apple App Attest: key generation, attestation, and per-request assertions.
/// Ensures each API call provably originates from the genuine ProveIT app on a real Apple device.
@available(iOS 14.0, *)
final class AppAttestService {
    
    static let shared = AppAttestService()
    
    private let keychain = KeychainService.shared
    private let attestService = DCAppAttestService.shared
    private let logger = Logger(
        subsystem: Bundle.main.bundleIdentifier ?? "ltd.proveitapp.ios",
        category: "appattest"
    )
    
    private static let keyIdKey = "app_attest_key_id"
    private static let attestedKey = "app_attest_completed"
    
    // MARK: - Public API
    
    /// Whether App Attest is supported on this device (requires real hardware, not simulator).
    var isSupported: Bool {
        attestService.isSupported
    }
    
    /// The stored App Attest key identifier, if one has been generated.
    var keyId: String? {
        try? keychain.loadString(forKey: Self.keyIdKey)
    }
    
    /// Whether this device has completed attestation with Apple.
    var isAttested: Bool {
        keychain.exists(forKey: Self.attestedKey)
    }
    
    // MARK: - Key Generation
    
    /// Generate a new App Attest key in the Secure Enclave.
    /// Call this once during initial device setup.
    func generateKey() async throws -> String {
        guard isSupported else { throw AttestError.notSupported }

        do {
            logger.info("generate_key_start")
            let newKeyId = try await attestService.generateKey()
            try keychain.save(newKeyId, forKey: Self.keyIdKey)
            logger.info("generate_key_success keyIdLength=\(newKeyId.count, privacy: .public)")
            return newKeyId
        } catch {
            logger.error("generate_key_failed error=\(Self.describe(error), privacy: .public)")
            throw AttestError.attestationFailed(Self.describe(error))
        }
    }
    
    // MARK: - Attestation (one-time, during device registration)
    
    /// Attest the key with Apple. Returns the raw attestation object (CBOR-encoded)
    /// to be sent to the server for validation.
    /// - Parameter challenge: A server-provided nonce to prevent replay attacks.
    func attestKey(challenge: String) async throws -> Data {
        guard isSupported else { throw AttestError.notSupported }
        
        guard let storedKeyId = keyId else {
            throw AttestError.keyNotGenerated
        }
        
        // Hash the server challenge — App Attest expects a SHA-256 hash as clientDataHash
        let challengeData = Data(challenge.utf8)
        let clientDataHash = Data(SHA256.hash(data: challengeData))
        
        do {
            logger.info(
                "attest_key_start keyPresent=\(storedKeyId.isEmpty == false, privacy: .public) challengeLength=\(challenge.count, privacy: .public)"
            )
            let attestation = try await attestService.attestKey(storedKeyId, clientDataHash: clientDataHash)

            // Mark attestation as complete locally
            try keychain.save("true", forKey: Self.attestedKey)
            logger.info("attest_key_success attestationBytes=\(attestation.count, privacy: .public)")

            return attestation
        } catch {
            logger.error("attest_key_failed error=\(Self.describe(error), privacy: .public)")
            throw AttestError.attestationFailed(Self.describe(error))
        }
    }
    
    // MARK: - Assertion (per-request, during capture uploads)
    
    /// Generate an assertion for a request payload. The server uses this to verify
    /// the request came from an attested device running the genuine app.
    /// - Parameter payload: The request data to bind to this assertion (e.g., JSON metadata).
    func generateAssertion(for payload: Data) async throws -> Data {
        guard isSupported else { throw AttestError.notSupported }
        
        guard let storedKeyId = keyId else {
            throw AttestError.keyNotGenerated
        }
        
        guard isAttested else {
            throw AttestError.notAttested
        }
        
        let clientDataHash = Data(SHA256.hash(data: payload))
        do {
            logger.info("generate_assertion_start payloadBytes=\(payload.count, privacy: .public)")
            let assertion = try await attestService.generateAssertion(storedKeyId, clientDataHash: clientDataHash)
            logger.info("generate_assertion_success assertionBytes=\(assertion.count, privacy: .public)")
            return assertion
        } catch {
            logger.error("generate_assertion_failed error=\(Self.describe(error), privacy: .public)")
            throw AttestError.assertionFailed(Self.describe(error))
        }
    }

    // MARK: - Reset
    
    /// Clear stored attestation state (e.g., when logging out or switching accounts).
    func reset() {
        logger.info("reset_local_attest_state")
        try? keychain.delete(forKey: Self.keyIdKey)
        try? keychain.delete(forKey: Self.attestedKey)
    }

    private static func describe(_ error: Error) -> String {
        let nsError = error as NSError
        return "\(nsError.domain) (\(nsError.code)): \(nsError.localizedDescription)"
    }
}

// MARK: - Errors

enum AttestError: LocalizedError {
    case notSupported
    case keyNotGenerated
    case notAttested
    case attestationFailed(String)
    case assertionFailed(String)
    
    var errorDescription: String? {
        switch self {
        case .notSupported:
            return "App Attest is not supported on this device"
        case .keyNotGenerated:
            return "App Attest key has not been generated"
        case .notAttested:
            return "Device has not completed attestation"
        case .attestationFailed(let reason):
            return "Attestation failed: \(reason)"
        case .assertionFailed(let reason):
            return "Assertion failed: \(reason)"
        }
    }
}
