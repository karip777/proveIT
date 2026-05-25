import SwiftUI
import CoreLocation
import UIKit

/// User profile view
struct ProfileView: View {
    @EnvironmentObject var authManager: AuthManager
    @EnvironmentObject var appState: AppState
    @State private var showingLogoutAlert = false
    @State private var showingDeleteAccountAlert = false
    @State private var showingUpgradeSheet = false
    @State private var showingSpacesTerms = false
    @State private var showingSpacesAccountRequiredAlert = false
    @State private var isDeleting = false
    @State private var deletePassword = ""
    @State private var isDeletePasswordVisible = false
    
    var body: some View {
        NavigationStack {
            List {
                // Profile header
                Section {
                    profileHeader
                }
                
                // Stats
                Section("Statistics") {
                    statsSection
                }
                
                // Settings
                Section("Settings") {
                    settingsSection
                }

                Section("Spaces") {
                    spacesSection
                }
                
                // About
                Section("About") {
                    aboutSection
                }
                
                // Account
                Section {
                    accountSection
                }
                
                // Link captures CTA (anonymous users)
                if authManager.isAnonymous {
                    Section {
                        linkCapturesBanner
                    }
                }
            }
            .navigationTitle("Profile")
            .refreshable {
                await authManager.refreshUserProfile(force: true)
            }
            .alert("Log Out", isPresented: $showingLogoutAlert) {
                Button("Cancel", role: .cancel) {}
                Button("Log Out", role: .destructive) {
                    Task {
                        await authManager.logout()
                    }
                }
            } message: {
                Text("Are you sure you want to log out?")
            }
            .alert("Verified account required", isPresented: $showingSpacesAccountRequiredAlert) {
                Button("Not Now", role: .cancel) {}
                Button("Create Account") {
                    showingUpgradeSheet = true
                }
            } message: {
                Text("You must create a fully verified account before you can activate Spaces.")
            }
            .sheet(isPresented: $showingDeleteAccountAlert, onDismiss: resetDeletePasswordPrompt) {
                DeleteAccountConfirmationView(
                    password: $deletePassword,
                    isPasswordVisible: $isDeletePasswordVisible,
                    isDeleting: isDeleting,
                    onCancel: {
                        showingDeleteAccountAlert = false
                    },
                    onDelete: {
                        showingDeleteAccountAlert = false
                        deleteAccount()
                    }
                )
            }
            .sheet(isPresented: $showingUpgradeSheet) {
                UpgradeAccountView()
                    .environmentObject(authManager)
            }
            .sheet(isPresented: $showingSpacesTerms) {
                SpacesTermsView {
                    showingSpacesTerms = false
                    appState.activateSpaces()
                }
            }
        }
    }
    
    // MARK: - Link Captures Banner
    
