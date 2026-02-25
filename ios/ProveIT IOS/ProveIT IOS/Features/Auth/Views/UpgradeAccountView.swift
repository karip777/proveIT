import SwiftUI
import Supabase

/// Shown when an anonymous user wants to create an account.
/// Offers the choice to link existing captures or start fresh.
struct UpgradeAccountView: View {
    @EnvironmentObject var authManager: AuthManager
    @Environment(\.dismiss) private var dismiss
    
    @State private var displayName = ""
    @State private var email = ""
    @State private var password = ""
    @State private var confirmPassword = ""
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var showLinkChoice = false
    @State private var showConfirmationAlert = false
    
    @FocusState private var focusedField: Field?
    
    enum Field { case name, email, password, confirm }
    
    private var isValid: Bool {
        !email.isEmpty &&
        email.contains("@") &&
        password.count >= 8 &&
        password == confirmPassword
    }
    
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 24) {
                    // Header
                    VStack(spacing: 8) {
                        Image(systemName: "person.crop.circle.badge.plus")
                            .font(.system(size: 48))
                            .foregroundStyle(Color.accentColor)
                        
                        Text("Create Account")
                            .font(.title2.weight(.bold))
                        
                        Text("Your captures will be linked to your identity on verification pages.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.top, 16)
                    
                    // Form fields
                    VStack(spacing: 16) {
                        formField("Display Name", text: $displayName, field: .name,
                                  contentType: .name, keyboard: .default)
                        
                        formField("Email", text: $email, field: .email,
                                  contentType: .emailAddress, keyboard: .emailAddress)
                        
                        secureField("Password (8+ characters)", text: $password, field: .password)
                        
                        secureField("Confirm Password", text: $confirmPassword, field: .confirm)
                        
                        if let error = errorMessage {
                            Text(error)
                                .font(.caption)
                                .foregroundStyle(.red)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal)
                    
                    // Continue button
                    Button {
                        showLinkChoice = true
                    } label: {
                        Text("Continue")
                            .fontWeight(.semibold)
                            .frame(maxWidth: .infinity)
                            .padding()
                            .background(isValid ? Color.accentColor : Color.gray)
                            .foregroundColor(.white)
                            .cornerRadius(12)
                    }
                    .disabled(!isValid)
                    .padding(.horizontal)
                }
            }
            .navigationTitle("Create Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button("Cancel") { dismiss() }
                }
            }
            .confirmationDialog(
                "What about your existing captures?",
                isPresented: $showLinkChoice,
                titleVisibility: .visible
            ) {
                Button("Link my captures to this account") {
                    upgradeWithLink()
                }
                Button("Start fresh (keep captures anonymous)") {
                    upgradeStartFresh()
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("You have captures from your anonymous session. Would you like to link them to your new account, or keep them anonymous and start fresh?")
            }
            .overlay {
                if isLoading {
                    ZStack {
                        Color.black.opacity(0.3).ignoresSafeArea()
                        VStack(spacing: 12) {
                            ProgressView()
                                .scaleEffect(1.2)
                            Text("Creating account...")
                                .font(.subheadline)
                                .foregroundStyle(.white)
                        }
                        .padding(24)
                        .background(.ultraThinMaterial)
                        .cornerRadius(16)
                    }
                }
            }
            .alert("Check Your Email", isPresented: $showConfirmationAlert) {
                Button("OK") { dismiss() }
            } message: {
                Text("We sent a confirmation link to \(email). Please confirm your email to sign in.")
            }
        }
    }
    
    // MARK: - Form Helpers
    
    private func formField(_ placeholder: String, text: Binding<String>, field: Field,
                           contentType: UITextContentType, keyboard: UIKeyboardType) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            TextField(placeholder, text: text)
                .textContentType(contentType)
                .keyboardType(keyboard)
                .autocapitalization(field == .email ? .none : .words)
                .autocorrectionDisabled()
                .focused($focusedField, equals: field)
                .padding()
                .background(Color(.systemGray6))
                .cornerRadius(12)
        }
    }
    
    private func secureField(_ placeholder: String, text: Binding<String>, field: Field) -> some View {
        SecureField(placeholder, text: text)
            .textContentType(.newPassword)
            .focused($focusedField, equals: field)
            .padding()
            .background(Color(.systemGray6))
            .cornerRadius(12)
    }
    
    // MARK: - Actions
    
    private func upgradeWithLink() {
        isLoading = true
        errorMessage = nil
        
        Task {
            do {
                try await authManager.linkAndUpgrade(
                    email: email,
                    password: password,
                    displayName: displayName.isEmpty ? nil : displayName
                )
                dismiss()
            } catch let error as AuthError {
                errorMessage = error.friendlyMessage
            } catch {
                errorMessage = error.localizedDescription
            }
            isLoading = false
        }
    }
    
    private func upgradeStartFresh() {
        isLoading = true
        errorMessage = nil
        
        Task {
            do {
                let needsConfirmation = try await authManager.startFreshAccount(
                    email: email,
                    password: password,
                    displayName: displayName.isEmpty ? nil : displayName
                )
                if needsConfirmation {
                    showConfirmationAlert = true
                } else {
                    dismiss()
                }
            } catch let error as AuthError {
                errorMessage = error.friendlyMessage
            } catch {
                errorMessage = error.localizedDescription
            }
            isLoading = false
        }
    }
}
