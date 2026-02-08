import Foundation

/// Capture model representing a verified photo
struct Capture: Codable, Identifiable, Equatable {
    let id: String
    let userId: String
    let fileUrl: String
    let fileHash: String
    let fileSize: Int
    let mimeType: String
    let capturedAt: Date
    let uploadedAt: Date
    let verified: Bool
    let verificationStatus: VerificationStatus
    let latitude: Double?
    let longitude: Double?
    let deviceId: String?
    let deviceName: String?
    
    /// Formatted capture date
    var formattedDate: String {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter.string(from: capturedAt)
    }
    
    /// Relative time since capture
    var relativeTime: String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter.localizedString(for: capturedAt, relativeTo: Date())
    }
    
    /// Has location data
    var hasLocation: Bool {
        latitude != nil && longitude != nil
    }
}

// MARK: - Verification Status

enum VerificationStatus: String, Codable {
    case pending
    case verified
    case failed
    case expired
    
    var displayName: String {
        switch self {
        case .pending: return "Pending"
        case .verified: return "Verified"
        case .failed: return "Failed"
        case .expired: return "Expired"
        }
    }
    
    var iconName: String {
        switch self {
        case .pending: return "clock"
        case .verified: return "checkmark.shield.fill"
        case .failed: return "xmark.shield.fill"
        case .expired: return "exclamationmark.shield.fill"
        }
    }
    
    var color: String {
        switch self {
        case .pending: return "orange"
        case .verified: return "green"
        case .failed: return "red"
        case .expired: return "gray"
        }
    }
}

// MARK: - API Response

struct CapturesResponse: Codable {
    let captures: [Capture]
    let total: Int
    let page: Int
    let limit: Int
    let hasMore: Bool
}

struct CaptureUploadResponse: Codable {
    let capture: Capture
    let verificationResult: VerificationResult
}

struct VerificationResult: Codable {
    let passed: Bool
    let checks: VerificationChecks
    let failureReasons: [String]
}

struct VerificationChecks: Codable {
    let signatureValid: Bool
    let timestampValid: Bool
    let hashMatch: Bool
    let deviceRegistered: Bool
    let notDuplicate: Bool
}

// MARK: - Mock Data

extension Capture {
    static let mock = Capture(
        id: "capture_123",
        userId: "user_123",
        fileUrl: "https://example.com/capture.jpg",
        fileHash: "abc123",
        fileSize: 1024000,
        mimeType: "image/jpeg",
        capturedAt: Date(),
        uploadedAt: Date(),
        verified: true,
        verificationStatus: .verified,
        latitude: 37.7749,
        longitude: -122.4194,
        deviceId: "device_123",
        deviceName: "iPhone 15 Pro"
    )
    
    static let mockList: [Capture] = [
        .mock,
        Capture(
            id: "capture_124",
            userId: "user_123",
            fileUrl: "https://example.com/capture2.jpg",
            fileHash: "def456",
            fileSize: 2048000,
            mimeType: "image/jpeg",
            capturedAt: Date().addingTimeInterval(-3600),
            uploadedAt: Date().addingTimeInterval(-3500),
            verified: true,
            verificationStatus: .verified,
            latitude: nil,
            longitude: nil,
            deviceId: "device_123",
            deviceName: "iPhone 15 Pro"
        ),
        Capture(
            id: "capture_125",
            userId: "user_123",
            fileUrl: "https://example.com/capture3.jpg",
            fileHash: "ghi789",
            fileSize: 1536000,
            mimeType: "image/jpeg",
            capturedAt: Date().addingTimeInterval(-86400),
            uploadedAt: Date().addingTimeInterval(-86300),
            verified: false,
            verificationStatus: .pending,
            latitude: 40.7128,
            longitude: -74.0060,
            deviceId: "device_123",
            deviceName: "iPhone 15 Pro"
        )
    ]
}

