import SwiftUI

struct VerifyView: View {
    @Environment(\.openURL) private var openURL
    @State private var query = ""

    private let backgroundColor = Color(red: 10.0 / 255.0, green: 10.0 / 255.0, blue: 10.0 / 255.0)
    private let fieldColor = Color(red: 23.0 / 255.0, green: 23.0 / 255.0, blue: 23.0 / 255.0)
    private let borderColor = Color(red: 51.0 / 255.0, green: 51.0 / 255.0, blue: 51.0 / 255.0)
    private let accentColor = Color(red: 34.0 / 255.0, green: 197.0 / 255.0, blue: 94.0 / 255.0)
    private let subtitleColor = Color(red: 163.0 / 255.0, green: 163.0 / 255.0, blue: 163.0 / 255.0)
    private let hintColor = Color(red: 82.0 / 255.0, green: 82.0 / 255.0, blue: 82.0 / 255.0)
    private let buttonTextColor = Color(red: 4.0 / 255.0, green: 19.0 / 255.0, blue: 5.0 / 255.0)

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                Spacer(minLength: 24)

                ZStack {
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [
                                    Color(red: 34.0 / 255.0, green: 197.0 / 255.0, blue: 94.0 / 255.0),
                                    Color(red: 22.0 / 255.0, green: 163.0 / 255.0, blue: 74.0 / 255.0),
                                ],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 72, height: 72)

                    Text("🛡")
                        .font(.system(size: 34))
                }

                Spacer(minLength: 28)

                (
                    Text("Verify any photo or\nvideo is ")
                        .foregroundStyle(.white)
                    + Text("real")
                        .foregroundStyle(accentColor)
                )
                .font(.system(size: 28, weight: .heavy))
                .multilineTextAlignment(.center)
                .lineSpacing(-2)

                Spacer(minLength: 20)

                Text("ProveIT uses cryptographic verification to prove photos and videos haven't been tampered with. Verify any capture instantly.")
                    .font(.system(size: 17))
                    .foregroundStyle(subtitleColor)
                    .multilineTextAlignment(.center)
                    .lineSpacing(6)
                    .frame(maxWidth: 540)

                Spacer(minLength: 28)

                HStack(spacing: 0) {
                    ZStack(alignment: .leading) {
                        if query.isEmpty {
                            Text("Enter word code, hash, or verification link...")
                                .font(.system(size: 15))
                                .foregroundStyle(hintColor)
                                .padding(.horizontal, 18)
                        }

                        TextField("", text: $query)
                            .textFieldStyle(.plain)
                            .font(.system(size: 15))
                            .foregroundStyle(.white)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.search)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 15)
                            .onSubmit(performSubmit)
                    }
                    .frame(maxWidth: .infinity)
                    .background(fieldColor)

                    Button(action: performSubmit) {
                        Text("Verify")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(buttonTextColor)
                            .frame(maxHeight: .infinity)
                            .padding(.horizontal, 24)
                    }
                    .frame(minHeight: 49)
                    .background(accentColor)
                }
                .background(fieldColor)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(borderColor, lineWidth: 1)
                )

                Spacer(minLength: 12)

                Text("Try: room-tooled-macro  |  room tooled macro  |  room,tooled,macro  |  a SHA-256 hash")
                    .font(.system(size: 12))
                    .foregroundStyle(hintColor)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)

                Spacer(minLength: 20)

                HStack(spacing: 18) {
                    trustLabel("HARDWARE-SIGNED")
                    trustLabel("SERVER-VERIFIED")
                    trustLabel("BLOCKCHAIN-SEALED")
                }
                .frame(maxWidth: .infinity)
                .minimumScaleFactor(0.85)
                .lineLimit(1)

                Spacer(minLength: 32)
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
        }
        .background(backgroundColor.ignoresSafeArea())
    }

    @ViewBuilder
    private func trustLabel(_ text: String) -> some View {
        HStack(spacing: 6) {
            Circle()
                .fill(accentColor)
                .frame(width: 6, height: 6)

            Text(text)
                .font(.system(size: 11, weight: .semibold))
                .tracking(1.2)
                .foregroundStyle(hintColor)
        }
    }

    private func performSubmit() {
        guard let url = VerifyLookup.url(rawQuery: query) else { return }
        openURL(url)
    }
}

#Preview {
    VerifyView()
}
