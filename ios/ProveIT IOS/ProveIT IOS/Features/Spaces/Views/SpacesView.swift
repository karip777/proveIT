import SwiftUI
import UIKit
import AVKit

struct SpacesView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var authManager: AuthManager
    @StateObject private var viewModel = SpacesViewModel.shared
    @State private var showingCreateSpace = false
    @State private var showingSpacesTerms = false
    @State private var showingSpacesAccountRequiredAlert = false
    @State private var showingUpgradeSheet = false
    @State private var navigationPath: [UserSpace.ID] = []
    @State private var toastMessage: String?
    @State private var isJoiningPendingInvite = false

    private let columns = [
        GridItem(.adaptive(minimum: 148), spacing: Theme.Spacing.md)
    ]

    var body: some View {
        NavigationStack(path: $navigationPath) {
            VStack(spacing: 0) {
                header

                if viewModel.spaces.isEmpty {
                    ScrollView {
                        emptyState
                            .frame(maxWidth: .infinity, minHeight: 420)
                    }
                    .refreshable {
                        viewModel.refreshRemoteSpacesInBackground()
                    }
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
                    .refreshable {
                        viewModel.refreshRemoteSpacesInBackground()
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
                    if let space = await viewModel.createSpaceRemotely(
                        name: name,
                        creatorUserID: authManager.currentUser?.id,
                        canCreate: canCreateSpaces
                    ) {
                        navigationPath = [space.id]
                        return true
                    }
                    showToast("Could not create space. Please try again.")
                    return false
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
                Button("Create Account") {
                    showingUpgradeSheet = true
                }
            } message: {
                Text("You must create a fully verified account before you can activate Spaces.")
            }
            .sheet(isPresented: $showingUpgradeSheet) {
                UpgradeAccountView()
                    .environmentObject(authManager)
            }
            .overlay(alignment: .top) {
                if let toastMessage {
                    ToastBanner(message: toastMessage)
                        .padding(.top, Theme.Spacing.sm)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
            .animation(Theme.Animation.normal, value: toastMessage)
            .task(id: pendingInviteProcessingID) {
                await openPendingSpaceInviteIfReady()
            }
            .task(id: authManager.currentUser?.id) {
                viewModel.setCurrentUserID(authManager.currentUser?.id)
                if appState.pendingSpaceInviteToken == nil {
                    viewModel.refreshRemoteSpacesInBackground()
                }
            }
            .onAppear {
                if appState.pendingSpaceInviteToken == nil {
                    viewModel.refreshRemoteSpacesInBackground()
                }
            }
        }
    }

    private var pendingInviteProcessingID: String {
        [
            appState.pendingSpaceInviteToken ?? "none",
            authManager.currentUser?.id ?? "no-user",
            authManager.isAuthenticated ? "authenticated" : "unauthenticated",
            authManager.isLoading ? "loading" : "ready"
        ].joined(separator: ":")
    }

    @MainActor
    private func openPendingSpaceInviteIfReady() async {
        guard let token = appState.pendingSpaceInviteToken,
              authManager.isAuthenticated,
              authManager.currentUser != nil,
              !authManager.isLoading,
              !isJoiningPendingInvite else {
            return
        }

        if let existingSpace = viewModel.space(inviteToken: token) {
            navigationPath = [existingSpace.id]
            appState.clearPendingSpaceInvite(token: token)
            return
        }

        guard appState.claimPendingSpaceInviteAttempt(token: token) else { return }

        let invite = appState.pendingSpaceInvite ?? SpaceInvitePayload(token: token)
        isJoiningPendingInvite = true
        defer { isJoiningPendingInvite = false }

        do {
            let space = try await viewModel.acceptInviteRemotelyOrThrow(invite)
            navigationPath = [space.id]
            appState.clearPendingSpaceInvite(token: token)
        } catch APIError.notFound {
            appState.clearPendingSpaceInvite(token: token)
            showToast("This space invite is no longer available.")
        } catch {
            showToast("Could not join space. We'll retry when you reopen the app.")
        }
    }

    private var header: some View {
        HStack(alignment: .center) {
            HStack(spacing: Theme.Spacing.xs) {
                Text("Spaces")
                    .font(Theme.Typography.title)
                    .foregroundStyle(Theme.Colors.textPrimary)

                if viewModel.isRefreshing || isJoiningPendingInvite {
                    ProgressView()
                        .scaleEffect(0.8)
                        .accessibilityLabel(isJoiningPendingInvite ? "Joining Space" : "Refreshing Spaces")
                }
            }

            Spacer()

            if canCreateSpaces {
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
                            .fontWeight(.semibold)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    }
                    .frame(minWidth: 130)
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
                if canCreateSpaces {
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

    private var canCreateSpaces: Bool {
        appState.isSpacesActivated && !authManager.isAnonymous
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
    @State private var isCreating = false

    let onCreate: (String) async -> Bool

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
                    Button {
                        Task {
                            guard !isCreating else { return }
                            isCreating = true
                            let didCreate = await onCreate(name)
                            isCreating = false
                            if didCreate {
                                dismiss()
                            }
                        }
                    } label: {
                        HStack(spacing: Theme.Spacing.xs) {
                            if isCreating {
                                ProgressView()
                            }
                            Text(isCreating ? "Creating" : "Create")
                        }
                    }
                    .disabled(!canCreate || isCreating)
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
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var viewModel: SpacesViewModel
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    let spaceID: UserSpace.ID
    let showToast: (String) -> Void

    @State private var showingShareSheet = false
    @State private var shareItems: [Any] = []
    @State private var isPreparingInvite = false
    @State private var selectedCaptureID: String?
    @State private var selectedSharedCapture: SpaceSharedCapture?
    @State private var publicVerifications: [String: PublicVerification] = [:]
    @State private var loadingVerificationIDs: Set<String> = []
    @State private var showingDeleteConfirmation = false
    @State private var isDeletingSpace = false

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

                    if viewModel.canManage(space, currentUserID: authManager.currentUser?.id) {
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
                                Task {
                                    guard !viewModel.isFreezing(space.id) else { return }
                                    guard let updatedSpace = await viewModel.toggleFrozenRemotely(spaceID: space.id) else { return }
                                    showToast(updatedSpace.isFrozen ? "Space frozen. Existing participants cannot add new captures." : "Space unfrozen. Participants can add captures again.")
                                }
                            } label: {
                                HStack {
                                    Label(
                                        viewModel.isFreezing(space.id) ? "Updating" : (space.isFrozen ? "Unfreeze" : "Freeze"),
                                        systemImage: space.isFrozen ? "play.circle" : "pause.circle"
                                    )
                                    Spacer()
                                    if viewModel.isFreezing(space.id) {
                                        ProgressView()
                                    }
                                }
                            }
                            .disabled(viewModel.isFreezing(space.id))

                            Button(role: .destructive) {
                                showingDeleteConfirmation = true
                            } label: {
                                HStack {
                                    Label(isDeletingSpace ? "Deleting Space" : "Delete Space", systemImage: "trash")
                                    Spacer()
                                    if isDeletingSpace {
                                        ProgressView()
                                    }
                                }
                            }
                            .disabled(isDeletingSpace)
                        }
                    }

                    Section("Captures") {
                        let captures = spaceCaptureItems(for: space)

                        if captures.isEmpty {
                            ContentUnavailableView {
                                Label("No Captures", systemImage: "photo.on.rectangle")
                            } description: {
                                Text(space.isFrozen ? "This space is frozen." : "Captures added to this project will appear here.")
                            }
                            .frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                        } else {
                            ForEach(captures) { item in
                                switch item {
                                case .local(let capture):
                                    Button {
                                        selectedCaptureID = capture.id
                                    } label: {
                                        SpaceCaptureRow(capture: capture, captureStore: captureStore)
                                    }
                                    .buttonStyle(.plain)
                                case .shared(let sharedCapture):
                                    Button {
                                        selectedSharedCapture = sharedCapture
                                    } label: {
                                        SharedSpaceCaptureRow(
                                            capture: sharedCapture,
                                            verification: publicVerifications[sharedCapture.verificationId],
                                            isLoading: loadingVerificationIDs.contains(sharedCapture.verificationId)
                                        )
                                    }
                                    .buttonStyle(.plain)
                                    .task(id: sharedCapture.verificationId) {
                                        await loadSharedVerification(for: sharedCapture)
                                    }
                                }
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
                        captures: localSpaceCaptures(for: space),
                        spaceComment: space.captureComments[captureID]
                    )
                    .environmentObject(appState)
                    .environmentObject(authManager)
                }
                .sheet(item: $selectedSharedCapture) { capture in
                    SharedCaptureDetailView(
                        capture: capture,
                        initialVerification: publicVerifications[capture.verificationId]
                    )
                }
                .confirmationDialog(
                    "Delete this space?",
                    isPresented: $showingDeleteConfirmation,
                    titleVisibility: .visible
                ) {
                    Button("Delete Space", role: .destructive) {
                        Task {
                            await deleteSpace(space)
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("This removes the space and its capture comments. Verified captures remain public; unverified captures only kept in this space are removed from this device.")
                }
                .onReceive(NotificationCenter.default.publisher(for: .captureVerified)) { _ in
                    Task {
                        await viewModel.syncSharedVerifiedCaptures(from: captureStore.captures)
                    }
                }
            } else {
                ContentUnavailableView("Space unavailable", systemImage: "folder.badge.questionmark")
            }
        }
    }

    @MainActor
    private func deleteSpace(_ space: UserSpace) async {
        guard !isDeletingSpace else { return }
        isDeletingSpace = true
        defer { isDeletingSpace = false }

        do {
            let deletedSpace = try await viewModel.deleteSpaceRemotely(spaceID: space.id) ?? space
            deleteUnverifiedCapturesOnlyReferencedByDeletedSpace(deletedSpace)
            dismiss()
            showToast("Space deleted.")
        } catch APIError.forbidden {
            showToast("Only the space creator can delete this space.")
        } catch {
            showToast("Could not delete space. Please try again.")
        }
    }

    private func deleteUnverifiedCapturesOnlyReferencedByDeletedSpace(_ deletedSpace: UserSpace) {
        let deletedCaptureIDs = Set(deletedSpace.captureIDs)
        guard !deletedCaptureIDs.isEmpty else { return }

        let remainingCaptureIDs = Set(viewModel.spaces.flatMap(\.captureIDs))
        let capturesToDelete = captureStore.captures.filter { capture in
            deletedCaptureIDs.contains(capture.id)
                && !remainingCaptureIDs.contains(capture.id)
                && capture.status != .verified
        }

        for capture in capturesToDelete {
            captureStore.deleteCapture(capture)
        }
    }

    private func invite(to space: UserSpace) {
        viewModel.refreshSharedVerifiedCaptures(from: captureStore.captures)
        let refreshedSpace = viewModel.space(withID: space.id) ?? space
        let inviteURL = viewModel.inviteURL(for: refreshedSpace)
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

    private func localSpaceCaptures(for space: UserSpace) -> [LocalCapture] {
        let capturesByID = Dictionary(uniqueKeysWithValues: captureStore.captures.map { ($0.id, $0) })
        return space.captureIDs.compactMap { capturesByID[$0] }
    }

    private func spaceCaptureItems(for space: UserSpace) -> [SpaceCaptureListItem] {
        let localCaptures = localSpaceCaptures(for: space)
        let localVerificationIDs = Set(localCaptures.compactMap(\.verificationId))
        let sharedCaptures = space.sharedCaptures
            .filter { !localVerificationIDs.contains($0.verificationId) }

        return localCaptures.map(SpaceCaptureListItem.local) + sharedCaptures.map(SpaceCaptureListItem.shared)
    }

    private func loadSharedVerification(for capture: SpaceSharedCapture) async {
        let verificationId = capture.verificationId
        guard publicVerifications[verificationId] == nil,
              !loadingVerificationIDs.contains(verificationId) else {
            return
        }

        loadingVerificationIDs.insert(verificationId)
        defer {
            loadingVerificationIDs.remove(verificationId)
        }

        guard let verification = try? await APIClient.shared.request(
            .getPublicVerification(id: verificationId),
            responseType: PublicVerification.self
        ) else {
            return
        }

        publicVerifications[verificationId] = verification
    }
}

private enum SpaceCaptureListItem: Identifiable {
    case local(LocalCapture)
    case shared(SpaceSharedCapture)

    var id: String {
        switch self {
        case .local(let capture):
            return "local-\(capture.id)"
        case .shared(let capture):
            return "shared-\(capture.verificationId)"
        }
    }
}

private struct SpaceCaptureRow: View {
    let capture: LocalCapture
    let captureStore: LocalCaptureStore

    @State private var thumbnail: UIImage?

    var body: some View {
        let displayThumbnail = thumbnail ?? captureStore.getThumbnail(for: capture)

        HStack(spacing: Theme.Spacing.md) {
            ZStack {
                RoundedRectangle(cornerRadius: Theme.CornerRadius.xs, style: .continuous)
                    .fill(Color(.systemGray5))

                if let displayThumbnail {
                    Image(uiImage: displayThumbnail)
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

                if capture.isVideo, displayThumbnail != nil {
                    Image(systemName: "play.circle.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(.white.opacity(0.92))
                        .shadow(color: .black.opacity(0.35), radius: 2, x: 0, y: 1)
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
            if thumbnail == nil {
                thumbnail = await captureStore.loadThumbnail(for: capture)
            }
        }
    }
}

private struct SharedSpaceCaptureRow: View {
    let capture: SpaceSharedCapture
    let verification: PublicVerification?
    let isLoading: Bool

    private var displayDate: Date? {
        verification?.capturedAt ?? capture.capturedAt
    }

    private var displayWordCode: String? {
        verification?.wordCode ?? capture.wordCode
    }

    var body: some View {
        HStack(spacing: Theme.Spacing.md) {
            sharedThumbnail

            VStack(alignment: .leading, spacing: Theme.Spacing.xxxs) {
                if let capturedAt = displayDate {
                    Text(capturedAt, style: .date)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.Colors.textPrimary)
                } else {
                    Text("Verified capture")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.Colors.textPrimary)
                }

                HStack(spacing: Theme.Spacing.sm) {
                    Label("Verified", systemImage: "checkmark.seal.fill")
                    if let wordCode = displayWordCode, !wordCode.isEmpty {
                        Text(wordCode)
                            .lineLimit(2)
                    }
                }
                .font(.caption)
                .foregroundStyle(Theme.Colors.textSecondary)
            }

            Spacer()

            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityLabel("Open capture details")
        }
    }

    @ViewBuilder
    private var sharedThumbnail: some View {
        ZStack {
            RoundedRectangle(cornerRadius: Theme.CornerRadius.xs, style: .continuous)
                .fill(Color(.systemGray5))

            if let verification, verification.isVideo {
                RemoteVideoThumbnailView(url: URL(string: verification.fileUrl)) {
                    placeholderIcon
                }
            } else if let verification {
                CachedAsyncImage(url: URL(string: verification.fileUrl)) { image in
                    image
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                } placeholder: {
                    placeholderIcon
                }
            } else if isLoading {
                ProgressView()
                    .scaleEffect(0.75)
            } else {
                placeholderIcon
            }
        }
        .frame(width: 56, height: 56)
        .clipShape(RoundedRectangle(cornerRadius: Theme.CornerRadius.xs, style: .continuous))
    }

    private var placeholderIcon: some View {
        Image(systemName: (verification?.isVideo == true || capture.mediaType == .video) ? "video.fill" : "photo")
            .foregroundStyle(Theme.Colors.textSecondary)
    }
}

private struct RemoteVideoThumbnailView<Placeholder: View>: View {
    let url: URL?
    @ViewBuilder let placeholder: () -> Placeholder

    @State private var thumbnail: UIImage?
    @State private var didFail = false

    var body: some View {
        ZStack {
            if let thumbnail {
                Image(uiImage: thumbnail)
                    .resizable()
                    .aspectRatio(contentMode: .fill)

                Image(systemName: "play.circle.fill")
                    .font(.system(size: 22))
                    .foregroundStyle(.white.opacity(0.92))
                    .shadow(color: .black.opacity(0.35), radius: 2, x: 0, y: 1)
            } else if didFail {
                placeholder()
            } else {
                ProgressView()
                    .scaleEffect(0.75)
            }
        }
        .task(id: url) {
            thumbnail = nil
            didFail = false
            guard let url else {
                didFail = true
                return
            }

            if let generated = await RemoteVideoThumbnailGenerator.thumbnail(from: url) {
                thumbnail = generated
            } else {
                didFail = true
            }
        }
    }
}

private enum RemoteVideoThumbnailGenerator {
    static func thumbnail(from url: URL) async -> UIImage? {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let asset = AVURLAsset(url: url)
                let generator = AVAssetImageGenerator(asset: asset)
                generator.appliesPreferredTrackTransform = true
                generator.maximumSize = CGSize(width: 240, height: 240)
                generator.requestedTimeToleranceBefore = .zero
                generator.requestedTimeToleranceAfter = .positiveInfinity

                let candidateTimes = [
                    CMTime(seconds: 0.5, preferredTimescale: 600),
                    CMTime(seconds: 0.1, preferredTimescale: 600),
                    .zero,
                ]

                for time in candidateTimes {
                    if let cgImage = try? generator.copyCGImage(at: time, actualTime: nil) {
                        continuation.resume(returning: UIImage(cgImage: cgImage).normalizedForDisplay())
                        return
                    }
                }

                continuation.resume(returning: nil)
            }
        }
    }
}

private struct SharedCaptureDetailView: View {
    let capture: SpaceSharedCapture
    let initialVerification: PublicVerification?

    @Environment(\.dismiss) private var dismiss
    @State private var verification: PublicVerification?
    @State private var isLoading = false
    @State private var failedToLoad = false
    @State private var showCopiedToast = false

    init(capture: SpaceSharedCapture, initialVerification: PublicVerification?) {
        self.capture = capture
        self.initialVerification = initialVerification
        _verification = State(initialValue: initialVerification)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let verification {
                    verificationContent(verification)
                } else if failedToLoad {
                    ContentUnavailableView {
                        Label("Capture unavailable", systemImage: "photo.badge.exclamationmark")
                    } description: {
                        Text("The public verification details could not be loaded.")
                    }
                } else {
                    ProgressView("Loading capture...")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle("Capture Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
            .task {
                await loadVerificationIfNeeded()
            }
        }
    }

    private func verificationContent(_ verification: PublicVerification) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                sharedMedia(for: verification)

                VStack(spacing: 12) {
                    Text("1 of 1")
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(Theme.Colors.textSecondary)

                    sharedVerifiedBanner(for: verification)
                    sharedMetadataRow(for: verification)
                    sharedDepthInfoRow(for: verification)

                    if let comment = capture.comment {
                        SpaceCaptureCommentCard(comment: comment)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
                .padding(.top, 8)
                .background(Theme.Colors.background)
            }
        }
        .background(Theme.Colors.background)
    }

    @ViewBuilder
    private func sharedMedia(for verification: PublicVerification) -> some View {
        if verification.isVideo, let url = URL(string: verification.fileUrl) {
            VideoPlayer(player: AVPlayer(url: url))
                .frame(height: 360)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 4)
        } else {
            CachedAsyncImage(url: URL(string: verification.fileUrl)) { image in
                image
                    .resizable()
                    .aspectRatio(contentMode: .fit)
            } placeholder: {
                Rectangle()
                    .fill(Color(.systemGray5))
                    .overlay {
                        ProgressView()
                    }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 420)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .padding(.horizontal, 4)
        }
    }

    private func sharedVerifiedBanner(for verification: PublicVerification) -> some View {
        Button {
            UIPasteboard.general.string = verification.wordCode
            showCopiedToast = true
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                withAnimation {
                    showCopiedToast = false
                }
            }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "checkmark.seal.fill")
                    .foregroundStyle(Color.white)
                    .font(.title3)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(verification.wordCode)
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Color.white)

                        Image(systemName: showCopiedToast ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 11))
                            .foregroundStyle(Color.white.opacity(0.8))
                    }

                    Text(showCopiedToast ? "Copied to clipboard!" : "Cryptographically verified by ProveIT")
                        .font(.caption)
                        .foregroundStyle(Color.white.opacity(0.9))
                }

                Spacer()
            }
            .padding(12)
            .background(Color.green)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func sharedMetadataRow(for verification: PublicVerification) -> some View {
        HStack(spacing: 12) {
            if verification.isVideo {
                Label("Video", systemImage: "video.fill")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Color.accentColor)
            }

            Spacer()

            Label(formattedFileSize(verification.fileSize), systemImage: "doc")
        }
        .font(.caption)
        .foregroundStyle(Theme.Colors.textSecondary)
    }

    @ViewBuilder
    private func sharedDepthInfoRow(for verification: PublicVerification) -> some View {
        if let depthCapability = verification.depthCapability, !depthCapability.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "cube.transparent")
                        .font(.caption)

                    Text("Depth: \(depthCapability)")
                        .font(.caption.weight(.medium))

                    if verification.screenDetected == true {
                        Label("Screen detected", systemImage: "exclamationmark.triangle.fill")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.yellow)
                    }

                    Spacer()
                }
            }
            .foregroundStyle(Theme.Colors.textSecondary)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else if verification.screenDetected == true || verification.moireDetected == true {
            Label(
                verification.screenDetected == true ? "Screen detected" : "Moire pattern detected",
                systemImage: "exclamationmark.triangle.fill"
            )
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.yellow)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
        }
    }

    private func loadVerificationIfNeeded() async {
        guard verification == nil, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }

        do {
            verification = try await APIClient.shared.request(
                .getPublicVerification(id: capture.verificationId),
                responseType: PublicVerification.self
            )
        } catch {
            failedToLoad = true
        }
    }

    private func formattedFileSize(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }
}

