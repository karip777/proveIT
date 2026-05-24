import Foundation

enum SpaceVisibility: String, Codable, Equatable {
    case `public`

    var title: String {
        switch self {
        case .public:
            return "Public"
        }
    }
}

struct UserSpace: Identifiable, Codable, Equatable {
    let id: UUID
    var name: String
    var visibility: SpaceVisibility
    var isFrozen: Bool
    let inviteToken: String
    let createdAt: Date

    init(
        id: UUID = UUID(),
        name: String,
        visibility: SpaceVisibility = .public,
        isFrozen: Bool = false,
        inviteToken: String = UUID().uuidString.lowercased(),
        createdAt: Date = Date()
    ) {
        self.id = id
        self.name = name
        self.visibility = visibility
        self.isFrozen = isFrozen
        self.inviteToken = inviteToken
        self.createdAt = createdAt
    }
}
