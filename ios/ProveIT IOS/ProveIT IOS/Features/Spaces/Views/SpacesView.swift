import SwiftUI
import UIKit

struct SpacesView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var authManager: AuthManager
    @StateObject private var viewModel = SpacesViewModel()
    @State private var showingCreateSpace = false
    @State private var showingSpacesTerms = false
    @State private var showingSpacesAccountRequiredAlert = false
    @State private var navigationPath: [UserSpace.ID] = []
    @State private var toastMessage: String?

    private let columns = [
        GridItem(.adaptive(minimum: 148), spacing: Theme.Spacing.md)
    ]

    var body: some View {
        NavigationStack(path: $navigationPath) {
            VStack(spacing: 0) {
                header

                if viewModel.spaces.isEmpty {
                    emptyState
                } else {
                    ScrollView {
                        LazyVGrid(columns: columns, alignment: .leading, spacing: Theme.Spacing.md) {
                            ForEach(viewModel.spaces) { space in
                                NavigationLink(value: space.id) {
                                    SpaceFolderTile(space: space)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(Theme.Spacing.md)
                    }
                }
            }
            .navigationDestination(for: UserSpace.ID.self) { spaceID in
                if viewModel.space(withID: spaceID) != nil {
                    SpaceDetailView(
                        viewModel: viewModel,
                        spaceID: spaceID,
                        showToast: showToast
                    )
                }
            }
            .sheet(isPresented: $showingCreateSpace) {
                CreateSpaceView { name in
                    if let space = viewModel.createSpace(name: name) {
                        navigationPath = [space.id]
                    }
                    showingCreateSpace = false
                }
            }
            .sheet(isPresented: $showingSpacesTerms) {
                SpacesTermsView {
                    showingSpacesTerms = false
                    appState.activateSpaces()
                }
            }
            .alert("Verified account required", isPresented: $showingSpacesAccountRequiredAlert) {
                Button("Not Now", role: .cancel) {}
            } message: {
                Text("You must create a fully verified account before you can activate Spaces.")
            }
            .overlay(alignment: .top) {
                if let toastMessage {
                    ToastBanner(message: toastMessage)
                        .padding(.top, Theme.Spacing.sm)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
            .animation(Theme.Animation.normal, value: toastMessage)
            .onChange(of: appState.pendingSpaceInviteToken, initial: true) { _, token in
                guard let token else { return }
                let space = viewModel.acceptInvite(token: token)
                navigationPath = [space.id]
                appState.clearPendingSpaceInvite(token: token)
            }
        }
    }

    private var header: some View {
        HStack(alignment: .center) {
            Text("Spaces")
                .font(Theme.Typography.title)
                .foregroundStyle(Theme.Colors.textPrimary)

            Spacer()

            if appState.isSpacesActivated {
                Button {
                    showingCreateSpace = true
                } label: {
                    Label("New Space", systemImage: "folder.badge.plus")
                }
                .buttonStyle(.bordered)
                .controlSize(.regular)
            } else {
                Button {
                    requestSpacesActivation()
                } label: {
                    HStack(spacing: Theme.Spacing.xs) {
                        Image(systemName: "folder.badge.plus")
                        Text("Activate Spaces")
                    }
                    .frame(minWidth: 118)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.regular)
                .tint(Color.accentColor)
            }
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.top, Theme.Spacing.sm)
        .padding(.bottom, Theme.Spacing.xs)
        .background(Theme.Colors.background)
    }

    private var emptyState: some View {
        VStack {
            Spacer()

            ContentUnavailableView {
                Label("No Spaces", systemImage: "folder")
            } description: {
                Text("Create a project folder for shared captures.")
            } actions: {
                if appState.isSpacesActivated {
                    Button("Create Space") {
                        showingCreateSpace = true
                    }
                    .buttonStyle(.borderedProminent)
                }
            }

            Spacer()
        }
    }

    private func requestSpacesActivation() {
        if authManager.isAnonymous {
            showingSpacesAccountRequiredAlert = true
        } else {
            showingSpacesTerms = true
        }
    }

    private func showToast(_ message: String) {
        toastMessage = message
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            if toastMessage == message {
                toastMessage = nil
            }
        }
    }
}

private struct SpaceFolderTile: View {
    let space: UserSpace

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            HStack(alignment: .top) {
                Image(systemName: "folder.fill")
                    .font(.system(size: 38))
                    .foregroundStyle(Theme.Colors.brandYellow)

                Spacer()

                if space.isFrozen {
                    Image(systemName: "snowflake")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.blue)
                        .accessibilityLabel("Frozen")
                }
            }

            Text(space.name)
                .font(.headline)
                .foregroundStyle(Theme.Colors.textPrimary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(minHeight: 40, alignment: .topLeading)

            Label(space.visibility.title, systemImage: "globe")
                .font(.caption)
                .foregroundStyle(Theme.Colors.textSecondary)
        }
        .padding(Theme.Spacing.md)
        .frame(maxWidth: .infinity, minHeight: 136, alignment: .topLeading)
        .background(Theme.Colors.secondaryBackground)
        .clipShape(RoundedRectangle(cornerRadius: Theme.CornerRadius.sm, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

private struct CreateSpaceView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var showingPrivateComingSoon = false

    let onCreate: (String) -> Void

    private var canCreate: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Space") {
                    TextField("Name", text: $name)
                        .textInputAutocapitalization(.words)
                        .submitLabel(.done)
                }

                Section {
                    Button {
                        showingPrivateComingSoon = true
                    } label: {
                        VisibilityControlTile()
                    }
                    .buttonStyle(.plain)
                }
            }
            .navigationTitle("New Space")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        dismiss()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        onCreate(name)
                    }
                    .disabled(!canCreate)
                }
            }
            .alert("Private Spaces are coming soon", isPresented: $showingPrivateComingSoon) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("New spaces are public by default while private membership controls are being built.")
            }
        }
    }
}

