import SwiftUI
import MapKit
import AVFoundation
import LinkPresentation
import UniformTypeIdentifiers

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
                Label("Verified captures are stored on-chain and cannot be deleted.", systemImage: "lock.fill")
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
    private let items: [Any]
    private let temporaryFiles: [URL]
    
    init(items: [Any]) {
        self.items = items
        self.temporaryFiles = []
    }
    
    init(content: ShareContent) {
        let payload = SharePayloadBuilder.makeActivityPayload(from: content)
        self.items = payload.items
        self.temporaryFiles = payload.temporaryFiles
    }
    
    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in
            SharePayloadBuilder.cleanupTemporaryFiles(self.temporaryFiles)
        }
        return controller
    }
    
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

enum ShareActivityRouting {
    static func suppressesCaption(for activityType: UIActivity.ActivityType?) -> Bool {
        guard let rawValue = activityType?.rawValue.lowercased() else { return false }
        return rawValue.contains("instagram")
    }
}

private enum SharePayloadBuilder {
    struct Payload {
        let items: [Any]
        let temporaryFiles: [URL]
    }
    
    static func makeActivityPayload(from content: ShareContent) -> Payload {
        var items: [Any] = []
        var temporaryFiles: [URL] = []
        
        let previewImage = content.image ?? previewImage(for: content.videoURL)
        let mediaResult = mediaItem(for: content)
        if let mediaItem = mediaResult.item {
            items.append(
                ProveITShareMediaItemSource(
                    item: mediaItem,
                    previewImage: previewImage,
                    title: content.title,
                    url: content.url
                )
            )
        }
        temporaryFiles.append(contentsOf: mediaResult.temporaryFiles)
        
        if let caption = captionText(for: content) {
            items.append(ProveITShareCaptionItemSource(caption: caption))
        }
        
        if items.isEmpty {
            if let url = content.url {
                items.append(url.absoluteString)
            } else if let text = content.text {
                items.append(text)
            }
        }
        
        return Payload(items: items, temporaryFiles: temporaryFiles)
    }
    
    static func cleanupTemporaryFiles(_ files: [URL]) {
        for file in files {
            try? FileManager.default.removeItem(at: file)
        }
    }
    
    private static func mediaItem(for content: ShareContent) -> (item: Any?, temporaryFiles: [URL]) {
        if let videoURL = content.videoURL {
            return (videoURL, [])
        }
        
        if let image = content.image, let imageURL = writeWatermarkedImage(image) {
            return (imageURL, [imageURL])
        }
        
        if let image = content.image {
            return (image, [])
        }
        
        return (nil, [])
    }
    
    private static func captionText(for content: ShareContent) -> String? {
        if let url = content.url {
            return url.absoluteString
        }
        return content.text
    }
    
    private static func writeWatermarkedImage(_ image: UIImage) -> URL? {
        guard let jpegData = image.jpegData(compressionQuality: 0.92) else { return nil }
        
        let filename = "proveit_share_\(UUID().uuidString).jpg"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
        do {
            try jpegData.write(to: url, options: .atomic)
            return url
        } catch {
            #if DEBUG
            print("Failed to write share image: \(error.localizedDescription)")
            #endif
            return nil
        }
    }
    
    private static func previewImage(for videoURL: URL?) -> UIImage? {
        guard let videoURL else { return nil }
        
        let asset = AVAsset(url: videoURL)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        
        do {
            let imageRef = try generator.copyCGImage(at: .zero, actualTime: nil)
            return UIImage(cgImage: imageRef)
        } catch {
            return nil
        }
    }
}

private final class ProveITShareMediaItemSource: NSObject, UIActivityItemSource {
    private let item: Any
    private let previewImage: UIImage?
    private let title: String?
    private let url: URL?
    
    init(item: Any, previewImage: UIImage?, title: String?, url: URL?) {
        self.item = item
        self.previewImage = previewImage
        self.title = title
        self.url = url
    }
    
    func activityViewControllerPlaceholderItem(_ activityViewController: UIActivityViewController) -> Any {
        item
    }
    
    func activityViewController(
        _ activityViewController: UIActivityViewController,
        itemForActivityType activityType: UIActivity.ActivityType?
    ) -> Any? {
        item
    }
    
    func activityViewController(
        _ activityViewController: UIActivityViewController,
        dataTypeIdentifierForActivityType activityType: UIActivity.ActivityType?
    ) -> String {
        if let url = item as? URL {
            if let type = UTType(filenameExtension: url.pathExtension)?.identifier {
                return type
            }
            return url.pathExtension.lowercased() == "mp4" ? UTType.mpeg4Movie.identifier : UTType.jpeg.identifier
        }
        
        if item is UIImage {
            return UTType.jpeg.identifier
        }
        
        return UTType.data.identifier
    }
    
    func activityViewControllerLinkMetadata(_ activityViewController: UIActivityViewController) -> LPLinkMetadata? {
        let metadata = LPLinkMetadata()
        metadata.title = title ?? "Verified by ProveIT"
        metadata.originalURL = url
        metadata.url = url
        
        if let previewImage {
            metadata.imageProvider = NSItemProvider(object: previewImage)
        }
        
        return metadata
    }
}

private final class ProveITShareCaptionItemSource: NSObject, UIActivityItemSource {
    private let caption: String
    
    init(caption: String) {
        self.caption = caption
    }
    
    func activityViewControllerPlaceholderItem(_ activityViewController: UIActivityViewController) -> Any {
        ""
    }
    
    func activityViewController(
        _ activityViewController: UIActivityViewController,
        itemForActivityType activityType: UIActivity.ActivityType?
    ) -> Any? {
        if ShareActivityRouting.suppressesCaption(for: activityType) {
            return nil
        }
        return caption
    }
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
