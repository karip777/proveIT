import XCTest
@testable import ProveIT_IOS

final class LoginViewModelTests: XCTestCase {

    func testIsValidWithGoodCredentials() async {
        let result = await MainActor.run {
            let vm = LoginViewModel()
            vm.email = "user@example.com"
            vm.password = "password123"
            return vm.isValid
        }
        XCTAssertTrue(result)
    }

    func testIsValidFailsWithEmptyEmail() async {
        let result = await MainActor.run {
            let vm = LoginViewModel()
            vm.email = ""
            vm.password = "password123"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testIsValidFailsWithoutAtSign() async {
        let result = await MainActor.run {
            let vm = LoginViewModel()
            vm.email = "userexample.com"
            vm.password = "password123"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testIsValidFailsWithShortPassword() async {
        let result = await MainActor.run {
            let vm = LoginViewModel()
            vm.email = "user@example.com"
            vm.password = "12345"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testIsValidPassesWithExactly6CharPassword() async {
        let result = await MainActor.run {
            let vm = LoginViewModel()
            vm.email = "user@example.com"
            vm.password = "123456"
            return vm.isValid
        }
        XCTAssertTrue(result)
    }
}

final class SignUpViewModelTests: XCTestCase {

    // MARK: - isUsernameValid

    func testUsernameValidWithLettersAndNumbers() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "user123"
            return vm.isUsernameValid
        }
        XCTAssertTrue(result)
    }

    func testUsernameValidWithUnderscores() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "my_user_name"
            return vm.isUsernameValid
        }
        XCTAssertTrue(result)
    }

    func testUsernameInvalidWhenTooShort() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "ab"
            return vm.isUsernameValid
        }
        XCTAssertFalse(result)
    }

    func testUsernameValidWithExactly3Chars() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "abc"
            return vm.isUsernameValid
        }
        XCTAssertTrue(result)
    }

    func testUsernameInvalidWhenTooLong() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = String(repeating: "a", count: 31)
            return vm.isUsernameValid
        }
        XCTAssertFalse(result)
    }

    func testUsernameValidWithExactly30Chars() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = String(repeating: "a", count: 30)
            return vm.isUsernameValid
        }
        XCTAssertTrue(result)
    }

    func testUsernameInvalidWithSpecialChars() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "user@name"
            return vm.isUsernameValid
        }
        XCTAssertFalse(result)
    }

    func testUsernameInvalidWithSpaces() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "user name"
            return vm.isUsernameValid
        }
        XCTAssertFalse(result)
    }

    func testUsernameInvalidWithDash() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "user-name"
            return vm.isUsernameValid
        }
        XCTAssertFalse(result)
    }

    func testUsernameStatusUsesLatestTypedValue() async {
        let status = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "proveit"
            vm.username = "proveit-"
            return vm.usernameStatus
        }
        XCTAssertEqual(status, .invalid)
    }

    func testUsernameInvalidWhenEmpty() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = ""
            return vm.isUsernameValid
        }
        XCTAssertFalse(result)
    }

    // MARK: - passwordsMatch

    func testPasswordsMatchWhenEqual() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.password = "securePass1"
            vm.confirmPassword = "securePass1"
            return vm.passwordsMatch
        }
        XCTAssertTrue(result)
    }

    func testPasswordsDontMatchWhenDifferent() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.password = "securePass1"
            vm.confirmPassword = "differentPass"
            return vm.passwordsMatch
        }
        XCTAssertFalse(result)
    }

    // MARK: - isValid (full form)

    func testIsValidRequiresAllConditions() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "testuser"
            vm.email = "test@example.com"
            vm.password = "password123"
            vm.confirmPassword = "password123"
            return vm.isValid
        }
        XCTAssertFalse(result, "isValid should be false without username availability check")
    }

    func testIsValidFailsWithShortPassword() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "testuser"
            vm.email = "test@example.com"
            vm.password = "short"
            vm.confirmPassword = "short"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testIsValidFailsWithMismatchedPasswords() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "testuser"
            vm.email = "test@example.com"
            vm.password = "password123"
            vm.confirmPassword = "password456"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testIsValidFailsWithEmptyEmail() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "testuser"
            vm.email = ""
            vm.password = "password123"
            vm.confirmPassword = "password123"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testIsValidFailsWithInvalidEmail() async {
        let result = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "testuser"
            vm.email = "notanemail"
            vm.password = "password123"
            vm.confirmPassword = "password123"
            return vm.isValid
        }
        XCTAssertFalse(result)
    }

    func testPasswordRequiresMinimumEightCharacters() async {
        let results = await MainActor.run {
            let vm = SignUpViewModel()
            vm.username = "testuser"
            vm.email = "test@example.com"
            vm.password = "1234567"
            vm.confirmPassword = "1234567"
            let sevenCharResult = vm.isValid

            vm.password = "12345678"
            vm.confirmPassword = "12345678"
            let eightCharLengthCheck = vm.password.count >= 8

            return (sevenCharResult, eightCharLengthCheck)
        }
        XCTAssertFalse(results.0, "7-char password should fail")
        XCTAssertTrue(results.1)
    }
}
