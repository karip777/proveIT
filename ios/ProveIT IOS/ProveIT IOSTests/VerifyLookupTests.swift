import XCTest
@testable import ProveIT_IOS

final class VerifyLookupTests: XCTestCase {

    func testBuildsLookupURLWithEncodedQuery() {
        let url = VerifyLookup.url(
            rawQuery: "room tooled macro",
            appBaseUrl: "https://proveit-app.com"
        )

        XCTAssertEqual(
            url?.absoluteString,
            "https://proveit-app.com/lookup?q=room%20tooled%20macro"
        )
    }

    func testTrimsQueryBeforeBuildingURL() {
        let url = VerifyLookup.url(
            rawQuery: "  room-tooled-macro  ",
            appBaseUrl: "https://proveit-app.com/"
        )

        XCTAssertEqual(
            url?.absoluteString,
            "https://proveit-app.com/lookup?q=room-tooled-macro"
        )
    }

    func testReturnsNilForBlankQuery() {
        XCTAssertNil(
            VerifyLookup.url(
                rawQuery: "   ",
                appBaseUrl: "https://proveit-app.com"
            )
        )
    }
}
