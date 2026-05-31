import Combine
import Foundation

protocol SpaceStoring {
    var changes: AnyPublisher<Void, Never> { get }

    func setUserID(_ userID: String?)
    func loadSpaces() -> [UserSpace]
    func saveSpaces(_ spaces: [UserSpace])
    func clearSpaces()
}

extension SpaceStoring {
    var changes: AnyPublisher<Void, Never> {
        Empty().eraseToAnyPublisher()
    }

    func setUserID(_ userID: String?) {}

    func clearSpaces() {}
}

protocol SpacesRemoteServing {
    func loadSpaces() async throws -> [UserSpace]
    func createSpace(name: String) async throws -> UserSpace
    func acceptInvite(token: String) async throws -> UserSpace
    func updateSpace(id: UserSpace.ID, isFrozen: Bool) async throws -> UserSpace
    func deleteSpace(id: UserSpace.ID) async throws
    func addCapture(spaceID: UserSpace.ID, captureID: String, comment: String?) async throws -> UserSpace
}

struct SpacesResponse: Decodable {
    let spaces: [UserSpace]
}

struct SpaceResponse: Decodable {
    let space: UserSpace
}

struct SpacesAPI: SpacesRemoteServing {
    static let shared = SpacesAPI()

    private let apiClient = APIClient.shared

    func loadSpaces() async throws -> [UserSpace] {
        let response = try await apiClient.request(.getSpaces, responseType: SpacesResponse.self)
        return response.spaces
    }

    func createSpace(name: String) async throws -> UserSpace {
        let response = try await apiClient.request(.createSpace(name: name), responseType: SpaceResponse.self)
        return response.space
    }

    func acceptInvite(token: String) async throws -> UserSpace {
        let response = try await apiClient.request(.acceptSpaceInvite(token: token), responseType: SpaceResponse.self)
        return response.space
    }

    func updateSpace(id: UserSpace.ID, isFrozen: Bool) async throws -> UserSpace {
        let response = try await apiClient.request(
            .updateSpace(id: id.uuidString.lowercased(), isFrozen: isFrozen),
            responseType: SpaceResponse.self
        )
        return response.space
    }

    func deleteSpace(id: UserSpace.ID) async throws {
        _ = try await apiClient.request(
            .deleteSpace(id: id.uuidString.lowercased()),
            responseType: EmptyResponse.self
        )
    }

    func addCapture(spaceID: UserSpace.ID, captureID: String, comment: String?) async throws -> UserSpace {
        let response = try await apiClient.request(
            .addCaptureToSpace(spaceId: spaceID.uuidString.lowercased(), captureId: captureID, comment: comment),
            responseType: SpaceResponse.self
        )
        return response.space
    }
}

final class LocalSpaceStore: SpaceStoring {
    static let shared = LocalSpaceStore()

    private let userDefaults: UserDefaults
    private let storageKey = "proveit.spaces"
    private let changesSubject = PassthroughSubject<Void, Never>()
    private var userID: String?

    var changes: AnyPublisher<Void, Never> {
        changesSubject.eraseToAnyPublisher()
    }

    init(userDefaults: UserDefaults = .standard) {
        self.userDefaults = userDefaults
    }

    func setUserID(_ userID: String?) {
        let trimmed = userID?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = trimmed?.isEmpty == true ? nil : trimmed
        guard normalized != self.userID else { return }

        if normalized == nil {
            clearSpaces()
            userDefaults.removeObject(forKey: "\(storageKey).signed-out")
        }

        self.userID = normalized
        changesSubject.send()
    }

    func loadSpaces() -> [UserSpace] {
        guard let data = userDefaults.data(forKey: effectiveStorageKey) else { return [] }
        return (try? JSONDecoder().decode([UserSpace].self, from: data)) ?? []
    }

