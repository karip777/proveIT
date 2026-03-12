import XCTest
import Auth
@testable import ProveIT_IOS

final class AuthErrorFriendlyMessageTests: XCTestCase {

    func testInvalidCredentials() {
        let error = makeAuthError(errorCode: .invalidCredentials)
        XCTAssertEqual(error.friendlyMessage, "Incorrect email or password.")
    }

    func testEmailNotConfirmed() {
        let error = makeAuthError(errorCode: .emailNotConfirmed)
        XCTAssertEqual(error.friendlyMessage, "Please confirm your email before signing in. Check your inbox.")
    }

    func testUserNotFound() {
        let error = makeAuthError(errorCode: .userNotFound)
        XCTAssertEqual(error.friendlyMessage, "No account found with that email. Try signing up instead.")
    }

    func testUserAlreadyExists() {
        let error = makeAuthError(errorCode: .userAlreadyExists)
        XCTAssertEqual(error.friendlyMessage, "An account with this email already exists. Try signing in.")
    }

    func testEmailExists() {
        let error = makeAuthError(errorCode: .emailExists)
        XCTAssertEqual(error.friendlyMessage, "An account with this email already exists. Try signing in.")
    }

    func testWeakPassword() {
        let error = AuthError.weakPassword(message: "Password too weak", reasons: ["too short"])
        XCTAssertTrue(error.friendlyMessage.contains("too weak"))
    }

    func testOverRequestRateLimit() {
        let error = makeAuthError(errorCode: .overRequestRateLimit)
        XCTAssertTrue(error.friendlyMessage.contains("Too many attempts"))
    }

    func testOverEmailSendRateLimit() {
        let error = makeAuthError(errorCode: .overEmailSendRateLimit)
        XCTAssertTrue(error.friendlyMessage.contains("Too many attempts"))
    }

    func testUserBanned() {
        let error = makeAuthError(errorCode: .userBanned)
        XCTAssertTrue(error.friendlyMessage.contains("suspended"))
    }

    func testSignupDisabled() {
        let error = makeAuthError(errorCode: .signupDisabled)
        XCTAssertTrue(error.friendlyMessage.contains("disabled"))
    }

    func testValidationFailed() {
        let error = makeAuthError(errorCode: .validationFailed)
        XCTAssertTrue(error.friendlyMessage.contains("valid email"))
    }

    func testUnknownCodeFallsBackToMessage() {
        let error = makeAuthError(errorCode: ErrorCode("some_unknown_code"), message: "A custom server message")
        XCTAssertEqual(error.friendlyMessage, "A custom server message")
    }

    // MARK: - Helpers

    private func makeAuthError(errorCode: ErrorCode, message: String = "Test error") -> AuthError {
        let url = URL(string: "https://test.supabase.co/auth/v1")!
        let response = HTTPURLResponse(url: url, statusCode: 400, httpVersion: nil, headerFields: nil)!
        return .api(
            message: message,
            errorCode: errorCode,
            underlyingData: Data(),
            underlyingResponse: response
        )
    }
}