    private var linkCapturesBanner: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "link.badge.plus")
                    .font(.title2)
                    .foregroundStyle(Color.accentColor)
                
                Text("Link captures to your account")
                    .font(.headline)
            }
            
            Text("Create an account to link your captures to your identity, access them on any device, and show your name on verification pages.")
                .font(.caption)
                .foregroundStyle(.secondary)
            
            Button {
                showingUpgradeSheet = true
            } label: {
                Text("Create Account")
                    .fontWeight(.semibold)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
            }
            .buttonStyle(.borderedProminent)
            .padding(.top, 4)
        }
        .padding(.vertical, 8)
    }
    
    // MARK: - Profile Header
    
    private var profileHeader: some View {
        HStack(spacing: Theme.Spacing.md) {
            AvatarView(
                displayName: authManager.isAnonymous ? nil : authManager.currentUser?.username,
                avatarUrl: authManager.currentUser?.avatarUrl,
                size: 72
            )
            
            VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                if authManager.isAnonymous {
                    Text("Anonymous User")
                        .font(Theme.Typography.title3)
                    Text("No account linked")
                        .font(Theme.Typography.subheadline)
                        .foregroundStyle(Theme.Colors.textSecondary)
                } else {
                    Text(authManager.currentUser?.username ?? authManager.currentUser?.displayNameOrEmail ?? "User")
                        .font(Theme.Typography.title3)
                    HStack(spacing: 4) {
                        Text(authManager.currentUser?.email ?? "")
                            .font(Theme.Typography.subheadline)
                            .foregroundStyle(Theme.Colors.textSecondary)
                        if authManager.isEmailConfirmed {
                            Image(systemName: "checkmark.seal.fill")
                                .font(.caption2)
                                .foregroundStyle(.green)
                        }
                    }
                }
            }
            
            Spacer()
        }
        .padding(.vertical, Theme.Spacing.xs)
    }
    
    // MARK: - Stats Section
    
    private var statsSection: some View {
        Group {
            LabeledContent("Verified") {
                Text("\(authManager.userStats?.verifiedCaptures ?? 0)")
            }

            LabeledContent("Remaining Photos", value: photoQuotaText)
            LabeledContent("Remaining Videos", value: videoQuotaText)
            quotaRefreshDateRow
            remainingVideoRecordingTimeRow
            
            LabeledContent("Member Since", value: memberSince)
        }
    }

    private var photoQuotaText: String {
        guard let quota = authManager.userStats?.quota else { return "--" }
        return "\(quota.photos.remaining)"
    }

    private var videoQuotaText: String {
        guard let quota = authManager.userStats?.quota else { return "--" }
        return "\(quota.videos.remaining)"
    }

    private var nextQuotaRefreshText: String {
        guard let quota = authManager.userStats?.quota else { return "--" }
        guard let nextRefreshAt = quota.nextQuotaRefreshAt else { return "Starts after first capture" }
        let dateFormatter = DateFormatter()
        dateFormatter.dateStyle = .medium
        dateFormatter.timeStyle = .none

        let timeFormatter = DateFormatter()
        timeFormatter.dateStyle = .none
        timeFormatter.timeStyle = .short

        return "\(dateFormatter.string(from: nextRefreshAt))\nat \(timeFormatter.string(from: nextRefreshAt))"
    }

    private var quotaRefreshDateRow: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.md) {
            Text("Quota Refresh Date")
                .frame(maxWidth: .infinity, alignment: .leading)

            Spacer(minLength: Theme.Spacing.sm)

            Text(nextQuotaRefreshText)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: 120, alignment: .trailing)
        }
    }

    private var remainingVideoRecordingTimeText: String {
        guard let quota = authManager.userStats?.quota else { return "--" }
        return formatDuration(seconds: quota.remainingVideoDurationSeconds)
    }

    private var remainingVideoRecordingTimeRow: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.md) {
            Text("Remaining Video\nRecording Time")
                .frame(maxWidth: .infinity, alignment: .leading)

            Spacer(minLength: Theme.Spacing.sm)

            Text(remainingVideoRecordingTimeText)
                .foregroundStyle(.secondary)
        }
    }

    private func formatDuration(seconds: Int) -> String {
        let minutes = seconds / 60
        let remainingSeconds = seconds % 60

        switch (minutes, remainingSeconds) {
        case (0, _):
            return "\(remainingSeconds)s"
        case (_, 0):
            return "\(minutes)m"
        default:
            return "\(minutes)m \(remainingSeconds)s"
        }
    }
    
    private var memberSince: String {
        guard let date = authManager.currentUser?.createdAt else {
            return "Unknown"
        }
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        return formatter.string(from: date)
    }
    
    // MARK: - Settings Section
    
    private var settingsSection: some View {
        Group {
            if !authManager.isAnonymous {
                NavigationLink {
                    AccountSettingsView()
                        .environmentObject(authManager)
                } label: {
                    Label("Account", systemImage: "person.text.rectangle")
                }
            }
            
            NavigationLink {
                PrivacySettingsView()
            } label: {
                Label("Privacy", systemImage: "lock")
            }
            
            NavigationLink {
                AppearanceSettingsView()
            } label: {
                Label("Appearance", systemImage: "paintbrush")
            }
        }
    }

    private var spacesSection: some View {
        Group {
            if appState.isSpacesActivated && !authManager.isAnonymous {
                Button {
                    appState.selectedTab = .spaces
                } label: {
                    ProfileSpacesRow(title: "Open Spaces", systemImage: "folder.fill")
                }
                .buttonStyle(.plain)
            } else {
                SpacesActivationButton(title: "Activate Spaces", systemImage: "folder.badge.plus") {
                    if authManager.isAnonymous {
                        showingSpacesAccountRequiredAlert = true
                    } else {
                        showingSpacesTerms = true
                    }
                }
            }
        }
        .listRowInsets(EdgeInsets(
            top: Theme.Spacing.sm,
            leading: Theme.Spacing.md,
            bottom: Theme.Spacing.sm,
            trailing: Theme.Spacing.md
        ))
    }

    private struct ProfileSpacesRow: View {
        let title: String
        let systemImage: String

        var body: some View {
            HStack(spacing: Theme.Spacing.md) {
                Image(systemName: systemImage)
                    .font(.body)
                    .foregroundStyle(Theme.Colors.brandYellow)
                    .frame(width: 24)

                Text(title)
                    .foregroundStyle(Theme.Colors.textPrimary)

                Spacer()

                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
    }

    // MARK: - About Section
    
    private var aboutSection: some View {
        Group {
            LabeledContent("Version", value: AppConfiguration.appVersion)
            
            Link(destination: URL(string: "https://proveit-app.com/privacy")!) {
                Label("Privacy Policy", systemImage: "doc.text")
            }
            
            Link(destination: URL(string: "https://proveit-app.com/terms")!) {
                Label("Terms of Service", systemImage: "doc.text")
            }
            
            Link(destination: URL(string: "https://proveit-app.com/support")!) {
                Label("Help & Support", systemImage: "questionmark.circle")
            }
        }
    }
    
    // MARK: - Account Section
    
    private var accountSection: some View {
        Group {
            if authManager.isAnonymous {
                Button(role: .destructive) {
                    showingLogoutAlert = true
                } label: {
                    Label("Logout", systemImage: "rectangle.portrait.and.arrow.right")
                }
            } else {
                Button(role: .destructive) {
                    showingLogoutAlert = true
                } label: {
                    Label("Log Out", systemImage: "rectangle.portrait.and.arrow.right")
                }
                
                Button(role: .destructive) {
                    showingDeleteAccountAlert = true
                } label: {
                    if isDeleting {
                        HStack {
                            ProgressView()
                                .scaleEffect(0.8)
                            Text("Deleting...")
                        }
                    } else {
                        Label("Delete Account", systemImage: "trash")
                    }
                }
                .disabled(isDeleting)
            }
        }
    }
    
    // MARK: - Methods
    
    private func deleteAccount() {
        let password = deletePassword
        deletePassword = ""
        isDeletePasswordVisible = false
        
        guard !password.isEmpty else {
            appState.showError("Password is required to delete your account.")
            return
        }
        
        isDeleting = true
        
        Task {
            do {
                try await authManager.deleteAccount(password: password)
            } catch let apiError as APIError {
                await MainActor.run {
                    isDeleting = false
                    appState.showError(apiError.errorDescription ?? "Failed to delete account.")
                }
            } catch {
                await MainActor.run {
                    isDeleting = false
                    appState.showError("Failed to delete account. Please try again.")
                }
            }
        }
    }

    private func resetDeletePasswordPrompt() {
        guard !isDeleting else { return }
        deletePassword = ""
        isDeletePasswordVisible = false
    }
}

private struct DeleteAccountConfirmationView: View {
    @Binding var password: String
    @Binding var isPasswordVisible: Bool
    let isDeleting: Bool
    let onCancel: () -> Void
    let onDelete: () -> Void

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 20) {
                Text("Your verified captures will remain publicly viewable, but your name will be removed. Local captures on this device will be deleted. This action cannot be undone.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                HStack {
                    Group {
                        if isPasswordVisible {
                            TextField("Enter your password", text: $password)
                        } else {
                            SecureField("Enter your password", text: $password)
                        }
                    }
                    .textContentType(.password)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                    PasswordVisibilityButton(isVisible: $isPasswordVisible)
                }
                .padding()
                .background(Color(.systemGray6))
                .cornerRadius(12)

                Spacer()
            }
            .padding()
            .navigationTitle("Delete Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                        .disabled(isDeleting)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Delete", role: .destructive, action: onDelete)
                        .disabled(password.isEmpty || isDeleting)
                }
            }
        }
        .presentationDetents([.medium])
    }
}

