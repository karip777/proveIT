import Foundation
import Combine
import Supabase

@MainActor
final class LoginViewModel: ObservableObject {
    
    @Published var email: String = ""
    @Published var password: String = ""
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    @Published var showResendConfirmation: Bool = false
    
    var isValid: Bool {
        !email.isEmpty && email.contains("@") && password.count >= 6
    }
    
    func login() async {
        guard isValid else { return }
        
        isLoading = true
        errorMessage = nil
        showResendConfirmation = false
        
        do {
            try await AuthManager.shared.login(email: email, password: password)
        } catch let error as AuthError {
            errorMessage = error.friendlyMessage
            showResendConfirmation = error.errorCode == .emailNotConfirmed
        } catch let error as APIError {
            errorMessage = error.localizedDescription
        } catch {
            errorMessage = error.localizedDescription
        }
        
        isLoading = false
    }
}
