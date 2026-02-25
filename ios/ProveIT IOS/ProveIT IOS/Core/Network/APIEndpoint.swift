import Foundation

/// Defines all API endpoints
enum APIEndpoint {
    
    // MARK: - Auth (Supabase handles signup/login, backend handles device/profile sync)
    case syncProfile(displayName: String?, isAnonymous: Bool = false)
    case registerDevice(deviceInfo: DeviceInfo)
    case getDevices
    case deleteDevice(deviceId: String)
    
    // MARK: - User
    case getProfile
    case getPublicProfile(userId: String)
    case updateProfile(displayName: String?, avatarURL: String?, attributionDefault: Bool? = nil)
    case deleteAccount
    
    // MARK: - Captures (User's own captures)
    case uploadCapture
    case getCaptures(page: Int, limit: Int)
    case getCapture(id: String)
    case deleteCapture(id: String)
    case verifyCaptureBlockchain(id: String)
    
    // MARK: - Feed (Public captures from all users)
    case getFeed(page: Int, limit: Int)
    case getFeedCapture(id: String)
    case getUserCaptures(userId: String, page: Int, limit: Int)
    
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
        case .getPublicProfile(let userId):
            return "/users/\(userId)"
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
            
        // Feed
        case .getFeed(let page, let limit):
            return "/feed?page=\(page)&limit=\(limit)"
        case .getFeedCapture(let id):
            return "/feed/\(id)"
        case .getUserCaptures(let userId, let page, let limit):
            return "/users/\(userId)/captures?page=\(page)&limit=\(limit)"
        }
    }
    
    var method: HTTPMethod {
        switch self {
        case .syncProfile, .registerDevice, .uploadCapture:
            return .post
        case .deleteAccount, .deleteCapture, .deleteDevice:
            return .delete
        case .getProfile, .getPublicProfile, .getCaptures, .getCapture, .getDevices,
             .verifyCaptureBlockchain, .getFeed, .getFeedCapture, .getUserCaptures:
            return .get
        case .updateProfile:
            return .patch
        }
    }
    
    var requiresAuth: Bool {
        switch self {
        // Feed endpoints are public (read-only) but benefit from auth for personalization
        case .getFeed, .getFeedCapture, .getUserCaptures, .getPublicProfile:
            return false
        default:
            return true
        }
    }
    
    var body: Encodable? {
        switch self {
        case .syncProfile(let displayName, let isAnonymous):
            return SyncProfileRequest(displayName: displayName, isAnonymous: isAnonymous)
        case .registerDevice(let deviceInfo):
            return deviceInfo
        case .updateProfile(let displayName, let avatarURL, let attributionDefault):
            return UpdateProfileRequest(displayName: displayName, avatarUrl: avatarURL, attributionDefault: attributionDefault)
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
    let isAnonymous: Bool
}

struct UpdateProfileRequest: Encodable {
    let displayName: String?
    let avatarUrl: String?
    let attributionDefault: Bool?
}