    func saveSpaces(_ spaces: [UserSpace]) {
        guard let data = try? JSONEncoder().encode(spaces) else { return }
        userDefaults.set(data, forKey: effectiveStorageKey)
        changesSubject.send()
    }

    func clearSpaces() {
        userDefaults.removeObject(forKey: effectiveStorageKey)
        changesSubject.send()
    }

    private var effectiveStorageKey: String {
        guard let userID else { return "\(storageKey).signed-out" }
        return "\(storageKey).\(userID)"
    }
}

@MainActor
final class SpacesViewModel: ObservableObject {
    static let shared = SpacesViewModel(store: LocalSpaceStore.shared, remoteService: SpacesAPI.shared)

    @Published private(set) var spaces: [UserSpace]
    @Published private(set) var isRefreshing = false
    @Published private(set) var isCreatingSpace = false
    @Published private(set) var addingCaptureSpaceIDs: Set<UserSpace.ID> = []
    @Published private(set) var freezingSpaceIDs: Set<UserSpace.ID> = []
    @Published private(set) var deletingSpaceIDs: Set<UserSpace.ID> = []

    private let store: SpaceStoring
    private let remoteService: SpacesRemoteServing?
    private var cancellables: Set<AnyCancellable> = []
    private var syncedCaptureKeys: Set<String> = []
    private var currentUserID: String?

    convenience init() {
        self.init(store: LocalSpaceStore.shared, remoteService: SpacesAPI.shared)
    }

    init(store: SpaceStoring, remoteService: SpacesRemoteServing? = nil) {
        self.store = store
        self.remoteService = remoteService
        self.spaces = store.loadSpaces()
        store.changes
            .sink { [weak self] in
                self?.reloadSpaces()
            }
            .store(in: &cancellables)
    }

