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
