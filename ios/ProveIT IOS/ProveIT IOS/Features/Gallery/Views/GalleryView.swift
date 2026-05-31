import SwiftUI
import AVKit
import AVFAudio

/// Gallery view showing all local captures
struct GalleryView: View {
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    @EnvironmentObject var appState: AppState
    @EnvironmentObject var authManager: AuthManager
    @Environment(\.screenLayout) private var screenLayout
    @State private var selectedCaptureId: String?
    @State private var sortNewestFirst = true
    
    private let topAnchorId = "gallery-top-anchor"

    private var galleryColumnCount: Int {
        let width = screenLayout.availableWidth

        if screenLayout.isLandscape && screenLayout.isCompactHeight {
            return width >= 900 ? 3 : 2
        }
        if width >= 1000 { return 5 }
        if width >= 720 { return 4 }
        return 3
    }

    private var columns: [GridItem] {
        Array(
            repeating: GridItem(.flexible(), spacing: 2),
            count: galleryColumnCount
        )
    }

    private var gridItemAspectRatio: CGFloat {
        screenLayout.isLandscape && screenLayout.isCompactHeight ? (4.0 / 3.0) : 1
    }
    
    private var sortedCaptures: [LocalCapture] {
        sortNewestFirst 
            ? captureStore.captures 
            : captureStore.captures.reversed()
    }

    private var quotaSummary: (photos: Int, videos: Int)? {
        guard let quota = authManager.userStats?.quota else { return nil }
        return (photos: quota.photos.remaining, videos: quota.videos.remaining)
    }
    
    var body: some View {
        Group {
            if captureStore.captures.isEmpty {
                emptyView
            } else {
                capturesGrid
            }
        }
        .background(Color(.systemBackground).ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) {
            header
        }
        .sheet(item: $selectedCaptureId) { captureId in
            LocalCaptureDetailView(
                initialCaptureId: captureId,
                captures: sortedCaptures
            )
            .environmentObject(authManager)
            .environmentObject(appState)
        }
    }
    
    // MARK: - Empty View
    
