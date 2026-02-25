import Foundation

/// User model
struct User: Codable, Identifiable, Equatable {
    let id: String
    let email: String
    let displayName: String?
    let avatarUrl: String?
    let attributionDefault: Bool?
    let createdAt: Date
    var updatedAt: Date?
    
    /// Display name or email prefix
    var displayNameOrEmail: String {
        displayName ?? email.components(separatedBy: "@").first ?? email
    }
    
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
    
    init(id: String, email: String, displayName: String?, avatarUrl: String?, attributionDefault: Bool? = true, createdAt: Date, updatedAt: Date? = nil) {
        self.id = id
        self.email = email
        self.displayName = displayName
        self.avatarUrl = avatarUrl
        self.attributionDefault = attributionDefault
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

// MARK: - Mock Data

extension User {
    static let mock = User(
        id: "user_123",
        email: "test@proveit.app",
        displayName: "Test User",
        avatarUrl: nil,
        attributionDefault: true,
        createdAt: Date(),
        updatedAt: Date()
    )
}
