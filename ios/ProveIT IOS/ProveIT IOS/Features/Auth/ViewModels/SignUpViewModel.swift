import Foundation
import Combine
import Supabase

@MainActor
final class SignUpViewModel: ObservableObject {
    
    @Published var displayName: String = ""
    @Published var email: String = ""
    @Published var password: String = ""
    @Published var confirmPassword: String = ""
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    @Published var showConfirmationAlert: Bool = false
    
    var isValid: Bool {
        !email.isEmpty &&
        email.contains("@") &&
        password.count >= 8 &&
        password == confirmPassword
    }
    
    var passwordsMatch: Bool {
        password == confirmPassword
    }
    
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
            let needsConfirmation = try await AuthManager.shared.signUp(
                email: email,
                password: password,
                displayName: displayName.isEmpty ? nil : displayName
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
