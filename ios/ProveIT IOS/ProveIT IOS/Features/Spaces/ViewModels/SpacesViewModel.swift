import Combine
import Foundation

protocol SpaceStoring {
    var changes: AnyPublisher<Void, Never> { get }

    func loadSpaces() -> [UserSpace]
    func saveSpaces(_ spaces: [UserSpace])
}

extension SpaceStoring {
    var changes: AnyPublisher<Void, Never> {
        Empty().eraseToAnyPublisher()
    }
}

final class LocalSpaceStore: SpaceStoring {
    static let shared = LocalSpaceStore()

    private let userDefaults: UserDefaults
    private let storageKey = "proveit.spaces"
    private let changesSubject = PassthroughSubject<Void, Never>()

    var changes: AnyPublisher<Void, Never> {
        changesSubject.eraseToAnyPublisher()
    }

    init(userDefaults: UserDefaults = .standard) {
        self.userDefaults = userDefaults
    }

    func loadSpaces() -> [UserSpace] {
        guard let data = userDefaults.data(forKey: storageKey) else { return [] }
        return (try? JSONDecoder().decode([UserSpace].self, from: data)) ?? []
    }

    func saveSpaces(_ spaces: [UserSpace]) {
        guard let data = try? JSONEncoder().encode(spaces) else { return }
        userDefaults.set(data, forKey: storageKey)
        changesSubject.send()
    }
}

@MainActor
final class SpacesViewModel: ObservableObject {
    @Published private(set) var spaces: [UserSpace]

    private let store: SpaceStoring
    private var cancellables: Set<AnyCancellable> = []

    convenience init() {
        self.init(store: LocalSpaceStore.shared)
    }

    init(store: SpaceStoring) {
        self.store = store
        self.spaces = store.loadSpaces()
        store.changes
            .sink { [weak self] in
                self?.reloadSpaces()
            }
            .store(in: &cancellables)
    }

    func createSpace(name: String, creatorUserID: String? = nil, canCreate: Bool = true) -> UserSpace? {
        guard canCreate else { return nil }

        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else { return nil }

        let space = UserSpace(name: trimmedName, membershipRole: .creator, creatorUserID: creatorUserID)
        spaces.insert(space, at: 0)
        persist()
        return space
    }

    func space(withID id: UserSpace.ID) -> UserSpace? {
        spaces.first { $0.id == id }
    }

    func canManage(_ space: UserSpace, currentUserID: String?) -> Bool {
        guard space.membershipRole.canManageSpace,
              let currentUserID,
              let creatorUserID = space.creatorUserID else {
            return false
        }

        return creatorUserID == currentUserID
    }

    func inviteURL(for space: UserSpace) -> URL {
        var components = URLComponents(string: "\(AppConfiguration.appBaseURL)/spaces/invite/\(space.inviteToken)")!

        if let encodedCaptures = SpaceInviteLinkParser.encodedSharedCapturesQueryValue(space.sharedCaptures) {
            components.queryItems = [
                URLQueryItem(name: "c", value: encodedCaptures)
            ]
        }

        return components.url!
    }

    @discardableResult
    func acceptInvite(token: String) -> UserSpace {
        acceptInvite(SpaceInvitePayload(token: token))
    }

    @discardableResult
    func acceptInvite(_ invite: SpaceInvitePayload) -> UserSpace {
        if let existing = spaces.first(where: { $0.inviteToken == invite.token }) {
            return mergeSharedCaptures(invite.sharedCaptures, into: existing.id) ?? existing
        }

        let space = UserSpace(
            name: "Invited Space",
            sharedCaptures: invite.sharedCaptures,
            inviteToken: invite.token,
            membershipRole: .participant
        )
        spaces.insert(space, at: 0)
        persist()
        return space
    }

    @discardableResult
    func toggleFrozen(spaceID: UserSpace.ID) -> UserSpace? {
        guard let index = spaces.firstIndex(where: { $0.id == spaceID }) else { return nil }
        spaces[index].isFrozen.toggle()
        persist()
        return spaces[index]
    }

