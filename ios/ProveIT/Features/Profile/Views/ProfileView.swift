import SwiftUI

/// User profile view
struct ProfileView: View {
    @EnvironmentObject var authManager: AuthManager
    @State private var showingLogoutAlert = false
    @State private var showingDeleteAccountAlert = false
    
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
            }
            .navigationTitle("Profile")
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
                    // TODO: Implement account deletion
                }
            } message: {
                Text("This will permanently delete your account and all captures. This action cannot be undone.")
            }
        }
    }
    
    // MARK: - Profile Header
    
    private var profileHeader: some View {
        HStack(spacing: 16) {
            // Avatar
            ZStack {
                Circle()
                    .fill(Color.accentColor.gradient)
                    .frame(width: 72, height: 72)
                
                Text(authManager.currentUser?.initials ?? "?")
                    .font(.title)
                    .fontWeight(.semibold)
                    .foregroundColor(.white)
            }
            
            VStack(alignment: .leading, spacing: 4) {
                Text(authManager.currentUser?.displayNameOrEmail ?? "User")
                    .font(.title3)
                    .fontWeight(.semibold)
                
                Text(authManager.currentUser?.email ?? "")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            
            Spacer()
        }
        .padding(.vertical, 8)
    }
    
    // MARK: - Stats Section
    
    private var statsSection: some View {
        Group {
            LabeledContent("Total Captures", value: "0")
            LabeledContent("Verified", value: "0")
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
            Button(role: .destructive) {
                showingLogoutAlert = true
            } label: {
                Label("Log Out", systemImage: "rectangle.portrait.and.arrow.right")
            }
            
            Button(role: .destructive) {
                showingDeleteAccountAlert = true
            } label: {
                Label("Delete Account", systemImage: "trash")
            }
        }
    }
}

// MARK: - Settings Views (Placeholders)

struct NotificationSettingsView: View {
    var body: some View {
        List {
            Toggle("Push Notifications", isOn: .constant(true))
            Toggle("Email Notifications", isOn: .constant(false))
        }
        .navigationTitle("Notifications")
    }
}

struct PrivacySettingsView: View {
    var body: some View {
        List {
            Toggle("Include Location", isOn: .constant(true))
            Toggle("Analytics", isOn: .constant(true))
        }
        .navigationTitle("Privacy")
    }
}

struct AppearanceSettingsView: View {
    var body: some View {
        List {
            Picker("Theme", selection: .constant(0)) {
                Text("System").tag(0)
                Text("Light").tag(1)
                Text("Dark").tag(2)
            }
        }
        .navigationTitle("Appearance")
    }
}

struct HelpView: View {
    var body: some View {
        List {
            Section("FAQs") {
                Text("How does verification work?")
                Text("Why can't I upload from gallery?")
                Text("How is my data protected?")
            }
            
            Section("Contact") {
                Link("Email Support", destination: URL(string: "mailto:support@proveit.app")!)
            }
        }
        .navigationTitle("Help & Support")
    }
}

#Preview {
    ProfileView()
        .environmentObject(AuthManager.shared)
}

