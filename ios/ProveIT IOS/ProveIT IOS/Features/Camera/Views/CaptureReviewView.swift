import SwiftUI

/// Review screen after taking a photo - saves locally (no upload)
struct CaptureReviewView: View {
    let image: UIImage
    let imageData: Data
    let onRetake: () -> Void
    let onAccept: () -> Void
    
    /// Location captured with the photo (if available)
    var location: (latitude: Double, longitude: Double)?
    
    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()
                
                VStack(spacing: 0) {
                    // Image preview
                    Image(uiImage: image)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    
                    // Bottom bar with buttons
                    bottomBar
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button("Cancel") {
                        onRetake()
                    }
                    .foregroundColor(.white)
                }
            }
        }
    }
    
    // MARK: - Bottom Bar
    
    private var bottomBar: some View {
        HStack(spacing: 60) {
            // Retake button
            Button {
                onRetake()
            } label: {
                VStack(spacing: 8) {
                    Image(systemName: "arrow.counterclockwise")
                        .font(.title2)
                    Text("Retake")
                        .font(.caption)
                }
                .foregroundColor(.white)
            }
            
            // Save button - saves locally only
            Button {
                savePhoto()
            } label: {
                VStack(spacing: 8) {
                    ZStack {
                        Circle()
                            .fill(Color.accentColor)
                            .frame(width: 72, height: 72)
                        
                        Image(systemName: "checkmark")
                            .font(.system(size: 28, weight: .semibold))
                            .foregroundColor(Theme.Colors.onPrimary)
                    }
                    Text("Save")
                        .font(.caption)
                        .foregroundColor(.white)
                }
            }
            
            // Placeholder for symmetry
            Color.clear
                .frame(width: 60)
        }
        .padding(.vertical, 24)
        .background(.ultraThinMaterial)
    }
    
    // MARK: - Save Locally
    
    private func savePhoto() {
        // Build metadata
        var metadata: CaptureMetadataInfo?
        if let loc = location {
            metadata = CaptureMetadataInfo(
                timestamp: Date(),
                latitude: loc.latitude,
                longitude: loc.longitude,
                sceneAnalysis: nil
            )
        } else {
            metadata = CaptureMetadataInfo(
                timestamp: Date(),
                latitude: nil,
                longitude: nil,
                sceneAnalysis: nil
            )
        }
        
        // Save to local store - instant, no network
        _ = LocalCaptureStore.shared.saveCapture(
            image: image,
            metadata: metadata
        )
        
        // Notify and return to camera
        NotificationCenter.default.post(name: .captureSaved, object: nil)
        onAccept()
    }
}

// MARK: - Notifications

extension Notification.Name {
    static let captureSaved = Notification.Name("captureSaved")
    static let captureVerified = Notification.Name("captureVerified")
}

#Preview {
    CaptureReviewView(
        image: UIImage(systemName: "photo")!,
        imageData: Data(),
        onRetake: {},
        onAccept: {}
    )
}