private struct VisibilityControlTile: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            HStack {
                Text("Visibility")
                    .font(.body)
                    .foregroundStyle(Theme.Colors.textPrimary)

                Spacer()

                DisabledToggleView()
            }

            HStack(alignment: .top, spacing: Theme.Spacing.md) {
                Image(systemName: "globe")
                    .frame(width: 26)
                    .foregroundStyle(Color.accentColor)

                VStack(alignment: .leading, spacing: Theme.Spacing.xxxs) {
                    Text("Public")
                        .foregroundStyle(Theme.Colors.textPrimary)

                    Text("Anyone with the link can view shared captures.")
                        .font(.caption)
                        .foregroundStyle(Theme.Colors.textSecondary)

                    Text("Private spaces are coming soon.")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.Colors.textSecondary)
                }

                Spacer()
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Visibility, public. Private spaces are coming soon.")
    }
}

private struct DisabledToggleView: View {
    var body: some View {
        ZStack(alignment: .leading) {
            Capsule()
                .fill(Color(.systemGray5))
                .frame(width: 52, height: 32)

            Circle()
                .fill(Color(.systemGray3))
                .frame(width: 28, height: 28)
                .padding(.leading, 2)
        }
        .accessibilityLabel("Private coming soon")
    }
}

private struct SpaceDetailView: View {
    @ObservedObject var viewModel: SpacesViewModel
    let spaceID: UserSpace.ID
    let showToast: (String) -> Void

    @State private var showingShareSheet = false
    @State private var shareItems: [Any] = []
    @State private var isPreparingInvite = false

    var body: some View {
        Group {
            if let space = viewModel.space(withID: spaceID) {
                List {
                    Section {
                        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                            Image(systemName: "folder.fill")
                                .font(.system(size: 48))
                                .foregroundStyle(Theme.Colors.brandYellow)

                            Text(space.name)
                                .font(Theme.Typography.title2)
                                .foregroundStyle(Theme.Colors.textPrimary)

                            Label(space.visibility.title, systemImage: "globe")
                                .font(.subheadline)
                                .foregroundStyle(Theme.Colors.textSecondary)
                        }
                        .padding(.vertical, Theme.Spacing.xs)
                    }

                    Section("Actions") {
                        Button {
                            invite(to: space)
                        } label: {
                            HStack {
                                Label(
                                    isPreparingInvite ? "Preparing Invite" : "Invite",
                                    systemImage: isPreparingInvite ? "checkmark.circle.fill" : "person.badge.plus"
                                )
                                Spacer()
                                if isPreparingInvite {
                                    ProgressView()
                                }
                            }
                        }
                        .disabled(isPreparingInvite)
                        .animation(Theme.Animation.fast, value: isPreparingInvite)

                        Button {
                            guard let updatedSpace = viewModel.toggleFrozen(spaceID: space.id) else { return }
                            showToast(updatedSpace.isFrozen ? "Space frozen. Existing participants cannot add new captures." : "Space unfrozen. Participants can add captures again.")
                        } label: {
                            Label(space.isFrozen ? "Unfreeze" : "Freeze", systemImage: space.isFrozen ? "play.circle" : "pause.circle")
                        }
                    }

                    Section("Captures") {
                        ContentUnavailableView {
                            Label("No Captures", systemImage: "photo.on.rectangle")
                        } description: {
                            Text(space.isFrozen ? "This space is frozen." : "Captures added to this project will appear here.")
                        }
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                    }
                }
                .navigationTitle(space.name)
                .navigationBarTitleDisplayMode(.inline)
                .sheet(isPresented: $showingShareSheet) {
                    ShareSheet(items: shareItems)
                }
            } else {
                ContentUnavailableView("Space unavailable", systemImage: "folder.badge.questionmark")
            }
        }
    }

    private func invite(to space: UserSpace) {
        let inviteURL = viewModel.inviteURL(for: space)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        UIPasteboard.general.string = inviteURL.absoluteString
        shareItems = [inviteURL]
        isPreparingInvite = true
        showToast("Invitation link copied to clipboard")

        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(350))
            showingShareSheet = true
            isPreparingInvite = false
        }
    }
}

private struct ToastBanner: View {
    let message: String

    var body: some View {
        Text(message)
            .font(.subheadline.weight(.semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(Color.white)
            .padding(.horizontal, Theme.Spacing.md)
            .padding(.vertical, Theme.Spacing.sm)
            .background(Color.black.opacity(0.82), in: Capsule())
            .padding(.horizontal, Theme.Spacing.md)
            .accessibilityAddTraits(.isStaticText)
    }
}

#Preview {
    SpacesView()
        .environmentObject(AppState())
        .environmentObject(AuthManager.shared)
}
