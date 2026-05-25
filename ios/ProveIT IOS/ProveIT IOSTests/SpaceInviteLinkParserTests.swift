import XCTest
@testable import ProveIT_IOS

final class SpaceInviteLinkParserTests: XCTestCase {
    func testParsesUniversalInviteLink() {
        XCTAssertEqual(
            SpaceInviteLinkParser.inviteToken(from: URL(string: "https://proveit-app.com/spaces/invite/abc123")!),
            "abc123"
        )
    }

    func testParsesSharedCaptureReferencesFromUniversalInviteLink() {
        let capture = SpaceSharedCapture(
            verificationId: "verify-123",
            capturedAt: Date(timeIntervalSince1970: 1_779_000_000),
            mediaType: .photo,
            wordCode: "ocean bright summit",
            comment: "View from the west entrance"
        )
        let encoded = SpaceInviteLinkParser.encodedSharedCapturesQueryValue([capture])!
        let invite = SpaceInviteLinkParser.invite(
            from: URL(string: "https://proveit-app.com/spaces/invite/abc123?c=\(encoded)")!
        )

        XCTAssertEqual(invite?.token, "abc123")
        XCTAssertEqual(invite?.sharedCaptures, [capture])
        XCTAssertEqual(invite?.sharedCaptures.first?.comment, "View from the west entrance")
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
