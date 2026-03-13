import SwiftUI
import MapKit

/// Detailed view of a single capture
struct CaptureDetailView: View {
    let capture: Capture
    var onDelete: (() -> Void)?
    
    @Environment(\.dismiss) private var dismiss
    @State private var showingDeleteAlert = false
    @State private var showingShareSheet = false
    @State private var isDeleting = false
    
    private let apiClient = APIClient.shared
    
    init(capture: Capture, onDelete: (() -> Void)? = nil) {
        self.capture = capture
        self.onDelete = onDelete
    }
    
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 0) {
                    // Image
                    CachedAsyncImage(url: AppConfiguration.validatedURL(capture.fileUrl)) { image in
                        image
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                    } placeholder: {
                        LoadingPlaceholder(aspectRatio: 3/4)
                    }
                    
                    // Details
                    VStack(spacing: Theme.Spacing.lg) {
                        // Verification status
                        verificationSection
                        
                        Divider()
                        
                        // Metadata
                        metadataSection
                        
                        // Location map
                        if capture.hasLocation {
                            Divider()
                            locationSection
                        }
                        
                        Divider()
                        
                        // Actions
                        actionsSection
                    }
                    .padding()
                }
            }
            .navigationTitle("Capture Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
            .alert("Delete Capture", isPresented: $showingDeleteAlert) {
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) {
                    deleteCapture()
                }
            } message: {
                Text("Are you sure you want to delete this capture? This action cannot be undone.")
            }
            .sheet(isPresented: $showingShareSheet) {
                if let url = AppConfiguration.validatedURL(capture.fileUrl) {
                    ShareSheet(items: [url])
                }
            }
        }
    }
    
    // MARK: - Verification Section
    
    private var verificationSection: some View {
        HStack(spacing: 16) {
            Image(systemName: capture.verificationStatus.iconName)
                .font(.system(size: 44))
                .foregroundColor(statusColor)
            
            VStack(alignment: .leading, spacing: 4) {
                Text(capture.verificationStatus.displayName)
                    .font(.title2)
                    .fontWeight(.semibold)
                
                Text(verificationDescription)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            
            Spacer()
        }
        .padding()
        .background(statusColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 16))
    }
    
    private var statusColor: Color {
        switch capture.verificationStatus {
        case .verified: return .green
        case .pending: return .orange
        case .failed: return .red
        case .expired: return .gray
        }
    }
    
    private var verificationDescription: String {
        switch capture.verificationStatus {
        case .verified:
            return "This capture has been cryptographically verified as authentic."
        case .pending:
            return "Verification in progress..."
        case .failed:
            return "This capture could not be verified."
        case .expired:
            return "Verification has expired."
        }
    }
    
    // MARK: - Metadata Section
    
    private var metadataSection: some View {
        VStack(spacing: 16) {
            MetadataRow(
                icon: "calendar",
                title: "Captured",
                value: capture.formattedDate
            )
            
            MetadataRow(
                icon: "iphone",
                title: "Device",
                value: capture.deviceName ?? "Unknown"
            )
            
            MetadataRow(
                icon: "doc",
                title: "File Size",
                value: formatFileSize(capture.fileSize)
            )
            
            MetadataRow(
                icon: "number",
                title: "Hash",
                value: String(capture.fileHash.prefix(16)) + "..."
            )
        }
    }
    
    // MARK: - Location Section
    
    private var locationSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Location", systemImage: "location.fill")
                .font(.headline)
            
            if let lat = capture.latitude, let lng = capture.longitude {
                Map(initialPosition: .region(MKCoordinateRegion(
                    center: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                    span: MKCoordinateSpan(latitudeDelta: 0.01, longitudeDelta: 0.01)
                ))) {
                    Marker("Capture Location", coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lng))
                }
                .frame(height: 200)
                .cornerRadius(12)
                
                Text(String(format: "%.6f, %.6f", lat, lng))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }
    
    // MARK: - Actions Section
    
    private var isImmutable: Bool {
        capture.verificationStatus == .verified || capture.verificationStatus == .pending
    }
    
    private var actionsSection: some View {
        VStack(spacing: Theme.Spacing.sm) {
            Button {
                showingShareSheet = true
            } label: {
                Label("Share", systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            
            if isImmutable {
                Label("Verified captures are stored on-chain and cannot be deleted.", systemImage: "lock.shield")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
            } else {
                Button(role: .destructive) {
                    showingDeleteAlert = true
                } label: {
                    if isDeleting {
                        HStack {
                            ProgressView()
                                .scaleEffect(0.8)
                            Text("Deleting...")
                        }
                        .frame(maxWidth: .infinity)
                    } else {
                        Label("Delete", systemImage: "trash")
                            .frame(maxWidth: .infinity)
                    }
                }
                .buttonStyle(.bordered)
                .disabled(isDeleting)
            }
        }
    }
    
    // MARK: - Helpers
    
    private func formatFileSize(_ bytes: Int) -> String {
        let formatter = ByteCountFormatter()
        formatter.countStyle = .file
        return formatter.string(fromByteCount: Int64(bytes))
    }
    
    private func deleteCapture() {
        isDeleting = true
        
        Task {
            do {
                _ = try await apiClient.request(
                    .deleteCapture(id: capture.id),
                    responseType: EmptyResponse.self
                )
                
                await MainActor.run {
                    onDelete?()
                    dismiss()
                }
            } catch {
                await MainActor.run {
                    isDeleting = false
                    // Could show an error alert here
                }
            }
        }
    }
}

// MARK: - Share Sheet

struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

// MARK: - Metadata Row

struct MetadataRow: View {
    let icon: String
    let title: String
    let value: String
    
    var body: some View {
        HStack {
            Image(systemName: icon)
                .foregroundStyle(.secondary)
                .frame(width: 24)
            
            Text(title)
                .foregroundStyle(.secondary)
            
            Spacer()
            
            Text(value)
                .fontWeight(.medium)
        }
    }
}

#Preview {
    CaptureDetailView(capture: .mock)
}

