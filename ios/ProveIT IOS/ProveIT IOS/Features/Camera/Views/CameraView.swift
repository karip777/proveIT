import SwiftUI
import AVFoundation
import CoreLocation

/// Main camera capture view - auto-saves like native iOS Camera
struct CameraView: View {
    @StateObject private var cameraManager = CameraManager()
    @StateObject private var locationService = LocationService.shared
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    @EnvironmentObject var appState: AppState
    @Environment(\.screenLayout) private var screenLayout
    @AppStorage("includeLocation") private var includeLocation = true
    
    @State private var showingPermissionAlert = false
    @State private var captureScale: CGFloat = 1.0
    @State private var showFlash = false
    @State private var lastCapturedImage: UIImage?
    @State private var isCapturing = false
    @State private var isPinching = false
    @State private var showExposureSlider = false
    @State private var exposureDragOffset: CGFloat = 0
    @State private var galleryThumbnail: UIImage?
    @State private var isVisible = false
    @State private var isCheckingInitialPermissions = false
    @State private var shouldStopSessionAfterCapture = false
    
    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            
            // Preview is ALWAYS rendered at this fixed position so it
            // never gets destroyed/recreated during orientation changes.
            cameraPreviewContent
            
            if screenLayout.isLandscape {
                landscapeOverlay
            } else {
                portraitOverlay
            }

