import Foundation
import UIKit
import Combine
import CryptoKit

/// Central service for managing locally-stored captures
/// Photos are stored on device and only uploaded when user chooses to verify & share
@MainActor
final class LocalCaptureStore: ObservableObject {
    
    // MARK: - Singleton
    
    static let shared = LocalCaptureStore()
    
    // MARK: - Published State
    
    @Published private(set) var captures: [LocalCapture] = []
    
    // MARK: - Properties
    
    private let fileManager = FileManager.default
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    
    /// Root directory for all capture data
    private var capturesDirectory: URL {
        let docs = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let dir = docs.appendingPathComponent("local_captures", isDirectory: true)
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }
    
    /// Path to metadata JSON file
    private var metadataPath: URL {
        capturesDirectory.appendingPathComponent("metadata.json")
    }
    
    // MARK: - Initialization
    
    private init() {
        encoder.dateEncodingStrategy = .iso8601
        decoder.dateDecodingStrategy = .iso8601
        loadCaptures()
    }
    
    // MARK: - Public Methods
    
    private static let ioQueue = DispatchQueue(
        label: "com.proveit.capturestore.io",
        qos: .userInitiated
    )
    
    /// Save a new photo capture locally — returns immediately, file I/O runs in background
    @discardableResult
    func saveCapture(image: UIImage, metadata: CaptureMetadataInfo? = nil) -> LocalCapture {
        let id = UUID().uuidString
        let imagePath = capturesDirectory.appendingPathComponent("\(id).jpg")
        let capturedAt = metadata?.timestamp ?? Date()
        
        let capture = LocalCapture(
            id: id,
            localPath: imagePath,
            fileSize: 0,
            capturedAt: capturedAt,
            latitude: metadata?.latitude,
            longitude: metadata?.longitude,
            status: .local,
            createdAt: Date(),
            mediaType: .photo
        )
        
        captures.insert(capture, at: 0)
        
        LocalCaptureStore.ioQueue.async { [weak self] in
            let imageData = image.jpegData(compressionQuality: 0.95) ?? Data()
            try? imageData.write(to: imagePath, options: .atomic)
            
            Task { @MainActor [weak self] in
                guard let self = self,
                      let index = self.captures.firstIndex(where: { $0.id == id }) else { return }
                self.captures[index].fileSize = imageData.count
                self.saveMetadata()
            }
        }
        
        return capture
    }
    
    /// Save pre-compressed photo data directly (skips UIImage→JPEG re-encoding)
    @discardableResult
    func saveCaptureData(_ fileData: Data, thumbnail: UIImage, metadata: CaptureMetadataInfo? = nil) -> LocalCapture {
        let id = UUID().uuidString
        let imagePath = capturesDirectory.appendingPathComponent("\(id).jpg")
        let capturedAt = metadata?.timestamp ?? Date()
        
        let capture = LocalCapture(
            id: id,
            localPath: imagePath,
            fileSize: fileData.count,
            capturedAt: capturedAt,
            latitude: metadata?.latitude,
            longitude: metadata?.longitude,
            status: .local,
            createdAt: Date(),
            mediaType: .photo
        )
        
        // Write file synchronously on the IO queue to ensure it's on disk
        // before the user can tap "Verify"
        LocalCaptureStore.ioQueue.sync {
            try? fileData.write(to: imagePath, options: .atomic)
        }
        
        captures.insert(capture, at: 0)
        saveMetadata()
        
        return capture
    }
    
    /// Save a new video capture locally
    @discardableResult
    func saveVideoCapture(from sourceURL: URL, duration: TimeInterval, metadata: CaptureMetadataInfo? = nil) -> LocalCapture? {
        let id = UUID().uuidString
        let videoPath = capturesDirectory.appendingPathComponent("\(id).mov")
        
        do {
            // Move video file to captures directory
            if fileManager.fileExists(atPath: videoPath.path) {
                try fileManager.removeItem(at: videoPath)
            }
            try fileManager.moveItem(at: sourceURL, to: videoPath)
            
            // Get file size
            let attributes = try fileManager.attributesOfItem(atPath: videoPath.path)
            let fileSize = attributes[.size] as? Int ?? 0
            
            // Create capture record
            let capture = LocalCapture(
                id: id,
                localPath: videoPath,
                fileSize: fileSize,
                capturedAt: metadata?.timestamp ?? Date(),
                latitude: metadata?.latitude,
                longitude: metadata?.longitude,
                status: .local,
                createdAt: Date(),
                mediaType: .video,
                duration: duration
            )
            
            // Add to array (newest first)
            captures.insert(capture, at: 0)
            saveMetadata()
            
            print("🎬 Saved video locally: \(id) (\(fileSize / 1024)KB, \(String(format: "%.1f", duration))s)")
            return capture
        } catch {
            print("❌ Failed to save video: \(error)")
            return nil
        }
    }
    
    /// Get video URL for a video capture
    func getVideoURL(for capture: LocalCapture) -> URL? {
        guard capture.isVideo else { return nil }
        return capture.localPath
    }
    
    /// Get UIImage for a capture
    func getImage(for capture: LocalCapture) -> UIImage? {
        guard let data = try? Data(contentsOf: capture.localPath) else { return nil }
        return UIImage(data: data)
    }
    
    /// Get raw file data for any capture (photo or video)
    func getFileData(for capture: LocalCapture) -> Data? {
        try? Data(contentsOf: capture.localPath)
    }
    
    /// Get image data for a capture (alias for photo compatibility)
    func getImageData(for capture: LocalCapture) -> Data? {
        getFileData(for: capture)
    }
    
