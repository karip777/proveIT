import Foundation
import Combine

/// View model for sign up screen
@MainActor
final class SignUpViewModel: ObservableObject {
    
    // MARK: - Published Properties
    
    @Published var displayName: String = ""
    @Published var email: String = ""
    @Published var password: String = ""
    @Published var confirmPassword: String = ""
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    
    // MARK: - Computed Properties
    
    var isValid: Bool {
        !email.isEmpty &&
        email.contains("@") &&
        password.count >= 8 &&
        password == confirmPassword
    }
    
    var passwordsMatch: Bool {
        password == confirmPassword
    }
    
    // MARK: - Methods
    
    func signUp() async {
        guard isValid else {
            if !passwordsMatch {
                errorMessage = "Passwords don't match"
            }
            return
        }
        
        isLoading = true
        errorMessage = nil
        
        do {
            try await AuthManager.shared.signUp(
                email: email,
                password: password,
                displayName: displayName.isEmpty ? nil : displayName
            )
        } catch let error as APIError {
            errorMessage = error.localizedDescription
        } catch {
            errorMessage = "An unexpected error occurred"
        }
        
        isLoading = false
    }
}

