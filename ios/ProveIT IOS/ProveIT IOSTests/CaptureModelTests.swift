import XCTest
import AVFoundation
@testable import ProveIT_IOS

final class CaptureModelTests: XCTestCase {

    // MARK: - hasLocation

    func testHasLocationTrueWhenBothPresent() {
        let capture = makeCapture(latitude: 37.7749, longitude: -122.4194)
        XCTAssertTrue(capture.hasLocation)
    }

    func testHasLocationFalseWhenLatitudeNil() {
        let capture = makeCapture(latitude: nil, longitude: -122.4194)
        XCTAssertFalse(capture.hasLocation)
    }

    func testHasLocationFalseWhenLongitudeNil() {
        let capture = makeCapture(latitude: 37.7749, longitude: nil)
        XCTAssertFalse(capture.hasLocation)
    }

    func testHasLocationFalseWhenBothNil() {
        let capture = makeCapture(latitude: nil, longitude: nil)
        XCTAssertFalse(capture.hasLocation)
    }

    // MARK: - locationString

    func testLocationStringFormattedCorrectly() {
        let capture = makeCapture(latitude: 37.7749, longitude: -122.4194)
        let str = capture.locationString
        XCTAssertNotNil(str)
        XCTAssertTrue(str!.contains("37.7749"), "Should contain latitude")
        XCTAssertTrue(str!.contains("-122.4194"), "Should contain longitude")
    }

    func testLocationStringNilWhenNoLocation() {
        let capture = makeCapture(latitude: nil, longitude: nil)
        XCTAssertNil(capture.locationString)
    }

    // MARK: - formattedDate

    func testFormattedDateIsNonEmpty() {
        let capture = makeCapture()
        XCTAssertFalse(capture.formattedDate.isEmpty)
    }

    // MARK: - VerificationStatus

    func testVerificationStatusDisplayNames() {
        XCTAssertEqual(VerificationStatus.pending.displayName, "Pending")
        XCTAssertEqual(VerificationStatus.verified.displayName, "Verified")
        XCTAssertEqual(VerificationStatus.failed.displayName, "Failed")
        XCTAssertEqual(VerificationStatus.expired.displayName, "Expired")
    }

    func testVerificationStatusIconNames() {
        XCTAssertEqual(VerificationStatus.pending.iconName, "clock")
        XCTAssertEqual(VerificationStatus.verified.iconName, "checkmark.seal.fill")
        XCTAssertEqual(VerificationStatus.failed.iconName, "xmark.seal.fill")
        XCTAssertEqual(VerificationStatus.expired.iconName, "exclamationmark.triangle.fill")
    }

    func testVerificationStatusColors() {
        XCTAssertEqual(VerificationStatus.pending.color, "orange")
        XCTAssertEqual(VerificationStatus.verified.color, "green")
        XCTAssertEqual(VerificationStatus.failed.color, "red")
        XCTAssertEqual(VerificationStatus.expired.color, "gray")
    }

    // MARK: - CaptureUser

    func testCaptureUserDisplayNameOrAnonymous() {
        let userWithName = CaptureUser(id: "1", displayName: "Alice", avatarUrl: nil)
        XCTAssertEqual(userWithName.displayNameOrAnonymous, "Alice")

        let anonymousUser = CaptureUser(id: "2", displayName: nil, avatarUrl: nil)
        XCTAssertEqual(anonymousUser.displayNameOrAnonymous, "Anonymous")
    }

    // MARK: - JSON Decoding

    func testCaptureDecodesFromJSON() throws {
        let json = """
        {
            "id": "cap-1",
            "userId": "user-1",
            "fileUrl": "https://example.com/test.jpg",
            "fileHash": "abc123",
            "fileSize": 1024,
            "mimeType": "image/jpeg",
            "capturedAt": "2025-01-01T12:00:00Z",
            "uploadedAt": "2025-01-01T12:01:00Z",
            "verified": true,
            "verificationStatus": "verified",
            "latitude": 37.7749,
            "longitude": -122.4194,
            "deviceId": "dev-1",
            "deviceName": "iPhone 15"
        }
        """.data(using: .utf8)!

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let capture = try decoder.decode(Capture.self, from: json)

        XCTAssertEqual(capture.id, "cap-1")
        XCTAssertEqual(capture.userId, "user-1")
        XCTAssertEqual(capture.fileHash, "abc123")
        XCTAssertTrue(capture.verified)
        XCTAssertEqual(capture.verificationStatus, .verified)
        XCTAssertEqual(capture.latitude, 37.7749)
        XCTAssertTrue(capture.hasLocation)
    }

