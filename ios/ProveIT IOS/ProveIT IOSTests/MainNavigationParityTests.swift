import XCTest
@testable import ProveIT_IOS

final class MainNavigationParityTests: XCTestCase {
    func testMainTabsKeepSharedMobileOrderAndTitles() {
        XCTAssertEqual(
            AppState.Tab.allCases,
            [.camera, .gallery, .verify, .profile]
        )
        XCTAssertEqual(
            AppState.Tab.allCases.map(\.title),
            ["Capture", "My Captures", "Verify", "Profile"]
        )
    }
}
