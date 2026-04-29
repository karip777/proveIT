import SwiftUI
import UIKit
import Supabase
import Auth

/// Main authentication flow container
struct AuthenticationFlow: View {
    @State private var showingSignUp = false
    @State private var pendingConfirmationEmail: String?
    
    var body: some View {
        NavigationStack {
            if let email = pendingConfirmationEmail {
                EmailConfirmationPendingView(email: email) {
                    pendingConfirmationEmail = nil
                }
            } else {
                LoginView(showingSignUp: $showingSignUp, pendingConfirmationEmail: $pendingConfirmationEmail)
                    .navigationDestination(isPresented: $showingSignUp) {
                        SignUpView(showingSignUp: $showingSignUp, pendingConfirmationEmail: $pendingConfirmationEmail)
                    }
            }
        }
    }
}

// MARK: - Login View

struct LoginView: View {
    @Binding var showingSignUp: Bool
    @Binding var pendingConfirmationEmail: String?
    @StateObject private var viewModel = LoginViewModel()
    @FocusState private var focusedField: Field?
    @State private var showForgotPassword = false
    @State private var isPasswordVisible = false
    
    enum Field {
        case email, password
    }
    
    var body: some View {
        ScrollView {
            VStack(spacing: 32) {
                // Logo
                VStack(spacing: 12) {
                    Image("ProveITLogo")
                        .renderingMode(.template)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 72, height: 72)
                        .foregroundStyle(Color.accentColor)
                    
                    Text("ProveIT")
                        .font(.system(size: 32, weight: .bold, design: .rounded))
                        .foregroundStyle(Color.accentColor)
                    
                    Text("Authentic captures, verified.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 60)
                
                // Form
                VStack(spacing: 16) {
                    // Email
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Email")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        
                        TextField("you@example.com", text: $viewModel.email)
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .autocapitalization(.none)
                            .autocorrectionDisabled()
                            .focused($focusedField, equals: .email)
                            .padding()
                            .background(Color(.systemGray6))
                            .cornerRadius(12)
                    }
                    
                    // Password
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Password")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        
                        HStack {
                            Group {
                                if isPasswordVisible {
                                    TextField("••••••••", text: $viewModel.password)
                                } else {
                                    SecureField("••••••••", text: $viewModel.password)
                                }
                            }
                            .textContentType(.password)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .focused($focusedField, equals: .password)

                            PasswordVisibilityButton(isVisible: $isPasswordVisible)
                        }
                        .padding()
                        .background(Color(.systemGray6))
                        .cornerRadius(12)
                    }
                    
                    HStack {
                        Spacer()
                        Button("Forgot Password?") {
                            showForgotPassword = true
                        }
                        .font(.caption)
                        .foregroundStyle(Color.accentColor)
                    }
                    
                    if let error = viewModel.errorMessage {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(error)
                                .font(.caption)
                                .foregroundStyle(.red)
                            
                            if viewModel.showResendConfirmation {
                                Button("Resend confirmation email") {
                                    pendingConfirmationEmail = viewModel.email
                                }
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.accentColor)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    
                    // Login button
                    Button {
                        Task { await viewModel.login() }
                    } label: {
                        HStack {
                            if viewModel.isLoading {
                                ProgressView()
                                    .tint(Theme.Colors.onPrimary)
                            } else {
                                Text("Sign In")
                                    .fontWeight(.semibold)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding()
                        .background(viewModel.isValid ? Color.accentColor : Color.gray)
                        .foregroundColor(viewModel.isValid ? Theme.Colors.onPrimary : .white)
                        .cornerRadius(12)
                    }
                    .disabled(!viewModel.isValid || viewModel.isLoading)
                }
                .padding(.horizontal)
                
                // Sign up link
                HStack {
                    Text("Don't have an account?")
                        .foregroundStyle(.secondary)
                    
                    Button("Sign Up") {
                        showingSignUp = true
                    }
                    .fontWeight(.semibold)
                }
                .font(.subheadline)
                
                Spacer()
            }
        }
        .onSubmit {
            switch focusedField {
            case .email:
                focusedField = .password
            case .password:
                Task { await viewModel.login() }
            case .none:
                break
            }
        }
        .sheet(isPresented: $showForgotPassword) {
            ForgotPasswordView(prefillEmail: viewModel.email)
        }
    }
}

// MARK: - Forgot Password View

struct ForgotPasswordView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var email: String
    @State private var isSending = false
    @State private var sent = false
    @State private var errorMessage: String?
    
    init(prefillEmail: String = "") {
        _email = State(initialValue: prefillEmail)
    }
    
    var body: some View {
        NavigationStack {
            VStack(spacing: 24) {
                if sent {
                    VStack(spacing: 16) {
                        Image(systemName: "envelope.circle.fill")
                            .font(.system(size: 56))
                            .foregroundStyle(Color.accentColor)
                        
                        Text("Check Your Email")
                            .font(.title2.bold())
                        
                        Text("We sent a password reset link to **\(email)**. Follow the link to set a new password.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        
                        Button("Done") { dismiss() }
                            .buttonStyle(.borderedProminent)
                            .padding(.top, 8)
                    }
                    .padding(32)
                } else {
                    VStack(spacing: 16) {
                        Text("Reset Password")
                            .font(.title2.bold())
                        
                        Text("Enter your email and we'll send you a link to reset your password.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.top, 32)
                    
                    VStack(spacing: 16) {
                        TextField("you@example.com", text: $email)
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .autocapitalization(.none)
                            .autocorrectionDisabled()
                            .padding()
                            .background(Color(.systemGray6))
                            .cornerRadius(12)
                        
                        if let error = errorMessage {
                            Text(error)
                                .font(.caption)
                                .foregroundStyle(.red)
                        }
                        
                        Button {
                            sendReset()
                        } label: {
                            HStack {
                                if isSending {
                                    ProgressView().tint(Theme.Colors.onPrimary)
                                } else {
                                    Text("Send Reset Link")
                                        .fontWeight(.semibold)
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .padding()
                            .background(email.contains("@") ? Color.accentColor : Color.gray)
                            .foregroundColor(email.contains("@") ? Theme.Colors.onPrimary : .white)
                            .cornerRadius(12)
                        }
                        .disabled(!email.contains("@") || isSending)
                    }
                    .padding(.horizontal)
                    
                    Spacer()
                }
            }
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
    
    private func sendReset() {
        isSending = true
        errorMessage = nil
        Task {
            do {
                try await AuthManager.shared.resetPassword(email: email)
                sent = true
            } catch {
                errorMessage = "Failed to send reset email. Please try again."
            }
            isSending = false
        }
    }
}

// MARK: - Sign Up View

struct SignUpView: View {
    @Binding var showingSignUp: Bool
    @Binding var pendingConfirmationEmail: String?
    @StateObject private var viewModel = SignUpViewModel()
    @FocusState private var focusedField: Field?
    @State private var isPasswordVisible = false
    @State private var isConfirmPasswordVisible = false
    
    enum Field {
        case username, email, password, confirmPassword
    }
    
    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                // Header
                VStack(spacing: 8) {
                    Text("Create Account")
                        .font(.title)
                        .fontWeight(.bold)
                    
                    Text("Start capturing authentic moments")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 32)
                
                // Form
                VStack(spacing: 16) {
                    // Username
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Username")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        
                        TextField("Choose a unique username", text: $viewModel.username)
                            .textContentType(.username)
                            .autocapitalization(.none)
                            .autocorrectionDisabled()
                            .focused($focusedField, equals: .username)
                            .padding()
                            .background(Color(.systemGray6))
                            .cornerRadius(12)
                        
                        UsernameStatusLabel(status: viewModel.usernameStatus, username: viewModel.username, isFormatValid: viewModel.isUsernameValid)
                    }
                    
                    // Email
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Email")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        
                        TextField("you@example.com", text: $viewModel.email)
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .autocapitalization(.none)
                            .autocorrectionDisabled()
                            .focused($focusedField, equals: .email)
                            .padding()
                            .background(Color(.systemGray6))
                            .cornerRadius(12)
                    }
                    
                    // Password
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Password")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        
                        passwordField(
                            "At least 8 characters",
                            text: $viewModel.password,
                            isVisible: $isPasswordVisible,
                            field: .password
                        )
                    }
                    
                    // Confirm Password
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Confirm Password")
                            .font(.subheadline)
                            .fontWeight(.medium)
                        
                        passwordField(
                            "Repeat password",
                            text: $viewModel.confirmPassword,
                            isVisible: $isConfirmPasswordVisible,
                            field: .confirmPassword
                        )
                    }
                    
                    // Error message
                    if let error = viewModel.errorMessage {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    
                    // Sign up button
                    Button {
                        Task { await viewModel.signUp() }
                    } label: {
                        HStack {
                            if viewModel.isLoading {
                                ProgressView()
                                    .tint(Theme.Colors.onPrimary)
                            } else {
                                Text("Create Account")
                                    .fontWeight(.semibold)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding()
                        .background(viewModel.isValid ? Color.accentColor : Color.gray)
                        .foregroundColor(viewModel.isValid ? Theme.Colors.onPrimary : .white)
                        .cornerRadius(12)
                    }
                    .disabled(!viewModel.isValid || viewModel.isLoading)
                }
                .padding(.horizontal)
                
                Spacer()
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                Button("Cancel") {
                    showingSignUp = false
                }
            }
        }
        .onChange(of: viewModel.showConfirmationAlert) { needsConfirmation in
            if needsConfirmation {
                showingSignUp = false
                pendingConfirmationEmail = viewModel.email
            }
        }
    }

    private func passwordField(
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
}

struct PasswordVisibilityButton: View {
    @Binding var isVisible: Bool

    var body: some View {
        Button {
            isVisible.toggle()
        } label: {
            Image(systemName: isVisible ? "eye.slash" : "eye")
                .foregroundStyle(.secondary)
                .frame(width: 24, height: 24)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isVisible ? "Hide password" : "Show password")
    }
}

// MARK: - Username Status Label

struct UsernameStatusLabel: View {
    let status: UsernameStatus
    let username: String
    let isFormatValid: Bool
    
    var body: some View {
        HStack(spacing: 6) {
            switch status {
            case .idle:
                if username.isEmpty {
                    Text("This is your public identity and cannot be changed later.")
                        .foregroundStyle(.secondary)
                }
            case .invalid:
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(.red)
                Text("3–30 characters. Letters, numbers, and underscores only.")
                    .foregroundStyle(.red)
            case .checking:
                ProgressView()
                    .controlSize(.mini)
                Text("Checking availability...")
                    .foregroundStyle(.secondary)
            case .available:
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(.green)
                Text("Username is available")
                    .foregroundStyle(.green)
            case .taken(let reason):
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(.red)
                Text(reason)
                    .foregroundStyle(.red)
            }
        }
        .font(.caption)
        .animation(.easeInOut(duration: 0.2), value: status)
    }
}

// MARK: - Email Confirmation Pending View

struct EmailConfirmationPendingView: View {
    let email: String
    let onDismiss: () -> Void
    
    @State private var isResending = false
    @State private var resendCooldown = 0
    @State private var statusMessage: String?
    @State private var isError = false
    @State private var isCheckingConfirmation = false
    
    private let becameActive = NotificationCenter.default
        .publisher(for: UIApplication.didBecomeActiveNotification)
    
    var body: some View {
        VStack(spacing: 32) {
            Spacer()
            
            Image(systemName: "envelope.circle.fill")
                .font(.system(size: 72))
                .foregroundStyle(Color.accentColor)
            
            VStack(spacing: 12) {
                Text("Verify Your Email")
                    .font(.title2.bold())
                
                Text("We sent a confirmation link to")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                
                Text(email)
                    .font(.subheadline.weight(.semibold))
                
                Text("Tap the link in the email to activate your account, then come back.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 4)
            }
            
            VStack(spacing: 12) {
                if isCheckingConfirmation {
                    HStack(spacing: 8) {
                        ProgressView()
                            .controlSize(.small)
                        Text("Checking confirmation...")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .transition(.opacity)
                }
                
                if let status = statusMessage {
                    Text(status)
                        .font(.caption)
                        .foregroundStyle(isError ? .red : .green)
                        .transition(.opacity)
                }
                
                Button {
                    resendEmail()
                } label: {
                    HStack(spacing: 8) {
                        if isResending {
                            ProgressView()
                                .controlSize(.small)
                                .tint(.accentColor)
                        }
                        if resendCooldown > 0 {
                            Text("Resend in \(resendCooldown)s")
                        } else {
                            Text("Resend Confirmation Email")
                        }
                    }
                    .font(.subheadline.weight(.medium))
                }
                .disabled(isResending || resendCooldown > 0)
            }
            
            Spacer()
            
            Button {
                AuthManager.shared.clearPendingCredentials()
                onDismiss()
            } label: {
                Text("Back to Sign In")
                    .fontWeight(.semibold)
                    .frame(maxWidth: .infinity)
                    .padding()
                    .background(Color.accentColor)
                    .foregroundColor(Theme.Colors.onPrimary)
                    .cornerRadius(12)
            }
            .padding(.horizontal)
            .padding(.bottom, 40)
        }
        .padding(.horizontal)
        .onReceive(becameActive) { _ in
            checkConfirmation()
        }
    }
    
    private func checkConfirmation() {
        isCheckingConfirmation = true
        Task {
            await AuthManager.shared.attemptPostConfirmationSignIn()
            isCheckingConfirmation = false
        }
    }
    
    private func resendEmail() {
        isResending = true
        statusMessage = nil
        
        Task {
            do {
                try await AuthManager.shared.supabase.auth.resend(email: email, type: .signup)
                statusMessage = "Confirmation email sent!"
                isError = false
                startCooldown()
            } catch {
                statusMessage = "Failed to send. Please try again."
                isError = true
            }
            isResending = false
        }
    }
    
    private func startCooldown() {
        resendCooldown = 60
        Task {
            while resendCooldown > 0 {
                try? await Task.sleep(for: .seconds(1))
                resendCooldown -= 1
            }
        }
    }
}

#Preview {
    AuthenticationFlow()
}
