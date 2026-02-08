import Foundation
import Supabase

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
            // Success - AuthManager will update isAuthenticated
            print("✅ Sign up successful")
        } catch let error as AuthError {
            // Supabase auth errors
            errorMessage = mapAuthError(error)
            print("❌ Auth error: \(error)")
        } catch let error as APIError {
            errorMessage = error.localizedDescription
            print("❌ API error: \(error)")
        } catch {
            errorMessage = error.localizedDescription
            print("❌ Unknown error: \(error)")
        }
        
        isLoading = false
    }
    
    private func mapAuthError(_ error: AuthError) -> String {
        switch error {
        case .api(let apiError):
            if let message = apiError.message {
                if message.contains("already registered") {
                    return "This email is already registered"
                }
                return message
            }
            return "Sign up failed"
        default:
            return "Sign up failed. Please try again."
        }
    }
}
