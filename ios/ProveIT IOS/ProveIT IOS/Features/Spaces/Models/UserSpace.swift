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

enum SpaceMembershipRole: String, Codable, Equatable {
    case creator
    case participant

    var canManageSpace: Bool {
        self == .creator
    }
}

struct SpaceSharedCapture: Identifiable, Codable, Equatable {
    let verificationId: String
    var capturedAt: Date?
    var mediaType: MediaType?
    var wordCode: String?

    var id: String { verificationId }
    var verifyURL: URL {
        URL(string: "https://proveit-app.com/verify/\(verificationId)")!
    }

    init(
        verificationId: String,
        capturedAt: Date? = nil,
        mediaType: MediaType? = nil,
        wordCode: String? = nil
    ) {
        self.verificationId = verificationId
        self.capturedAt = capturedAt
        self.mediaType = mediaType
        self.wordCode = wordCode
    }

    init?(capture: LocalCapture) {
        guard capture.status == .verified,
              let verificationId = capture.verificationId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !verificationId.isEmpty else {
            return nil
        }

        self.init(
            verificationId: verificationId,
            capturedAt: capture.capturedAt,
            mediaType: capture.mediaType,
            wordCode: capture.wordCode
        )
    }
}

struct SpaceInvitePayload: Equatable {
    let token: String
    var sharedCaptures: [SpaceSharedCapture] = []
}

struct UserSpace: Identifiable, Codable, Equatable {
    let id: UUID
    var name: String
    var visibility: SpaceVisibility
    var isFrozen: Bool
    var captureIDs: [String]
    var sharedCaptures: [SpaceSharedCapture]
    let inviteToken: String
    let createdAt: Date
    var membershipRole: SpaceMembershipRole
    var creatorUserID: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, visibility, isFrozen, captureIDs, sharedCaptures, inviteToken, createdAt
        case membershipRole, creatorUserID
    }

    init(
        id: UUID = UUID(),
        name: String,
        visibility: SpaceVisibility = .public,
        isFrozen: Bool = false,
        captureIDs: [String] = [],
        sharedCaptures: [SpaceSharedCapture] = [],
        inviteToken: String = UUID().uuidString.lowercased(),
        createdAt: Date = Date(),
        membershipRole: SpaceMembershipRole = .creator,
        creatorUserID: String? = nil
    ) {
        self.id = id
        self.name = name
        self.visibility = visibility
        self.isFrozen = isFrozen
        self.captureIDs = captureIDs
        self.sharedCaptures = sharedCaptures
        self.inviteToken = inviteToken
        self.createdAt = createdAt
        self.membershipRole = membershipRole
        self.creatorUserID = creatorUserID
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(UUID.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        visibility = try container.decodeIfPresent(SpaceVisibility.self, forKey: .visibility) ?? .public
        isFrozen = try container.decodeIfPresent(Bool.self, forKey: .isFrozen) ?? false
        captureIDs = try container.decodeIfPresent([String].self, forKey: .captureIDs) ?? []
        sharedCaptures = try container.decodeIfPresent([SpaceSharedCapture].self, forKey: .sharedCaptures) ?? []
        inviteToken = try container.decode(String.self, forKey: .inviteToken)
        createdAt = try container.decodeIfPresent(Date.self, forKey: .createdAt) ?? Date()
        membershipRole = try container.decodeIfPresent(SpaceMembershipRole.self, forKey: .membershipRole) ?? .creator
        creatorUserID = try container.decodeIfPresent(String.self, forKey: .creatorUserID)
    }
}
