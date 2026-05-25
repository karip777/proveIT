import SwiftUI

struct SpacesActivationButton: View {
    let title: String
    let systemImage: String
    let action: () -> Void

    init(
        title: String = "Activate Spaces",
        systemImage: String = "folder.badge.plus",
        action: @escaping () -> Void
    ) {
        self.title = title
        self.systemImage = systemImage
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: Theme.Spacing.md) {
                Image(systemName: systemImage)
                    .font(.body)
                    .foregroundStyle(Theme.Colors.brandYellow)
                    .frame(width: 24)

                Text(title)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Colors.textPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)

                Spacer()

                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
