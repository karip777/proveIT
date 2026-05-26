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

    func testCreatorRoleWithoutMatchingCreatorUserCannotManageSpace() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())
        let spaceWithoutCreator = UserSpace(name: "Legacy", membershipRole: .creator)
        let otherCreatorSpace = UserSpace(name: "Other", membershipRole: .creator, creatorUserID: "other-user")

        XCTAssertFalse(viewModel.canManage(spaceWithoutCreator, currentUserID: "user-123"))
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

    func testInviteURLIncludesSharedVerifiedCaptures() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)
        let space = viewModel.createSpace(name: "Press")!
        let capture = verifiedCapture(id: "local-123", verificationId: "verify-123")

        _ = viewModel.addCapture(capture, to: space.id)
        let updatedSpace = viewModel.space(withID: space.id)!
        let invite = SpaceInviteLinkParser.invite(from: viewModel.inviteURL(for: updatedSpace))

        XCTAssertEqual(invite?.token, space.inviteToken)
        XCTAssertEqual(invite?.sharedCaptures.map(\.verificationId), ["verify-123"])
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
    private let initialSpaces: [UserSpace]
    private(set) var savedSpaces: [UserSpace] = []

    init(initialSpaces: [UserSpace] = []) {
        self.initialSpaces = initialSpaces
    }

    func loadSpaces() -> [UserSpace] {
        initialSpaces
    }

    func saveSpaces(_ spaces: [UserSpace]) {
        savedSpaces = spaces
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
}