    /// Delete a capture
    func deleteCapture(_ capture: LocalCapture) {
        try? fileManager.removeItem(at: capture.localPath)
        captures.removeAll { $0.id == capture.id }
        saveMetadata()
    }
    
    /// Remove all local captures (used when switching from anonymous to fresh account)
    func clearAllCaptures() {
        for capture in captures {
            try? fileManager.removeItem(at: capture.localPath)
        }
        captures.removeAll()
        saveMetadata()
    }
    
    /// Update capture status (called by VerificationService)
    func updateCaptureStatus(
        id: String,
        status: CaptureStatus,
        verificationId: String? = nil,
        fileHash: String? = nil,
        remoteUrl: String? = nil
    ) {
        guard let index = captures.firstIndex(where: { $0.id == id }) else { return }
        
        captures[index].status = status
        captures[index].verificationId = verificationId
        captures[index].fileHash = fileHash
        captures[index].remoteUrl = remoteUrl
        
        if status == .verified {
            captures[index].verifiedAt = Date()
        }
        
        saveMetadata()
        print("✅ Updated capture \(id) status: \(status)")
    }
    
    /// Calculate SHA256 hash of a capture's file data (works for photos and videos)
    func calculateHash(for capture: LocalCapture) -> String? {
        guard let data = getFileData(for: capture) else { return nil }
        let hash = SHA256.hash(data: data)
        return hash.compactMap { String(format: "%02x", $0) }.joined()
    }
    
    /// Get captures filtered by status
    func captures(withStatus status: CaptureStatus) -> [LocalCapture] {
        captures.filter { $0.status == status }
    }
    
    /// Get total storage used by local captures
    var totalStorageUsed: Int {
        captures.reduce(0) { $0 + $1.fileSize }
    }
    
    var totalStorageFormatted: String {
        let mb = Double(totalStorageUsed) / 1024 / 1024
        return String(format: "%.1f MB", mb)
    }
    
    // MARK: - Persistence
    
    private func loadCaptures() {
        guard let data = try? Data(contentsOf: metadataPath),
              var loaded = try? decoder.decode([LocalCapture].self, from: data) else {
            captures = []
            return
        }
        
        // Filter out captures whose files no longer exist
        loaded = loaded.filter { fileManager.fileExists(atPath: $0.localPath.path) }
        
        // Reset any stuck "verifying" captures back to local
        for i in loaded.indices where loaded[i].status == .verifying {
            loaded[i].status = .local
        }
        
        captures = loaded
        print("📂 Loaded \(captures.count) local captures")
    }
    
    private func saveMetadata() {
        guard let data = try? encoder.encode(captures) else { return }
        try? data.write(to: metadataPath, options: .atomic)
    }
}

// MARK: - Models

enum MediaType: String, Codable {
    case photo
    case video
    
    var fileExtension: String {
        switch self {
        case .photo: return "jpg"
        case .video: return "mov"
        }
    }
    
    var mimeType: String {
        switch self {
        case .photo: return "image/jpeg"
        case .video: return "video/quicktime"
        }
    }
}

struct LocalCapture: Identifiable, Codable, Equatable {
    let id: String
    let localPath: URL
    var fileSize: Int
    let capturedAt: Date
    let latitude: Double?
    let longitude: Double?
    var status: CaptureStatus
    let createdAt: Date
    let mediaType: MediaType
    
    // Video-specific
    var duration: TimeInterval?
    
    // Populated after verification
    var verifiedAt: Date?
    var verificationId: String?
    var fileHash: String?
    var remoteUrl: String?
    
    // Default to photo for backwards compatibility
    init(
        id: String,
        localPath: URL,
        fileSize: Int,
        capturedAt: Date,
        latitude: Double?,
        longitude: Double?,
        status: CaptureStatus,
        createdAt: Date,
        mediaType: MediaType = .photo,
        duration: TimeInterval? = nil
    ) {
        self.id = id
        self.localPath = localPath
        self.fileSize = fileSize
        self.capturedAt = capturedAt
        self.latitude = latitude
        self.longitude = longitude
        self.status = status
        self.createdAt = createdAt
        self.mediaType = mediaType
        self.duration = duration
    }
    
    var isVideo: Bool { mediaType == .video }
    
    var fileSizeFormatted: String {
        let kb = fileSize / 1024
        return kb > 1024 ? String(format: "%.1f MB", Double(kb) / 1024) : "\(kb) KB"
    }
    
    var durationFormatted: String? {
        guard let duration = duration else { return nil }
        let minutes = Int(duration) / 60
        let seconds = Int(duration) % 60
        return String(format: "%d:%02d", minutes, seconds)
    }
    
    var hasLocation: Bool {
        latitude != nil && longitude != nil
    }
}

enum CaptureStatus: String, Codable {
    case local      // On device only
    case verifying  // Upload in progress
    case verified   // Uploaded, hashed, ready for blockchain
    
    var displayName: String {
        switch self {
        case .local: return "Local"
        case .verifying: return "Verifying..."
        case .verified: return "Verified"
        }
    }
    
    var iconName: String {
        switch self {
        case .local: return "iphone"
        case .verifying: return "arrow.up.circle"
        case .verified: return "checkmark.seal.fill"
        }
    }
    
    var color: String {
        switch self {
        case .local: return "gray"
        case .verifying: return "orange"
        case .verified: return "green"
        }
    }
}

/// Metadata captured at capture time
struct CaptureMetadataInfo {
    let timestamp: Date
    let latitude: Double?
    let longitude: Double?
}