// MARK: - Settings Views

struct PrivacySettingsView: View {
    @EnvironmentObject var authManager: AuthManager
    @StateObject private var locationService = LocationService.shared
    @AppStorage("includeLocation") private var includeLocation = true
    @State private var attributionDefault: Bool = true
    @State private var isSaving = false
    
    var body: some View {
        List {
            Section {
                Toggle("Include Location", isOn: $includeLocation)
            } footer: {
                Text("When enabled, your captures will include GPS coordinates for verification.")
            }
            
            if !authManager.isAnonymous {
                Section {
                    Toggle("Show Name on Verified Captures", isOn: $attributionDefault)
                        .disabled(isSaving)
                        .onChange(of: attributionDefault) { _, newValue in
                            saveAttributionDefault(newValue)
                        }
                } footer: {
                    Text("When enabled, your username will appear as the author on the public verification page. You can override this per capture.")
                }
            }
        }
        .navigationTitle("Privacy")
        .onAppear {
            attributionDefault = authManager.currentUser?.attributionDefault ?? true
            disableLocationIfUnauthorized()
        }
        .onChange(of: locationService.authorizationStatus) { _, _ in
            disableLocationIfUnauthorized()
        }
    }

    private func disableLocationIfUnauthorized() {
        switch locationService.authorizationStatus {
        case .denied, .restricted:
            includeLocation = false
        default:
            break
        }
    }
    
