import Combine
import XCTest
@testable import ProveIT_IOS

@MainActor
final class SpacesViewModelTests: XCTestCase {
    func testCreateSpaceDefaultsToPublicVisibility() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)

        let space = viewModel.createSpace(name: "Field Investigation")

        XCTAssertEqual(space?.name, "Field Investigation")
        XCTAssertEqual(space?.visibility, .public)
        XCTAssertEqual(space?.membershipRole, .creator)
        XCTAssertEqual(viewModel.spaces.count, 1)
        XCTAssertEqual(store.savedSpaces.count, 1)
    }

    func testCreateSpaceStoresCreatorUserID() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())

        let space = viewModel.createSpace(name: "Field Investigation", creatorUserID: "user-123")

        XCTAssertEqual(space?.creatorUserID, "user-123")
        XCTAssertTrue(space.map { viewModel.canManage($0, currentUserID: "user-123") } == true)
        XCTAssertFalse(space.map { viewModel.canManage($0, currentUserID: "user-456") } == true)
    }

    func testCreatorRoleWithoutCreatorUserTrustsServerRoleForLegacyCache() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())
        let spaceWithoutCreator = UserSpace(name: "Legacy", membershipRole: .creator)

        XCTAssertTrue(viewModel.canManage(spaceWithoutCreator, currentUserID: "user-123"))
    }

    func testCreatorRoleWithDifferentCreatorUserCannotManageSpace() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())
        let otherCreatorSpace = UserSpace(name: "Other", membershipRole: .creator, creatorUserID: "other-user")

        XCTAssertFalse(viewModel.canManage(otherCreatorSpace, currentUserID: "user-123"))
    }

    func testCreateSpaceRejectsBlankName() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())

        XCTAssertNil(viewModel.createSpace(name: "   "))
        XCTAssertTrue(viewModel.spaces.isEmpty)
    }

    func testCreateSpaceRejectsUsersWithoutCreationAccess() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())

        XCTAssertNil(viewModel.createSpace(name: "Invited Only", creatorUserID: "anon-user", canCreate: false))
        XCTAssertTrue(viewModel.spaces.isEmpty)
    }

    func testToggleFrozenUpdatesAndPersistsSpace() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Launch")!

        let frozenSpace = viewModel.toggleFrozen(spaceID: space.id)

        XCTAssertTrue(frozenSpace?.isFrozen == true)
        XCTAssertTrue(store.savedSpaces.first?.isFrozen == true)
    }

    func testInviteURLUsesStableToken() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Press")!

        XCTAssertEqual(
            viewModel.inviteURL(for: space).absoluteString,
            "\(AppConfiguration.appBaseURL)/spaces/invite/\(space.inviteToken)"
        )
    }

    func testInviteURLUsesTokenOnlyBecauseServerOwnsSharedState() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Press")!
        let capture = verifiedCapture(id: "local-123", verificationId: "verify-123")

        _ = viewModel.addCapture(capture, to: space.id)
        let updatedSpace = viewModel.space(withID: space.id)!
        let invite = SpaceInviteLinkParser.invite(from: viewModel.inviteURL(for: updatedSpace))

        XCTAssertEqual(invite?.token, space.inviteToken)
        XCTAssertEqual(invite?.sharedCaptures, [])
        XCTAssertNil(URLComponents(url: viewModel.inviteURL(for: updatedSpace), resolvingAgainstBaseURL: false)?.query)
    }

    func testViewModelReloadsWhenStoreChanges() {
        let store = NotifyingSpaceStore()
        let firstViewModel = SpacesViewModel(store: store)
        let secondViewModel = SpacesViewModel(store: store)
        let space = firstViewModel.createSpace(name: "Field Team")!

        _ = firstViewModel.addCapture("capture-123", to: space.id)

        XCTAssertEqual(secondViewModel.space(withID: space.id)?.captureIDs, ["capture-123"])
    }

    func testAddCaptureStoresCaptureIDInSpace() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!

        let updatedSpace = viewModel.addCapture("capture-123", to: space.id)

        XCTAssertEqual(updatedSpace?.captureIDs, ["capture-123"])
        XCTAssertTrue(viewModel.containsCapture("capture-123", in: space.id))
        XCTAssertEqual(store.savedSpaces.first?.captureIDs, ["capture-123"])
    }

    func testAddVerifiedCaptureStoresSharedCaptureReference() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!
        let capture = verifiedCapture(id: "capture-123", verificationId: "verify-123")

        let updatedSpace = viewModel.addCapture(capture, to: space.id)

        XCTAssertEqual(updatedSpace?.captureIDs, ["capture-123"])
        XCTAssertEqual(updatedSpace?.sharedCaptures.map(\.verificationId), ["verify-123"])
    }

    func testAddCaptureStoresComment() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!

        let updatedSpace = viewModel.addCapture("capture-123", to: space.id, comment: "  North gate view  ")

        XCTAssertEqual(updatedSpace?.captureComments["capture-123"], "North gate view")
        XCTAssertEqual(store.savedSpaces.first?.captureComments["capture-123"], "North gate view")
    }

    func testAddVerifiedCaptureStoresSharedComment() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!
        let capture = verifiedCapture(id: "capture-123", verificationId: "verify-123")

        let updatedSpace = viewModel.addCapture(capture, to: space.id, comment: "Front entrance")

        XCTAssertEqual(updatedSpace?.captureComments["capture-123"], "Front entrance")
        XCTAssertEqual(updatedSpace?.sharedCaptures.first?.comment, "Front entrance")
    }

    func testAddCaptureDoesNotDuplicateCaptureID() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!

        _ = viewModel.addCapture("capture-123", to: space.id)
        _ = viewModel.addCapture("capture-123", to: space.id)

        XCTAssertEqual(viewModel.space(withID: space.id)?.captureIDs, ["capture-123"])
    }

    func testAddCaptureRejectsFrozenSpace() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!
        _ = viewModel.toggleFrozen(spaceID: space.id)

        XCTAssertNil(viewModel.addCapture("capture-123", to: space.id))
        XCTAssertFalse(viewModel.containsCapture("capture-123", in: space.id))
    }

    func testDeleteSpaceRemovesSpaceAndPersists() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let first = viewModel.createSpace(name: "First")!
        let second = viewModel.createSpace(name: "Second")!

        let deleted = viewModel.deleteSpace(spaceID: first.id)

        XCTAssertEqual(deleted?.id, first.id)
        XCTAssertEqual(viewModel.spaces.map(\.id), [second.id])
        XCTAssertEqual(store.savedSpaces.map(\.id), [second.id])
    }

    func testDeleteSpaceRemotelyDeletesOnlyAfterRemoteSuccess() async {
        let first = UserSpace(name: "First")
        let second = UserSpace(name: "Second")
        let store = InMemorySpaceStore(initialSpaces: [first, second])
        let remote = MockSpacesRemote()
        let viewModel = SpacesViewModel(store: store, remoteService: remote)

        let deleted = try? await viewModel.deleteSpaceRemotely(spaceID: first.id)

        XCTAssertEqual(deleted?.id, first.id)
        XCTAssertEqual(remote.deletedSpaceIDs, [first.id])
        XCTAssertEqual(viewModel.spaces.map(\.id), [second.id])
    }

    func testDeleteSpaceRemotelyKeepsLocalStateOnRemoteFailure() async {
        let first = UserSpace(name: "First")
        let remote = MockSpacesRemote()
        remote.deleteError = APIError.forbidden(nil)
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [first]), remoteService: remote)

        do {
            _ = try await viewModel.deleteSpaceRemotely(spaceID: first.id)
            XCTFail("Expected delete to fail")
        } catch APIError.forbidden {
            XCTAssertEqual(viewModel.spaces.map(\.id), [first.id])
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testSpacesAvailableForAddingExcludeFrozenAndExistingSpaces() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let existingSpace = viewModel.createSpace(name: "Existing")!
        let availableSpace = viewModel.createSpace(name: "Available")!
        let frozenSpace = viewModel.createSpace(name: "Frozen")!

        _ = viewModel.addCapture("capture-123", to: existingSpace.id)
        _ = viewModel.toggleFrozen(spaceID: frozenSpace.id)

        XCTAssertTrue(viewModel.containsCaptureInAnySpace("capture-123"))
        XCTAssertEqual(
            viewModel.spacesAvailableForAdding(captureID: "capture-123").map(\.id),
            [availableSpace.id]
        )
    }

    func testRefreshSharedVerifiedCapturesPublishesCaptureAddedBeforeVerification() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!
        _ = viewModel.addCapture("capture-123", to: space.id)

        viewModel.refreshSharedVerifiedCaptures(from: [
            verifiedCapture(id: "capture-123", verificationId: "verify-123")
        ])

        XCTAssertEqual(viewModel.space(withID: space.id)?.sharedCaptures.map(\.verificationId), ["verify-123"])
    }

    func testRefreshSharedVerifiedCapturesCarriesStoredComment() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Field Team")!
        _ = viewModel.addCapture("capture-123", to: space.id, comment: "Added before verification")

        viewModel.refreshSharedVerifiedCaptures(from: [
            verifiedCapture(id: "capture-123", verificationId: "verify-123")
        ])

        XCTAssertEqual(viewModel.space(withID: space.id)?.sharedCaptures.first?.comment, "Added before verification")
    }

    func testAcceptInviteCreatesPlaceholderSpaceForToken() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)

        let space = viewModel.acceptInvite(token: "invite-token-123")

        XCTAssertEqual(space.name, "Invited Space")
        XCTAssertEqual(space.inviteToken, "invite-token-123")
        XCTAssertEqual(space.visibility, .public)
        XCTAssertEqual(space.membershipRole, .participant)
        XCTAssertFalse(viewModel.canManage(space, currentUserID: "user-123"))
        XCTAssertEqual(store.savedSpaces.count, 1)
    }

    func testAcceptInviteStoresSharedCaptureReferencesForFirstView() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)

        let space = viewModel.acceptInvite(SpaceInvitePayload(
            token: "invite-token-123",
            sharedCaptures: [
                SpaceSharedCapture(verificationId: "verify-123", comment: "Shared context")
            ]
        ))

        XCTAssertEqual(space.sharedCaptures.map(\.verificationId), ["verify-123"])
        XCTAssertEqual(space.sharedCaptures.first?.comment, "Shared context")
        XCTAssertEqual(space.membershipRole, .participant)
    }

    func testAcceptInviteReusesExistingSpaceForToken() {
        let existing = UserSpace(name: "Press Room", inviteToken: "invite-token-123")
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [existing]))

        let space = viewModel.acceptInvite(token: "invite-token-123")

        XCTAssertEqual(space, existing)
        XCTAssertEqual(viewModel.spaces.count, 1)
    }

    func testAcceptInviteRemotelyUsesServerSpaceName() async {
        let remoteSpace = UserSpace(
            id: UUID(uuidString: "11111111-2222-3333-4444-555555555555")!,
            name: "Viral On X",
            inviteToken: "invite-token-123",
            membershipRole: .participant,
            creatorUserID: "creator-123"
        )
        let remote = MockSpacesRemote()
        remote.acceptedSpace = remoteSpace
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(), remoteService: remote)

        let space = await viewModel.acceptInviteRemotely(SpaceInvitePayload(token: "invite-token-123"))

        XCTAssertEqual(space?.name, "Viral On X")
        XCTAssertEqual(space?.membershipRole, .participant)
        XCTAssertEqual(viewModel.spaces.first?.name, "Viral On X")
    }

    func testAcceptInviteRemotelyCanPropagateFailuresForDurableRetryFlow() async {
        let remote = MockSpacesRemote()
        remote.acceptError = APIError.notFound
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(), remoteService: remote)

        do {
            _ = try await viewModel.acceptInviteRemotelyOrThrow(SpaceInvitePayload(token: "missing-token"))
            XCTFail("Expected invite accept to fail")
        } catch APIError.notFound {
            XCTAssertTrue(viewModel.spaces.isEmpty)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testServerSpaceDecodesCreatorUserIDForPermissions() throws {
        let data = """
        {
          "id": "11111111-2222-3333-4444-555555555555",
          "name": "Viral On X",
          "visibility": "public",
          "is_frozen": false,
          "capture_ids": [],
          "capture_comments": {},
          "shared_captures": [],
          "invite_token": "invite-token-123",
          "created_at": "2026-05-26T10:00:00.000Z",
          "membership_role": "creator",
          "creator_user_id": "creator-123"
        }
        """.data(using: .utf8)!
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let dateString = try container.decode(String.self)
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return formatter.date(from: dateString)!
        }

        let space = try decoder.decode(UserSpace.self, from: data)
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())

        XCTAssertEqual(space.creatorUserID, "creator-123")
        XCTAssertEqual(space.membershipRole, .creator)
        XCTAssertTrue(viewModel.canManage(space, currentUserID: "creator-123"))
    }

    func testLoadRemoteSpacesReplacesCrossAccountLocalCache() async {
        let staleSpace = UserSpace(name: "Other Account Space", inviteToken: "old-token")
        let remoteSpace = UserSpace(name: "Current Account Space", inviteToken: "current-token")
        let remote = MockSpacesRemote()
        remote.loadedSpaces = [remoteSpace]
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [staleSpace]), remoteService: remote)

        await viewModel.loadRemoteSpaces()

        XCTAssertEqual(viewModel.spaces.map(\.name), ["Current Account Space"])
    }

    func testOpenRemoteRefreshFetchesEvenWhenCacheExists() async {
        let cachedSpace = UserSpace(name: "Cached Space", inviteToken: "cached-token")
        let remote = MockSpacesRemote()
        remote.loadedSpaces = [UserSpace(name: "Remote Space", inviteToken: "remote-token")]
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [cachedSpace]), remoteService: remote)

        await viewModel.refreshRemoteSpacesIfNeeded()

        XCTAssertEqual(remote.loadCallCount, 1)
        XCTAssertEqual(viewModel.spaces.map(\.name), ["Remote Space"])
    }

    func testInitialRemoteRefreshFetchesWhenCacheIsEmpty() async {
        let remoteSpace = UserSpace(name: "Remote Space", inviteToken: "remote-token")
        let remote = MockSpacesRemote()
        remote.loadedSpaces = [remoteSpace]
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(), remoteService: remote)

        await viewModel.refreshRemoteSpacesIfNeeded()

        XCTAssertEqual(remote.loadCallCount, 1)
        XCTAssertEqual(viewModel.spaces.map(\.name), ["Remote Space"])
    }

    func testManualRemoteRefreshFetchesEvenWhenCacheExists() async {
        let cachedSpace = UserSpace(name: "Cached Space", inviteToken: "cached-token")
        let remote = MockSpacesRemote()
        remote.loadedSpaces = [UserSpace(name: "Remote Space", inviteToken: "remote-token")]
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [cachedSpace]), remoteService: remote)

        await viewModel.refreshRemoteSpaces()

        XCTAssertEqual(remote.loadCallCount, 1)
        XCTAssertEqual(viewModel.spaces.map(\.name), ["Remote Space"])
    }

    func testRemoteRefreshUsesServerSnapshotWithoutMergingStaleLocalFields() async {
        let spaceID = UUID(uuidString: "11111111-2222-3333-4444-555555555555")!
        let cachedSpace = UserSpace(
            id: spaceID,
            name: "Cached Space",
            captureIDs: ["local-pending-capture"],
            captureComments: ["local-pending-capture": "stale comment"],
            sharedCaptures: [SpaceSharedCapture(verificationId: "stale-verification")],
            inviteToken: "shared-token"
        )
        let remoteSpace = UserSpace(
            id: spaceID,
            name: "Server Space",
            inviteToken: "shared-token",
            membershipRole: .participant,
            creatorUserID: "creator-123"
        )
        let remote = MockSpacesRemote()
        remote.loadedSpaces = [remoteSpace]
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [cachedSpace]), remoteService: remote)

        await viewModel.refreshRemoteSpaces()

        XCTAssertEqual(viewModel.spaces, [remoteSpace])
    }

    func testAddCaptureRemotelyUsesServerResponseBeforeUpdatingLocalState() async {
        let spaceID = UUID(uuidString: "11111111-2222-3333-4444-555555555555")!
        let cachedSpace = UserSpace(id: spaceID, name: "Cached Space")
        let serverSpace = UserSpace(
            id: spaceID,
            name: "Server Space",
            sharedCaptures: [SpaceSharedCapture(verificationId: "verify-123", comment: "server comment")]
        )
        let remote = MockSpacesRemote()
        remote.addedCaptureSpace = serverSpace
        remote.loadedSpaces = [serverSpace]
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [cachedSpace]), remoteService: remote)

        let updatedSpace = await viewModel.addCaptureRemotely(
            verifiedCapture(id: "local-123", verificationId: "verify-123"),
            to: spaceID,
            comment: "client comment"
        )

        XCTAssertEqual(updatedSpace, serverSpace)
        XCTAssertEqual(viewModel.space(withID: spaceID), serverSpace)
        XCTAssertEqual(remote.addCaptureCallCount, 1)
    }

    func testAddCaptureRemotelyKeepsLocalStateOnRemoteFailure() async {
        let spaceID = UUID(uuidString: "11111111-2222-3333-4444-555555555555")!
        let cachedSpace = UserSpace(id: spaceID, name: "Cached Space")
        let remote = MockSpacesRemote()
        remote.addCaptureError = APIError.serverError(500)
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [cachedSpace]), remoteService: remote)

        let updatedSpace = await viewModel.addCaptureRemotely(
            verifiedCapture(id: "local-123", verificationId: "verify-123"),
            to: spaceID,
            comment: "client comment"
        )

        XCTAssertNil(updatedSpace)
        XCTAssertEqual(viewModel.space(withID: spaceID), cachedSpace)
    }

    func testSpacesAvailableForAddingExcludesServerSharedVerificationID() {
        let capture = verifiedCapture(id: "local-123", verificationId: "verify-123")
        let existingSpace = UserSpace(
            name: "Existing",
            sharedCaptures: [SpaceSharedCapture(verificationId: "verify-123")]
        )
        let availableSpace = UserSpace(name: "Available")
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [existingSpace, availableSpace]))

        XCTAssertTrue(viewModel.containsCaptureInAnySpace(capture))
        XCTAssertEqual(viewModel.spacesAvailableForAdding(capture: capture).map(\.id), [availableSpace.id])
    }

    func testSyncSharedVerifiedCapturesDoesNotReloadSpaces() async {
        let remote = MockSpacesRemote()
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(), remoteService: remote)
        let space = viewModel.createSpace(name: "Field Team")!
        _ = viewModel.addCapture("capture-123", to: space.id)

        await viewModel.syncSharedVerifiedCaptures(from: [
            verifiedCapture(id: "capture-123", verificationId: "verify-123")
        ])

        XCTAssertEqual(remote.addCaptureCallCount, 1)
        XCTAssertEqual(remote.loadCallCount, 0)
    }
}