    private var emptyView: some View {
        ScrollView {
            ContentUnavailableView {
                Label("No Captures Yet", systemImage: "camera")
            } description: {
                Text("Start capturing verified moments with the camera.")
            } actions: {
                Button {
                    appState.navigateToCamera()
                } label: {
                    Label("Open Camera", systemImage: "camera.fill")
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .scrollBounceBehavior(.always, axes: .vertical)
    }
    
    // MARK: - Captures Grid
    
    private var capturesGrid: some View {
        ScrollViewReader { proxy in
            ScrollView {
                Color.clear
                    .frame(height: 0)
                    .id(topAnchorId)
                
                LazyVGrid(columns: columns, spacing: 2) {
                    ForEach(sortedCaptures) { capture in
                        LocalCaptureGridItem(
                            capture: capture,
                            aspectRatio: gridItemAspectRatio
                        )
                            .onTapGesture {
                                selectedCaptureId = capture.id
                            }
                    }
                }
                .padding(.top, 2)
                .padding(.bottom, 8)
            }
            .scrollBounceBehavior(.always, axes: .vertical)
            .onAppear {
                resetScrollPosition(proxy)
            }
            .onChange(of: appState.selectedTab) { _, tab in
                guard tab == .gallery else { return }
                resetScrollPosition(proxy)
            }
        }
    }

    private func resetScrollPosition(_ proxy: ScrollViewProxy) {
        DispatchQueue.main.async {
            proxy.scrollTo(topAnchorId, anchor: .top)
        }
    }
    
    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 16) {
                Text("My Captures")
                    .font(
                        .system(
                            size: screenLayout.isCompactHeight ? 34 : 42,
                            weight: .bold,
                            design: .rounded
                        )
                    )
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .frame(maxWidth: .infinity, alignment: .leading)

                sortMenuButton
            }

            if let quotaSummary {
                HStack(spacing: 10) {
                    quotaMetric(
                        systemImage: "photo",
                        value: quotaSummary.photos,
                        label: quotaSummary.photos == 1 ? "photo left" : "photos left"
                    )

                    Capsule()
                        .fill(Color.primary.opacity(0.12))
                        .frame(width: 4, height: 4)

                    quotaMetric(
                        systemImage: "video",
                        value: quotaSummary.videos,
                        label: quotaSummary.videos == 1 ? "video left" : "videos left"
                    )
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(
                    Capsule()
                        .fill(.ultraThinMaterial)
                        .overlay(
                            Capsule()
                                .strokeBorder(Color.white.opacity(0.08), lineWidth: 1)
                        )
                )
                .shadow(color: .black.opacity(0.14), radius: 16, x: 0, y: 8)
            }
        }
        .padding(.horizontal, screenLayout.contentHorizontalPadding)
        .padding(.top, screenLayout.isCompactHeight ? 4 : 8)
        .padding(.bottom, screenLayout.isCompactHeight ? 10 : 14)
        .background(
            LinearGradient(
                colors: [
                    Color(.systemBackground),
                    Color(.systemBackground).opacity(0.94),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        )
    }

    private var sortMenuButton: some View {
        Menu {
            Button {
                sortNewestFirst = true
            } label: {
                Label("Newest First", systemImage: sortNewestFirst ? "checkmark" : "")
            }

            Button {
                sortNewestFirst = false
            } label: {
                Label("Oldest First", systemImage: !sortNewestFirst ? "checkmark" : "")
            }

            Divider()

            Label("\(captureStore.captures.count) captures", systemImage: "photo.stack")
            Label(captureStore.totalStorageFormatted, systemImage: "internaldrive")
        } label: {
            Image(systemName: "arrow.up.arrow.down")
                .font(.system(size: 18, weight: .semibold))
                .frame(width: 48, height: 48)
                .background(
                    Circle()
                        .fill(.ultraThinMaterial)
                        .overlay(
                            Circle()
                                .strokeBorder(Color.white.opacity(0.08), lineWidth: 1)
                        )
                )
                .shadow(color: .black.opacity(0.14), radius: 14, x: 0, y: 8)
        }
        .foregroundStyle(.primary)
    }

    private func quotaMetric(systemImage: String, value: Int, label: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: systemImage)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Colors.brandYellow)

            Text("\(value)")
                .font(.system(size: 13, weight: .bold, design: .rounded))

            Text(label)
                .font(.system(size: 13, weight: .semibold, design: .rounded))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }
}

// MARK: - String Identifiable Extension

/// Allows String to be used with sheet(item:) binding
extension String: @retroactive Identifiable {
    public var id: String { self }
}

// MARK: - Grid Item

struct LocalCaptureGridItem: View {
    let capture: LocalCapture
    let aspectRatio: CGFloat
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    @State private var thumbnail: UIImage?
    
