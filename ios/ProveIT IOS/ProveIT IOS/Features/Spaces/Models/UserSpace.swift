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
    var comment: String?

    var id: String { verificationId }
    var verifyURL: URL {
        URL(string: "https://proveit-app.com/verify/\(verificationId)")!
    }

    init(
        verificationId: String,
        capturedAt: Date? = nil,
        mediaType: MediaType? = nil,
        wordCode: String? = nil,
        comment: String? = nil
    ) {
        self.verificationId = verificationId
        self.capturedAt = capturedAt
        self.mediaType = mediaType
        self.wordCode = wordCode
        self.comment = Self.normalizedComment(comment)
    }

    init?(capture: LocalCapture, comment: String? = nil) {
        guard capture.status == .verified,
              let verificationId = capture.verificationId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !verificationId.isEmpty else {
            return nil
        }

        self.init(
            verificationId: verificationId,
            capturedAt: capture.capturedAt,
            mediaType: capture.mediaType,
            wordCode: capture.wordCode,
            comment: comment
        )
    }

    private static func normalizedComment(_ comment: String?) -> String? {
        guard let comment else { return nil }
        let trimmed = comment.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

struct SpaceInvitePayload: Codable, Equatable {
    let token: String
    var sharedCaptures: [SpaceSharedCapture] = []
}

struct UserSpace: Identifiable, Codable, Equatable {
    let id: UUID
    var name: String
    var visibility: SpaceVisibility
    var isFrozen: Bool
    var captureIDs: [String]
    var captureComments: [String: String]
    var sharedCaptures: [SpaceSharedCapture]
    let inviteToken: String
    let createdAt: Date
    var membershipRole: SpaceMembershipRole
    var creatorUserID: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, visibility, isFrozen, captureIDs, captureIds, captureComments, sharedCaptures, inviteToken, createdAt
        case membershipRole, creatorUserID, creatorUserId
    }

    init(
        id: UUID = UUID(),
        name: String,
        visibility: SpaceVisibility = .public,
        isFrozen: Bool = false,
        captureIDs: [String] = [],
        captureComments: [String: String] = [:],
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
        self.captureComments = captureComments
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
        captureIDs = try container.decodeIfPresent([String].self, forKey: .captureIDs)
            ?? container.decodeIfPresent([String].self, forKey: .captureIds)
            ?? []
        captureComments = try container.decodeIfPresent([String: String].self, forKey: .captureComments) ?? [:]
        sharedCaptures = try container.decodeIfPresent([SpaceSharedCapture].self, forKey: .sharedCaptures) ?? []
        inviteToken = try container.decode(String.self, forKey: .inviteToken)
        createdAt = try container.decodeIfPresent(Date.self, forKey: .createdAt) ?? Date()
        membershipRole = try container.decodeIfPresent(SpaceMembershipRole.self, forKey: .membershipRole) ?? .creator
        creatorUserID = try container.decodeIfPresent(String.self, forKey: .creatorUserID)
            ?? container.decodeIfPresent(String.self, forKey: .creatorUserId)
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try container.encode(visibility, forKey: .visibility)
        try container.encode(isFrozen, forKey: .isFrozen)
        try container.encode(captureIDs, forKey: .captureIDs)
        try container.encode(captureComments, forKey: .captureComments)
        try container.encode(sharedCaptures, forKey: .sharedCaptures)
        try container.encode(inviteToken, forKey: .inviteToken)
        try container.encode(createdAt, forKey: .createdAt)
        try container.encode(membershipRole, forKey: .membershipRole)
        try container.encodeIfPresent(creatorUserID, forKey: .creatorUserID)
    }
}