private func verifiedCapture(id: String, verificationId: String) -> LocalCapture {
    var capture = LocalCapture(
        id: id,
        fileName: "\(id).jpg",
        fileSize: 1024,
        capturedAt: Date(timeIntervalSince1970: 1_779_000_000),
        latitude: nil,
        longitude: nil,
        status: .verified,
        createdAt: Date(timeIntervalSince1970: 1_779_000_000),
        mediaType: .photo
    )
    capture.verificationId = verificationId
    capture.wordCode = "ocean bright summit"
    return capture
}

private final class InMemorySpaceStore: SpaceStoring {
    private var spaces: [UserSpace]
    private(set) var savedSpaces: [UserSpace] = []

    init(initialSpaces: [UserSpace] = []) {
        self.spaces = initialSpaces
    }

    func loadSpaces() -> [UserSpace] {
        spaces
    }

    func saveSpaces(_ spaces: [UserSpace]) {
        self.spaces = spaces
        savedSpaces = spaces
    }

    func clearSpaces() {
        spaces = []
        savedSpaces = []
    }
}

private final class NotifyingSpaceStore: SpaceStoring {
    private var spaces: [UserSpace] = []
    private let changesSubject = PassthroughSubject<Void, Never>()

    var changes: AnyPublisher<Void, Never> {
        changesSubject.eraseToAnyPublisher()
    }

