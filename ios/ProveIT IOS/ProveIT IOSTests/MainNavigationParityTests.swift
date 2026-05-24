import XCTest
@testable import ProveIT_IOS

final class MainNavigationParityTests: XCTestCase {
    func testMainTabsKeepSharedMobileOrderAndTitles() {
        XCTAssertEqual(
            AppState.Tab.allCases,
            [.camera, .gallery, .verify, .profile, .spaces]
        )
        XCTAssertEqual(
            AppState.Tab.allCases.map(\.title),
            ["Capture", "My Captures", "Verify", "Profile", "Spaces"]
        )
    }

    @MainActor
    func testActivatingSpacesPersistsAndSelectsSpacesTab() {
        let defaultsName = "AppStateSpacesTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: defaultsName)!
        defer { defaults.removePersistentDomain(forName: defaultsName) }

        let appState = AppState(userDefaults: defaults)
        XCTAssertFalse(appState.isSpacesActivated)

        appState.activateSpaces()

        XCTAssertTrue(appState.isSpacesActivated)
        XCTAssertTrue(defaults.bool(forKey: "proveit.spacesActivated"))
        XCTAssertEqual(appState.selectedTab, .spaces)
    }
}