    private func saveAttributionDefault(_ value: Bool) {
        isSaving = true
        Task {
            do {
                _ = try await APIClient.shared.request(
                    .updateProfile(displayName: nil, avatarURL: nil, attributionDefault: value),
                    responseType: UserProfileResponse.self
                )
            } catch {
                await MainActor.run {
                    attributionDefault = !value
                }
            }
            isSaving = false
        }
    }
}

struct AppearanceSettingsView: View {
    @EnvironmentObject var appState: AppState
    @State private var selectedTheme = 0
    
    var body: some View {
        List {
            Picker("Theme", selection: $selectedTheme) {
                Text("Dark").tag(0)
                Text("Light").tag(1)
            }
            .onChange(of: selectedTheme) { _, newValue in
                switch newValue {
                case 1:
                    appState.colorScheme = .light
                default:
                    appState.colorScheme = nil
                }
            }
        }
        .navigationTitle("Appearance")
        .onAppear {
            selectedTheme = appState.colorScheme == .light ? 1 : 0
        }
    }
}

struct HelpView: View {
    var body: some View {
        List {
            Section("FAQs") {
                NavigationLink {
                    FAQDetailView(
                        question: "How does verification work?",
                        answer: "ProveIT uses cryptographic signing and timestamping to verify that photos were taken at a specific time and place. Each capture is signed with a unique key on your device, then verified by our servers."
                    )
                } label: {
                    Text("How does verification work?")
                }
                
                NavigationLink {
                    FAQDetailView(
                        question: "Why can't I upload from gallery?",
                        answer: "ProveIT only accepts photos taken directly through the app to ensure authenticity. Photos from your gallery could have been edited or taken at a different time, which would compromise the verification process."
                    )
                } label: {
                    Text("Why can't I upload from gallery?")
                }
                
                NavigationLink {
                    FAQDetailView(
                        question: "How is my data protected?",
                        answer: "Your photos are encrypted during transfer and stored securely. We use industry-standard encryption and never share your data with third parties without your consent."
                    )
                } label: {
                    Text("How is my data protected?")
                }
            }
            
            Section("Contact") {
                Link(destination: URL(string: "mailto:support@proveit-app.com")!) {
                    Label("Email Support", systemImage: "envelope")
                }
            }
        }
        .navigationTitle("Help & Support")
    }
}

