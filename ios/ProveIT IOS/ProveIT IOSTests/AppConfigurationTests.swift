import XCTest
@testable import ProveIT_IOS

final class AppConfigurationTests: XCTestCase {

    func testNormalizedAPIBaseURLAddsAPIPrefixForHostOnlyValues() {
        XCTAssertEqual(
            AppConfiguration.normalizedAPIBaseURL("http://192.168.1.159:3000"),
            "http://192.168.1.159:3000/api/v1"
        )
    }

    func testNormalizedAPIBaseURLPreservesExistingAPIRoute() {
        XCTAssertEqual(
            AppConfiguration.normalizedAPIBaseURL("https://proveit-app.com/api/v1"),
            "https://proveit-app.com/api/v1"
        )
    }

    func testNormalizedAPIBaseURLRemovesTrailingSlash() {
        XCTAssertEqual(
            AppConfiguration.normalizedAPIBaseURL("http://localhost:3000/api/v1/"),
            "http://localhost:3000/api/v1"
        )
    }
}
