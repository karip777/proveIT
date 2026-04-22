import AVKit
import SwiftUI

struct VerifyView: View {
    @StateObject private var viewModel = VerifyViewModel()
    @Environment(\.openURL) private var openURL
    @Environment(\.screenLayout) private var screenLayout
    @EnvironmentObject private var appState: AppState
    @State private var reportTargetId: String?
    @FocusState private var isSearchFieldFocused: Bool

    private let backgroundColor = Color(red: 10.0 / 255.0, green: 10.0 / 255.0, blue: 10.0 / 255.0)
    private let fieldColor = Color(red: 23.0 / 255.0, green: 23.0 / 255.0, blue: 23.0 / 255.0)
    private let borderColor = Color(red: 51.0 / 255.0, green: 51.0 / 255.0, blue: 51.0 / 255.0)
    private let cardBorderColor = Color(red: 38.0 / 255.0, green: 38.0 / 255.0, blue: 38.0 / 255.0)
    private let accentColor = Color(red: 247.0 / 255.0, green: 186.0 / 255.0, blue: 36.0 / 255.0)
    private let accentHoverColor = Color(red: 229.0 / 255.0, green: 168.0 / 255.0, blue: 15.0 / 255.0)
    private let accentSoftColor = Color(red: 247.0 / 255.0, green: 186.0 / 255.0, blue: 36.0 / 255.0, opacity: 0.14)
    private let accentBorderColor = Color(red: 247.0 / 255.0, green: 186.0 / 255.0, blue: 36.0 / 255.0, opacity: 0.32)
    private let subtitleColor = Color(red: 163.0 / 255.0, green: 163.0 / 255.0, blue: 163.0 / 255.0)
    private let mutedColor = Color(red: 115.0 / 255.0, green: 115.0 / 255.0, blue: 115.0 / 255.0)
    private let hintColor = Color(red: 82.0 / 255.0, green: 82.0 / 255.0, blue: 82.0 / 255.0)
    private let buttonTextColor = Color(red: 5.0 / 255.0, green: 5.0 / 255.0, blue: 5.0 / 255.0)
    private let blueColor = Color(red: 59.0 / 255.0, green: 130.0 / 255.0, blue: 246.0 / 255.0)
    private let warningColor = Color(red: 234.0 / 255.0, green: 179.0 / 255.0, blue: 8.0 / 255.0)

    private var compactPageSpacing: CGFloat {
        screenLayout.isCompactHeight ? 16 : 28
    }

    private var verifyPageMaxWidth: CGFloat {
        screenLayout.isLandscape ? 820 : 640
    }

    var body: some View {
        Group {
            switch viewModel.screenState {
            case .lookup:
                verifyLookupPage()
            case .notFound(let query, let isError):
                verifyResultPage(query: query, isError: isError)
            case .detail(let verification):
                verificationDetailPage(verification)
            }
        }
        .background(backgroundColor.ignoresSafeArea())
        .onAppear {
            scheduleSearchFocusIfNeeded()
        }
        .task {
            #if DEBUG
            await viewModel.applyDebugLaunchArgumentsIfNeeded()
            #endif
        }
        .onChange(of: appState.selectedTab) { _, tab in
            if tab == .verify {
                scheduleSearchFocusIfNeeded()
            } else {
                isSearchFieldFocused = false
            }
        }
        .onChange(of: viewModel.screenState) { _, state in
            switch state {
            case .detail:
                isSearchFieldFocused = false
            case .lookup, .notFound:
                scheduleSearchFocusIfNeeded()
            }
        }
        .sheet(
            isPresented: Binding(
                get: { reportTargetId != nil },
                set: { if !$0 { reportTargetId = nil } }
            )
        ) {
            if let reportTargetId {
                ReportView(targetType: .capture, targetId: reportTargetId)
            }
        }
    }