            sceneAnalysisWarningOverlay
        }
        .onAppear {
            isVisible = true
            shouldStopSessionAfterCapture = false
            startCameraIfActive()
            loadGalleryThumbnail()
            updateCaptureOrientationFromActiveScene()
        }
        .onChange(of: appState.selectedTab) { _, tab in
            if tab == .camera {
                shouldStopSessionAfterCapture = false
                startCameraIfActive()
            } else {
                stopCameraIfInactive()
            }
        }
        .onChange(of: screenLayout.size) { _, _ in
            updateCaptureOrientationFromActiveScene()
        }
        .onChange(of: isCapturing) { _, capturing in
            guard !capturing, shouldStopSessionAfterCapture, !isVisible else { return }
            cameraManager.stopSession()
            shouldStopSessionAfterCapture = false
        }
        .onChange(of: captureStore.captures.first?.id) { _, _ in
            loadGalleryThumbnail()
        }
        .onDisappear {
            isVisible = false
            if isCapturing || cameraManager.isCapturing {
                shouldStopSessionAfterCapture = true
            } else {
                cameraManager.stopSession()
            }
            // Cancel any ongoing recording
            if cameraManager.isRecording {
                cameraManager.cancelRecording()
            }
        }
        .alert("Camera Access Required", isPresented: $showingPermissionAlert) {
            Button("Open Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("ProveIT needs camera access to capture verified photos. Please enable it in Settings.")
        }
    }
    
    // MARK: - Portrait Controls Overlay
    
    private var portraitOverlay: some View {
        VStack(spacing: 0) {
            topControlBar
                .frame(height: 50)
                .background(Color.black)
            
            Spacer()
            
            VStack(spacing: 0) {
                if !cameraManager.availableZoomFactors.isEmpty {
                    zoomSelector
                        .padding(.top, 8)
                        .padding(.bottom, 4)
                }
                
                modeSelector
                    .padding(.bottom, 8)
                
                bottomControlBar
                    .frame(height: 80)
            }
            .background(Color.black)
        }
    }

    private var usesCompactLandscapeControls: Bool {
        screenLayout.isLandscape && screenLayout.isCompactHeight
    }

    private var landscapeControlSpacing: CGFloat {
        usesCompactLandscapeControls ? 8 : 12
    }

    private var landscapeSidebarWidth: CGFloat {
        usesCompactLandscapeControls ? 76 : 90
    }

    private var landscapeEdgePadding: CGFloat {
        usesCompactLandscapeControls ? 8 : 12
    }

    private var landscapeButtonSize: CGFloat {
        usesCompactLandscapeControls ? 40 : 44
    }

    private var landscapeCaptureButtonSize: CGFloat {
        usesCompactLandscapeControls ? 64 : 75
    }

    private var sceneWarningBottomPadding: CGFloat {
        if screenLayout.isLandscape {
            return screenLayout.safeAreaInsets.bottom + (usesCompactLandscapeControls ? 84 : 92)
        }
        return screenLayout.safeAreaInsets.bottom + 156
    }
    
    // MARK: - Landscape Controls Overlay
    
    private var landscapeOverlay: some View {
        HStack(spacing: 0) {
            landscapeLeadingControls
            
            Spacer()
            
            landscapeTrailingControls
        }
    }

    private var landscapeLeadingControls: some View {
        VStack(spacing: landscapeControlSpacing) {
            Button {
                toggleFlash()
            } label: {
                Image(systemName: flashIcon)
                    .font(.system(size: usesCompactLandscapeControls ? 18 : 20))
                    .foregroundColor(flashColor)
                    .frame(width: landscapeButtonSize, height: landscapeButtonSize)
            }
            .disabled(cameraManager.isRecording)

            if cameraManager.depthCapability != .none {
                HStack(spacing: 4) {
                    Image(systemName: "cube.transparent")
                        .font(.system(size: 10))
                    Text(cameraManager.depthCapability == .lidar ? "LiDAR" : "Depth")
                        .font(.system(size: 10, weight: .medium))
                        .fixedSize()
                }
                .foregroundColor(.white.opacity(0.6))
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(Color.white.opacity(0.1), in: Capsule())
            }

            Spacer(minLength: landscapeControlSpacing)

            Button {
                appState.navigateToGallery()
            } label: {
                thumbnailView
            }
            .disabled(cameraManager.isRecording || isCapturing)
        }
        .frame(width: landscapeSidebarWidth)
        .padding(.top, landscapeEdgePadding)
        .padding(.bottom, 4)
        .safeAreaPadding(.bottom)
        .background(Color.black)
    }

    private var landscapeTrailingControls: some View {
        ViewThatFits(in: .vertical) {
            landscapeTrailingControlsContent(isCompact: usesCompactLandscapeControls)
            landscapeTrailingControlsContent(isCompact: true)
        }
        .frame(width: landscapeSidebarWidth)
        .padding(.top, landscapeEdgePadding)
        .padding(.bottom, 4)
        .safeAreaPadding(.bottom)
        .background(Color.black)
    }

    private func landscapeTrailingControlsContent(isCompact: Bool) -> some View {
        VStack(spacing: isCompact ? 8 : landscapeControlSpacing) {
            landscapeStatusBadge(isCompact: isCompact)

            Spacer(minLength: isCompact ? 6 : landscapeControlSpacing)

            if !cameraManager.availableZoomFactors.isEmpty {
                VStack(spacing: 0) {
                    ForEach(cameraManager.availableZoomFactors, id: \.self) { factor in
                        ZoomButton(
                            factor: factor,
                            wideAngleBase: cameraManager.wideAngleZoomFactor,
                            isSelected: isZoomSelected(factor),
                            diameter: isCompact ? 38 : 44,
                            action: {
                                withAnimation(.easeInOut(duration: 0.2)) {
                                    cameraManager.setZoom(factor)
                                }
                                let impact = UIImpactFeedbackGenerator(style: .light)
                                impact.impactOccurred()
                            }
                        )
                    }
                }
            }

            modeSelectorContent(vertical: true, compact: isCompact)

            Spacer(minLength: isCompact ? 6 : landscapeControlSpacing)

            if cameraManager.captureMode == .photo {
                CaptureButton(
                    isCapturing: isCapturing,
                    size: isCompact ? 64 : landscapeCaptureButtonSize
                ) {
                    capturePhoto()
                }
                .scaleEffect(captureScale)
            } else {
                RecordButton(
                    isRecording: cameraManager.isRecording,
                    size: isCompact ? 64 : landscapeCaptureButtonSize
                ) {
                    toggleRecording()
                }
            }

            Spacer(minLength: isCompact ? 6 : landscapeControlSpacing)

            Button {
                withAnimation(.easeInOut(duration: 0.3)) {
                    cameraManager.switchCamera()
                }
            } label: {
                Image(systemName: "arrow.triangle.2.circlepath")
                    .font(.system(size: isCompact ? 20 : 22))
                    .foregroundColor(.white)
                    .frame(width: isCompact ? 40 : 44, height: isCompact ? 40 : 44)
            }
            .opacity(cameraManager.isRecording ? 0.3 : 1)
            .disabled(cameraManager.isRecording)
        }
    }

    private func landscapeStatusBadge(isCompact: Bool) -> some View {
        Group {
            if !cameraManager.isRecording {
                HStack(spacing: 5) {
                    Image(systemName: "checkmark.seal.fill")
                        .font(.system(size: 10))
                        .foregroundColor(.green)
                    Text("Verified")
                        .font(.system(size: isCompact ? 9 : 10, weight: .medium))
                }
                .foregroundColor(.white)
                .padding(.horizontal, isCompact ? 6 : 8)
                .padding(.vertical, 4)
                .background(Color.white.opacity(0.15), in: Capsule())
            } else {
                HStack(spacing: 4) {
                    Circle()
                        .fill(Color.red)
                        .frame(width: 8, height: 8)
                    Text("REC")
                        .font(.system(size: 12, weight: .bold))
                }
                .foregroundColor(.red)
                .padding(.horizontal, isCompact ? 6 : 8)
                .padding(.vertical, 4)
                .background(Color.red.opacity(0.2), in: Capsule())
            }
        }
    }
    
    // MARK: - Camera Preview (persistent, never recreated)
    
    private var cameraPreviewContent: some View {
        ZStack {
            Color.black

            GeometryReader { previewGeo in
                ZStack {
                    CameraPreviewView(
                        session: cameraManager.captureSession,
                        cameraPosition: cameraManager.cameraPosition,
                        onTapFocus: { devicePoint, viewPoint in
                            Self.focusFeedback.impactOccurred()
                            cameraManager.focus(at: devicePoint, viewPoint: viewPoint)
                            showExposureSlider = true
                            exposureDragOffset = 0
                        },
                        onInterfaceOrientationChange: { interfaceOrientation in
                            cameraManager.updateCaptureOrientation(interfaceOrientation)
                        }
                    )
                    .clipped()
                    .gesture(pinchToZoomGesture)

                    if let vp = cameraManager.focusViewPoint {
                        let posX = vp.x * previewGeo.size.width
                        let posY = vp.y * previewGeo.size.height

                        FocusIndicatorView(
                            exposureOffset: cameraManager.exposureOffset,
                            showSlider: showExposureSlider
                        )
                        .position(x: posX, y: posY)
                        .allowsHitTesting(false)
                        .transition(.opacity)
                        .animation(.easeOut(duration: 0.15), value: cameraManager.focusViewPoint != nil)

                        Color.clear
                            .contentShape(Rectangle())
                            .frame(width: 160, height: previewGeo.size.height * 0.6)
                            .position(x: posX, y: posY)
                            .gesture(
                                DragGesture(minimumDistance: 4)
                                    .onChanged { value in
                                        showExposureSlider = true
                                        let delta = Float(-value.translation.height / 150)
                                        cameraManager.adjustExposure(by: delta)
                                    }
                                    .onEnded { _ in
                                        cameraManager.finishExposureAdjustment()
                                    }
                            )
                    }

                    if cameraManager.isRecording {
                        VStack {
                            recordingIndicator
                                .padding(.top, 16)
                            Spacer()
                        }
                    }

                    if isPinching {
                        zoomIndicatorOverlay
                    }

                    if showFlash {
                        Color.white
                            .ignoresSafeArea()
                            .transition(.opacity)
                    }

                    if let error = cameraManager.error, !cameraManager.isSessionRunning {
                        cameraErrorView(error)
                    }
                }
            }
            .padding(cameraPreviewInsets)
        }
    }

    private var cameraPreviewInsets: EdgeInsets {
        // Match the AVCaptureVideoPreviewLayer bounds to the visible capture area.
        // If it extends behind controls, aspect-fill crops tighter than the saved media.
        if screenLayout.isLandscape {
            return EdgeInsets(
                top: 0,
                leading: landscapeSidebarWidth,
                bottom: 0,
                trailing: landscapeSidebarWidth
            )
        }

        return EdgeInsets(
            top: 50,
            leading: 0,
            bottom: portraitBottomControlsHeight,
            trailing: 0
        )
    }

    private var portraitBottomControlsHeight: CGFloat {
        var height: CGFloat = 80
        height += 24

        if !cameraManager.availableZoomFactors.isEmpty {
            height += 56
        }

        return height
    }

    @ViewBuilder
    private var sceneAnalysisWarningOverlay: some View {
        if let analysis = cameraManager.lastSceneAnalysis, analysis.screenDetected {
            VStack {
                Spacer()
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundColor(.black)
                    Text("Screen detected — capture may be flagged")
                        .font(.caption.weight(.semibold))
                        .foregroundColor(.black)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color.yellow.opacity(0.95), in: Capsule())
                .padding(.horizontal, screenLayout.contentHorizontalPadding + (screenLayout.isLandscape ? landscapeSidebarWidth : 0))
                .padding(.bottom, sceneWarningBottomPadding)
            }
            .ignoresSafeArea(edges: .bottom)
            .allowsHitTesting(false)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .animation(.easeInOut, value: cameraManager.lastSceneAnalysis?.screenDetected)
        }
    }
    
    // MARK: - Recording Indicator
    
    private var recordingIndicator: some View {
        VStack(spacing: 6) {
            HStack(spacing: 8) {
                Circle()
                    .fill(Color.red)
                    .frame(width: 10, height: 10)
                
                Text(formatDuration(cameraManager.recordingDuration))
                    .font(.system(size: 16, weight: .semibold, design: .monospaced))
                    .foregroundColor(.white)
                
                Text("/ \(formatDuration(CameraManager.maxRecordingDuration))")
                    .font(.system(size: 12, weight: .medium, design: .monospaced))
                    .foregroundColor(.white.opacity(0.6))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(Color.black.opacity(0.6))
            .clipShape(Capsule())
            
            // Progress bar
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(Color.white.opacity(0.2))
                        .frame(height: 3)
                    
                    Capsule()
                        .fill(recordingProgressColor)
                        .frame(width: geo.size.width * recordingProgress, height: 3)
                        .animation(.linear(duration: 0.1), value: recordingProgress)
                }
            }
            .frame(width: 160, height: 3)
        }
    }
    
    private var recordingProgress: Double {
        min(cameraManager.recordingDuration / CameraManager.maxRecordingDuration, 1.0)
    }
    
    private var recordingProgressColor: Color {
        recordingProgress > 0.85 ? .red : .white
    }
    
    private func formatDuration(_ duration: TimeInterval) -> String {
        let minutes = Int(duration) / 60
        let seconds = Int(duration) % 60
        return String(format: "%02d:%02d", minutes, seconds)
    }
    
    // MARK: - Mode Selector
    
    private var modeSelector: some View {
        modeSelectorContent(vertical: false)
    }

    private func modeSelectorContent(vertical: Bool, compact: Bool = false) -> some View {
        let content = ForEach(CaptureMode.allCases, id: \.self) { mode in
            Button {
                Task {
                    await handleCaptureModeSelection(mode)
                }
            } label: {
                Text(mode.displayName)
                    .font(.system(size: compact ? 12 : 13, weight: cameraManager.captureMode == mode ? .bold : .medium))
                    .foregroundColor(cameraManager.captureMode == mode ? .yellow : .white.opacity(0.6))
                    .fixedSize()
            }
            .disabled(cameraManager.isRecording)
        }
        
        return Group {
            if vertical {
                VStack(spacing: compact ? 8 : 12) { content }
            } else {
                HStack(spacing: 24) { content }
            }
        }
    }
    
    // MARK: - Pinch to Zoom Gesture
    
    private var pinchToZoomGesture: some Gesture {
        MagnificationGesture()
            .onChanged { scale in
                isPinching = true
                cameraManager.handlePinchZoom(scale: scale)
            }
            .onEnded { _ in
                isPinching = false
                cameraManager.finishPinchZoom()
            }
    }
    
    // MARK: - Zoom Indicator Overlay
    
    private var zoomIndicatorOverlay: some View {
        VStack {
            Text(zoomDisplayText)
                .font(.system(size: 48, weight: .semibold, design: .rounded))
                .foregroundColor(.white)
                .shadow(color: .black.opacity(0.5), radius: 4, x: 0, y: 2)
        }
        .transition(.opacity)
    }
    
    private var zoomDisplayText: String {
        let userZoom = cameraManager.currentZoom / cameraManager.wideAngleZoomFactor
        if userZoom < 1.0 {
            return String(format: "%.1fx", userZoom)
        } else if userZoom == floor(userZoom) {
            return String(format: "%.0fx", userZoom)
        } else {
            return String(format: "%.1fx", userZoom)
        }
    }
    
    // MARK: - Zoom Selector
    
    private var zoomSelector: some View {
        HStack(spacing: 0) {
            ForEach(cameraManager.availableZoomFactors, id: \.self) { factor in
                ZoomButton(
                    factor: factor,
                    wideAngleBase: cameraManager.wideAngleZoomFactor,
                    isSelected: isZoomSelected(factor),
                    action: {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            cameraManager.setZoom(factor)
                        }
                        let impact = UIImpactFeedbackGenerator(style: .light)
                        impact.impactOccurred()
                    }
                )
            }
        }
        .padding(.horizontal, 20)
    }
    
    /// Check if a zoom factor button should appear selected
    private func isZoomSelected(_ factor: CGFloat) -> Bool {
        let zoom = cameraManager.currentZoom
        let factors = cameraManager.availableZoomFactors
        
        // Find the nearest preset
        guard let nearest = factors.min(by: { abs($0 - zoom) < abs($1 - zoom) }) else {
            return false
        }
        
        return factor == nearest
    }
    
    // MARK: - Top Control Bar
    
    private var topControlBar: some View {
        HStack(alignment: .center) {
            // Flash/Torch button
            Button {
                toggleFlash()
            } label: {
                Image(systemName: flashIcon)
                    .font(.system(size: 20))
                    .foregroundColor(flashColor)
                    .frame(width: 44, height: 44)
            }
            .disabled(cameraManager.isRecording)
            
            Spacer()
            
            // ProveIT badge / Recording badge
            if cameraManager.isRecording {
                HStack(spacing: 6) {
                    Circle()
                        .fill(Color.red)
                        .frame(width: 8, height: 8)
                    Text("REC")
                        .font(.system(size: 12, weight: .bold))
                }
                .foregroundColor(.red)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Color.red.opacity(0.2), in: Capsule())
            } else {
                HStack(spacing: 5) {
                    Image(systemName: "checkmark.seal.fill")
                        .font(.system(size: 12))
                        .foregroundColor(.green)
                    Text("Verified Capture")
                        .font(.system(size: 12, weight: .medium))
                }
                .foregroundColor(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Color.white.opacity(0.15), in: Capsule())
            }
            
            Spacer()
            
            if cameraManager.depthCapability != .none {
                HStack(spacing: 4) {
                    Image(systemName: "cube.transparent")
                        .font(.system(size: 10))
                    Text(cameraManager.depthCapability == .lidar ? "LiDAR" : "Depth")
                        .font(.system(size: 10, weight: .medium))
                        .fixedSize()
                }
                .foregroundColor(.white.opacity(0.6))
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(Color.white.opacity(0.1), in: Capsule())
            } else {
                Color.clear
                    .frame(width: 44, height: 44)
            }
        }
        .padding(.horizontal, 16)
    }
    
    // MARK: - Bottom Control Bar
    
    /// Get the thumbnail image - either just captured or most recent from store
    private var thumbnailImage: UIImage? {
        if let lastImage = lastCapturedImage,
           captureStore.captures.first != nil {
            return lastImage
        }
        return galleryThumbnail
    }
    
    private var bottomControlBar: some View {
        HStack(alignment: .center) {
            // Gallery thumbnail (left) - shows most recent capture
            Button {
                appState.navigateToGallery()
            } label: {
                thumbnailView
            }
            .frame(width: 70)
            .disabled(cameraManager.isRecording || isCapturing)
            
            Spacer()
            
            // Capture/Record button (center)
            if cameraManager.captureMode == .photo {
                CaptureButton(isCapturing: isCapturing) {
                    capturePhoto()
                }
                .scaleEffect(captureScale)
            } else {
                RecordButton(isRecording: cameraManager.isRecording) {
                    toggleRecording()
                }
            }
            
            Spacer()
            
            // Camera flip button (right) - only when not recording
            Button {
                withAnimation(.easeInOut(duration: 0.3)) {
                    cameraManager.switchCamera()
                }
            } label: {
                Image(systemName: "arrow.triangle.2.circlepath")
                    .font(.system(size: 24))
                    .foregroundColor(.white)
                    .frame(width: 44, height: 44)
            }
            .frame(width: 70)
            .opacity(cameraManager.isRecording ? 0.3 : 1)
            .disabled(cameraManager.isRecording)
        }
        .padding(.horizontal, 24)
    }
    
    @ViewBuilder
    private var thumbnailView: some View {
        if let image = thumbnailImage {
            Image(uiImage: image)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(width: 50, height: 50)
                .clipShape(RoundedRectangle(cornerRadius: 8))
        } else {
            RoundedRectangle(cornerRadius: 8)
                .fill(Color.gray.opacity(0.3))
                .frame(width: 50, height: 50)
                .overlay {
                    Image(systemName: "photo")
                        .foregroundColor(.gray)
                }
        }
    }
    
    // MARK: - Camera Error View
    
    private func cameraErrorView(_ error: CameraError) -> some View {
        VStack(spacing: 16) {
            Image(systemName: "camera.fill")
                .font(.system(size: 48))
                .foregroundColor(.white.opacity(0.5))
            
            Text(error.errorDescription ?? "Camera error")
                .font(.system(size: 16))
                .foregroundColor(.white)
                .multilineTextAlignment(.center)
            
            if error == .permissionDenied {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(24)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16))
    }
    
    // MARK: - Flash
    
    private var flashIcon: String {
        switch cameraManager.flashMode {
        case .auto: return "bolt.badge.automatic"
        case .on: return "bolt.fill"
        case .off: return "bolt.slash"
        @unknown default: return "bolt.badge.automatic"
        }
    }
    
    private var flashColor: Color {
        cameraManager.flashMode == .on ? .yellow : .white
    }
    
    // MARK: - Methods
    
    private func checkPermissionsAndSetup() {
        guard !isCheckingInitialPermissions else { return }
        isCheckingInitialPermissions = true

        Task {
            guard await requestCameraPermissionIfNeeded() else {
                showingPermissionAlert = true
                isCheckingInitialPermissions = false
                return
            }

            await requestMicrophonePermissionIfNeeded()

            if includeLocation {
                let status = await locationService.requestPermissionIfNeeded()
                if status == .denied || status == .restricted {
                    includeLocation = false
                }
            }

            setupCamera()
            isCheckingInitialPermissions = false
        }
    }

    private func startCameraIfActive() {
        guard isVisible, appState.selectedTab == .camera else { return }
        checkPermissionsAndSetup()
        updateCaptureOrientationFromActiveScene()
    }

    private func stopCameraIfInactive() {
        guard isVisible, appState.selectedTab != .camera else { return }
        if isCapturing || cameraManager.isCapturing {
            shouldStopSessionAfterCapture = true
        } else {
            cameraManager.stopSession()
        }

        if cameraManager.isRecording {
            cameraManager.cancelRecording()
        }
    }

    private func requestCameraPermissionIfNeeded() async -> Bool {
        switch CameraManager.checkPermissions() {
        case .authorized:
            return true
        case .notDetermined:
            return await CameraManager.requestPermissions()
        default:
            return false
        }
    }

    private func requestMicrophonePermissionIfNeeded() async {
        guard CameraManager.checkMicrophonePermission() == .notDetermined else { return }
        _ = await CameraManager.requestMicrophonePermission()
    }
    
    private func loadGalleryThumbnail() {
        guard let lastCapture = captureStore.captures.first else {
            galleryThumbnail = nil
            return
        }
        if let cached = captureStore.getThumbnail(for: lastCapture) {
            galleryThumbnail = cached
        } else {
            Task {
                galleryThumbnail = await captureStore.loadThumbnail(for: lastCapture)
            }
        }
    }
    
    private func setupCamera() {
        cameraManager.setupSession()
        cameraManager.startSession()
        updateCaptureOrientationFromActiveScene()
        
        Task {
            // Pre-fetch location so it's ready when the user captures
            if includeLocation {
                locationService.prefetchCurrentLocationIfNeeded()
            }
        }
    }
    
    private func toggleFlash() {
        switch cameraManager.flashMode {
        case .auto:
            cameraManager.flashMode = .on
        case .on:
            cameraManager.flashMode = .off
        case .off:
            cameraManager.flashMode = .auto
        @unknown default:
            cameraManager.flashMode = .auto
        }
    }
    
    private static let captureFeedback = UIImpactFeedbackGenerator(style: .medium)
    private static let successFeedback = UINotificationFeedbackGenerator()
    private static let focusFeedback = UIImpactFeedbackGenerator(style: .light)

    private func updateCaptureOrientationFromActiveScene() {
        guard let orientation = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first(where: { $0.activationState == .foregroundActive })?
            .interfaceOrientation else {
            return
        }

        cameraManager.updateCaptureOrientation(orientation)
    }
    
    private func capturePhoto() {
        guard !isCapturing else { return }
        isCapturing = true
        
        Self.captureFeedback.impactOccurred()
        showFlash = true
        Self.successFeedback.prepare()
        
        withAnimation(.easeInOut(duration: 0.08)) {
            captureScale = 0.9
        }
        
        // Bounce button back quickly
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
            withAnimation(.easeInOut(duration: 0.08)) {
                captureScale = 1.0
            }
        }
        
        // Dismiss flash after brief shutter effect
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.10) {
            showFlash = false
        }
        
        Task {
            let initialLocation = currentCaptureLocation()
            
            do {
                let result = try await cameraManager.capturePhoto()
                let savedLocation = initialLocation ?? locationService.currentLocation
                let isLocationPending = includeLocation && savedLocation == nil
                
                lastCapturedImage = result.thumbnail
                galleryThumbnail = result.thumbnail
                Self.successFeedback.notificationOccurred(.success)
                
                let metadata = CaptureMetadataInfo(
                    timestamp: Date(),
                    latitude: savedLocation?.latitude,
                    longitude: savedLocation?.longitude,
                    sceneAnalysis: result.sceneAnalysis
                )
                let capture = captureStore.saveCaptureData(
                    result.fileData,
                    thumbnail: result.thumbnail,
                    metadata: metadata,
                    isSceneAnalysisPending: result.resolveDeferredSceneAnalysis != nil,
                    isLocationPending: isLocationPending
                )
                scheduleDeferredSceneAnalysis(
                    resolver: result.resolveDeferredSceneAnalysis,
                    captureId: capture.id
                )
                scheduleDeferredLocationResolution(
                    captureId: capture.id,
                    shouldResolve: isLocationPending
                )
                
                // Clear the screen-detection banner after 3 seconds so it
                // doesn't persist into the next capture's live preview.
                DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak cameraManager] in
                    withAnimation { cameraManager?.clearSceneAnalysis() }
                }
                
            } catch {
                #if DEBUG
                print("Capture error: \(error)")
                #endif
                appState.showError("Failed to capture photo. Please try again.")
            }
            
            isCapturing = false
        }
    }

    private func scheduleDeferredSceneAnalysis(
        resolver: ((@escaping (SceneAnalysis?) -> Void) -> Void)?,
        captureId: String
    ) {
        guard let resolver else { return }
        
        let latestBannerDeadline = Date().addingTimeInterval(3.0)
        
        resolver { finalAnalysis in
            guard let finalAnalysis else { return }
            Task { @MainActor in
                captureStore.updateSceneAnalysis(id: captureId, sceneAnalysis: finalAnalysis)
                if captureStore.captures.first?.id == captureId,
                   Date() < latestBannerDeadline {
                    withAnimation {
                        cameraManager.setSceneAnalysis(finalAnalysis)
                    }
                }
            }
        }
    }
    
    private func toggleRecording() {
        if cameraManager.isRecording {
            // Stop recording
            Task {
                do {
                    let (videoURL, duration) = try await cameraManager.stopRecording()
                    
                    let videoLocation = currentCaptureLocation() ?? locationService.currentLocation
                    let isLocationPending = includeLocation && videoLocation == nil
                    // Run moiré analysis on a frame from the video
                    let moireResult = MoireAnalyzer.shared.analyzeVideo(at: videoURL)
                    let videoSceneAnalysis = SceneAnalysis.moireOnly(moireResult)
                    
                    #if DEBUG
                    print("📐 Video moiré: score=\(moireResult.moireScore), detected=\(moireResult.moireDetected)")
                    #endif
                    
                    let metadata = CaptureMetadataInfo(
                        timestamp: Date(),
                        latitude: videoLocation?.latitude,
                        longitude: videoLocation?.longitude,
                        sceneAnalysis: videoSceneAnalysis
                    )
                    
                    lastCapturedImage = nil
                    galleryThumbnail = nil

                    if let capture = captureStore.saveVideoCapture(
                        from: videoURL,
                        duration: duration,
                        metadata: metadata,
                        isLocationPending: isLocationPending
                    ) {
                        if let cachedThumbnail = captureStore.getThumbnail(for: capture) {
                            lastCapturedImage = cachedThumbnail
                            galleryThumbnail = cachedThumbnail
                        } else {
                            let captureId = capture.id
                            Task {
                                let thumbnail = await captureStore.loadThumbnail(for: capture)
                                guard captureStore.captures.first?.id == captureId else { return }
                                lastCapturedImage = thumbnail
                                galleryThumbnail = thumbnail
                            }
                        }
                        scheduleDeferredLocationResolution(
                            captureId: capture.id,
                            shouldResolve: isLocationPending
                        )
                    }
                    
                    // Show screen detection banner briefly for videos too
                    if videoSceneAnalysis.screenDetected {
                        cameraManager.setSceneAnalysis(videoSceneAnalysis)
                        DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak cameraManager] in
                            withAnimation { cameraManager?.clearSceneAnalysis() }
                        }
                    }
                    
                    // Success haptic
                    let successFeedback = UINotificationFeedbackGenerator()
                    successFeedback.notificationOccurred(.success)
                    
                } catch {
                    #if DEBUG
                    print("Recording error: \(error)")
                    #endif
                    appState.showError("Failed to save video. Please try again.")
                }
            }
        } else {
            // Start recording
            // Haptic feedback
            let impactFeedback = UIImpactFeedbackGenerator(style: .medium)
            impactFeedback.impactOccurred()
            
            cameraManager.startRecording()
        }
    }

    private func handleCaptureModeSelection(_ mode: CaptureMode) async {
        guard mode != cameraManager.captureMode else { return }

        if mode == .video {
            guard await ensureMicrophonePermissionForVideoMode() else { return }
        }

        await MainActor.run {
            withAnimation(.easeInOut(duration: 0.2)) {
                cameraManager.captureMode = mode
            }

            let impact = UIImpactFeedbackGenerator(style: .light)
            impact.impactOccurred()
        }
    }

    private func ensureMicrophonePermissionForVideoMode() async -> Bool {
        switch CameraManager.checkMicrophonePermission() {
        case .authorized:
            return true
        case .notDetermined:
            let granted = await CameraManager.requestMicrophonePermission()
            if !granted {
                await MainActor.run {
                    appState.showError(CameraError.microphonePermissionDenied.errorDescription ?? "Microphone access denied.")
                }
            }
            return granted
        default:
            await MainActor.run {
                appState.showError(CameraError.microphonePermissionDenied.errorDescription ?? "Microphone access denied.")
            }
            return false
        }
    }
    
    private func currentCaptureLocation() -> CaptureLocation? {
        guard includeLocation else { return nil }
        
        let location = locationService.currentLocation
        if location == nil {
            locationService.prefetchCurrentLocationIfNeeded()
        }
        return location
    }
    
    private func scheduleDeferredLocationResolution(captureId: String, shouldResolve: Bool) {
        guard shouldResolve else { return }
        
        Task {
            let location = await locationService.getCurrentLocation()
            await MainActor.run {
                captureStore.updateLocation(id: captureId, location: location)
            }
        }
    }
}