struct FAQDetailView: View {
    let question: String
    let answer: String
    
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                Text(question)
                    .font(Theme.Typography.title2)
                
                Text(answer)
                    .font(Theme.Typography.body)
                    .foregroundStyle(Theme.Colors.textSecondary)
            }
            .padding()
        }
        .navigationTitle("FAQ")
        .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Account Settings View

struct AccountSettingsView: View {
    @EnvironmentObject var authManager: AuthManager
    
    @State private var emailInput = ""
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmNewPassword = ""
    @State private var isCurrentPasswordVisible = false
    @State private var isNewPasswordVisible = false
    @State private var isConfirmNewPasswordVisible = false
    
    @State private var isSavingEmail = false
    @State private var isSavingPassword = false
    
    @State private var emailMessage: (String, Bool)?
    @State private var passwordMessage: (String, Bool)?
    
    @State private var isResendingConfirmation = false
    
    var body: some View {
        List {
            // Email verification banner
            if !authManager.isEmailConfirmed {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(.orange)
                            Text("Email not verified")
                                .font(.subheadline.weight(.semibold))
                        }
                        Text("Check your inbox for a confirmation link, or resend it below.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        
                        Button {
                            resendConfirmation()
                        } label: {
                            if isResendingConfirmation {
                                ProgressView().scaleEffect(0.8)
                            } else {
                                Text("Resend Confirmation Email")
                                    .font(.subheadline.weight(.semibold))
                            }
                        }
                        .disabled(isResendingConfirmation)
                    }
                }
            }
            
            // Username (read-only)
            Section {
                LabeledContent("Username", value: authManager.currentUser?.username ?? "—")
            } footer: {
                Text("Your username is your public identity and cannot be changed.")
            }
            