    func loadSpaces() -> [UserSpace] {
        spaces
    }

    func saveSpaces(_ spaces: [UserSpace]) {
        self.spaces = spaces
        changesSubject.send()
    }

    func clearSpaces() {
        spaces = []
        changesSubject.send()
    }
}

private final class MockSpacesRemote: SpacesRemoteServing {
    var loadedSpaces: [UserSpace] = []
    var acceptedSpace: UserSpace?
    var acceptError: Error?
    var deleteError: Error?
    var addCaptureError: Error?
    private(set) var deletedSpaceIDs: [UserSpace.ID] = []
    var addedCaptureSpace: UserSpace?
    private(set) var loadCallCount = 0
    private(set) var addCaptureCallCount = 0

    func loadSpaces() async throws -> [UserSpace] {
        loadCallCount += 1
        return loadedSpaces
    }

    func createSpace(name: String) async throws -> UserSpace {
        UserSpace(name: name)
    }

    func acceptInvite(token: String) async throws -> UserSpace {
        if let acceptError {
            throw acceptError
        }
        return acceptedSpace ?? UserSpace(name: "Remote Space", inviteToken: token, membershipRole: .participant)
    }

    func updateSpace(id: UserSpace.ID, isFrozen: Bool) async throws -> UserSpace {
        var space = loadedSpaces.first(where: { $0.id == id }) ?? UserSpace(id: id, name: "Remote Space")
        space.isFrozen = isFrozen
        return space
    }

    func deleteSpace(id: UserSpace.ID) async throws {
        if let deleteError {
            throw deleteError
        }
        deletedSpaceIDs.append(id)
    }

    func addCapture(spaceID: UserSpace.ID, captureID: String, comment: String?) async throws -> UserSpace {
        if let addCaptureError {
            throw addCaptureError
        }
        addCaptureCallCount += 1
        return addedCaptureSpace ?? UserSpace(
            id: spaceID,
            name: "Remote Space",
            sharedCaptures: [SpaceSharedCapture(verificationId: captureID, comment: comment)]
        )
    }
}
