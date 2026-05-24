import XCTest
@testable import ProveIT_IOS

final class SpaceInviteLinkParserTests: XCTestCase {
    func testParsesUniversalInviteLink() {
        XCTAssertEqual(
            SpaceInviteLinkParser.inviteToken(from: URL(string: "https://proveit-app.com/spaces/invite/abc123")!),
            "abc123"
        )
    }

    func testParsesCustomSchemeInviteLink() {
        XCTAssertEqual(
            SpaceInviteLinkParser.inviteToken(from: URL(string: "proveit://spaces/invite/abc123")!),
            "abc123"
        )
    }

    func testIgnoresNonInviteLinks() {
        XCTAssertNil(SpaceInviteLinkParser.inviteToken(from: URL(string: "https://proveit-app.com/verify/abc123")!))
    }
}