    func containsCapture(_ captureID: String, in spaceID: UserSpace.ID) -> Bool {
        space(withID: spaceID)?.captureIDs.contains(captureID) == true
    }

    func containsCaptureInAnySpace(_ captureID: String) -> Bool {
        spaces.contains { $0.captureIDs.contains(captureID) }
    }

    func spacesAvailableForAdding(captureID: String) -> [UserSpace] {
        spaces.filter { space in
            !space.isFrozen && !space.captureIDs.contains(captureID)
        }
    }

    @discardableResult
    func addCapture(_ captureID: String, to spaceID: UserSpace.ID, comment: String? = nil) -> UserSpace? {
        guard let index = spaces.firstIndex(where: { $0.id == spaceID }),
              !spaces[index].isFrozen else {
            return nil
        }

        let normalizedComment = Self.normalizedComment(comment)

        guard !spaces[index].captureIDs.contains(captureID) else {
            updateComment(normalizedComment, forCaptureID: captureID, inSpaceAt: index)
            persist()
            return spaces[index]
        }

        spaces[index].captureIDs.insert(captureID, at: 0)
        updateComment(normalizedComment, forCaptureID: captureID, inSpaceAt: index)
        persist()
        return spaces[index]
    }

    @discardableResult
    func addCapture(_ capture: LocalCapture, to spaceID: UserSpace.ID, comment: String? = nil) -> UserSpace? {
        guard var space = addCapture(capture.id, to: spaceID, comment: comment) else {
            return nil
        }

        let captureComment = Self.normalizedComment(comment) ?? space.captureComments[capture.id]
        guard let sharedCapture = SpaceSharedCapture(capture: capture, comment: captureComment) else {
            return space
        }

        space = mergeSharedCaptures([sharedCapture], into: space.id) ?? space
        return space
    }

    func refreshSharedVerifiedCaptures(from captures: [LocalCapture]) {
        var didChange = false

        for index in spaces.indices {
            let captureIDs = Set(spaces[index].captureIDs)
            let sharedCaptures = captures
                .filter { captureIDs.contains($0.id) }
                .compactMap { capture in
                    SpaceSharedCapture(capture: capture, comment: spaces[index].captureComments[capture.id])
                }

            for sharedCapture in sharedCaptures where upsert(sharedCapture, into: &spaces[index]) {
                didChange = true
            }
        }

        if didChange {
            persist()
        }
    }

    private func persist() {
        store.saveSpaces(spaces)
    }

    private func reloadSpaces() {
        spaces = store.loadSpaces()
    }

    @discardableResult
    private func mergeSharedCaptures(_ sharedCaptures: [SpaceSharedCapture], into spaceID: UserSpace.ID) -> UserSpace? {
        guard !sharedCaptures.isEmpty,
              let index = spaces.firstIndex(where: { $0.id == spaceID }) else {
            return space(withID: spaceID)
        }

        var didChange = false
        for sharedCapture in sharedCaptures where upsert(sharedCapture, into: &spaces[index]) {
            didChange = true
        }

        if didChange {
            persist()
        }

        return spaces[index]
    }

    private func upsert(_ sharedCapture: SpaceSharedCapture, into space: inout UserSpace) -> Bool {
        if let existingIndex = space.sharedCaptures.firstIndex(where: { $0.verificationId == sharedCapture.verificationId }) {
            var mergedCapture = sharedCapture
            if mergedCapture.comment == nil {
                mergedCapture.comment = space.sharedCaptures[existingIndex].comment
            }

            guard space.sharedCaptures[existingIndex] != mergedCapture else { return false }
            space.sharedCaptures[existingIndex] = mergedCapture
            return true
        }

        space.sharedCaptures.insert(sharedCapture, at: 0)
        return true
    }

    private func updateComment(_ comment: String?, forCaptureID captureID: String, inSpaceAt index: Int) {
        if let comment {
            spaces[index].captureComments[captureID] = comment
        } else {
            spaces[index].captureComments.removeValue(forKey: captureID)
        }
    }

    private static func normalizedComment(_ comment: String?) -> String? {
        guard let comment else { return nil }
        let trimmed = comment.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