    var body: some View {
        let thumb = thumbnail ?? captureStore.getThumbnail(for: capture)

        Color.clear
            .aspectRatio(aspectRatio, contentMode: .fit)
            .overlay {
                ZStack {
                    if let thumb {
                        Image(uiImage: thumb)
                            .resizable()
                            .scaledToFill()
                    } else if capture.isVideo {
                        LinearGradient(
                            colors: [
                                Color(.systemGray5),
                                Color(.systemGray4),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                        .overlay {
                            Image(systemName: "video.fill")
                                .font(.title2)
                                .foregroundColor(.white.opacity(0.72))
                        }
                    } else {
                        Color(.systemGray5)
                            .overlay {
                                ProgressView()
                            }
                    }
                }
            }
            .task(id: capture.id) {
                thumbnail = thumb
                if thumbnail == nil {
                    thumbnail = await captureStore.loadThumbnail(for: capture)
                }
            }
            .clipped()
            .contentShape(Rectangle())
        .overlay {
            if capture.isVideo {
                Image(systemName: "play.circle.fill")
                    .font(.system(size: 32))
                    .foregroundColor(.white.opacity(0.9))
                    .shadow(color: .black.opacity(0.3), radius: 2, x: 0, y: 1)
            }
        }
        .overlay(alignment: .bottomLeading) {
            if capture.isVideo, let duration = capture.durationFormatted {
                Text(duration)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.white)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Color.black.opacity(0.6))
                    .clipShape(Capsule())
                    .padding(4)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            statusBadge
                .padding(4)
        }
    }
    
    @ViewBuilder
    private var statusBadge: some View {
        switch capture.status {
        case .local:
            // No badge for local - it's the default state
            EmptyView()
            
        case .verifying:
            HStack(spacing: 2) {
                ProgressView()
                    .scaleEffect(0.6)
                    .tint(.white)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 4)
            .background(.orange.opacity(0.9))
            .clipShape(Capsule())
            
        case .verified:
            HStack(spacing: 3) {
                Image(systemName: "checkmark.seal.fill")
                    .font(.system(size: 10))
                
                if let wordCode = capture.wordCode {
                    Text(wordCode)
                        .font(.system(size: 8, weight: .semibold))
                        .lineLimit(1)
                }
            }
            .foregroundColor(.white)
            .padding(.horizontal, 5)
            .padding(.vertical, 3)
            .background(Color.green.opacity(0.9))
            .clipShape(Capsule())
        }
    }
}

// MARK: - Detail View

struct LocalCaptureDetailView: View {
    let initialCaptureId: String
    let captures: [LocalCapture]
    let spaceComment: String?
    
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    @ObservedObject private var verificationService = VerificationService.shared
    @ObservedObject private var spacesViewModel = SpacesViewModel.shared
    @EnvironmentObject private var authManager: AuthManager
    @EnvironmentObject private var appState: AppState
    @Environment(\.dismiss) private var dismiss
    @Environment(\.screenLayout) private var screenLayout
    
    @State private var currentCaptureId: String
    @State private var showingDeleteConfirm = false
    @State private var showingShareSheet = false
    @State private var shareContent: ShareContent?
    @State private var isPreparingShare = false
    @State private var verificationError: String?
    @State private var showingError = false
    @State private var showSuccessToast = false
    @State private var c2paWarning: String?
    @State private var showAttribution = false
    @State private var showCopiedToast = false
    @State private var showingAddToSpace = false
    @State private var spaceToastMessage: String?
    
    init(initialCaptureId: String, captures: [LocalCapture], spaceComment: String? = nil) {
        self.initialCaptureId = initialCaptureId
        self.captures = captures
        self.spaceComment = spaceComment?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        _currentCaptureId = State(initialValue: initialCaptureId)
    }
    
    private var currentCapture: LocalCapture? {
        captureStore.captures.first { $0.id == currentCaptureId }
    }
    
    private var currentIndex: Int {
        captures.firstIndex(where: { $0.id == currentCaptureId }) ?? 0
    }

    private var usesSplitLayout: Bool {
        screenLayout.isLandscape && screenLayout.isCompactHeight
    }

    private var detailPanelWidth: CGFloat {
        min(max(screenLayout.availableWidth * 0.38, 300), 420)
    }
    
