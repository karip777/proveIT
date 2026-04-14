import SwiftUI
import Combine

/// User profile view
struct ProfileView: View {
    @EnvironmentObject var authManager: AuthManager
    @EnvironmentObject var appState: AppState
    @StateObject private var viewModel = ProfileViewModel()
    @State private var showingLogoutAlert = false
    @State private var showingDeleteAccountAlert = false
    @State private var showingUpgradeSheet = false
    @State private var isDeleting = false
    @State private var deletePassword = ""

    private var statsLoadTaskKey: String {
        guard !authManager.isLoading else { return "auth-loading" }
        return authManager.accessToken ?? "no-token"
    }
    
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
                await viewModel.loadStats()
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
            .alert("Delete Account", isPresented: $showingDeleteAccountAlert) {
                SecureField("Enter your password", text: $deletePassword)
                Button("Cancel", role: .cancel) {
                    deletePassword = ""
                }
                Button("Delete", role: .destructive) {
                    deleteAccount()
                }
            } message: {
                Text("Your verified captures will remain publicly viewable, but your name will be removed. Local captures on this device will be deleted. This action cannot be undone.")
            }
            .sheet(isPresented: $showingUpgradeSheet) {
                UpgradeAccountView()
                    .environmentObject(authManager)
            }
        }
        .task(id: statsLoadTaskKey) {
            guard !authManager.isLoading, authManager.isAuthenticated else { return }
            await viewModel.loadStats()
        }
        .onChange(of: appState.selectedTab) { _, tab in
            guard tab == .profile, !authManager.isLoading, authManager.isAuthenticated else { return }
            Task {
                await viewModel.loadStats()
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
                if viewModel.isLoading {
                    ProgressView()
                        .scaleEffect(0.8)
                } else {
                    Text("\(viewModel.verifiedCaptures)")
                }
            }

            LabeledContent("Remaining Photos", value: viewModel.photoQuotaText)
            LabeledContent("Remaining Videos", value: viewModel.videoQuotaText)
            LabeledContent("Quota Window", value: viewModel.windowText)
            LabeledContent("Remaining Video Recording Time", value: viewModel.remainingVideoRecordingTimeText)

            if let nextPhotoResetText = viewModel.nextPhotoResetText {
                LabeledContent("Next Photo Slot", value: nextPhotoResetText)
            }

            if let nextVideoResetText = viewModel.nextVideoResetText {
                LabeledContent("Next Video Slot", value: nextVideoResetText)
            }
            
            LabeledContent("Member Since", value: memberSince)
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
            
            NavigationLink {
                HelpView()
            } label: {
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
        
        guard !password.isEmpty else {
            appState.showError("Password is required to delete your account.")
            return
        }
        
        isDeleting = true
        
        Task {
            do {
                _ = try await APIClient.shared.request(
                    .deleteAccount(password: password),
                    responseType: EmptyResponse.self
                )
                
                LocalCaptureStore.shared.clearAllCaptures()
                await authManager.logout()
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
}

// MARK: - Profile View Model

@MainActor
final class ProfileViewModel: ObservableObject {
    @Published private(set) var totalCaptures = 0
    @Published private(set) var verifiedCaptures = 0
    @Published private(set) var quota: CaptureQuotaSummary?
    @Published private(set) var isLoading = false
    
    private let apiClient = APIClient.shared
    
    func loadStats() async {
        isLoading = true
        
        do {
            let response = try await apiClient.request(
                .getProfile,
                responseType: UserProfileResponse.self
            )
            
            totalCaptures = response.stats?.totalCaptures ?? 0
            verifiedCaptures = response.stats?.verifiedCaptures ?? 0
            quota = response.stats?.quota
        } catch {
            #if DEBUG
            print("Failed to load profile stats: \(error)")
            #endif
        }
        
        isLoading = false
    }

    var photoQuotaText: String {
        guard let quota else { return "--" }
        return "\(quota.photos.remaining) / \(quota.photos.limit)"
    }

    var videoQuotaText: String {
        guard let quota else { return "--" }
        return "\(quota.videos.remaining) / \(quota.videos.limit)"
    }

    var windowText: String {
        guard let quota else { return "--" }
        return "Rolling \(quota.windowDays) days"
    }

    var remainingVideoRecordingTimeText: String {
        guard let quota else { return "--" }
        return formatDuration(seconds: quota.videos.remaining * quota.maxVideoDurationSeconds)
    }

    var nextPhotoResetText: String? {
        formattedResetText(for: quota?.photos)
    }

    var nextVideoResetText: String? {
        formattedResetText(for: quota?.videos)
    }

    private func formattedResetText(for snapshot: MediaQuotaSnapshot?) -> String? {
        guard let snapshot, snapshot.used > 0, let nextResetAt = snapshot.nextResetAt else { return nil }
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter.string(from: nextResetAt)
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
}

// MARK: - Settings Views

struct PrivacySettingsView: View {
    @EnvironmentObject var authManager: AuthManager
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
                Link(destination: URL(string: "mailto:support@proveit.app")!) {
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
                SecureField("Current Password", text: $currentPassword)
                    .textContentType(.password)
                
                SecureField("New Password", text: $newPassword)
                    .textContentType(.newPassword)
                
                SecureField("Confirm New Password", text: $confirmNewPassword)
                    .textContentType(.newPassword)
                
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
}

#Preview {
    ProfileView()
        .environmentObject(AuthManager.shared)
        .environmentObject(AppState())
}
