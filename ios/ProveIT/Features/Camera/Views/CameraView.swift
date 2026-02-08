import SwiftUI
import AVFoundation

/// Main camera capture view
struct CameraView: View {
    @StateObject private var cameraManager = CameraManager()
    @StateObject private var locationService = LocationService.shared
    @State private var showingReview = false
    @State private var capturedImageData: Data?
    @State private var showingPermissionAlert = false
    @State private var captureScale: CGFloat = 1.0
    
    var body: some View {
        GeometryReader { geometry in
            ZStack {
                // Camera Preview
                CameraPreviewView(session: cameraManager.captureSession)
                    .ignoresSafeArea()
                
                // Overlay
                VStack {
                    // Top controls
                    topControls
                        .padding(.top, geometry.safeAreaInsets.top + 8)
                    
                    Spacer()
                    
                    // Bottom controls
                    bottomControls
                        .padding(.bottom, 40)
                }
            }
        }
        .background(Color.black)
        .onAppear {
            checkPermissionsAndSetup()
        }
        .onDisappear {
            cameraManager.stopSession()
        }
        .fullScreenCover(isPresented: $showingReview) {
            if let image = cameraManager.capturedImage,
               let imageData = capturedImageData {
                CaptureReviewView(
                    image: image,
                    imageData: imageData,
                    onRetake: {
                        showingReview = false
                        capturedImageData = nil
                    },
                    onAccept: {
                        // Handle upload
                        showingReview = false
                    }
                )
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
    
    // MARK: - Top Controls
    
    private var topControls: some View {
        HStack {
            // Flash button
            Button {
                toggleFlash()
            } label: {
                Image(systemName: flashIcon)
                    .font(.title2)
                    .foregroundColor(.white)
                    .frame(width: 44, height: 44)
                    .background(.ultraThinMaterial, in: Circle())
            }
            
            Spacer()
            
            // Verification badge
            HStack(spacing: 6) {
                Image(systemName: "checkmark.shield.fill")
                    .foregroundColor(.green)
                Text("Verified Capture")
                    .font(.caption)
                    .fontWeight(.medium)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.ultraThinMaterial, in: Capsule())
            
            Spacer()
            
            // Camera switch button
            Button {
                cameraManager.switchCamera()
            } label: {
                Image(systemName: "camera.rotate")
                    .font(.title2)
                    .foregroundColor(.white)
                    .frame(width: 44, height: 44)
                    .background(.ultraThinMaterial, in: Circle())
            }
        }
        .padding(.horizontal, 20)
    }
    
    // MARK: - Bottom Controls
    
    private var bottomControls: some View {
        HStack(alignment: .center, spacing: 60) {
            // Placeholder for symmetry
            Circle()
                .fill(Color.clear)
                .frame(width: 60, height: 60)
            
            // Capture button
            CaptureButton(isCapturing: cameraManager.isCapturing) {
                capturePhoto()
            }
            .scaleEffect(captureScale)
            
            // Placeholder for symmetry
            Circle()
                .fill(Color.clear)
                .frame(width: 60, height: 60)
        }
    }
    
    // MARK: - Flash Icon
    
    private var flashIcon: String {
        switch cameraManager.flashMode {
        case .auto: return "bolt.badge.automatic"
        case .on: return "bolt.fill"
        case .off: return "bolt.slash"
        @unknown default: return "bolt.badge.automatic"
        }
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
        // Haptic feedback
        let impactFeedback = UIImpactFeedbackGenerator(style: .medium)
        impactFeedback.impactOccurred()
        
        // Animation
        withAnimation(.easeInOut(duration: 0.1)) {
            captureScale = 0.9
        }
        
        Task {
            do {
                let image = try await cameraManager.capturePhoto()
                
                // Convert to JPEG data
                if let data = image.jpegData(compressionQuality: AppConfiguration.Capture.jpegCompressionQuality) {
                    capturedImageData = data
                    showingReview = true
                }
            } catch {
                print("Capture error: \(error)")
            }
            
            withAnimation(.easeInOut(duration: 0.1)) {
                captureScale = 1.0
            }
        }
    }
}

// MARK: - Capture Button

struct CaptureButton: View {
    let isCapturing: Bool
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            ZStack {
                // Outer ring
                Circle()
                    .stroke(Color.white, lineWidth: 4)
                    .frame(width: 80, height: 80)
                
                // Inner circle
                Circle()
                    .fill(Color.white)
                    .frame(width: 64, height: 64)
                    .overlay {
                        if isCapturing {
                            ProgressView()
                                .tint(.black)
                        }
                    }
            }
        }
        .disabled(isCapturing)
    }
}

// MARK: - Preview

#Preview {
    CameraView()
}