    var body: some View {
        NavigationStack {
            detailContent
            .navigationTitle("Capture Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
            .alert("Delete \(currentCapture?.isVideo == true ? "Video" : "Photo")?", isPresented: $showingDeleteConfirm) {
                Button("Delete", role: .destructive) {
                    deleteCurrent()
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This \(currentCapture?.isVideo == true ? "video" : "photo") will be permanently deleted from your device.")
            }
            .alert("Verification unsuccessful", isPresented: $showingError) {
                Button("OK") {}
            } message: {
                Text(verificationError ?? "Unknown error")
            }
            .sheet(isPresented: $showingShareSheet) {
                if let shareContent {
                    ShareSheet(content: shareContent)
                }
            }
            .sheet(isPresented: $showingAddToSpace) {
                if let currentCapture {
                    AddCaptureToSpaceView(
                        capture: currentCapture,
                        viewModel: spacesViewModel
                    ) { space in
                        showSpaceToast("Added to \(space.name)")
                    }
                }
            }
            .overlay(alignment: .top) {
                if showSuccessToast {
                    successToast
                        .transition(.move(edge: .top).combined(with: .opacity))
                        .zIndex(1)
                }
            }
            .overlay(alignment: .bottom) {
                if let spaceToastMessage {
                    CaptureSpaceToast(message: spaceToastMessage)
                        .padding(.bottom, 18)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .zIndex(1)
                }
            }
            .animation(Theme.Animation.normal, value: spaceToastMessage)
            .onAppear {
                showAttribution = authManager.currentUser?.attributionDefault ?? false
            }
        }
    }

    @ViewBuilder
    private var detailContent: some View {
        if let capture = currentCapture {
            if usesSplitLayout {
                HStack(spacing: 0) {
                    mediaPager
                        .frame(maxWidth: .infinity, maxHeight: .infinity)

                    detailsPanel(for: capture)
                        .frame(width: detailPanelWidth)
                        .frame(maxHeight: .infinity)
                        .background(Color(.systemBackground))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            } else {
                VStack(spacing: 0) {
                    mediaPager

                    VStack(spacing: 12) {
                        Text("\(currentIndex + 1) of \(captures.count)")
                            .font(.caption2.weight(.medium))
                            .foregroundColor(.secondary)

                        if capture.status == .verified {
                            verifiedBanner
                        }

                        metadataRow(for: capture)
                        locationStatusRow(for: capture)
                        depthInfoRow(for: capture)
                        spaceCommentCard
                        actionButtons(for: capture)
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                    .padding(.top, 8)
                    .background(Color(.systemBackground))
                }
            }
        } else {
            Color(.systemBackground)
        }
    }

    private var mediaPager: some View {
        TabView(selection: $currentCaptureId) {
            ForEach(captures) { capture in
                singleCaptureMedia(capture)
                    .tag(capture.id)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .animation(.easeInOut(duration: 0.2), value: currentCaptureId)
    }

    private func detailsPanel(for capture: LocalCapture) -> some View {
        ScrollView {
            VStack(spacing: usesSplitLayout ? 16 : 12) {
                Text("\(currentIndex + 1) of \(captures.count)")
                    .font(.caption2.weight(.medium))
                    .foregroundColor(.secondary)

                if capture.status == .verified {
                    verifiedBanner
                }

                metadataRow(for: capture)
                locationStatusRow(for: capture)
                depthInfoRow(for: capture)
                spaceCommentCard
                actionButtons(for: capture)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, usesSplitLayout ? 20 : 16)
            .padding(.top, usesSplitLayout ? 20 : 8)
            .padding(.bottom, usesSplitLayout ? 20 : 8)
        }
        .scrollBounceBehavior(.basedOnSize)
    }
    
    // MARK: - Single Capture Media (one page in the pager)
    
    @ViewBuilder
    private func singleCaptureMedia(_ capture: LocalCapture) -> some View {
        if capture.isVideo {
            VideoMediaPage(capture: capture, captureStore: captureStore)
        } else {
            PhotoMediaPage(capture: capture, captureStore: captureStore)
        }
    }
}

/// Async photo page that loads the full-resolution image off the main thread
private struct PhotoMediaPage: View {
    let capture: LocalCapture
    let captureStore: LocalCaptureStore
    @State private var image: UIImage?
    
    var body: some View {
        GeometryReader { geometry in
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(maxWidth: geometry.size.width, maxHeight: geometry.size.height)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .frame(width: geometry.size.width, height: geometry.size.height)
            } else {
                Rectangle()
                    .fill(Color(.systemGray5))
                    .overlay { ProgressView() }
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .task {
                        await captureStore.waitForWriteCompletion(captureId: capture.id)
                        image = await captureStore.loadFullImage(for: capture)
                    }
            }
        }
        .padding(.horizontal, 4)
    }
}

/// Video page -- player is created once and reused across re-renders
private struct VideoMediaPage: View {
    let capture: LocalCapture
    let captureStore: LocalCaptureStore
    @State private var player: AVPlayer?
    
    var body: some View {
        GeometryReader { geometry in
            if let player {
                VideoPlayer(player: player)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .frame(width: geometry.size.width, height: geometry.size.height)
            } else {
                Rectangle()
                    .fill(Color(.systemGray5))
                    .overlay {
                        VStack(spacing: 8) {
                            Image(systemName: "video.slash")
                                .font(.largeTitle)
                            Text("Video unavailable")
                                .font(.caption)
                        }
                        .foregroundColor(.gray)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }
        }
        .padding(.horizontal, 4)
        .onAppear {
            if player == nil, let url = captureStore.getVideoURL(for: capture) {
                // Set audio session to playback so audio plays even when iPhone is on silent mode
                try? AVAudioSession.sharedInstance().setCategory(.playback)
                try? AVAudioSession.sharedInstance().setActive(true)
                player = AVPlayer(url: url)
            }
        }
        .onDisappear {
            player?.pause()
            player = nil
        }
    }
}

// MARK: - LocalCaptureDetailView helpers
extension LocalCaptureDetailView {
    @ViewBuilder
    var spaceCommentCard: some View {
        if let spaceComment {
            SpaceCaptureCommentCard(comment: spaceComment)
        }
    }
    
    // MARK: - Delete with navigation to next/previous
    
    func deleteCurrent() {
        guard let capture = currentCapture else { return }
        let idx = currentIndex
        
        // Navigate to an adjacent capture before deleting
        if captures.count > 1 {
            if idx < captures.count - 1 {
                currentCaptureId = captures[idx + 1].id
            } else {
                currentCaptureId = captures[idx - 1].id
            }
            captureStore.deleteCapture(capture)
        } else {
            captureStore.deleteCapture(capture)
            dismiss()
        }
    }
    
    // MARK: - Success Toast
    
    var successToast: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.title2)
                    .foregroundColor(.white)
                
                VStack(alignment: .leading, spacing: 2) {
                    Text("Verification Complete")
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(.white)
                    
                    if let capture = currentCapture, let wordCode = verificationService.getWordCode(for: capture) {
                        Button {
                            UIPasteboard.general.string = wordCode
                            let feedback = UINotificationFeedbackGenerator()
                            feedback.notificationOccurred(.success)
                        } label: {
                            HStack(spacing: 4) {
                                Text(wordCode)
                                    .font(.caption.weight(.bold))
                                    .foregroundColor(.white)
                                Image(systemName: "doc.on.doc")
                                    .font(.system(size: 9))
                                    .foregroundColor(.white.opacity(0.7))
                            }
                        }
                        .buttonStyle(.plain)
                    } else {
                        Text("Your capture is now verified and ready to share.")
                            .font(.caption)
                            .foregroundColor(.white.opacity(0.9))
                    }
                }
                
                Spacer()
            }
            .padding()
            .background(Color.green)

            if c2paWarning != nil {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.caption)
                        .foregroundColor(.orange)
                    Text("C2PA credentials could not be embedded. Your capture is verified but lacks portable provenance.")
                        .font(.caption2)
                        .foregroundColor(.white.opacity(0.9))
                }
                .padding(.horizontal)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.black.opacity(0.7))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .shadow(color: .black.opacity(0.2), radius: 8, y: 4)
        .padding(.horizontal)
        .padding(.top, 8)
    }
    
    // MARK: - Verified Banner
    
    var verifiedBanner: some View {
        let wordCode: String? = {
            guard let capture = currentCapture else { return nil }
            return verificationService.getWordCode(for: capture)
        }()
        
        return Button {
            if let code = wordCode {
                UIPasteboard.general.string = code
                showCopiedToast = true
                let feedback = UINotificationFeedbackGenerator()
                feedback.notificationOccurred(.success)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                    withAnimation { showCopiedToast = false }
                }
            }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "checkmark.seal.fill")
                    .foregroundColor(.white)
                    .font(.title3)
                
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(wordCode ?? "Verified")
                            .font(.subheadline.weight(.bold))
                            .foregroundColor(.white)
                        
                        if wordCode != nil {
                            Image(systemName: showCopiedToast ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 11))
                                .foregroundColor(.white.opacity(0.8))
                        }
                    }
                    Text(showCopiedToast ? "Copied to clipboard!" : "Cryptographically verified by ProveIT")
                        .font(.caption)
                        .foregroundColor(.white.opacity(0.9))
                }
                
