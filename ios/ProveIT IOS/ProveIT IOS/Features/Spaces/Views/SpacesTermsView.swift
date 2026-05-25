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

                        Text("Spaces lets you organize captures into shared project folders. This placeholder policy will be replaced with final trust and safety terms before release.")
                            .font(Theme.Typography.body)
                            .foregroundStyle(Theme.Colors.textSecondary)
                    }

                    VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                        TermsRow(
                            title: "Shared capture responsibility",
                            detail: "Only add captures you are allowed to share with collaborators."
                        )
                        TermsRow(
                            title: "Project visibility",
                            detail: "New spaces are public by default while private spaces are being built."
                        )
                        TermsRow(
                            title: "Moderation",
                            detail: "ProveIT may review, restrict, or remove spaces that violate platform policies."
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
