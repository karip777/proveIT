import Foundation
import Supabase

/// View model for login screen
@MainActor
final class LoginViewModel: ObservableObject {
    
    // MARK: - Published Properties
    
    @Published var email: String = ""
    @Published var password: String = ""
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    
    // MARK: - Computed Properties
    
    var isValid: Bool {
        !email.isEmpty && email.contains("@") && password.count >= 6
    }
    
    // MARK: - Methods
    
    func login() async {
        guard isValid else { return }
        
        isLoading = true
        errorMessage = nil
        
        do {
            try await AuthManager.shared.login(email: email, password: password)
            // Success - AuthManager will update isAuthenticated
            print("✅ Login successful")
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
            return apiError.message ?? "Authentication failed"
        default:
            return "Login failed. Please check your credentials."
        }
    }
}
