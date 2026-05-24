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
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var authManager: AuthManager
    @ObservedObject var viewModel: SpacesViewModel
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    let spaceID: UserSpace.ID
    let showToast: (String) -> Void

    @State private var showingShareSheet = false
    @State private var shareItems: [Any] = []
    @State private var isPreparingInvite = false
    @State private var selectedCaptureID: String?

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
                        let captures = spaceCaptures(for: space)

                        if captures.isEmpty {
                            ContentUnavailableView {
                                Label("No Captures", systemImage: "photo.on.rectangle")
                            } description: {
                                Text(space.isFrozen ? "This space is frozen." : "Captures added to this project will appear here.")
                            }
                            .frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                        } else {
                            ForEach(captures) { capture in
                                Button {
                                    selectedCaptureID = capture.id
                                } label: {
                                    SpaceCaptureRow(capture: capture, captureStore: captureStore)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .navigationTitle(space.name)
                .navigationBarTitleDisplayMode(.inline)
                .sheet(isPresented: $showingShareSheet) {
                    ShareSheet(items: shareItems)
                }
                .sheet(item: $selectedCaptureID) { captureID in
                    LocalCaptureDetailView(
                        initialCaptureId: captureID,
                        captures: spaceCaptures(for: space)
                    )
                    .environmentObject(appState)
                    .environmentObject(authManager)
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

    private func spaceCaptures(for space: UserSpace) -> [LocalCapture] {
        let capturesByID = Dictionary(uniqueKeysWithValues: captureStore.captures.map { ($0.id, $0) })
        return space.captureIDs.compactMap { capturesByID[$0] }
    }
}

private struct SpaceCaptureRow: View {
    let capture: LocalCapture
    let captureStore: LocalCaptureStore

    @State private var thumbnail: UIImage?

    var body: some View {
        HStack(spacing: Theme.Spacing.md) {
            ZStack {
                RoundedRectangle(cornerRadius: Theme.CornerRadius.xs, style: .continuous)
                    .fill(Color(.systemGray5))

                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .clipShape(RoundedRectangle(cornerRadius: Theme.CornerRadius.xs, style: .continuous))
                } else if capture.isVideo {
                    Image(systemName: "video.fill")
                        .foregroundStyle(Theme.Colors.textSecondary)
                } else {
                    Image(systemName: "photo")
                        .foregroundStyle(Theme.Colors.textSecondary)
                }
            }
            .frame(width: 56, height: 56)
            .clipped()

            VStack(alignment: .leading, spacing: Theme.Spacing.xxxs) {
                Text(capture.capturedAt, style: .date)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.Colors.textPrimary)

                HStack(spacing: Theme.Spacing.sm) {
                    Label(capture.status.displayName, systemImage: capture.status.iconName)
                    if let duration = capture.durationFormatted {
                        Label(duration, systemImage: "clock")
                    }
                }
                .font(.caption)
                .foregroundStyle(Theme.Colors.textSecondary)
            }

            Spacer()

            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .task(id: capture.id) {
            thumbnail = await captureStore.loadThumbnail(for: capture)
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
