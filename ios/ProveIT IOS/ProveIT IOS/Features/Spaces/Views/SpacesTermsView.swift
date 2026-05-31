import SwiftUI

struct SpacesTermsView: View {
    @Environment(\.dismiss) private var dismiss

    let onAccept: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        Image(systemName: "folder.badge.person.crop")
                            .font(.system(size: 44))
                            .foregroundStyle(Color.accentColor)

                        Text("Spaces Terms")
                            .font(Theme.Typography.largeTitle)

                        Text("Spaces lets you organize verified captures into shared project folders. Review these terms before enabling Spaces.")
                            .font(Theme.Typography.body)
                            .foregroundStyle(Theme.Colors.textSecondary)
                    }

                    VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                        TermsRow(
                            title: "Shared capture responsibility",
                            detail: "Only add captures you are allowed to share. People with access to a space can view its captures and comments."
                        )
                        TermsRow(
                            title: "Invite link access",
                            detail: "Spaces are shared through invite links. Keep invite links limited to collaborators you trust."
                        )
                        TermsRow(
                            title: "Platform safety",
                            detail: "ProveIT may restrict or remove spaces or shared captures that violate our Terms, Privacy Policy, or applicable law."
                        )
                    }

                    Button {
                        onAccept()
                        dismiss()
                    } label: {
                        Text("Accept")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                }
                .padding(Theme.Spacing.lg)
            }
            .navigationTitle("Activate Spaces")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        dismiss()
                    }
                }
            }
        }
    }
}

private struct TermsRow: View {
    let title: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.sm) {
            Image(systemName: "checkmark.circle.fill")
                .foregroundStyle(Color.accentColor)
                .padding(.top, 2)

            VStack(alignment: .leading, spacing: Theme.Spacing.xxxs) {
                Text(title)
                    .font(Theme.Typography.headline)
                Text(detail)
                    .font(Theme.Typography.subheadline)
                    .foregroundStyle(Theme.Colors.textSecondary)
            }
        }
    }
}

#Preview {
    SpacesTermsView {}
}