// MARK: - Capture Button (Photo)

struct CaptureButton: View {
    let isCapturing: Bool
    var size: CGFloat = 75
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            ZStack {
                // Outer ring
                Circle()
                    .stroke(Color.white, lineWidth: max(size * 0.067, 4))
                    .frame(width: size, height: size)
                
                // Inner circle - no spinner, just like iPhone camera
                Circle()
                    .fill(Color.white)
                    .frame(width: size * 0.8, height: size * 0.8)
            }
        }
        .opacity(isCapturing ? 0.6 : 1.0)
        .disabled(isCapturing)
    }
}

// MARK: - Record Button (Video)

struct RecordButton: View {
    let isRecording: Bool
    var size: CGFloat = 75
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            ZStack {
                // Outer ring - red when recording
                Circle()
                    .stroke(isRecording ? Color.red : Color.white, lineWidth: max(size * 0.067, 4))
                    .frame(width: size, height: size)
                
                // Inner shape - circle when not recording, rounded square when recording
                if isRecording {
                    RoundedRectangle(cornerRadius: size * 0.11)
                        .fill(Color.red)
                        .frame(width: size * 0.4, height: size * 0.4)
                } else {
                    Circle()
                        .fill(Color.red)
                        .frame(width: size * 0.8, height: size * 0.8)
                }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: isRecording)
    }
}