    func setCurrentUserID(_ userID: String?) {
        let trimmed = userID?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = trimmed?.isEmpty == true ? nil : trimmed
        guard normalized != currentUserID else { return }

        currentUserID = normalized
        syncedCaptureKeys = []
        store.setUserID(normalized)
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

    func space(inviteToken token: String) -> UserSpace? {
        spaces.first { $0.inviteToken == token }
    }

    func canManage(_ space: UserSpace, currentUserID: String?) -> Bool {
        guard space.membershipRole.canManageSpace else {
            return false
        }

        guard let creatorUserID = space.creatorUserID?.trimmingCharacters(in: .whitespacesAndNewlines),
              !creatorUserID.isEmpty else {
            return true
        }

        guard let currentUserID = currentUserID?.trimmingCharacters(in: .whitespacesAndNewlines),
              !currentUserID.isEmpty else {
            return false
        }

        return creatorUserID.caseInsensitiveCompare(currentUserID) == .orderedSame
    }

    func inviteURL(for space: UserSpace) -> URL {
        URL(string: "\(AppConfiguration.appBaseURL)/spaces/invite/\(space.inviteToken)")!
    }

    func loadRemoteSpaces() async {
        await refreshRemoteSpaces()
    }

    func refreshRemoteSpacesIfNeeded() async {
        await refreshRemoteSpaces()
    }

    func refreshRemoteSpacesInBackground() {
        Task {
            await refreshRemoteSpaces()
        }
    }

    func refreshRemoteSpaces() async {
        guard let remoteService, !isRefreshing else { return }

        isRefreshing = true
        defer { isRefreshing = false }

        do {
            let remoteSpaces = try await remoteService.loadSpaces()
            applyRemoteSpaces(remoteSpaces)
        } catch {
            guard !Self.isExpectedCancellation(error) else { return }
            #if DEBUG
            print("Failed to load remote spaces: \(error)")
            #endif
        }
    }

    func createSpaceRemotely(name: String, creatorUserID: String? = nil, canCreate: Bool = true) async -> UserSpace? {
        guard canCreate, !isCreatingSpace else { return nil }
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else { return nil }

        guard let remoteService else {
            return createSpace(name: trimmedName, creatorUserID: creatorUserID, canCreate: canCreate)
        }

        isCreatingSpace = true
        defer { isCreatingSpace = false }

        do {
            let space = upsertRemoteSpace(try await remoteService.createSpace(name: trimmedName))
            refreshRemoteSpacesInBackground()
            return space
        } catch {
            #if DEBUG
            print("Failed to create remote space: \(error)")
            #endif
            return nil
        }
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

    func acceptInviteRemotely(_ invite: SpaceInvitePayload) async -> UserSpace? {
        try? await acceptInviteRemotelyOrThrow(invite)
    }

    func acceptInviteRemotelyOrThrow(_ invite: SpaceInvitePayload) async throws -> UserSpace {
        guard let remoteService else {
            return acceptInvite(invite)
        }

        return upsertRemoteSpace(try await remoteService.acceptInvite(token: invite.token))
    }

    @discardableResult
    func toggleFrozen(spaceID: UserSpace.ID) -> UserSpace? {
        guard let index = spaces.firstIndex(where: { $0.id == spaceID }) else { return nil }
        spaces[index].isFrozen.toggle()
        persist()
        return spaces[index]
    }

    func toggleFrozenRemotely(spaceID: UserSpace.ID) async -> UserSpace? {
        guard let current = space(withID: spaceID),
              !freezingSpaceIDs.contains(spaceID) else { return nil }
        let nextFrozen = !current.isFrozen

        guard let remoteService else {
            return toggleFrozen(spaceID: spaceID)
        }

        freezingSpaceIDs.insert(spaceID)
        defer { freezingSpaceIDs.remove(spaceID) }

        do {
            let space = upsertRemoteSpace(try await remoteService.updateSpace(id: spaceID, isFrozen: nextFrozen))
            refreshRemoteSpacesInBackground()
            return space
        } catch {
            #if DEBUG
            print("Failed to update remote space: \(error)")
            #endif
            return nil
        }
    }

    @discardableResult
    func deleteSpace(spaceID: UserSpace.ID) -> UserSpace? {
        guard let index = spaces.firstIndex(where: { $0.id == spaceID }) else { return nil }
        let removed = spaces.remove(at: index)
        persist()
        return removed
    }

    func deleteSpaceRemotely(spaceID: UserSpace.ID) async throws -> UserSpace? {
        guard !deletingSpaceIDs.contains(spaceID) else { return nil }

        guard let remoteService else {
            return deleteSpace(spaceID: spaceID)
        }

        deletingSpaceIDs.insert(spaceID)
        defer { deletingSpaceIDs.remove(spaceID) }

        try await remoteService.deleteSpace(id: spaceID)
        let deleted = deleteSpace(spaceID: spaceID)
        refreshRemoteSpacesInBackground()
        return deleted
    }

    func isAddingCapture(to spaceID: UserSpace.ID) -> Bool {
        addingCaptureSpaceIDs.contains(spaceID)
    }

    func isFreezing(_ spaceID: UserSpace.ID) -> Bool {
        freezingSpaceIDs.contains(spaceID)
    }

    func isDeleting(_ spaceID: UserSpace.ID) -> Bool {
        deletingSpaceIDs.contains(spaceID)
    }

    func containsCapture(_ captureID: String, in spaceID: UserSpace.ID) -> Bool {
        space(withID: spaceID)?.captureIDs.contains(captureID) == true
    }

    func containsCaptureInAnySpace(_ captureID: String) -> Bool {
        spaces.contains { $0.captureIDs.contains(captureID) }
    }

    func containsCaptureInAnySpace(_ capture: LocalCapture) -> Bool {
        spaces.contains { contains(capture, in: $0) }
    }

    func spacesAvailableForAdding(captureID: String) -> [UserSpace] {
        spaces.filter { space in
            !space.isFrozen && !space.captureIDs.contains(captureID)
        }
    }

    func spacesAvailableForAdding(capture: LocalCapture) -> [UserSpace] {
        spaces.filter { space in
            !space.isFrozen && !contains(capture, in: space)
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

    func addCaptureRemotely(_ capture: LocalCapture, to spaceID: UserSpace.ID, comment: String? = nil) async -> UserSpace? {
        guard !addingCaptureSpaceIDs.contains(spaceID) else { return nil }

        guard let remoteService,
              let verificationId = capture.verificationId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !verificationId.isEmpty else {
            return addCapture(capture, to: spaceID, comment: comment)
        }

        addingCaptureSpaceIDs.insert(spaceID)
        defer { addingCaptureSpaceIDs.remove(spaceID) }

        do {
            let space = upsertRemoteSpace(try await remoteService.addCapture(
                spaceID: spaceID,
                captureID: verificationId,
                comment: Self.normalizedComment(comment)
            ))
            syncedCaptureKeys.insert(syncKey(spaceID: spaceID, verificationID: verificationId))
            refreshRemoteSpacesInBackground()
            return space
        } catch {
            #if DEBUG
            print("Failed to add capture to remote space: \(error)")
            #endif
            return nil
        }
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

    func syncSharedVerifiedCaptures(from captures: [LocalCapture]) async {
        let previouslySharedKeys = Set(spaces.flatMap { space in
            space.sharedCaptures.map { syncKey(spaceID: space.id, verificationID: $0.verificationId) }
        })
        refreshSharedVerifiedCaptures(from: captures)
        guard let remoteService else { return }

        let capturesByID = Dictionary(uniqueKeysWithValues: captures.map { ($0.id, $0) })

        for space in spaces {
            guard !space.isFrozen else { continue }

            for captureID in space.captureIDs {
                guard let capture = capturesByID[captureID],
                      let verificationID = capture.verificationId?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !verificationID.isEmpty else {
                    continue
                }

                let key = syncKey(spaceID: space.id, verificationID: verificationID)
                if previouslySharedKeys.contains(key) {
                    syncedCaptureKeys.insert(key)
                    continue
                }
                guard !syncedCaptureKeys.contains(key) else { continue }

                do {
                    _ = upsertRemoteSpace(try await remoteService.addCapture(
                        spaceID: space.id,
                        captureID: verificationID,
                        comment: space.captureComments[captureID]
                    ))
                    syncedCaptureKeys.insert(key)
                } catch {
                    #if DEBUG
                    print("Failed to sync verified space capture: \(error)")
                    #endif
                }
            }
        }
    }

    private func persist() {
        store.saveSpaces(spaces)
    }

    private func reloadSpaces() {
        spaces = store.loadSpaces()
    }

    private func applyRemoteSpaces(_ remoteSpaces: [UserSpace]) {
        spaces = remoteSpaces
        persist()
    }

    @discardableResult
    private func upsertRemoteSpace(_ remoteSpace: UserSpace) -> UserSpace {
        if let index = spaces.firstIndex(where: { $0.id == remoteSpace.id || $0.inviteToken == remoteSpace.inviteToken }) {
            spaces[index] = remoteSpace
        } else {
            spaces.insert(remoteSpace, at: 0)
        }

        persist()
        return remoteSpace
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

    private func contains(_ capture: LocalCapture, in space: UserSpace) -> Bool {
        if space.captureIDs.contains(capture.id) {
            return true
        }

        guard let verificationID = capture.verificationId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !verificationID.isEmpty else {
            return false
        }

        return space.sharedCaptures.contains { $0.verificationId == verificationID }
    }

    private func syncKey(spaceID: UserSpace.ID, verificationID: String) -> String {
        "\(spaceID.uuidString.lowercased()):\(verificationID)"
    }

    private static func isExpectedCancellation(_ error: Error) -> Bool {
        if error is CancellationError {
            return true
        }

        let nsError = error as NSError
        return nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled
    }
}
