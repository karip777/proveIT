import Foundation

/// Defines all API endpoints
enum APIEndpoint {
    
    // MARK: - Auth (Supabase handles signup/login, backend handles device/profile sync)
    case syncProfile(displayName: String?)
    case registerDevice(deviceInfo: DeviceInfo)
    case getDevices
    case deleteDevice(deviceId: String)
    
    // MARK: - User
    case getProfile
    case updateProfile(displayName: String?, avatarURL: String?)
    case deleteAccount
    
    // MARK: - Captures
    case uploadCapture
    case getCaptures(page: Int, limit: Int)
    case getCapture(id: String)
    case deleteCapture(id: String)
    case verifyCaptureBlockchain(id: String)
    
    // MARK: - Properties
    
    var path: String {
        switch self {
        // Auth
        case .syncProfile:
            return "/auth/sync-profile"
        case .registerDevice:
            return "/auth/device"
        case .getDevices:
            return "/auth/devices"
        case .deleteDevice(let deviceId):
            return "/auth/devices/\(deviceId)"
            
        // User
        case .getProfile:
            return "/users/me"
        case .updateProfile:
            return "/users/me"
        case .deleteAccount:
            return "/users/me"
            
        // Captures
        case .uploadCapture:
            return "/captures"
        case .getCaptures(let page, let limit):
            return "/captures?page=\(page)&limit=\(limit)"
        case .getCapture(let id):
            return "/captures/\(id)"
        case .deleteCapture(let id):
            return "/captures/\(id)"
        case .verifyCaptureBlockchain(let id):
            return "/captures/\(id)/verify-blockchain"
        }
    }
    
    var method: HTTPMethod {
        switch self {
        case .syncProfile, .registerDevice, .uploadCapture:
            return .post
        case .deleteAccount, .deleteCapture, .deleteDevice:
            return .delete
        case .getProfile, .getCaptures, .getCapture, .getDevices, .verifyCaptureBlockchain:
            return .get
        case .updateProfile:
            return .patch
        }
    }
    
    var requiresAuth: Bool {
        // All endpoints require Supabase auth token
        return true
    }
    
    var body: Encodable? {
        switch self {
        case .syncProfile(let displayName):
            return SyncProfileRequest(displayName: displayName)
        case .registerDevice(let deviceInfo):
            return deviceInfo
        case .updateProfile(let displayName, let avatarURL):
            return UpdateProfileRequest(displayName: displayName, avatarUrl: avatarURL)
        default:
            return nil
        }
    }
}

// MARK: - HTTP Method

enum HTTPMethod: String {
    case get = "GET"
    case post = "POST"
    case put = "PUT"
    case patch = "PATCH"
    case delete = "DELETE"
}

// MARK: - Request Models

struct SyncProfileRequest: Encodable {
    let displayName: String?
}

struct UpdateProfileRequest: Encodable {
    let displayName: String?
    let avatarUrl: String?
}
