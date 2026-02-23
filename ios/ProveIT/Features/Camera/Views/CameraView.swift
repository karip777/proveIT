import SwiftUI
import AVFoundation

/// Main camera capture view - auto-saves like native iOS Camera
struct CameraView: View {
    @StateObject private var cameraManager = CameraManager()
    @StateObject private var locationService = LocationService.shared
    @ObservedObject private var captureStore = LocalCaptureStore.shared
    @EnvironmentObject var appState: AppState
    
    @State private var showingPermissionAlert = false
    @State private var captureScale: CGFloat = 1.0
    @State private var showFlash = false
    @State private var lastCapturedImage: UIImage?
    @State private var isCapturing = false
    @State private var isPinching = false
    @State private var showExposureSlider = false
    @State private var exposureDragOffset: CGFloat = 0
    
    private let captureFeedback = UIImpactFeedbackGenerator(style: .medium)
    private let successFeedback = UINotificationFeedbackGenerator()
    private let focusFeedback = UIImpactFeedbackGenerator(style: .light)
    
    var body: some View {
        GeometryReader { geometry in
            VStack(spacing: 0) {
                // Top control bar
                topControlBar
                    .frame(height: 100)
                    .background(Color.black)
                
                // Camera preview with zoom + tap-to-focus
                ZStack {
                    Color.black
                    
                    CameraPreviewView(
                        session: cameraManager.captureSession,
                        onTapToFocus: { devicePoint in
                            focusFeedback.impactOccurred()
                            cameraManager.focus(at: devicePoint)
                            showExposureSlider = true
                            exposureDragOffset = 0
                        }
                    )
                    .aspectRatio(3/4, contentMode: .fit)
                    .clipped()
                    .gesture(pinchToZoomGesture)
                    
                    // Focus indicator (yellow square like native camera)
                    if let fp = cameraManager.focusPoint {
                        FocusIndicatorView(exposureOffset: cameraManager.exposureOffset, showSlider: showExposureSlider)
                            .position(
                                x: fp.x * UIScreen.main.bounds.width,
                                y: fp.y * (UIScreen.main.bounds.width * 4 / 3)
                            )
                            .gesture(
                                DragGesture(minimumDistance: 1)
                                    .onChanged { value in
                                        let delta = Float(-value.translation.height / 150)
                                        cameraManager.adjustExposure(by: delta)
                                    }
                            )
                            .transition(.opacity)
                            .animation(.easeOut(duration: 0.15), value: cameraManager.focusPoint != nil)
                    }
                    
                    // Recording indicator at top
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
                
                // Zoom selector (like iPhone camera)
                zoomSelector
                    .padding(.vertical, 8)
                    .background(Color.black)
                
                // Mode selector (Photo/Video)
                modeSelector
                    .padding(.bottom, 8)
                    .background(Color.black)
                
                // Bottom control bar
                bottomControlBar
                    .frame(height: 110)
                    .background(Color.black)
            }
            .background(Color.black)
        }
        .onAppear {
            captureFeedback.prepare()
            successFeedback.prepare()
            focusFeedback.prepare()
            checkPermissionsAndSetup()
        }
        .onDisappear {
            cameraManager.stopSession()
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
        HStack(spacing: 24) {
            ForEach(CaptureMode.allCases, id: \.self) { mode in
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        cameraManager.captureMode = mode
                    }
                    let impact = UIImpactFeedbackGenerator(style: .light)
                    impact.impactOccurred()
                } label: {
                    Text(mode.displayName)
                        .font(.system(size: 13, weight: cameraManager.captureMode == mode ? .bold : .medium))
                        .foregroundColor(cameraManager.captureMode == mode ? .yellow : .white.opacity(0.6))
                }
                .disabled(cameraManager.isRecording)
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
        let zoom = cameraManager.currentZoom
        if zoom < 1.0 {
            return String(format: "%.1fx", zoom)
        } else if zoom == floor(zoom) {
            return String(format: "%.0fx", zoom)
        } else {
            return String(format: "%.1fx", zoom)
        }
    }
    
    // MARK: - Zoom Selector
    
    private var zoomSelector: some View {
        HStack(spacing: 0) {
            ForEach(cameraManager.availableZoomFactors, id: \.self) { factor in
                ZoomButton(
                    factor: factor,
                    isSelected: isZoomSelected(factor),
                    action: {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            cameraManager.setZoom(factor)
                        }
                        // Light haptic feedback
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
        VStack {
            Spacer()
            
            HStack(alignment: .center) {
                // Flash/Torch button
                Button {
                    toggleFlash()
                } label: {
                    Image(systemName: flashIcon)
                        .font(.system(size: 22))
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
                            .font(.system(size: 13, weight: .bold))
                    }
                    .foregroundColor(.red)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Color.red.opacity(0.2), in: Capsule())
                } else {
                    HStack(spacing: 6) {
                        Image(systemName: "checkmark.shield.fill")
                            .foregroundColor(.green)
                        Text("Verified Capture")
                            .font(.system(size: 13, weight: .medium))
                    }
                    .foregroundColor(.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Color.white.opacity(0.2), in: Capsule())
                }
                
                Spacer()
                
                // Placeholder for symmetry
                Color.clear
                    .frame(width: 44, height: 44)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 12)
        }
    }
    
    // MARK: - Bottom Control Bar
    
    /// Get the thumbnail image - either just captured or most recent from store
    private var thumbnailImage: UIImage? {
        // Prefer the just-captured image if it exists and is still in the store
        if let lastImage = lastCapturedImage,
           captureStore.captures.first != nil {
            return lastImage
        }
        // Otherwise show the most recent from store
        if let lastCapture = captureStore.captures.first, !lastCapture.isVideo {
            return captureStore.getImage(for: lastCapture)
        }
        return nil
    }
    
    private var bottomControlBar: some View {
        VStack {
            Spacer()
            
            HStack(alignment: .center) {
                // Gallery thumbnail (left) - shows most recent capture
                Button {
                    appState.navigateToGallery()
                } label: {
                    thumbnailView
                }
                .frame(width: 70)
                .disabled(cameraManager.isRecording)
                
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
                        .frame(width: 50, height: 50)
                }
                .frame(width: 70)
                .opacity(cameraManager.isRecording ? 0.3 : 1)
                .disabled(cameraManager.isRecording)
            }
            .padding(.horizontal, 30)
            
            Spacer()
        }
    }
    
    @ViewBuilder
    private var thumbnailView: some View {
        if let image = thumbnailImage {
            Image(uiImage: image)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(width: 50, height: 50)
                .clipShape(RoundedRectangle(cornerRadius: 8))
        } else if let lastCapture = captureStore.captures.first, lastCapture.isVideo {
            // Video thumbnail placeholder
            RoundedRectangle(cornerRadius: 8)
                .fill(Color.gray.opacity(0.3))
                .frame(width: 50, height: 50)
                .overlay {
                    Image(systemName: "video.fill")
                        .foregroundColor(.white)
                }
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
        switch CameraManager.checkPermissions() {
        case .authorized:
            setupCamera()
        case .notDetermined:
            Task {
                let granted = await CameraManager.requestPermissions()
                if granted {
                    setupCamera()
                } else {
                    showingPermissionAlert = true
                }
            }
        default:
            showingPermissionAlert = true
        }
    }
    
    private func setupCamera() {
        cameraManager.setupSession()
        cameraManager.startSession()
        locationService.requestPermission()
        
        // Request microphone permission for video recording
        Task {
            _ = await CameraManager.requestMicrophonePermission()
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
    
    private func capturePhoto() {
        guard !isCapturing else { return }
        
        isCapturing = true
        captureFeedback.impactOccurred()
        
        withAnimation(.easeInOut(duration: 0.08)) {
            captureScale = 0.9
        }
        
        // Prepare success haptic while capture is in progress
        successFeedback.prepare()
        
        // Snapshot location before async gap
        let location = locationService.currentLocation
        
        Task {
            do {
                let image = try await cameraManager.capturePhoto()
                
                // Flash effect — fire immediately, don't wait for save
                showFlash = true
                
                // Update thumbnail immediately for responsive feel
                lastCapturedImage = image
                
                successFeedback.notificationOccurred(.success)
                
                // Save runs in background (JPEG compression + file I/O off main thread)
                let metadata = CaptureMetadataInfo(
                    timestamp: Date(),
                    latitude: location?.latitude,
                    longitude: location?.longitude
                )
                captureStore.saveCapture(image: image, metadata: metadata)
                
                // Brief flash then dismiss
                try? await Task.sleep(for: .milliseconds(50))
                showFlash = false
                
            } catch {
                print("Capture error: \(error)")
                showFlash = false
                appState.showError("Failed to capture photo. Please try again.")
            }
            
            withAnimation(.easeInOut(duration: 0.08)) {
                captureScale = 1.0
            }
            isCapturing = false
        }
    }
    
    private func toggleRecording() {
        if cameraManager.isRecording {
            // Stop recording
            Task {
                do {
                    let (videoURL, duration) = try await cameraManager.stopRecording()
                    
                    // Save video to local store
                    let metadata = CaptureMetadataInfo(
                        timestamp: Date(),
                        latitude: locationService.currentLocation?.latitude,
                        longitude: locationService.currentLocation?.longitude
                    )
                    
                    _ = captureStore.saveVideoCapture(from: videoURL, duration: duration, metadata: metadata)
                    
                    // Success haptic
                    let successFeedback = UINotificationFeedbackGenerator()
                    successFeedback.notificationOccurred(.success)
                    
                } catch {
                    print("Recording error: \(error)")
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
}

// MARK: - Capture Button (Photo)

struct CaptureButton: View {
    let isCapturing: Bool
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            ZStack {
                // Outer ring
                Circle()
                    .stroke(Color.white, lineWidth: 5)
                    .frame(width: 75, height: 75)
                
                // Inner circle - no spinner, just like iPhone camera
                Circle()
                    .fill(Color.white)
                    .frame(width: 60, height: 60)
            }
        }
        .opacity(isCapturing ? 0.6 : 1.0)
        .disabled(isCapturing)
    }
}

// MARK: - Record Button (Video)

struct RecordButton: View {
    let isRecording: Bool
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            ZStack {
                // Outer ring - red when recording
                Circle()
                    .stroke(isRecording ? Color.red : Color.white, lineWidth: 5)
                    .frame(width: 75, height: 75)
                
                // Inner shape - circle when not recording, rounded square when recording
                if isRecording {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(Color.red)
                        .frame(width: 30, height: 30)
                } else {
                    Circle()
                        .fill(Color.red)
                        .frame(width: 60, height: 60)
                }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: isRecording)
    }
}

// MARK: - Zoom Button

struct ZoomButton: View {
    let factor: CGFloat
    let isSelected: Bool
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            Text(displayText)
                .font(.system(size: isSelected ? 14 : 12, weight: isSelected ? .semibold : .medium, design: .rounded))
                .foregroundColor(isSelected ? .yellow : .white)
                .frame(width: 44, height: 44)
                .background(
                    Circle()
                        .fill(isSelected ? Color.white.opacity(0.25) : Color.clear)
                )
        }
        .animation(.easeInOut(duration: 0.15), value: isSelected)
    }
    
    private var displayText: String {
        if factor < 1.0 {
            // Ultra-wide: show as "0.5" or similar
            return String(format: ".%d", Int(factor * 10))
        } else if factor == floor(factor) {
            // Whole number: show as "1", "2", "3"
            return String(format: "%.0f", factor)
        } else {
            return String(format: "%.1f", factor)
        }
    }
}

// MARK: - Focus Indicator (yellow square like native iPhone camera)

struct FocusIndicatorView: View {
    let exposureOffset: Float
    let showSlider: Bool
    
    @State private var scale: CGFloat = 1.5
    @State private var opacity: Double = 1.0
    
    var body: some View {
        HStack(spacing: 8) {
            // Yellow focus square
            RoundedRectangle(cornerRadius: 2)
                .stroke(Color.yellow, lineWidth: 1.5)
                .frame(width: 70, height: 70)
                .scaleEffect(scale)
                .opacity(opacity)
            
            // Exposure slider (sun icon)
            if showSlider {
                VStack(spacing: 4) {
                    Image(systemName: "sun.max.fill")
                        .font(.system(size: 10))
                        .foregroundColor(.yellow)
                        .offset(y: CGFloat(-exposureOffset) * 15)
                    
                    RoundedRectangle(cornerRadius: 1)
                        .fill(Color.yellow.opacity(0.4))
                        .frame(width: 2, height: 60)
                }
                .opacity(opacity)
                .transition(.opacity)
            }
        }
        .onAppear {
            withAnimation(.easeOut(duration: 0.2)) {
                scale = 1.0
            }
            withAnimation(.easeOut(duration: 0.6).delay(1.5)) {
                opacity = 0.5
            }
        }
    }
}

// MARK: - Preview

#Preview {
    CameraView()
        .environmentObject(AppState())
}