                Spacer()
            }
            .padding(12)
            .background(Color.green)
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }
    
    // MARK: - Compact Metadata Row
    
    func metadataRow(for capture: LocalCapture) -> some View {
        HStack(spacing: 12) {
            if capture.isVideo {
                Label("Video", systemImage: "video.fill")
                    .font(.caption.weight(.medium))
                    .foregroundColor(.accentColor)
            }
            
            if capture.status != .verified {
                Label(capture.status.displayName, systemImage: capture.status.iconName)
                    .font(.caption.weight(.medium))
                    .foregroundColor(statusColor(for: capture))
            }
            
            if let duration = capture.durationFormatted {
                Label(duration, systemImage: "clock")
            }
            
            Spacer()
            
            Label(capture.fileSizeFormatted, systemImage: "doc")
        }
        .font(.caption)
        .foregroundColor(.secondary)
    }
    
    @ViewBuilder
    func locationStatusRow(for capture: LocalCapture) -> some View {
        if capture.isLocationPending {
            Label("Location metadata is still loading.", systemImage: "location")
                .font(.caption)
                .foregroundColor(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if capture.didLocationLookupFail {
            Label("Location unavailable for this capture.", systemImage: "location.slash")
                .font(.caption)
                .foregroundColor(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    
    func statusColor(for capture: LocalCapture) -> Color {
        switch capture.status {
        case .local: return .gray
        case .verifying: return .orange
        case .verified: return .green
        }
    }
    
    // MARK: - Depth Info
    
    @ViewBuilder
    func depthInfoRow(for capture: LocalCapture) -> some View {
        if let dc = capture.depthCapability {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "cube.transparent")
                        .font(.caption)
                    Text("Depth: \(dc)")
                        .font(.caption.weight(.medium))
                    
                    if capture.screenDetected == true {
                        Label("Screen detected", systemImage: "exclamationmark.triangle.fill")
                            .font(.caption2.weight(.bold))
                            .foregroundColor(.yellow)
                    }
                    
                    Spacer()
                }
                
                HStack(spacing: 12) {
                    if let v = capture.depthVariance {
                        Text("var: \(v, specifier: "%.4f")")
                    }
                    if let f = capture.flatSurfaceRatio {
                        Text("flat: \(f, specifier: "%.2f")")
                    }
                }
                .font(.system(size: 10, design: .monospaced))
            }
            .foregroundColor(.secondary)
            .padding(.vertical, 4)
        }
    }
    
    // MARK: - Action Buttons
    
    @ViewBuilder
    func actionButtons(for capture: LocalCapture) -> some View {
        VStack(spacing: 10) {
            switch capture.status {
            case .local:
                if !authManager.isAnonymous {
                    Toggle(isOn: $showAttribution) {
                        Label("Show my name as author", systemImage: "person.text.rectangle")
                            .font(.subheadline)
                    }
                    .tint(.accentColor)
                }
                
                Button {
                    verifyCapture(capture)
                } label: {
                    Label("Verify & Share", systemImage: "checkmark.seal")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                }
                .buttonStyle(.borderedProminent)

                Button(role: .destructive) {
                    showingDeleteConfirm = true
                } label: {
                    Label("Delete", systemImage: "trash")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                }
                .buttonStyle(.bordered)

                addToSpaceButtonIfAvailable(for: capture)
                
            case .verifying:
                VStack(spacing: 6) {
                    HStack(spacing: 8) {
                        ProgressView()
                            .scaleEffect(0.8)
                        Text("Verifying...")
                            .font(.subheadline)
                    }

                    if verificationService.currentVerificationId == capture.id,
                       let hint = verificationService.verificationHint {
                        Text(hint)
                            .font(.caption)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(.secondary)
                    }
                }
                .foregroundColor(.orange)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)

                addToSpaceButtonIfAvailable(for: capture)
                
            case .verified:
                Button {
                    prepareAndShare(capture)
                } label: {
                    if isPreparingShare {
                        HStack(spacing: 8) {
                            ProgressView()
                                .scaleEffect(0.8)
                            Text("Preparing...")
                                .font(.subheadline)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                    } else {
                        Label("Share Proof", systemImage: "square.and.arrow.up")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(isPreparingShare)

                addToSpaceButtonIfAvailable(for: capture)

                Label("Verified captures are stored on-chain and cannot be deleted.", systemImage: "lock.fill")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
            }
        }
    }

    @ViewBuilder
    func addToSpaceButtonIfAvailable(for capture: LocalCapture) -> some View {
        if canAddCaptureToAnotherSpace(capture) {
            Button {
                showingAddToSpace = true
            } label: {
                Label(addToSpaceButtonTitle(for: capture), systemImage: "folder.badge.plus")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 4)
            }
            .buttonStyle(.bordered)
        }
    }

    func canAddCaptureToAnotherSpace(_ capture: LocalCapture) -> Bool {
        appState.canShowSpacesTab && !spacesViewModel.spacesAvailableForAdding(capture: capture).isEmpty
    }

    func addToSpaceButtonTitle(for capture: LocalCapture) -> String {
        spacesViewModel.containsCaptureInAnySpace(capture) ? "Add to Another Space" : "Add to Space"
    }
    
    // MARK: - Actions
    
    static let maxUploadBytes = 50 * 1024 * 1024
    
    func prepareAndShare(_ capture: LocalCapture) {
        guard !isPreparingShare else { return }
        isPreparingShare = true
        
        Task {
            defer { isPreparingShare = false }
            
            guard let content = await verificationService.getShareContent(for: capture) else {
                verificationError = "Could not prepare content for sharing."
                showingError = true
                return
            }
            
            if content.videoURL == nil && content.image == nil && content.url == nil && content.text == nil {
                verificationError = "No content available to share."
                showingError = true
                return
            }
            
            shareContent = content
            showingShareSheet = true
        }
    }

    func showSpaceToast(_ message: String) {
        spaceToastMessage = message
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            if spaceToastMessage == message {
                spaceToastMessage = nil
            }
        }
    }
    
    func verifyCapture(_ capture: LocalCapture) {
        if capture.fileSize > Self.maxUploadBytes {
            let sizeMB = capture.fileSize / 1024 / 1024
            verificationError = "File is too large (\(sizeMB)MB). Maximum upload size is 50MB."
            showingError = true
            return
        }
        
        Task {
            do {
                let result = try await verificationService.verifyCapture(capture, showAttribution: showAttribution)
                NotificationCenter.default.post(name: .captureVerified, object: capture.id)

                c2paWarning = result.c2paWarning

                withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) {
                    showSuccessToast = true
                }
                
                try? await Task.sleep(for: .seconds(c2paWarning != nil ? 5 : 3))
                withAnimation(.easeOut(duration: 0.3)) {
                    showSuccessToast = false
                    c2paWarning = nil
                }
            } catch {
                verificationError = error.localizedDescription
                showingError = true
            }
        }
    }
}