            // Email
            Section {
                TextField("Email address", text: $emailInput)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .autocapitalization(.none)
                    .autocorrectionDisabled()
                
                if let (msg, isErr) = emailMessage {
                    Text(msg)
                        .font(.caption)
                        .foregroundStyle(isErr ? .red : .green)
                }
                
                Button {
                    saveEmail()
                } label: {
                    HStack {
                        Spacer()
                        if isSavingEmail {
                            ProgressView()
                                .scaleEffect(0.8)
                                .tint(.white)
                        } else {
                            Text("Update Email")
                                .fontWeight(.semibold)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 4)
                }
                .disabled(isSavingEmail || !isEmailChanged || !(authManager.currentUser?.canChangeEmail ?? true))
                .listRowBackground(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(isEmailChanged ? Color.accentColor : Color.accentColor.opacity(0.3))
                )
                .foregroundStyle(.white)
            } header: {
                Text("Email")
            } footer: {
                if let user = authManager.currentUser, !user.canChangeEmail {
                    Text("Can be changed again in \(user.daysUntilEmailChange) day\(user.daysUntilEmailChange == 1 ? "" : "s").")
                        .foregroundStyle(.orange)
                } else {
                    Text("A confirmation link will be sent to the new email. Can be changed once every 30 days.")
                }
            }
            
            // Change Password
            Section {
                passwordField(
                    "Current Password",
                    text: $currentPassword,
                    isVisible: $isCurrentPasswordVisible,
                    contentType: .password
                )
                
                passwordField(
                    "New Password",
                    text: $newPassword,
                    isVisible: $isNewPasswordVisible,
                    contentType: .newPassword
                )
                
                passwordField(
                    "Confirm New Password",
                    text: $confirmNewPassword,
                    isVisible: $isConfirmNewPasswordVisible,
                    contentType: .newPassword
                )
                
                if let (msg, isErr) = passwordMessage {
                    Text(msg)
                        .font(.caption)
                        .foregroundStyle(isErr ? .red : .green)
                }
                
                Button {
                    savePassword()
                } label: {
                    HStack {
                        Spacer()
                        if isSavingPassword {
                            ProgressView()
                                .scaleEffect(0.8)
                                .tint(.white)
                        } else {
                            Text("Update Password")
                                .fontWeight(.semibold)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 4)
                }
                .disabled(isSavingPassword || !isPasswordFormValid)
                .listRowBackground(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(isPasswordFormValid ? Color.accentColor : Color.accentColor.opacity(0.3))
                )
                .foregroundStyle(.white)
            } header: {
                Text("Change Password")
            } footer: {
                if !newPassword.isEmpty && newPassword.count < 8 {
                    Text("New password must be at least 8 characters.")
                        .foregroundStyle(.red)
                } else if !confirmNewPassword.isEmpty && newPassword != confirmNewPassword {
                    Text("Passwords do not match.")
                        .foregroundStyle(.red)
                } else {
                    Text("Enter your current password and a new password (minimum 8 characters).")
                }
            }
        }
        .navigationTitle("Account")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            emailInput = authManager.currentUser?.email ?? ""
        }
    }
    
    private var isEmailChanged: Bool {
        let trimmed = emailInput.trimmingCharacters(in: .whitespaces).lowercased()
        return trimmed.contains("@") && trimmed != (authManager.currentUser?.email ?? "")
    }
    
    private var isPasswordFormValid: Bool {
        !currentPassword.isEmpty && newPassword.count >= 8 && newPassword == confirmNewPassword
    }
    
    // MARK: - Actions
    
    private func saveEmail() {
        let trimmed = emailInput.trimmingCharacters(in: .whitespaces).lowercased()
        guard trimmed.contains("@") else { return }
        
        isSavingEmail = true
        emailMessage = nil
        Task {
            do {
                try await authManager.changeEmail(newEmail: trimmed)
                emailMessage = ("Confirmation link sent to \(trimmed).", false)
            } catch {
                emailMessage = (error.localizedDescription, true)
            }
            isSavingEmail = false
        }
    }
    
    private func savePassword() {
        guard !currentPassword.isEmpty, newPassword.count >= 8, newPassword == confirmNewPassword else { return }
        
        isSavingPassword = true
        passwordMessage = nil
        Task {
            do {
                try await authManager.changePassword(currentPassword: currentPassword, newPassword: newPassword)
                currentPassword = ""
                newPassword = ""
                confirmNewPassword = ""
                isCurrentPasswordVisible = false
                isNewPasswordVisible = false
                isConfirmNewPasswordVisible = false
                passwordMessage = ("Password updated successfully.", false)
            } catch {
                passwordMessage = (error.localizedDescription, true)
            }
            isSavingPassword = false
        }
    }
    
    private func resendConfirmation() {
        isResendingConfirmation = true
        Task {
            do {
                try await authManager.resendConfirmationEmail()
            } catch {}
            isResendingConfirmation = false
        }
    }

    private func passwordField(
        _ placeholder: String,
        text: Binding<String>,
        isVisible: Binding<Bool>,
        contentType: UITextContentType
    ) -> some View {
        HStack {
            Group {
                if isVisible.wrappedValue {
                    TextField(placeholder, text: text)
                } else {
                    SecureField(placeholder, text: text)
                }
            }
            .textContentType(contentType)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()

            PasswordVisibilityButton(isVisible: isVisible)
        }
    }
}

#Preview {
    ProfileView()
        .environmentObject(AuthManager.shared)
        .environmentObject(AppState())
}
