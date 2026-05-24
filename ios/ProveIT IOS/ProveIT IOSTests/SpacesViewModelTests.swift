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
        XCTAssertEqual(viewModel.spaces.count, 1)
        XCTAssertEqual(store.savedSpaces.count, 1)
    }

    func testCreateSpaceRejectsBlankName() {
        let viewModel = SpacesViewModel(store: InMemorySpaceStore())

        XCTAssertNil(viewModel.createSpace(name: "   "))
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
            "https://proveit-app.com/spaces/invite/\(space.inviteToken)"
        )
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

    func testAcceptInviteCreatesPlaceholderSpaceForToken() {
        let store = InMemorySpaceStore()
        let viewModel = SpacesViewModel(store: store)

        let space = viewModel.acceptInvite(token: "invite-token-123")

        XCTAssertEqual(space.name, "Invited Space")
        XCTAssertEqual(space.inviteToken, "invite-token-123")
        XCTAssertEqual(space.visibility, .public)
        XCTAssertEqual(store.savedSpaces.count, 1)
    }

    func testAcceptInviteReusesExistingSpaceForToken() {
        let existing = UserSpace(name: "Press Room", inviteToken: "invite-token-123")
        let viewModel = SpacesViewModel(store: InMemorySpaceStore(initialSpaces: [existing]))

        let space = viewModel.acceptInvite(token: "invite-token-123")

        XCTAssertEqual(space, existing)
        XCTAssertEqual(viewModel.spaces.count, 1)
    }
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