    func testCaptureDecodesWithNullOptionalFields() throws {
        let json = """
        {
            "id": "cap-2",
            "userId": "user-2",
            "fileUrl": "https://example.com/test.jpg",
            "fileHash": "def456",
            "fileSize": 512,
            "mimeType": "image/png",
            "capturedAt": "2025-06-15T10:00:00Z",
            "uploadedAt": "2025-06-15T10:00:30Z",
            "verified": false,
            "verificationStatus": "pending",
            "latitude": null,
            "longitude": null,
            "deviceId": null,
            "deviceName": null
        }
        """.data(using: .utf8)!

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let capture = try decoder.decode(Capture.self, from: json)

        XCTAssertNil(capture.latitude)
        XCTAssertNil(capture.longitude)
        XCTAssertNil(capture.deviceId)
        XCTAssertNil(capture.user)
        XCTAssertFalse(capture.hasLocation)
    }

    func testUserDecodesAnonymousProfileWithNullEmail() throws {
        let json = """
        {
            "id": "user-123",
            "email": null,
            "username": null,
            "display_name": null,
            "avatar_url": null,
            "created_at": "2026-04-15T18:00:00Z",
            "updated_at": "2026-04-15T18:05:00Z"
        }
        """.data(using: .utf8)!

        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        decoder.dateDecodingStrategy = .iso8601

        let user = try decoder.decode(User.self, from: json)

        XCTAssertEqual(user.id, "user-123")
        XCTAssertEqual(user.email, "")
        XCTAssertEqual(user.displayNameOrEmail, "")
    }

    func testUserProfileResponseDecodesQuotaDurationFields() throws {
        let json = """
        {
            "user": {
                "id": "user-123",
                "email": null,
                "username": null,
                "display_name": null,
                "avatar_url": null,
                "created_at": "2026-04-15T18:00:00Z",
                "updated_at": "2026-04-15T18:05:00Z"
            },
            "stats": {
                "total_captures": 14,
                "verified_captures": 14,
                "quota": {
                    "window_days": 7,
                    "max_video_duration_seconds": 30,
                    "video_duration_limit_seconds": 300,
                    "remaining_video_duration_seconds": 298,
                    "next_quota_refresh_at": "2026-04-17T17:08:00Z",
                    "photos": {
                        "limit": 50,
                        "used": 10,
                        "remaining": 40,
                        "next_reset_at": "2026-04-17T17:08:00Z"
                    },
                    "videos": {
                        "limit": 20,
                        "used": 1,
                        "remaining": 19,
                        "used_duration_seconds": 2,
                        "remaining_duration_seconds": 298,
                        "next_reset_at": "2026-04-17T17:08:00Z"
                    }
                }
            }
        }
        """.data(using: .utf8)!

        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        decoder.dateDecodingStrategy = .iso8601

        let response = try decoder.decode(UserProfileResponse.self, from: json)

        XCTAssertEqual(response.stats?.quota?.remainingVideoDurationSeconds, 298)
        XCTAssertEqual(response.stats?.quota?.videos.usedDurationSeconds, 2)
        XCTAssertEqual(response.stats?.quota?.videos.remainingDurationSeconds, 298)
    }

    // MARK: - Equatable / Hashable

    func testCaptureEquality() {
        let fixedDate = Date(timeIntervalSince1970: 1000000)
        let a = makeCapture(id: "same-id", date: fixedDate)
        let b = makeCapture(id: "same-id", date: fixedDate)
        XCTAssertEqual(a, b)
    }

    func testCaptureInequality() {
        let a = makeCapture(id: "id-1")
        let b = makeCapture(id: "id-2")
        XCTAssertNotEqual(a, b)
    }

    func testCameraManagerDefaultsFlashOff() async {
        let flashMode = await MainActor.run {
            CameraManager().flashMode
        }

        XCTAssertEqual(flashMode, AVCaptureDevice.FlashMode.off)
    }

    // MARK: - Helpers

    private func makeCapture(
        id: String = "test-id",
        latitude: Double? = 40.0,
        longitude: Double? = -74.0,
        date: Date = Date()
    ) -> Capture {
        Capture(
            id: id,
            userId: "user-1",
            fileUrl: "https://example.com/photo.jpg",
            fileHash: "abc123",
            fileSize: 1024,
            mimeType: "image/jpeg",
            capturedAt: date,
            uploadedAt: date,
            verified: true,
            verificationStatus: .verified,
            latitude: latitude,
            longitude: longitude,
            deviceId: "dev-1",
            deviceName: "iPhone 15"
        )
    }
}
