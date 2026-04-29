import SwiftUI
import Supabase

/// Shown when an anonymous user wants to create an account.
/// Offers the choice to link existing captures or start fresh.
struct UpgradeAccountView: View {
    @EnvironmentObject var authManager: AuthManager
    @Environment(\.dismiss) private var dismiss
    
    @State private var username = ""
    @State private var email = ""
    @State private var password = ""
    @State private var confirmPassword = ""
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var showLinkChoice = false
    @State private var usernameStatus: UsernameStatus = .idle
    @State private var usernameCheckTask: Task<Void, Never>?
    @State private var isPasswordVisible = false
    @State private var isConfirmPasswordVisible = false
    
    @FocusState private var focusedField: Field?
    
    enum Field { case username, email, password, confirm }
    
    private static let usernamePattern = /^[a-zA-Z0-9_]{3,30}$/
    
    private var isUsernameValid: Bool {
        username.wholeMatch(of: Self.usernamePattern) != nil
    }
    
    private var isValid: Bool {
        isUsernameValid &&
        usernameStatus == .available &&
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
                        VStack(alignment: .leading, spacing: 6) {
                            TextField("Choose a unique username", text: $username)
                                .textContentType(.username)
                                .autocapitalization(.none)
                                .autocorrectionDisabled()
                                .focused($focusedField, equals: .username)
                                .padding()
                                .background(Color(.systemGray6))
                                .cornerRadius(12)
                                .onChange(of: username) { _, newValue in
                                    scheduleUsernameCheck(newValue)
                                }
                            
                            UsernameStatusLabel(status: usernameStatus, username: username, isFormatValid: isUsernameValid)
                        }
                        
                        formField("Email", text: $email, field: .email,
                                  contentType: .emailAddress, keyboard: .emailAddress)
                        
                        secureField(
                            "Password (8+ characters)",
                            text: $password,
                            isVisible: $isPasswordVisible,
                            field: .password
                        )
                        
                        secureField(
                            "Confirm Password",
                            text: $confirmPassword,
                            isVisible: $isConfirmPasswordVisible,
                            field: .confirm
                        )
                        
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
                            .foregroundColor(isValid ? Theme.Colors.onPrimary : .white)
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
            .onChange(of: authManager.isAnonymous) { _, isAnon in
                if !isAnon { dismiss() }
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
    
    private func secureField(
        _ placeholder: String,
        text: Binding<String>,
        isVisible: Binding<Bool>,
        field: Field
    ) -> some View {
        HStack {
            Group {
                if isVisible.wrappedValue {
                    TextField(placeholder, text: text)
                } else {
                    SecureField(placeholder, text: text)
                }
            }
            .textContentType(.newPassword)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .focused($focusedField, equals: field)

            PasswordVisibilityButton(isVisible: isVisible)
        }
        .padding()
        .background(Color(.systemGray6))
        .cornerRadius(12)
    }
    
    // MARK: - Actions
    
    private func scheduleUsernameCheck(_ value: String) {
        usernameCheckTask?.cancel()
        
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
        
        usernameCheckTask = Task {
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
    
    private func upgradeWithLink() {
        isLoading = true
        errorMessage = nil
        
        Task {
            do {
                _ = try await authManager.linkAndUpgrade(
                    email: email,
                    password: password,
                    displayName: username,
                    username: username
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
                _ = try await authManager.startFreshAccount(
                    email: email,
                    password: password,
                    displayName: username,
                    username: username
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
}
