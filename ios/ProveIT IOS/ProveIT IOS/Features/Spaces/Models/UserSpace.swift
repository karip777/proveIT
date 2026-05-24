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
    var captureIDs: [String]
    let inviteToken: String
    let createdAt: Date

    private enum CodingKeys: String, CodingKey {
        case id, name, visibility, isFrozen, captureIDs, inviteToken, createdAt
    }

    init(
        id: UUID = UUID(),
        name: String,
        visibility: SpaceVisibility = .public,
        isFrozen: Bool = false,
        captureIDs: [String] = [],
        inviteToken: String = UUID().uuidString.lowercased(),
        createdAt: Date = Date()
    ) {
        self.id = id
        self.name = name
        self.visibility = visibility
        self.isFrozen = isFrozen
        self.captureIDs = captureIDs
        self.inviteToken = inviteToken
        self.createdAt = createdAt
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(UUID.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        visibility = try container.decodeIfPresent(SpaceVisibility.self, forKey: .visibility) ?? .public
        isFrozen = try container.decodeIfPresent(Bool.self, forKey: .isFrozen) ?? false
        captureIDs = try container.decodeIfPresent([String].self, forKey: .captureIDs) ?? []
        inviteToken = try container.decode(String.self, forKey: .inviteToken)
        createdAt = try container.decodeIfPresent(Date.self, forKey: .createdAt) ?? Date()
    }
}
