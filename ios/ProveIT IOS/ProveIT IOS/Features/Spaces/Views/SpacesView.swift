import SwiftUI
import UIKit

struct SpacesView: View {
    @StateObject private var viewModel = SpacesViewModel()
    @State private var showingCreateSpace = false
    @State private var toastMessage: String?

    private let columns = [
        GridItem(.adaptive(minimum: 148), spacing: Theme.Spacing.md)
    ]

    var body: some View {
        NavigationStack {
            Group {
                if viewModel.spaces.isEmpty {
                    emptyState
                } else {
                    ScrollView {
                        LazyVGrid(columns: columns, alignment: .leading, spacing: Theme.Spacing.md) {
                            ForEach(viewModel.spaces) { space in
                                NavigationLink {
                                    SpaceDetailView(
                                        viewModel: viewModel,
                                        spaceID: space.id,
                                        showToast: showToast
                                    )
                                } label: {
                                    SpaceFolderTile(space: space)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(Theme.Spacing.md)
                    }
                }
            }
            .navigationTitle("Spaces")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button {
                        showingCreateSpace = true
                    } label: {
                        Label("New Space", systemImage: "folder.badge.plus")
                    }
                }
            }
            .sheet(isPresented: $showingCreateSpace) {
                CreateSpaceView { name in
                    _ = viewModel.createSpace(name: name)
                    showingCreateSpace = false
                }
            }
            .overlay(alignment: .top) {
                if let toastMessage {
                    ToastBanner(message: toastMessage)
                        .padding(.top, Theme.Spacing.sm)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
            .animation(Theme.Animation.normal, value: toastMessage)
        }
    }

    private var emptyState: some View {
        ContentUnavailableView {
            Label("No Spaces", systemImage: "folder")
        } description: {
            Text("Create a project folder for shared captures.")
        } actions: {
            Button("Create Space") {
                showingCreateSpace = true
            }
            .buttonStyle(.borderedProminent)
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

                Section("Visibility") {
                    VisibilityRow(
                        title: "Public",
                        detail: "Anyone with the link can view shared captures.",
                        systemImage: "globe",
                        isSelected: true,
                        isComingSoon: false
                    )

                    Button {
                        showingPrivateComingSoon = true
                    } label: {
                        VisibilityRow(
                            title: "Private",
                            detail: "Restricted membership controls.",
                            systemImage: "lock.fill",
                            isSelected: false,
                            isComingSoon: true
                        )
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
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

private struct VisibilityRow: View {
    let title: String
    let detail: String
    let systemImage: String
    let isSelected: Bool
    let isComingSoon: Bool

    var body: some View {
        HStack(spacing: Theme.Spacing.md) {
            Image(systemName: systemImage)
                .frame(width: 26)
                .foregroundStyle(isSelected ? Color.accentColor : .secondary)

            VStack(alignment: .leading, spacing: Theme.Spacing.xxxs) {
                HStack(spacing: Theme.Spacing.xs) {
                    Text(title)
                    if isComingSoon {
                        Text("Coming soon")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, Theme.Spacing.xs)
                            .padding(.vertical, Theme.Spacing.xxxs)
                            .background(Color(.systemGray5))
                            .clipShape(Capsule())
                    }
                }
                .foregroundStyle(isSelected ? Theme.Colors.textPrimary : Theme.Colors.textSecondary)

                Text(detail)
                    .font(.caption)
                    .foregroundStyle(Theme.Colors.textSecondary)
            }

            Spacer()

            if isComingSoon {
                Toggle("", isOn: .constant(false))
                    .labelsHidden()
                    .disabled(true)
            } else {
                Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(isSelected ? Color.accentColor : Color(.systemGray3))
            }
        }
        .contentShape(Rectangle())
    }
}

private struct SpaceDetailView: View {
    @ObservedObject var viewModel: SpacesViewModel
    let spaceID: UserSpace.ID
    let showToast: (String) -> Void

    @State private var showingShareSheet = false
    @State private var shareItems: [Any] = []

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
                            Label("Invite", systemImage: "person.badge.plus")
                        }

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
        UIPasteboard.general.string = inviteURL.absoluteString
        shareItems = [inviteURL]
        showToast("Invitation link copied to clipboard")

        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(350))
            showingShareSheet = true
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
}
