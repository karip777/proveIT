import SwiftUI

/// Review screen after capturing a photo
struct CaptureReviewView: View {
    let image: UIImage
    let imageData: Data
    let onRetake: () -> Void
    let onAccept: () -> Void
    
    @StateObject private var viewModel = CaptureReviewViewModel()
    @Environment(\.dismiss) private var dismiss
    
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
                    
                    // Bottom bar
                    VStack(spacing: 20) {
                        // Verification info
                        if viewModel.isUploading {
                            HStack(spacing: 12) {
                                ProgressView()
                                    .tint(.white)
                                Text("Uploading & Verifying...")
                                    .foregroundColor(.white)
                            }
                        } else if viewModel.uploadComplete {
                            HStack(spacing: 8) {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundColor(.green)
                                Text("Verified & Saved")
                                    .foregroundColor(.white)
                            }
                        } else if let error = viewModel.errorMessage {
                            HStack(spacing: 8) {
                                Image(systemName: "exclamationmark.circle.fill")
                                    .foregroundColor(.red)
                                Text(error)
                                    .foregroundColor(.white)
                                    .font(.caption)
                            }
                        } else {
                            HStack(spacing: 8) {
                                Image(systemName: "checkmark.shield.fill")
                                    .foregroundColor(.green)
                                Text("Ready to verify")
                                    .foregroundColor(.white)
                            }
                        }
                        
                        // Action buttons
                        HStack(spacing: 32) {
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
                                .frame(width: 80)
                            }
                            .disabled(viewModel.isUploading)
                            
                            // Upload button
                            Button {
                                Task {
                                    await viewModel.uploadCapture(imageData: imageData)
                                    if viewModel.uploadComplete {
                                        try? await Task.sleep(nanoseconds: 1_000_000_000)
                                        onAccept()
                                    }
                                }
                            } label: {
                                VStack(spacing: 8) {
                                    Image(systemName: viewModel.uploadComplete ? "checkmark" : "arrow.up.circle.fill")
                                        .font(.system(size: 56))
                                    Text(viewModel.uploadComplete ? "Done" : "Upload")
                                        .font(.caption)
                                }
                                .foregroundColor(viewModel.uploadComplete ? .green : .white)
                            }
                            .disabled(viewModel.isUploading || viewModel.uploadComplete)
                            
                            // Placeholder for symmetry
                            Color.clear
                                .frame(width: 80)
                        }
                    }
                    .padding(.vertical, 24)
                    .padding(.horizontal)
                    .background(.ultraThinMaterial)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button("Cancel") {
                        onRetake()
                    }
                    .foregroundColor(.white)
                    .disabled(viewModel.isUploading)
                }
            }
        }
    }
}

/// View model for capture review
@MainActor
final class CaptureReviewViewModel: ObservableObject {
    
    @Published var isUploading = false
    @Published var uploadComplete = false
    @Published var errorMessage: String?
    
    private let signingService = CaptureSigningService.shared
    private let locationService = LocationService.shared
    private let apiClient = APIClient.shared
    
    func uploadCapture(imageData: Data) async {
        isUploading = true
        errorMessage = nil
        
        do {
            // Get location
            let location = await locationService.getCurrentLocation()
            
            // Sign the capture
            let signedCapture = try signingService.signCapture(
                imageData: imageData,
                captureId: UUID().uuidString,
                timestamp: Date(),
                location: location
            )
            
            // Prepare metadata JSON
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            let metadataJSON = try encoder.encode(signedCapture.metadata)
            let metadataString = String(data: metadataJSON, encoding: .utf8) ?? ""
            
            // Upload
            let response = try await apiClient.upload(
                .uploadCapture,
                fileData: signedCapture.imageData,
                fileName: "\(signedCapture.metadata.captureId).jpg",
                mimeType: "image/jpeg",
                additionalFields: [
                    "metadata": metadataString,
                    "signature": signedCapture.signature,
                    "signatureAlgorithm": signedCapture.signatureAlgorithm
                ],
                responseType: CaptureUploadResponse.self
            )
            
            if response.verificationResult.passed {
                uploadComplete = true
            } else {
                errorMessage = response.verificationResult.failureReasons.first ?? "Verification failed"
            }
            
        } catch let error as APIError {
            errorMessage = error.localizedDescription
        } catch {
            errorMessage = "Upload failed: \(error.localizedDescription)"
        }
        
        isUploading = false
    }
}

#Preview {
    CaptureReviewView(
        image: UIImage(systemName: "photo")!,
        imageData: Data(),
        onRetake: {},
        onAccept: {}
    )
}

