import Foundation

/// Defines all API endpoints
enum APIEndpoint {
    
    // MARK: - Auth (Supabase handles signup/login, backend handles device/profile sync)
    case checkUsername(username: String)
    case syncProfile(displayName: String?, isAnonymous: Bool = false, username: String? = nil)
    case registerDevice(deviceInfo: DeviceInfo)
    case getDevices
    case deleteDevice(deviceId: String)
    
    // MARK: - User
    case getProfile
    case getPublicProfile(userId: String)
    case updateProfile(displayName: String?, avatarURL: String?, username: String? = nil, attributionDefault: Bool? = nil)
    case deleteAccount(password: String)
    case emailChanged
    case changePassword(currentPassword: String, newPassword: String)
    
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
    case lookupVerification(query: String)
    case getPublicVerification(id: String)
    
    // MARK: - Attestation
    case submitAttestation(deviceId: String, attestation: String, keyId: String)
    
    // MARK: - Moderation
    case reportContent(targetType: ReportTargetType, targetId: String, reason: ReportReason, details: String?)

    // MARK: - Spaces
    case getSpaces
    case createSpace(name: String)
    case acceptSpaceInvite(token: String)
    case updateSpace(id: String, isFrozen: Bool)
    case deleteSpace(id: String)
    case addCaptureToSpace(spaceId: String, captureId: String, comment: String?)
    
    // MARK: - Properties
    
    var path: String {
        switch self {
        // Auth
        case .checkUsername(let username):
            return "/auth/check-username/\(username.urlPathEncoded)"
        case .syncProfile:
            return "/auth/sync-profile"
        case .registerDevice:
            return "/auth/device"
        case .getDevices:
            return "/auth/devices"
        case .deleteDevice(let deviceId):
            return "/auth/devices/\(deviceId.urlPathEncoded)"
            
        // User
        case .getProfile:
            return "/users/me"
        case .getPublicProfile(let userId):
            return "/users/\(userId.urlPathEncoded)"
        case .updateProfile:
            return "/users/me"
        case .deleteAccount:
            return "/users/me"
        case .emailChanged:
            return "/users/me/email-changed"
        case .changePassword:
            return "/users/me/change-password"
            
        // Captures
        case .uploadCapture:
            return "/captures"
        case .getCaptures(let page, let limit):
            return "/captures?page=\(page)&limit=\(limit)"
        case .getCapture(let id):
            return "/captures/\(id.urlPathEncoded)"
        case .deleteCapture(let id):
            return "/captures/\(id.urlPathEncoded)"
        case .verifyCaptureBlockchain(let id):
            return "/captures/\(id.urlPathEncoded)/verify-blockchain"
            
        // Feed
        case .getFeed(let page, let limit):
            return "/feed?page=\(page)&limit=\(limit)"
        case .getFeedCapture(let id):
            return "/feed/\(id.urlPathEncoded)"
        case .getUserCaptures(let userId, let page, let limit):
            return "/users/\(userId.urlPathEncoded)/captures?page=\(page)&limit=\(limit)"
        case .lookupVerification(let query):
            return "/lookup?q=\(query.urlQueryEncoded)"
        case .getPublicVerification(let id):
            return "/verify/\(id.urlPathEncoded)"
            
        // Attestation
        case .submitAttestation:
            return "/auth/attest"
            
        // Moderation
        case .reportContent:
            return "/report"

        // Spaces
        case .getSpaces:
            return "/spaces"
        case .createSpace:
            return "/spaces"
        case .acceptSpaceInvite(let token):
            return "/spaces/invite/\(token.urlPathEncoded)/accept"
        case .updateSpace(let id, _):
            return "/spaces/\(id.urlPathEncoded)"
        case .deleteSpace(let id):
            return "/spaces/\(id.urlPathEncoded)"
        case .addCaptureToSpace(let spaceId, _, _):
            return "/spaces/\(spaceId.urlPathEncoded)/captures"
        }
    }
    