private struct AddCaptureToSpaceView: View {
    @Environment(\.dismiss) private var dismiss
    let capture: LocalCapture
    @ObservedObject var viewModel: SpacesViewModel
    let onAdded: (UserSpace) -> Void
    @State private var navigationPath: [UserSpace.ID] = []
    @State private var addingSpaceID: UserSpace.ID?

    var body: some View {
        NavigationStack(path: $navigationPath) {
            List {
                Section {
                    let availableSpaces = viewModel.spacesAvailableForAdding(capture: capture)

                    if availableSpaces.isEmpty {
                        ContentUnavailableView {
                            Label("No Available Spaces", systemImage: "folder.badge.questionmark")
                        } description: {
                            Text("This capture has already been added to every available space.")
                        }
                        .frame(maxWidth: .infinity)
                    } else {
                        ForEach(availableSpaces) { space in
                            Button {
                                select(space)
                            } label: {
                                AddCaptureSpaceRow(
                                    space: space,
                                    isSelected: false,
                                    isAdding: viewModel.isAddingCapture(to: space.id) || addingSpaceID == space.id
                                )
                            }
                            .buttonStyle(.plain)
                            .disabled(addingSpaceID != nil || viewModel.isAddingCapture(to: space.id))
                        }
                    }
                } footer: {
                    Text("Frozen spaces cannot receive new captures until they are unfrozen.")
                }
            }
            .navigationTitle("Add to Space")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: UserSpace.ID.self) { spaceID in
                if let space = viewModel.space(withID: spaceID) {
                    AddCaptureCommentView(
                        capture: capture,
                        space: space,
                        isAdding: viewModel.isAddingCapture(to: space.id) || addingSpaceID == space.id
                    ) { comment in
                        addCapture(to: space, comment: comment)
                    }
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        dismiss()
                    }
                }
            }
        }
    }

    private func select(_ space: UserSpace) {
        navigationPath.append(space.id)
    }

    private func addCapture(to space: UserSpace, comment: String?) {
        guard addingSpaceID == nil else { return }
        addingSpaceID = space.id

        Task {
            defer { addingSpaceID = nil }
            guard let updatedSpace = await viewModel.addCaptureRemotely(capture, to: space.id, comment: comment) else { return }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            onAdded(updatedSpace)
            dismiss()
        }
    }
}