    private func verifyLookupPage() -> some View {
        ScrollView {
            VStack(spacing: 0) {
                Spacer(minLength: screenLayout.isCompactHeight ? 12 : 24)
                shieldIcon
                Spacer(minLength: compactPageSpacing)
                heroTitle
                Spacer(minLength: screenLayout.isCompactHeight ? 12 : 20)
                heroSubtitle
                Spacer(minLength: compactPageSpacing)
                verifyForm(placeholder: "Enter word code, hash, or verification link...")
                Spacer(minLength: 12)
                hintText
                Spacer(minLength: screenLayout.isCompactHeight ? 16 : 20)
                trustBar
                Spacer(minLength: screenLayout.isCompactHeight ? 20 : 32)
            }
            .frame(maxWidth: verifyPageMaxWidth)
            .padding(.horizontal, screenLayout.contentHorizontalPadding + 8)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .contentShape(Rectangle())
        .onTapGesture {
            isSearchFieldFocused = true
        }
    }

    private func verifyResultPage(query: String, isError: Bool) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                Spacer(minLength: screenLayout.isCompactHeight ? 32 : 72)

                Text(isError ? "⚠️" : "🔎")
                    .font(.system(size: screenLayout.isCompactHeight ? 40 : 48))

                Spacer(minLength: screenLayout.isCompactHeight ? 12 : 16)

                Text(isError ? "Something went wrong" : "No match found")
                    .font(.system(size: screenLayout.isCompactHeight ? 20 : 22, weight: .bold))
                    .foregroundStyle(.white)

                Spacer(minLength: 8)

                Text(query)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(subtitleColor)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(fieldColor, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .stroke(cardBorderColor, lineWidth: 1)
                    )

                Spacer(minLength: screenLayout.isCompactHeight ? 16 : 24)

                Text(
                    isError
                        ? "An error occurred while searching. Please try again in a moment."
                        : "We couldn't find a verified capture matching your query. Make sure you're entering a valid three-word code, SHA-256 hash, or verification link."
                )
                .font(.system(size: 14))
                .foregroundStyle(mutedColor)
                .multilineTextAlignment(.center)
                .lineSpacing(6)
                .frame(maxWidth: 420)

                Spacer(minLength: screenLayout.isCompactHeight ? 16 : 24)

                verifyForm(placeholder: "Enter word code, hash, or verification link...")

                Spacer(minLength: screenLayout.isCompactHeight ? 24 : 40)
            }
            .frame(maxWidth: verifyPageMaxWidth)
            .padding(.horizontal, screenLayout.contentHorizontalPadding + 8)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .contentShape(Rectangle())
        .onTapGesture {
            isSearchFieldFocused = true
        }
    }

    private func verificationDetailPage(_ verification: PublicVerification) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(spacing: 0) {
                    mediaView(for: verification)

                    VStack(alignment: .leading, spacing: 0) {
                        statusBadge(for: verification)
                            .padding(.top, 20)

                        Text(verification.wordCode)
                            .font(.system(size: 22, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.top, 12)

                        Text(verification.subtitleText)
                            .font(.system(size: 13))
                            .foregroundStyle(mutedColor)
                            .padding(.top, 4)

                        VStack(spacing: 10) {
                            if let capturedBy = verification.capturedBy, let authorURL = verification.authorURL {
                                detailLinkRow("Captured by", capturedBy, authorURL, tint: accentColor)
                            } else if let capturedBy = verification.capturedBy {
                                detailRow("Captured by", capturedBy)
                            }
                            detailRow("Captured", formattedDate(verification.capturedAt))
                            detailRow("Verified", formattedDate(verification.uploadedAt))
                            detailRow("Type", verification.mediaTypeLabel)
                            detailRow("Size", formattedFileSize(verification.fileSize))
                            if let latitude = verification.latitude, let longitude = verification.longitude {
                                detailRow("Location", String(format: "%.2f, %.2f", latitude, longitude))
                            }
                        }
                        .padding(.top, 16)
                        .overlay(alignment: .top) {
                            Rectangle()
                                .fill(cardBorderColor)
                                .frame(height: 1)
                        }

                        if let title = verification.mediaWarningTitle,
                           let note = verification.mediaWarningNote {
                            screenWarningSection(title: title, note: note)
                                .padding(.top, 16)
                        }

                        if let sceneDepthLabel = verification.naturalSceneDepthLabel {
                            detailBadgeRow("Scene depth", sceneDepthLabel)
                                .padding(.top, 8)
                                .padding(.bottom, 8)
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("SHA-256: \(verification.fileHash)")
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundStyle(subtitleColor)
                                .lineSpacing(1)
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.top, 10)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(backgroundColor, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .stroke(cardBorderColor, lineWidth: 1)
                        )

                        if verification.c2pa.enabled {
                            c2paSection(verification)
                                .padding(.top, 16)
                        }

                        blockchainSection(verification)
                            .padding(.top, 16)

                        Button {
                            reportTargetId = verification.id
                        } label: {
                            Text("🚩 Report this content")
                                .font(.system(size: 12))
                                .foregroundStyle(hintColor)
                                .frame(maxWidth: .infinity)
                                .padding(.top, 16)
                        }
                    }
                    .padding(20)
                }
                .background(fieldColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(cardBorderColor, lineWidth: 1)
                )
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 32)
        }
        .overlay(alignment: .topLeading) {
            Button {
                viewModel.resetToLookup()
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.left")
                    Text("Back")
                }
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.white)
            }
            .padding(.leading, 24)
            .padding(.top, 8)
        }
    }

    private var shieldIcon: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            accentColor,
                            accentHoverColor,
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(
                    width: screenLayout.isCompactHeight ? 60 : 72,
                    height: screenLayout.isCompactHeight ? 60 : 72
                )

            Image(systemName: "checkmark")
                .font(.system(size: screenLayout.isCompactHeight ? 24 : 30, weight: .black))
                .foregroundStyle(buttonTextColor)
        }
    }

    private var heroTitle: some View {
        (
            Text("Verify any photo or\nvideo is ")
                .foregroundStyle(.white)
            + Text("real")
                .foregroundStyle(accentColor)
        )
        .font(.system(size: screenLayout.isCompactHeight ? 24 : 28, weight: .heavy))
        .multilineTextAlignment(.center)
        .lineSpacing(-2)
    }

    private var heroSubtitle: some View {
        Text("ProveIT uses cryptographic verification to prove photos and videos haven't been tampered with. Verify any capture instantly.")
            .font(.system(size: screenLayout.isCompactHeight ? 15 : 17))
            .foregroundStyle(subtitleColor)
            .multilineTextAlignment(.center)
            .lineSpacing(6)
            .frame(maxWidth: 540)
    }

    private var hintText: some View {
        Text("Try: room-tooled-macro  |  room tooled macro  |  room,tooled,macro  |  a SHA-256 hash")
            .font(.system(size: 12))
            .foregroundStyle(hintColor)
            .multilineTextAlignment(.center)
            .lineSpacing(3)
    }

    private var trustBar: some View {
        LazyVGrid(
            columns: [GridItem(.adaptive(minimum: 140), spacing: 12)],
            alignment: .center,
            spacing: 10
        ) {
            trustLabel("Hardware-signed")
            trustLabel("Server-verified")
            trustLabel("Blockchain-sealed")
        }
        .frame(maxWidth: 520)
    }

    private func verifyForm(placeholder: String) -> some View {
        HStack(spacing: 0) {
            HStack(spacing: 0) {
                TextField(
                    "",
                    text: $viewModel.query,
                    prompt: Text(placeholder).foregroundStyle(hintColor)
                )
                    .textFieldStyle(.plain)
                    .font(.system(size: 15))
                    .foregroundStyle(.white)
                    .focused($isSearchFieldFocused)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit {
                        Task { await viewModel.submit() }
                    }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 15)
            .frame(maxWidth: .infinity)
            .background(fieldColor)

            Button {
                Task { await viewModel.submit() }
            } label: {
                if viewModel.isLoading {
                    ProgressView()
                        .tint(buttonTextColor)
                        .frame(width: 78, height: 49)
                } else {
                    Text("Verify")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(buttonTextColor)
                        .padding(.horizontal, 24)
                        .frame(minHeight: 49)
                }
            }
            .disabled(viewModel.isLoading)
            .background(accentColor)
        }
        .background(fieldColor)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(isSearchFieldFocused ? accentColor.opacity(0.8) : borderColor, lineWidth: 1)
        )
    }

    private func scheduleSearchFocusIfNeeded() {
        guard appState.selectedTab == .verify else { return }
        switch viewModel.screenState {
        case .detail:
            return
        case .lookup, .notFound:
            break
        }

        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 150_000_000)
            guard appState.selectedTab == .verify else { return }
            switch viewModel.screenState {
            case .lookup, .notFound:
                isSearchFieldFocused = true
            case .detail:
                break
            }
        }
    }

    private func trustLabel(_ text: String) -> some View {
        HStack(spacing: 6) {
            Circle()
                .fill(accentColor)
                .frame(width: 6, height: 6)

            Text(text)
                .font(.system(size: 11, weight: .semibold))
                .tracking(1.2)
                .foregroundStyle(hintColor)
                .lineLimit(1)
                .minimumScaleFactor(0.95)
        }
        .frame(maxWidth: .infinity, alignment: .center)
    }

    @ViewBuilder
    private func mediaView(for verification: PublicVerification) -> some View {
        ZStack {
            Rectangle()
                .fill(.black)

            if verification.isVideo, let url = URL(string: verification.fileUrl) {
                VideoPlayer(player: AVPlayer(url: url))
                    .frame(maxWidth: .infinity)
                    .frame(height: 320)
                    .overlay(alignment: .bottomTrailing) {
                        if verification.displayVerified {
                            GeometryReader { proxy in
                                proofWatermark(for: verification, mediaWidth: proxy.size.width)
                                    .padding(proxy.size.width * 0.02)
                                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                            }
                        }
                    }
            } else {
                CachedAsyncImage(url: URL(string: verification.fileUrl)) { image in
                    image
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .overlay(alignment: .bottomTrailing) {
                            if verification.displayVerified {
                                GeometryReader { proxy in
                                    proofWatermark(for: verification, mediaWidth: proxy.size.width)
                                        .padding(proxy.size.width * 0.02)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                                }
                            }
                        }
                } placeholder: {
                    ProgressView().tint(.white)
                }
                .frame(maxWidth: .infinity)
                .frame(maxHeight: 400)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func statusBadge(for verification: PublicVerification) -> some View {
        let color = verification.displayVerified ? accentColor : Color.red
        return HStack(spacing: 6) {
            Image(systemName: verification.displayVerified ? "checkmark.circle.fill" : "xmark.circle.fill")
                .font(.system(size: 14))
            Text(verification.displayVerified ? "Verified" : "Not Verified")
                .font(.system(size: 14, weight: .semibold))
        }
        .foregroundStyle(color)
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(color.opacity(0.12), in: Capsule())
        .overlay(
            Capsule()
                .stroke(color.opacity(0.25), lineWidth: 1)
        )
    }

    private func detailRow(_ label: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(mutedColor)

            Spacer(minLength: 12)

            Text(value)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color(red: 212.0 / 255.0, green: 212.0 / 255.0, blue: 212.0 / 255.0))
                .multilineTextAlignment(.trailing)
        }
    }

    private func detailBadgeRow(_ label: String, _ badgeText: String) -> some View {
        HStack(alignment: .top) {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(mutedColor)

            Spacer(minLength: 12)

            Text("✅ \(badgeText)")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(subtitleColor)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(cardBorderColor, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
    }

    private func proofWatermark(for verification: PublicVerification, mediaWidth: CGFloat) -> some View {
        let baseFontSize = mediaWidth * 0.028
        let badgePadH = baseFontSize * 0.6
        let badgePadV = baseFontSize * 0.45
        let lineGap = baseFontSize * 0.15
        let iconSize = baseFontSize * 2.0
        let iconSpace = baseFontSize * 2.4
        let cornerRadius = 8 * (mediaWidth / 400)
        let proofCode = verification.wordCode.replacingOccurrences(of: "·", with: ".")

        return HStack(spacing: max(iconSpace - iconSize, baseFontSize * 0.35)) {
            Image("AppIconImage")
                .resizable()
                .interpolation(.high)
                .frame(width: iconSize, height: iconSize)
                .clipShape(RoundedRectangle(cornerRadius: iconSize * 0.22, style: .continuous))

            VStack(alignment: .leading, spacing: lineGap) {
                Text(proofCode)
                    .font(.system(size: baseFontSize, weight: .bold))
                    .foregroundStyle(.white)
                    .lineLimit(1)

                Text("proveit-app.com")
                    .font(.system(size: baseFontSize * 0.75, weight: .semibold))
                    .foregroundStyle(.white)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, badgePadH)
        .padding(.vertical, badgePadV)
        .background(Color.black.opacity(0.55), in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }

    private func screenWarningSection(title: String, note: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text("⚠")
                .font(.system(size: 18))
                .padding(.top, 1)

            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.system(size: 13))
                    .foregroundStyle(warningColor)
                    .lineSpacing(4)

                Text(note)
                    .font(.system(size: 11))
                    .foregroundStyle(subtitleColor)
                    .lineSpacing(3)
            }
        }
        .padding(14)
        .background(Color(red: 26.0 / 255.0, green: 23.0 / 255.0, blue: 8.0 / 255.0), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(warningColor.opacity(0.31), lineWidth: 1)
        )
    }

    private func c2paSection(_ verification: PublicVerification) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("🛡")
                Text("Content Credentials (C2PA)")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(accentColor)
                    .textCase(.uppercase)
            }

            detailRow("Signed by", verification.c2pa.claimGenerator ?? "ProveIT")
            detailRow("Certificate", verification.c2pa.certIssuer ?? "Self-signed (dev)")

            if let signedAt = verification.c2pa.signedAt {
                detailRow("Signed at", formattedDate(signedAt))
            }

            Text("This \(verification.isVideo ? "video" : "image") contains an embedded C2PA manifest verifiable by Adobe Content Authenticity tools.")
                .font(.system(size: 11))
                .foregroundStyle(hintColor)
                .lineSpacing(3)
        }
        .padding(14)
        .background(accentSoftColor, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(accentBorderColor, lineWidth: 1)
        )
    }

    @ViewBuilder
    private func blockchainSection(_ verification: PublicVerification) -> some View {
        if let txHash = verification.blockchain.txHash {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Text("⛓")
                    Text("On-Chain Proof (Base L2)")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(blueColor)
                        .textCase(.uppercase)
                }

                if let explorerUrl = verification.blockchain.explorerUrl, let url = URL(string: explorerUrl) {
                    detailLinkRow("Transaction", "\(txHash.prefix(10))...\(txHash.suffix(8))", url, tint: blueColor, monospace: true)
                } else {
                    detailRow("Transaction", "\(txHash.prefix(10))...\(txHash.suffix(8))")
                }

                if let blockNumber = verification.blockchain.blockNumber {
                    if let blockUrl = verification.blockchain.blockExplorerURL {
                        detailLinkRow("Block", "#\(blockNumber.formatted())", blockUrl, tint: blueColor, monospace: false)
                    } else {
                        detailRow("Block", "#\(blockNumber.formatted())")
                    }
                }

                detailRow("Network", verification.blockchain.networkLabel)

                if let registeredAt = verification.blockchain.registeredAt {
                    detailRow("Registered", formattedDate(registeredAt))
                }

                Text("This capture's SHA-256 hash is permanently recorded on the Base blockchain, providing tamper-proof proof of existence.")
                    .font(.system(size: 11))
                    .foregroundStyle(hintColor)
                    .lineSpacing(3)
            }
            .padding(14)
            .background(Color(red: 12.0 / 255.0, green: 15.0 / 255.0, blue: 26.0 / 255.0), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(blueColor.opacity(0.18), lineWidth: 1)
            )
        } else if verification.blockchain.status == "pending" {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Text("⏳")
                    Text("Blockchain Registration Pending")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.yellow)
                        .textCase(.uppercase)
                }

                Text("This capture is queued for on-chain registration. It will be recorded on the Base blockchain shortly.")
                    .font(.system(size: 11))
                    .foregroundStyle(hintColor)
                    .lineSpacing(3)
            }
            .padding(14)
            .background(Color(red: 26.0 / 255.0, green: 23.0 / 255.0, blue: 8.0 / 255.0), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(Color.yellow.opacity(0.18), lineWidth: 1)
            )
        }
    }

    private func detailLinkRow(_ label: String, _ value: String, _ url: URL, tint: Color, monospace: Bool = false) -> some View {
        HStack(alignment: .top) {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(mutedColor)

            Spacer(minLength: 12)

            Button {
                openURL(url)
            } label: {
                Text(value)
                    .font(.system(size: 13, weight: .medium, design: monospace ? .monospaced : .default))
                    .foregroundStyle(tint)
                    .multilineTextAlignment(.trailing)
            }
            .buttonStyle(.plain)
        }
    }

    private func formattedDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.dateFormat = "MMMM d, yyyy 'at' h:mm a z"
        return formatter.string(from: date)
    }

    private func formattedFileSize(_ bytes: Int) -> String {
        if bytes < 1024 { return "\(bytes) B" }
        if bytes < 1024 * 1024 {
            return String(format: "%.1f KB", Double(bytes) / 1024.0)
        }
        return String(format: "%.1f MB", Double(bytes) / (1024.0 * 1024.0))
    }
}

#Preview {
    VerifyView()
}
