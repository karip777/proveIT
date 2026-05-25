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
        XCTAssertTrue(appState.hasSpaceInviteAccess)
        XCTAssertTrue(defaults.bool(forKey: "proveit.spacesActivated"))
        XCTAssertTrue(defaults.bool(forKey: "proveit.spaceInviteAccess"))
        XCTAssertEqual(appState.selectedTab, .spaces)
    }

    @MainActor
    func testIncomingSpaceInviteUrlSelectsSpacesTab() {
        let defaultsName = "AppStateInviteTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: defaultsName)!
        defer { defaults.removePersistentDomain(forName: defaultsName) }

        let appState = AppState(userDefaults: defaults)
        appState.handleIncomingURL(URL(string: "https://proveit-app.com/spaces/invite/invite-token-123")!)

        XCTAssertEqual(appState.pendingSpaceInviteToken, "invite-token-123")
        XCTAssertEqual(appState.pendingSpaceInvite?.token, "invite-token-123")
        XCTAssertTrue(appState.hasSpaceInviteAccess)
        XCTAssertTrue(defaults.bool(forKey: "proveit.spaceInviteAccess"))
        XCTAssertEqual(appState.selectedTab, .spaces)
    }
}
