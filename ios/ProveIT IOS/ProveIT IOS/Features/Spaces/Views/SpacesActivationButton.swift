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
            ZStack {
                Text(title)
                    .fontWeight(.semibold)
                    .frame(maxWidth: .infinity, alignment: .center)

                HStack {
                    Image(systemName: systemImage)
                        .font(.body.weight(.semibold))
                    Spacer()
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .center)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderedProminent)
        .tint(Color.accentColor)
    }
}
