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
    
    var body: some View {
        NavigationStack {
            List {
                // Anonymous upgrade banner
                if authManager.isAnonymous {
                    Section {
                        anonymousUpgradeBanner
                    }
                }
                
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
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) {
                    deleteAccount()
                }
            } message: {
                Text("This will permanently delete your account and all captures. This action cannot be undone.")
            }
            .sheet(isPresented: $showingUpgradeSheet) {
                UpgradeAccountView()
                    .environmentObject(authManager)
            }
        }
        .task {
            await viewModel.loadStats()
        }
    }
    
    // MARK: - Anonymous Upgrade Banner
    
    private var anonymousUpgradeBanner: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "person.crop.circle.badge.plus")
                    .font(.title2)
                    .foregroundStyle(Color.accentColor)
                
                Text("Create an Account")
                    .font(.headline)
            }
            
            VStack(alignment: .leading, spacing: 6) {
                benefitRow("Your identity shown on verification pages")
                benefitRow("Link captures to your profile")
                benefitRow("Access your captures on any device")
            }
            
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
    
    private func benefitRow(_ text: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "checkmark.circle.fill")
                .font(.caption)
                .foregroundStyle(.green)
            Text(text)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }
    
    // MARK: - Profile Header
    
    private var profileHeader: some View {
        HStack(spacing: Theme.Spacing.md) {
            AvatarView(
                displayName: authManager.isAnonymous ? nil : authManager.currentUser?.displayName,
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
                    Text(authManager.currentUser?.displayNameOrEmail ?? "User")
                        .font(Theme.Typography.title3)
                    Text(authManager.currentUser?.email ?? "")
                        .font(Theme.Typography.subheadline)
                        .foregroundStyle(Theme.Colors.textSecondary)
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
            NavigationLink {
                NotificationSettingsView()
            } label: {
                Label("Notifications", systemImage: "bell")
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
            
            Link(destination: URL(string: "https://proveit.app/privacy")!) {
                Label("Privacy Policy", systemImage: "doc.text")
            }
            
            Link(destination: URL(string: "https://proveit.app/terms")!) {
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
                Button {
                    showingUpgradeSheet = true
                } label: {
                    Label("Create Account", systemImage: "person.crop.circle.badge.plus")
                }
                
                Button(role: .destructive) {
                    showingLogoutAlert = true
                } label: {
                    Label("Reset App", systemImage: "arrow.counterclockwise")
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
        isDeleting = true
        
        Task {
            do {
                _ = try await APIClient.shared.request(
                    .deleteAccount,
                    responseType: EmptyResponse.self
                )
                
                await authManager.logout()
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
        } catch {
            print("Failed to load profile stats: \(error)")
        }
        
        isLoading = false
    }
}

// MARK: - Settings Views

struct NotificationSettingsView: View {
    @AppStorage("pushNotifications") private var pushNotifications = true
    @AppStorage("emailNotifications") private var emailNotifications = false
    
    var body: some View {
        List {
            Toggle("Push Notifications", isOn: $pushNotifications)
            Toggle("Email Notifications", isOn: $emailNotifications)
        }
        .navigationTitle("Notifications")
    }
}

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
                    Text("When enabled, your display name will appear as the author on the public verification page. You can override this per capture.")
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
                Text("System").tag(0)
                Text("Light").tag(1)
                Text("Dark").tag(2)
            }
            .onChange(of: selectedTheme) { _, newValue in
                switch newValue {
                case 1:
                    appState.colorScheme = .light
                case 2:
                    appState.colorScheme = .dark
                default:
                    appState.colorScheme = nil
                }
            }
        }
        .navigationTitle("Appearance")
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

#Preview {
    ProfileView()
        .environmentObject(AuthManager.shared)
        .environmentObject(AppState())
}