private struct AddCaptureCommentView: View {
    let capture: LocalCapture
    let space: UserSpace
    let isAdding: Bool
    let onAdd: (String?) -> Void

    @State private var comment = ""

    private var trimmedComment: String? {
        comment.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
    }

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                    Label(space.name, systemImage: "folder.fill")
                        .font(.headline)
                        .foregroundStyle(Theme.Colors.textPrimary)

                    Text(capture.capturedAt, style: .date)
                        .font(.caption)
                        .foregroundStyle(Theme.Colors.textSecondary)
                }
                .padding(.vertical, Theme.Spacing.xs)
            }

            Section {
                TextEditor(text: $comment)
                    .frame(minHeight: 110)
                    .accessibilityLabel("Capture comment")
            } header: {
                Text("Comment")
            } footer: {
                Text("Optional. Everyone with access to this space can see this comment on the capture detail page.")
            }

            Section {
                Button {
                    onAdd(trimmedComment)
                } label: {
                    HStack {
                        Label(isAdding ? "Adding Capture" : "Add Capture", systemImage: "folder.badge.plus")
                            .frame(maxWidth: .infinity)
                        if isAdding {
                            ProgressView()
                        }
                    }
                }
                .disabled(isAdding)
            }
        }
        .navigationTitle("Add Comment")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct AddCaptureSpaceRow: View {
    let space: UserSpace
    let isSelected: Bool
    let isAdding: Bool

    var body: some View {
        HStack(spacing: Theme.Spacing.md) {
            Image(systemName: "folder.fill")
                .font(.title3)
                .foregroundStyle(space.isFrozen ? Color.secondary : Theme.Colors.brandYellow)
                .frame(width: 28)

            VStack(alignment: .leading, spacing: Theme.Spacing.xxxs) {
                Text(space.name)
                    .foregroundStyle(Theme.Colors.textPrimary)

                Label(space.isFrozen ? "Frozen" : space.visibility.title, systemImage: space.isFrozen ? "pause.circle" : "globe")
                    .font(.caption)
                    .foregroundStyle(Theme.Colors.textSecondary)
            }

            Spacer()

            if isAdding {
                ProgressView()
                    .accessibilityLabel("Adding Capture")
            } else if isSelected {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(.green)
                    .accessibilityLabel("Already added")
            }
        }
        .contentShape(Rectangle())
    }
}

private struct CaptureSpaceToast: View {
    let message: String

    var body: some View {
        Label(message, systemImage: "checkmark.circle.fill")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.white)
            .padding(.horizontal, Theme.Spacing.md)
            .padding(.vertical, Theme.Spacing.sm)
            .background(Color.black.opacity(0.84), in: Capsule())
            .padding(.horizontal, Theme.Spacing.md)
            .accessibilityAddTraits(.isStaticText)
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}

#Preview {
    GalleryView()
        .environmentObject(AppState())
}