// MARK: - Zoom Button

struct ZoomButton: View {
    let factor: CGFloat
    let wideAngleBase: CGFloat
    let isSelected: Bool
    var diameter: CGFloat = 44
    let action: () -> Void
    
    /// User-facing zoom value: device factor divided by the wide-angle base
    private var userZoom: CGFloat {
        factor / wideAngleBase
    }
    
    var body: some View {
        Button(action: action) {
            Text(displayText)
                .font(
                    .system(
                        size: isSelected ? diameter * 0.32 : diameter * 0.28,
                        weight: isSelected ? .semibold : .medium,
                        design: .rounded
                    )
                )
                .foregroundColor(isSelected ? .yellow : .white)
                .frame(width: diameter, height: diameter)
                .background(
                    Circle()
                        .fill(isSelected ? Color.white.opacity(0.25) : Color.clear)
                )
        }
        .animation(.easeInOut(duration: 0.15), value: isSelected)
    }
    
    private var displayText: String {
        let z = userZoom
        if z < 1.0 {
            // e.g. "0.5" for ultra-wide
            return String(format: ".%0.f", z * 10)
        } else if z == floor(z) {
            return String(format: "%.0f", z)
        } else {
            return String(format: "%.1f", z)
        }
    }
}

// MARK: - Focus Indicator (yellow square like native iPhone camera)