    var method: HTTPMethod {
        switch self {
        case .syncProfile, .registerDevice, .uploadCapture, .emailChanged, .changePassword, .reportContent, .submitAttestation,
             .createSpace, .acceptSpaceInvite, .addCaptureToSpace:
            return .post
        case .deleteAccount, .deleteCapture, .deleteDevice, .deleteSpace:
            return .delete
        case .checkUsername, .getProfile, .getPublicProfile, .getCaptures, .getCapture, .getDevices,
             .verifyCaptureBlockchain, .getFeed, .getFeedCapture, .getUserCaptures,
             .lookupVerification, .getPublicVerification, .getSpaces:
            return .get
        case .updateProfile, .updateSpace:
            return .patch
        }
    }
    
    var requiresAuth: Bool {
        switch self {
        // Feed endpoints are public (read-only) but benefit from auth for personalization
        case .checkUsername, .getFeed, .getFeedCapture, .getUserCaptures, .getPublicProfile,
             .lookupVerification, .getPublicVerification:
            return false
        default:
            return true
        }
    }
    
    var body: Encodable? {
        switch self {
        case .syncProfile(let displayName, let isAnonymous, let username):
            return SyncProfileRequest(displayName: displayName, isAnonymous: isAnonymous, username: username)
        case .registerDevice(let deviceInfo):
            return deviceInfo
        case .updateProfile(let displayName, let avatarURL, let username, let attributionDefault):
            return UpdateProfileRequest(displayName: displayName, avatarUrl: avatarURL, username: username, attributionDefault: attributionDefault)
        case .changePassword(let currentPassword, let newPassword):
            return ChangePasswordRequest(currentPassword: currentPassword, newPassword: newPassword)
        case .deleteAccount(let password):
            return DeleteAccountRequest(password: password)
        case .reportContent(let targetType, let targetId, let reason, let details):
            return ReportRequest(targetType: targetType.rawValue, targetId: targetId, reason: reason.rawValue, details: details)
        case .submitAttestation(let deviceId, let attestation, let keyId):
            return AttestationRequest(deviceId: deviceId, attestation: attestation, keyId: keyId)
        case .createSpace(let name):
            return CreateSpaceRequest(name: name)
        case .updateSpace(_, let isFrozen):
            return UpdateSpaceRequest(isFrozen: isFrozen)
        case .addCaptureToSpace(_, let captureId, let comment):
            return AddCaptureToSpaceRequest(captureId: captureId, comment: comment)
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
    let username: String?
}

struct UpdateProfileRequest: Encodable {
    let displayName: String?
    let avatarUrl: String?
    let username: String?
    let attributionDefault: Bool?
}

struct ChangePasswordRequest: Encodable {
    let currentPassword: String
    let newPassword: String
}

struct DeleteAccountRequest: Encodable {
    let password: String
}

enum ReportTargetType: String, CaseIterable {
    case capture = "CAPTURE"
    case profile = "PROFILE"
}

enum ReportReason: String, CaseIterable, Identifiable {
    case inappropriate = "INAPPROPRIATE"
    case spam = "SPAM"
    case impersonation = "IMPERSONATION"
    case copyright = "COPYRIGHT"
    case other = "OTHER"
    
    var id: String { rawValue }
    
    var displayName: String {
        switch self {
        case .inappropriate: return "Inappropriate Content"
        case .spam: return "Spam"
        case .impersonation: return "Impersonation"
        case .copyright: return "Copyright Violation"
        case .other: return "Other"
        }
    }
}

struct ReportRequest: Encodable {
    let targetType: String
    let targetId: String
    let reason: String
    let details: String?
}

struct AttestationRequest: Encodable {
    let deviceId: String
    let attestation: String
    let keyId: String
}

struct CreateSpaceRequest: Encodable {
    let name: String
}

struct UpdateSpaceRequest: Encodable {
    let isFrozen: Bool
}

struct AddCaptureToSpaceRequest: Encodable {
    let captureId: String
    let comment: String?
}

// DeviceRegistrationResponse and AttestationResponse are defined in AuthManager.swift

private extension String {
    var urlPathEncoded: String {
        addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? self
    }

    var urlQueryEncoded: String {
        addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? self
    }
}