private struct SpaceVerificationDetailRow: View {
    let title: String
    let value: String

    var body: some View {
        HStack(alignment: .top) {
            Text(title)
                .foregroundStyle(Theme.Colors.textSecondary)
            Spacer(minLength: Theme.Spacing.md)
            Text(value)
                .fontWeight(.medium)
                .foregroundStyle(Theme.Colors.textPrimary)
                .multilineTextAlignment(.trailing)
        }
        .font(.subheadline)
    }
}

struct SpaceCaptureCommentCard: View {
    @Environment(\.openURL) private var openURL

    let comment: String

    private var linkedComment: AttributedString {
        var attributedComment = AttributedString(comment)
        attributedComment.foregroundColor = Theme.Colors.textPrimary

        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else {
            return attributedComment
        }

        let fullRange = NSRange(comment.startIndex..<comment.endIndex, in: comment)
        let matches = detector.matches(in: comment, options: [], range: fullRange)

        for match in matches {
            guard let url = match.url,
                  let stringRange = Range(match.range, in: comment),
                  let lowerBound = AttributedString.Index(stringRange.lowerBound, within: attributedComment),
                  let upperBound = AttributedString.Index(stringRange.upperBound, within: attributedComment) else {
                continue
            }

            attributedComment[lowerBound..<upperBound].link = url
            attributedComment[lowerBound..<upperBound].foregroundColor = Color.accentColor
            attributedComment[lowerBound..<upperBound].underlineStyle = .single
        }

        return attributedComment
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Label("Capture Comment", systemImage: "text.bubble")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.Colors.textSecondary)

            Text(linkedComment)
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
                .environment(\.openURL, OpenURLAction { url in
                    openURL(url)
                    return .handled
                })
                .accessibilityHint("Links open in the appropriate app or browser")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Theme.Spacing.md)
        .background(Theme.Colors.secondaryBackground)
        .clipShape(RoundedRectangle(cornerRadius: Theme.CornerRadius.sm, style: .continuous))
        .accessibilityElement(children: .combine)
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
