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
        appState.setCurrentUserID("user-a")
        XCTAssertFalse(appState.isSpacesActivated)

        appState.activateSpaces()

        XCTAssertTrue(appState.isSpacesActivated)
        XCTAssertTrue(appState.hasSpaceInviteAccess)
        XCTAssertTrue(defaults.bool(forKey: "proveit.spacesActivated.user-a"))
        XCTAssertTrue(defaults.bool(forKey: "proveit.spaceInviteAccess.user-a"))
        XCTAssertEqual(appState.selectedTab, .spaces)
    }

    @MainActor
    func testSpacesActivationDoesNotCarryAcrossAccountsOnSameDevice() {
        let defaultsName = "AppStateScopedSpacesTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: defaultsName)!
        defer { defaults.removePersistentDomain(forName: defaultsName) }

        let firstAccountState = AppState(userDefaults: defaults)
        firstAccountState.setCurrentUserID("user-a")
        firstAccountState.activateSpaces()

        let secondAccountState = AppState(userDefaults: defaults)
        secondAccountState.setCurrentUserID("user-b")

        XCTAssertFalse(secondAccountState.isSpacesActivated)
        XCTAssertFalse(secondAccountState.hasSpaceInviteAccess)
        XCTAssertFalse(secondAccountState.canShowSpacesTab)

        secondAccountState.setCurrentUserID("user-a")

        XCTAssertTrue(secondAccountState.isSpacesActivated)
        XCTAssertTrue(secondAccountState.hasSpaceInviteAccess)
        XCTAssertTrue(secondAccountState.canShowSpacesTab)
    }

    @MainActor
    func testIncomingSpaceInviteUrlSelectsSpacesTab() {
        let defaultsName = "AppStateInviteTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: defaultsName)!
        defer { defaults.removePersistentDomain(forName: defaultsName) }

        let appState = AppState(userDefaults: defaults)
        appState.setCurrentUserID("user-a")
        appState.handleIncomingURL(URL(string: "https://proveit-app.com/spaces/invite/invite-token-123")!)

        XCTAssertEqual(appState.pendingSpaceInviteToken, "invite-token-123")
        XCTAssertEqual(appState.pendingSpaceInvite?.token, "invite-token-123")
        XCTAssertTrue(appState.hasSpaceInviteAccess)
        XCTAssertTrue(defaults.bool(forKey: "proveit.spaceInviteAccess.user-a"))
        XCTAssertEqual(appState.selectedTab, .spaces)
        XCTAssertTrue(appState.claimPendingSpaceInviteAttempt(token: "invite-token-123"))
        XCTAssertFalse(appState.claimPendingSpaceInviteAttempt(token: "invite-token-123"))
    }

    @MainActor
    func testPendingSpaceInvitePersistsAcrossLaunchesUntilCleared() {
        let defaultsName = "AppStatePersistedInviteTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: defaultsName)!
        defer { defaults.removePersistentDomain(forName: defaultsName) }

        let appState = AppState(userDefaults: defaults)
        appState.handleIncomingURL(URL(string: "https://proveit-app.com/spaces/invite/invite-token-123")!)

        let restoredAppState = AppState(userDefaults: defaults)

        XCTAssertEqual(restoredAppState.pendingSpaceInviteToken, "invite-token-123")
        XCTAssertEqual(restoredAppState.pendingSpaceInvite?.token, "invite-token-123")
        XCTAssertTrue(restoredAppState.hasSpaceInviteAccess)
        XCTAssertEqual(restoredAppState.selectedTab, .spaces)

        restoredAppState.clearPendingSpaceInvite(token: "invite-token-123")

        let clearedAppState = AppState(userDefaults: defaults)
        XCTAssertNil(clearedAppState.pendingSpaceInviteToken)
        XCTAssertNil(clearedAppState.pendingSpaceInvite)
    }

    @MainActor
    func testOpeningSpaceInviteResetsInSessionAttemptGate() {
        let defaultsName = "AppStateInviteAttemptTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: defaultsName)!
        defer { defaults.removePersistentDomain(forName: defaultsName) }

        let appState = AppState(userDefaults: defaults)
        appState.openSpaceInvite(token: "invite-token-123")

        XCTAssertTrue(appState.claimPendingSpaceInviteAttempt(token: "invite-token-123"))
        XCTAssertFalse(appState.claimPendingSpaceInviteAttempt(token: "invite-token-123"))

        appState.openSpaceInvite(token: "invite-token-123")

        XCTAssertTrue(appState.claimPendingSpaceInviteAttempt(token: "invite-token-123"))
    }
}
