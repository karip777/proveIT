import Foundation
import UIKit
import DeviceCheck

/// Service for device identification, integrity, and App Attest integration
final class DeviceService {
    
    // MARK: - Singleton
    
    static let shared = DeviceService()
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    
    /// Unique device identifier (persists across app reinstalls via Keychain)
    private(set) lazy var deviceId: String = {
        if let existingId = try? keychain.loadString(forKey: AppConfiguration.StorageKeys.deviceId) {
            return existingId
        }
        let newId = UUID().uuidString
        try? keychain.save(newId, forKey: AppConfiguration.StorageKeys.deviceId)
        return newId
    }()
    
    // MARK: - Initialization
    
    private init() {
        self.keychain = KeychainService.shared
    }
    
    // MARK: - Device Info
    
    /// Get device information for registration (includes ECDSA P-256 public key for signature verification)
    func getDeviceInfo() -> DeviceInfo {
        var attestKeyId: String?
        if #available(iOS 14.0, *) {
            attestKeyId = AppAttestService.shared.keyId
        }
        
        return DeviceInfo(
            deviceId: deviceId,
            platform: "ios",
            deviceName: UIDevice.current.model,
            deviceModel: getDeviceModel(),
            osVersion: UIDevice.current.systemVersion,
            appVersion: AppConfiguration.appVersion,
            buildNumber: AppConfiguration.buildNumber,
            publicKey: CaptureSigningService.shared.getPublicKeyForRegistration(),
            attestKeyId: attestKeyId
        )
    }
    
    /// Get device model identifier
    func getDeviceModel() -> String {
        var systemInfo = utsname()
        uname(&systemInfo)
        let machineMirror = Mirror(reflecting: systemInfo.machine)
        let identifier = machineMirror.children.reduce("") { identifier, element in
            guard let value = element.value as? Int8, value != 0 else { return identifier }
            return identifier + String(UnicodeScalar(UInt8(value)))
        }
        return identifier
    }
    
    // MARK: - App Attest
    
    /// Set up App Attest: generates a key if needed and returns the key ID.
    /// Call during device registration flow.
    @available(iOS 14.0, *)
    func setupAppAttest() async throws -> String {
        let attestService = AppAttestService.shared
        guard attestService.isSupported else {
            throw DeviceError.attestationNotSupported
        }
        
        if let existingKeyId = attestService.keyId {
            return existingKeyId
        }
        
        return try await attestService.generateKey()
    }
    
    /// Perform attestation with a server-provided challenge.
    /// Returns the raw attestation data to send to the server.
    @available(iOS 14.0, *)
    func performAttestation(challenge: String) async throws -> Data {
        return try await AppAttestService.shared.attestKey(challenge: challenge)
    }
    
    /// Generate an assertion for a capture upload request.
    @available(iOS 14.0, *)
    func generateUploadAssertion(metadata: Data) async throws -> Data {
        return try await AppAttestService.shared.generateAssertion(for: metadata)
    }
    
    /// Whether App Attest is supported and the device is attested.
    var isDeviceAttested: Bool {
        if #available(iOS 14.0, *) {
            return AppAttestService.shared.isAttested
        }
        return false
    }
}

// MARK: - Device Info Model

struct DeviceInfo: Codable {
    let deviceId: String
    let platform: String
    let deviceName: String
    let deviceModel: String
    let osVersion: String
    let appVersion: String
    let buildNumber: String
    let publicKey: String?
    let attestKeyId: String?
}

// MARK: - Errors

enum DeviceError: LocalizedError {
    case attestationNotSupported
    case attestationFailed
    
    var errorDescription: String? {
        switch self {
        case .attestationNotSupported:
            return "Device attestation is not supported on this device"
        case .attestationFailed:
            return "Failed to generate device attestation"
        }
    }
}
