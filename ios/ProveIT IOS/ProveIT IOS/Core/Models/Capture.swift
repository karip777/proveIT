import Foundation

/// Capture model representing a verified photo
struct Capture: Codable, Identifiable, Equatable, Hashable {
    let id: String
    let userId: String
    let fileUrl: String
    let fileHash: String
    let wordCode: String?
    let wordCodeVersion: Int?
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
    
    // Optional user info for feed items
    let user: CaptureUser?
    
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
    
    /// Full relative time (e.g., "2 hours ago")
    var fullRelativeTime: String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        return formatter.localizedString(for: capturedAt, relativeTo: Date())
    }
    
    /// Has location data
    var hasLocation: Bool {
        latitude != nil && longitude != nil
    }
    
    /// Location string for display
    var locationString: String? {
        guard let lat = latitude, let lng = longitude else { return nil }
        return String(format: "%.4f, %.4f", lat, lng)
    }
    
    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
    }
    
    // Coding keys to handle optional user field gracefully
    enum CodingKeys: String, CodingKey {
        case id, userId, fileUrl, fileHash, wordCode, wordCodeVersion, fileSize, mimeType
        case capturedAt, uploadedAt, verified, verificationStatus
        case latitude, longitude, deviceId, deviceName, user
    }
    
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        userId = try container.decode(String.self, forKey: .userId)
        fileUrl = try container.decode(String.self, forKey: .fileUrl)
        fileHash = try container.decode(String.self, forKey: .fileHash)
        wordCode = try container.decodeIfPresent(String.self, forKey: .wordCode)
        wordCodeVersion = try container.decodeIfPresent(Int.self, forKey: .wordCodeVersion)
        fileSize = try container.decode(Int.self, forKey: .fileSize)
        mimeType = try container.decode(String.self, forKey: .mimeType)
        capturedAt = try container.decode(Date.self, forKey: .capturedAt)
        uploadedAt = try container.decode(Date.self, forKey: .uploadedAt)
        verified = try container.decode(Bool.self, forKey: .verified)
        verificationStatus = try container.decode(VerificationStatus.self, forKey: .verificationStatus)
        latitude = try container.decodeIfPresent(Double.self, forKey: .latitude)
        longitude = try container.decodeIfPresent(Double.self, forKey: .longitude)
        deviceId = try container.decodeIfPresent(String.self, forKey: .deviceId)
        deviceName = try container.decodeIfPresent(String.self, forKey: .deviceName)
        user = try container.decodeIfPresent(CaptureUser.self, forKey: .user)
    }
    
    init(
        id: String,
        userId: String,
        fileUrl: String,
        fileHash: String,
        wordCode: String? = nil,
        wordCodeVersion: Int? = nil,
        fileSize: Int,
        mimeType: String,
        capturedAt: Date,
        uploadedAt: Date,
        verified: Bool,
        verificationStatus: VerificationStatus,
        latitude: Double?,
        longitude: Double?,
        deviceId: String?,
        deviceName: String?,
        user: CaptureUser? = nil
    ) {
        self.id = id
        self.userId = userId
        self.fileUrl = fileUrl
        self.fileHash = fileHash
        self.wordCode = wordCode
        self.wordCodeVersion = wordCodeVersion
        self.fileSize = fileSize
        self.mimeType = mimeType
        self.capturedAt = capturedAt
        self.uploadedAt = uploadedAt
        self.verified = verified
        self.verificationStatus = verificationStatus
        self.latitude = latitude
        self.longitude = longitude
        self.deviceId = deviceId
        self.deviceName = deviceName
        self.user = user
    }
}

/// Lightweight user info embedded in feed captures
struct CaptureUser: Codable, Equatable, Hashable {
    let id: String
    let displayName: String?
    let avatarUrl: String?
    
    var displayNameOrAnonymous: String {
        displayName ?? "Anonymous"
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
        case .verified: return "checkmark.seal.fill"
        case .failed: return "xmark.seal.fill"
        case .expired: return "exclamationmark.triangle.fill"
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
    let failureReasons: [String]
    
    // Optional checks - may not be present in simplified responses
    let checks: VerificationChecks?
    
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        passed = try container.decode(Bool.self, forKey: .passed)
        failureReasons = try container.decodeIfPresent([String].self, forKey: .failureReasons) ?? []
        checks = try container.decodeIfPresent(VerificationChecks.self, forKey: .checks)
    }
}

struct VerificationChecks: Codable {
    let signatureValid: Bool
    let timestampValid: Bool
    let hashMatch: Bool
    let deviceRegistered: Bool
    let notDuplicate: Bool
}

// MARK: - Feed Response

struct FeedResponse: Codable {
    let captures: [Capture]
    let total: Int
    let page: Int
    let limit: Int
    let hasMore: Bool
}

// MARK: - Mock Data

extension CaptureUser {
    static let mock = CaptureUser(
        id: "user_123",
        displayName: "John Doe",
        avatarUrl: nil
    )
    
    static let mockUsers: [CaptureUser] = [
        CaptureUser(id: "user_123", displayName: "John Doe", avatarUrl: nil),
        CaptureUser(id: "user_124", displayName: "Jane Smith", avatarUrl: nil),
        CaptureUser(id: "user_125", displayName: "Alex Johnson", avatarUrl: nil),
    ]
}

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
        deviceName: "iPhone 15 Pro",
        user: .mock
    )
    
    static let mockList: [Capture] = [
        .mock,
        Capture(
            id: "capture_124",
            userId: "user_124",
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
            deviceId: "device_124",
            deviceName: "iPhone 14 Pro",
            user: CaptureUser.mockUsers[1]
        ),
        Capture(
            id: "capture_125",
            userId: "user_125",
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
            deviceId: "device_125",
            deviceName: "iPhone 15",
            user: CaptureUser.mockUsers[2]
        )
    ]
    
    static let mockFeed: [Capture] = mockList
}
