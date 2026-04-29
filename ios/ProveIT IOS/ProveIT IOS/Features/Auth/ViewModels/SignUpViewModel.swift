import Foundation
import Combine
import Supabase

enum UsernameStatus: Equatable {
    case idle
    case checking
    case available
    case taken(String)
    case invalid
}

@MainActor
final class SignUpViewModel: ObservableObject {
    
    @Published var username: String = ""
    @Published var email: String = ""
    @Published var password: String = ""
    @Published var confirmPassword: String = ""
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    @Published var showConfirmationAlert: Bool = false
    @Published var usernameStatus: UsernameStatus = .idle
    
    private static let usernamePattern = /^[a-zA-Z0-9_]{3,30}$/
    private var checkTask: Task<Void, Never>?
    private var cancellables = Set<AnyCancellable>()
    
    init() {
        $username
            .dropFirst()
            .removeDuplicates()
            .sink { [weak self] value in self?.scheduleUsernameCheck(value) }
            .store(in: &cancellables)
    }
    
    deinit {
        checkTask?.cancel()
    }
    
    var isUsernameValid: Bool {
        username.wholeMatch(of: Self.usernamePattern) != nil
    }
    
    var isValid: Bool {
        isUsernameValid &&
        usernameStatus == .available &&
        !email.isEmpty &&
        email.contains("@") &&
        password.count >= 8 &&
        password == confirmPassword
    }
    
    var passwordsMatch: Bool {
        password == confirmPassword
    }
    
    private func scheduleUsernameCheck(_ value: String) {
        checkTask?.cancel()
        
        guard !value.isEmpty else {
            usernameStatus = .idle
            return
        }
        guard value.wholeMatch(of: Self.usernamePattern) != nil else {
            usernameStatus = .invalid
            return
        }
        
        usernameStatus = .checking
        let current = value
        
        checkTask = Task {
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled, username == current else { return }
            
            do {
                let check = try await APIClient.shared.request(
                    .checkUsername(username: current),
                    responseType: UsernameCheckResponse.self
                )
                guard !Task.isCancelled, username == current else { return }
                usernameStatus = check.available ? .available : .taken(check.reason ?? "Username is already taken.")
            } catch {
                guard !Task.isCancelled, username == current else { return }
                usernameStatus = .idle
            }
        }
    }
    
    func signUp() async {
        guard isValid else {
            if !isUsernameValid {
                errorMessage = "Username must be 3–30 characters: letters, numbers, or underscores."
            } else if usernameStatus != .available {
                errorMessage = "Please choose an available username."
            } else if !passwordsMatch {
                errorMessage = "Passwords don't match"
            }
            return
        }
        
        isLoading = true
        errorMessage = nil
        
        do {
            let check = try await APIClient.shared.request(
                .checkUsername(username: username),
                responseType: UsernameCheckResponse.self
            )
            if !check.available {
                errorMessage = check.reason ?? "Username is not available."
                isLoading = false
                return
            }
            
            let needsConfirmation = try await AuthManager.shared.signUp(
                email: email,
                password: password,
                displayName: username,
                username: username
            )
            if needsConfirmation {
                showConfirmationAlert = true
            }
        } catch let error as AuthError {
            errorMessage = error.friendlyMessage
        } catch let error as APIError {
            errorMessage = error.localizedDescription
        } catch {
            errorMessage = error.localizedDescription
        }
        
        isLoading = false
    }
}
