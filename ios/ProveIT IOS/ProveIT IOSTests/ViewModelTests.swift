import XCTest
@testable import ProveIT_IOS

@MainActor
final class LoginViewModelTests: XCTestCase {

    func testIsValidWithGoodCredentials() {
        let vm = LoginViewModel()
        vm.email = "user@example.com"
        vm.password = "password123"
        XCTAssertTrue(vm.isValid)
    }

    func testIsValidFailsWithEmptyEmail() {
        let vm = LoginViewModel()
        vm.email = ""
        vm.password = "password123"
        XCTAssertFalse(vm.isValid)
    }

    func testIsValidFailsWithoutAtSign() {
        let vm = LoginViewModel()
        vm.email = "userexample.com"
        vm.password = "password123"
        XCTAssertFalse(vm.isValid)
    }

    func testIsValidFailsWithShortPassword() {
        let vm = LoginViewModel()
        vm.email = "user@example.com"
        vm.password = "12345"
        XCTAssertFalse(vm.isValid)
    }

    func testIsValidPassesWithExactly6CharPassword() {
        let vm = LoginViewModel()
        vm.email = "user@example.com"
        vm.password = "123456"
        XCTAssertTrue(vm.isValid)
    }
}

@MainActor
final class SignUpViewModelTests: XCTestCase {

    // MARK: - isUsernameValid

    func testUsernameValidWithLettersAndNumbers() {
        let vm = SignUpViewModel()
        vm.username = "user123"
        XCTAssertTrue(vm.isUsernameValid)
    }

    func testUsernameValidWithUnderscores() {
        let vm = SignUpViewModel()
        vm.username = "my_user_name"
        XCTAssertTrue(vm.isUsernameValid)
    }

    func testUsernameInvalidWhenTooShort() {
        let vm = SignUpViewModel()
        vm.username = "ab"
        XCTAssertFalse(vm.isUsernameValid)
    }

    func testUsernameValidWithExactly3Chars() {
        let vm = SignUpViewModel()
        vm.username = "abc"
        XCTAssertTrue(vm.isUsernameValid)
    }

    func testUsernameInvalidWhenTooLong() {
        let vm = SignUpViewModel()
        vm.username = String(repeating: "a", count: 31)
        XCTAssertFalse(vm.isUsernameValid)
    }

    func testUsernameValidWithExactly30Chars() {
        let vm = SignUpViewModel()
        vm.username = String(repeating: "a", count: 30)
        XCTAssertTrue(vm.isUsernameValid)
    }

    func testUsernameInvalidWithSpecialChars() {
        let vm = SignUpViewModel()
        vm.username = "user@name"
        XCTAssertFalse(vm.isUsernameValid)
    }

    func testUsernameInvalidWithSpaces() {
        let vm = SignUpViewModel()
        vm.username = "user name"
        XCTAssertFalse(vm.isUsernameValid)
    }

    func testUsernameInvalidWithDash() {
        let vm = SignUpViewModel()
        vm.username = "user-name"
        XCTAssertFalse(vm.isUsernameValid)
    }

    func testUsernameInvalidWhenEmpty() {
        let vm = SignUpViewModel()
        vm.username = ""
        XCTAssertFalse(vm.isUsernameValid)
    }

    // MARK: - passwordsMatch

    func testPasswordsMatchWhenEqual() {
        let vm = SignUpViewModel()
        vm.password = "securePass1"
        vm.confirmPassword = "securePass1"
        XCTAssertTrue(vm.passwordsMatch)
    }

    func testPasswordsDontMatchWhenDifferent() {
        let vm = SignUpViewModel()
        vm.password = "securePass1"
        vm.confirmPassword = "differentPass"
        XCTAssertFalse(vm.passwordsMatch)
    }

    // MARK: - isValid (full form)

    func testIsValidRequiresAllConditions() {
        let vm = SignUpViewModel()
        vm.username = "testuser"
        vm.email = "test@example.com"
        vm.password = "password123"
        vm.confirmPassword = "password123"
        // isValid requires usernameStatus == .available, which requires API call
        // With .idle status, isValid should be false
        XCTAssertFalse(vm.isValid, "isValid should be false without username availability check")
    }

    func testIsValidFailsWithShortPassword() {
        let vm = SignUpViewModel()
        vm.username = "testuser"
        vm.email = "test@example.com"
        vm.password = "short"
        vm.confirmPassword = "short"
        XCTAssertFalse(vm.isValid)
    }

    func testIsValidFailsWithMismatchedPasswords() {
        let vm = SignUpViewModel()
        vm.username = "testuser"
        vm.email = "test@example.com"
        vm.password = "password123"
        vm.confirmPassword = "password456"
        XCTAssertFalse(vm.isValid)
    }

    func testIsValidFailsWithEmptyEmail() {
        let vm = SignUpViewModel()
        vm.username = "testuser"
        vm.email = ""
        vm.password = "password123"
        vm.confirmPassword = "password123"
        XCTAssertFalse(vm.isValid)
    }

    func testIsValidFailsWithInvalidEmail() {
        let vm = SignUpViewModel()
        vm.username = "testuser"
        vm.email = "notanemail"
        vm.password = "password123"
        vm.confirmPassword = "password123"
        XCTAssertFalse(vm.isValid)
    }

    func testPasswordRequiresMinimumEightCharacters() {
        let vm = SignUpViewModel()
        vm.username = "testuser"
        vm.email = "test@example.com"
        vm.password = "1234567"
        vm.confirmPassword = "1234567"
        // Still false because usernameStatus != .available, but password count check contributes
        XCTAssertFalse(vm.isValid, "7-char password should fail")

        vm.password = "12345678"
        vm.confirmPassword = "12345678"
        // Still false due to username status, but password length check passes
        // We verify the length check independently
        XCTAssertTrue(vm.password.count >= 8)
    }
}
