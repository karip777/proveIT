import Foundation

/// User model
struct User: Codable, Identifiable, Equatable {
    let id: String
    let email: String
    let username: String?
    let displayName: String?
    let avatarUrl: String?
    let attributionDefault: Bool?
    let usernameChangedAt: Date?
    let displayNameChangedAt: Date?
    let emailChangedAt: Date?
    let createdAt: Date
    var updatedAt: Date?
    
    /// Username, display name, or email prefix — whichever is set first
    var displayNameOrEmail: String {
        username ?? displayName ?? email.components(separatedBy: "@").first ?? email
    }
    
    private static let changeCooldown: TimeInterval = 30 * 24 * 60 * 60
    
    var canChangeEmail: Bool {
        guard let last = emailChangedAt else { return true }
        return Date().timeIntervalSince(last) >= Self.changeCooldown
    }
    
    private func daysUntilAllowed(since date: Date?) -> Int {
        guard let date else { return 0 }
        let elapsed = Date().timeIntervalSince(date)
        let remaining = Self.changeCooldown - elapsed
        return remaining > 0 ? Int(ceil(remaining / (24 * 60 * 60))) : 0
    }
    
    var daysUntilEmailChange: Int { daysUntilAllowed(since: emailChangedAt) }
    
    /// Initials for avatar placeholder
    var initials: String {
        let name = displayNameOrEmail
        let components = name.components(separatedBy: " ")
        if components.count >= 2 {
            let first = components.first?.first ?? Character(" ")
            let last = components.last?.first ?? Character(" ")
            return "\(first)\(last)".uppercased()
        }
        return String(name.prefix(2)).uppercased()
    }
    
    init(id: String, email: String, username: String? = nil, displayName: String?, avatarUrl: String?, attributionDefault: Bool? = true, usernameChangedAt: Date? = nil, displayNameChangedAt: Date? = nil, emailChangedAt: Date? = nil, createdAt: Date, updatedAt: Date? = nil) {
        self.id = id
        self.email = email
        self.username = username
        self.displayName = displayName
        self.avatarUrl = avatarUrl
        self.attributionDefault = attributionDefault
        self.usernameChangedAt = usernameChangedAt
        self.displayNameChangedAt = displayNameChangedAt
        self.emailChangedAt = emailChangedAt
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        email = try container.decodeIfPresent(String.self, forKey: .email) ?? ""
        username = try container.decodeIfPresent(String.self, forKey: .username)
        displayName = try container.decodeIfPresent(String.self, forKey: .displayName)
        avatarUrl = try container.decodeIfPresent(String.self, forKey: .avatarUrl)
        attributionDefault = try container.decodeIfPresent(Bool.self, forKey: .attributionDefault)
        usernameChangedAt = try container.decodeIfPresent(Date.self, forKey: .usernameChangedAt)
        displayNameChangedAt = try container.decodeIfPresent(Date.self, forKey: .displayNameChangedAt)
        emailChangedAt = try container.decodeIfPresent(Date.self, forKey: .emailChangedAt)
        createdAt = try container.decode(Date.self, forKey: .createdAt)
        updatedAt = try container.decodeIfPresent(Date.self, forKey: .updatedAt)
    }
}

// MARK: - Mock Data

extension User {
    static let mock = User(
        id: "user_123",
        email: "test@proveit.app",
        username: "testuser",
        displayName: "Test User",
        avatarUrl: nil,
        attributionDefault: true,
        createdAt: Date(),
        updatedAt: Date()
    )
}