struct FocusIndicatorView: View {
    let exposureOffset: Float
    let showSlider: Bool
    
    @State private var scale: CGFloat = 1.5
    
    private var sunOffset: CGFloat {
        CGFloat(-exposureOffset) * 18
    }
    
    var body: some View {
        HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 1)
                .stroke(Color.yellow, lineWidth: 1.5)
                .frame(width: 75, height: 75)
                .scaleEffect(scale)
            
            if showSlider {
                VStack(spacing: 0) {
                    Spacer()
                    
                    Image(systemName: "sun.max.fill")
                        .font(.system(size: 12))
                        .foregroundColor(.yellow)
                        .shadow(color: .black.opacity(0.6), radius: 2)
                        .offset(y: sunOffset)
                    
                    Spacer()
                }
                .frame(width: 20, height: 130)
                .background(
                    RoundedRectangle(cornerRadius: 1)
                        .fill(Color.yellow.opacity(0.3))
                        .frame(width: 1.5, height: 100)
                )
                .transition(.opacity.combined(with: .scale(scale: 0.8)))
            }
        }
        .onAppear {
            withAnimation(.easeOut(duration: 0.2)) {
                scale = 1.0
            }
        }
    }
}

// MARK: - Preview

#Preview {
    CameraView()
        .environmentObject(AppState())
}
