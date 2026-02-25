import Foundation
import UIKit
import DeviceCheck

/// Service for device identification and integrity
final class DeviceService {
    
    // MARK: - Singleton
    
    static let shared = DeviceService()
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    
    /// Unique device identifier (persists across app reinstalls via Keychain)
    private(set) lazy var deviceId: String = {
        // Try to load existing device ID
        if let existingId = try? keychain.loadString(forKey: AppConfiguration.StorageKeys.deviceId) {
            return existingId
        }
        
        // Generate new device ID
        let newId = UUID().uuidString
        try? keychain.save(newId, forKey: AppConfiguration.StorageKeys.deviceId)
        return newId
    }()
    
    // MARK: - Initialization
    
    private init() {
        self.keychain = KeychainService.shared
    }
    
    // MARK: - Device Info
    
    /// Get device information for registration (includes signing key for HMAC verification)
    func getDeviceInfo() -> DeviceInfo {
        DeviceInfo(
            deviceId: deviceId,
            platform: "ios",
            deviceName: UIDevice.current.name,
            deviceModel: getDeviceModel(),
            osVersion: UIDevice.current.systemVersion,
            appVersion: AppConfiguration.appVersion,
            buildNumber: AppConfiguration.buildNumber,
            publicKey: CaptureSigningService.shared.getPublicKeyForRegistration()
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
    
    // MARK: - Device Attestation (DeviceCheck)
    
    /// Generate a device attestation token for server verification
    func generateAttestationToken() async throws -> String {
        guard DCDevice.current.isSupported else {
            throw DeviceError.attestationNotSupported
        }
        
        let token = try await DCDevice.current.generateToken()
        return token.base64EncodedString()
    }
    
    /// Check if device attestation is available
    var isAttestationSupported: Bool {
        DCDevice.current.isSupported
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

