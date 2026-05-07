import Foundation
import UIKit
import Combine
import CryptoKit
import ImageIO
import AVFoundation

/// Central service for managing locally-stored captures
/// Photos are stored on device and only uploaded when user chooses to verify & share.
/// Storage is scoped per user — each user ID gets its own directory under `local_captures/`.
@MainActor
final class LocalCaptureStore: ObservableObject {
    
    // MARK: - Singleton
    
    static let shared = LocalCaptureStore()
    
    /// Exposed so `LocalCapture.localPath` can resolve the correct user directory
    /// without needing an actor hop. Only mutated on the main thread.
    nonisolated(unsafe) static var _currentUserId: String?
    
    // MARK: - Published State
    
    @Published private(set) var captures: [LocalCapture] = []
    
    // MARK: - Properties
    
    private let fileManager = FileManager.default
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private let thumbnailCache = NSCache<NSString, UIImage>()
    private let fullImageCache = NSCache<NSString, UIImage>()
    
    private static let rootDirectoryName = "local_captures"
    
    /// User-scoped directory: `Documents/local_captures/{userId}/`
    /// Protected with NSFileProtectionComplete so files are encrypted when the device is locked.
    private var capturesDirectory: URL {
        let docs = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        var dir = docs.appendingPathComponent(Self.rootDirectoryName, isDirectory: true)
        if let userId = Self._currentUserId {
            dir = dir.appendingPathComponent(userId, isDirectory: true)
        }
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true,
                                          attributes: [.protectionKey: FileProtectionType.complete])
        return dir
    }
    
    private var thumbnailsDirectory: URL {
        let dir = capturesDirectory.appendingPathComponent("thumbnails", isDirectory: true)
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true,
                                          attributes: [.protectionKey: FileProtectionType.complete])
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
        thumbnailCache.countLimit = 200
        thumbnailCache.totalCostLimit = 30 * 1024 * 1024 // 30 MB
        fullImageCache.countLimit = 5
        fullImageCache.totalCostLimit = 40 * 1024 * 1024 // 40 MB
        // Don't load captures yet — wait for switchUser() after auth resolves
    }
    
    // MARK: - User Switching
    
    /// Switch to a different user's capture directory.
    /// Call when auth state changes (sign-in, sign-out, user switch).
    func switchUser(_ userId: String?) {
        // Save current user's metadata before switching
        if !captures.isEmpty {
            saveMetadata()
        }
        
        // Flush caches
        thumbnailCache.removeAllObjects()
        fullImageCache.removeAllObjects()
        
        // Migrate any legacy unscoped captures into this user's directory on first run
        if let userId {
            migrateUnscopedCaptures(to: userId)
        }
        
        Self._currentUserId = userId
        loadCaptures()
    }
    
    // MARK: - Public Methods
    
    private static let ioQueue = DispatchQueue(
        label: "com.proveit.capturestore.io",
        qos: .userInitiated
    )
    
    /// Save a new photo capture locally — returns immediately, file I/O runs in background.
    /// Encodes as HEIF when available, falling back to JPEG.
    @discardableResult
    func saveCapture(
        image: UIImage,
        metadata: CaptureMetadataInfo? = nil,
        isLocationPending: Bool = false,
        didLocationLookupFail: Bool = false
    ) -> LocalCapture {
        let id = UUID().uuidString
        let useHEIF = LocalCaptureStore.canEncodeHEIF
        let ext = useHEIF ? "heic" : "jpg"
        let fileName = "\(id).\(ext)"
        let imagePath = capturesDirectory.appendingPathComponent(fileName)
        let capturedAt = metadata?.timestamp ?? Date()
        
        let capture = LocalCapture(
            id: id,
            fileName: fileName,
            fileSize: 0,
            capturedAt: capturedAt,
            latitude: metadata?.latitude,
            longitude: metadata?.longitude,
            status: .local,
            createdAt: Date(),
            mediaType: .photo,
            isWritePending: true,
            isLocationPending: isLocationPending,
            didLocationLookupFail: didLocationLookupFail
        )
        
        captures.insert(capture, at: 0)
        
        LocalCaptureStore.ioQueue.async { [weak self] in
            let imageData: Data
            if useHEIF, let heifData = LocalCaptureStore.heifData(from: image) {
                imageData = heifData
            } else {
                imageData = image.jpegData(compressionQuality: 0.95) ?? Data()
            }
            try? imageData.write(to: imagePath, options: .atomic)
            
            Task { @MainActor [weak self] in
                guard let self = self,
                      let index = self.captures.firstIndex(where: { $0.id == id }) else { return }
                self.captures[index].fileSize = imageData.count
                self.captures[index].isWritePending = false
                self.saveMetadata()
            }
        }
        
        return capture
    }
    
    /// Save pre-compressed photo data directly (skips UIImage re-encoding).
    /// Detects format from the data (HEIF or JPEG) and uses the correct extension.
    @discardableResult
    func saveCaptureData(
        _ fileData: Data,
        thumbnail: UIImage,
        metadata: CaptureMetadataInfo? = nil,
        isSceneAnalysisPending: Bool = false,
        isLocationPending: Bool = false,
        didLocationLookupFail: Bool = false
    ) -> LocalCapture {
        let id = UUID().uuidString
        let ext = LocalCaptureStore.detectPhotoExtension(from: fileData)
        let fileName = "\(id).\(ext)"
        let imagePath = capturesDirectory.appendingPathComponent(fileName)
        let capturedAt = metadata?.timestamp ?? Date()
        
        let capture = LocalCapture(
            id: id,
            fileName: fileName,
            fileSize: fileData.count,
            capturedAt: capturedAt,
            latitude: metadata?.latitude,
            longitude: metadata?.longitude,
            status: .local,
            createdAt: Date(),
            mediaType: .photo,
            depthCapability: metadata?.sceneAnalysis?.depthCapability.rawValue,
            depthVariance: metadata?.sceneAnalysis?.depthVariance,
            flatSurfaceRatio: metadata?.sceneAnalysis?.flatSurfaceRatio,
            moireScore: metadata?.sceneAnalysis?.moireScore,
            moireDetected: metadata?.sceneAnalysis?.moireDetected,
            screenDetected: metadata?.sceneAnalysis?.screenDetected,
            isWritePending: true,
            isSceneAnalysisPending: isSceneAnalysisPending,
            isLocationPending: isLocationPending,
            didLocationLookupFail: didLocationLookupFail
        )
        
        // Cache the thumbnail immediately for instant grid display
        thumbnailCache.setObject(thumbnail, forKey: id as NSString)
        
        // Insert into in-memory array immediately for UI, but defer metadata persistence
        captures.insert(capture, at: 0)
        
        // Write file to disk BEFORE persisting metadata to avoid orphaned references on crash
        LocalCaptureStore.ioQueue.async { [weak self] in
            try? fileData.write(to: imagePath, options: .atomic)
            self?.saveThumbnailToDisk(id: id, image: thumbnail)
            Task { @MainActor [weak self] in
                guard let self,
                      let index = self.captures.firstIndex(where: { $0.id == id }) else { return }
                self.captures[index].isWritePending = false
                self.saveMetadata()
            }
        }
        
        return capture
    }
    
    /// Save a new video capture locally
    @discardableResult
    func saveVideoCapture(
        from sourceURL: URL,
        duration: TimeInterval,
        metadata: CaptureMetadataInfo? = nil,
        isLocationPending: Bool = false,
        didLocationLookupFail: Bool = false
    ) -> LocalCapture? {
        let id = UUID().uuidString
        let fileName = "\(id).mov"
        let videoPath = capturesDirectory.appendingPathComponent(fileName)
        let thumbPath = thumbnailsDirectory.appendingPathComponent("\(id).jpg")
        
        do {
            // Move video file to captures directory
            if fileManager.fileExists(atPath: videoPath.path) {
                try fileManager.removeItem(at: videoPath)
            }
            try fileManager.moveItem(at: sourceURL, to: videoPath)
            
            // Get file size
            let attributes = try fileManager.attributesOfItem(atPath: videoPath.path)
            let fileSize = attributes[.size] as? Int ?? 0
            
            let capture = LocalCapture(
                id: id,
                fileName: fileName,
                fileSize: fileSize,
                capturedAt: metadata?.timestamp ?? Date(),
                latitude: metadata?.latitude,
                longitude: metadata?.longitude,
                status: .local,
                createdAt: Date(),
                mediaType: .video,
                duration: duration,
                depthCapability: metadata?.sceneAnalysis?.depthCapability.rawValue,
                depthVariance: metadata?.sceneAnalysis?.depthVariance,
                flatSurfaceRatio: metadata?.sceneAnalysis?.flatSurfaceRatio,
                moireScore: metadata?.sceneAnalysis?.moireScore,
                moireDetected: metadata?.sceneAnalysis?.moireDetected,
                screenDetected: metadata?.sceneAnalysis?.screenDetected,
                isLocationPending: isLocationPending,
                didLocationLookupFail: didLocationLookupFail
            )
            
            // Add to array (newest first)
            captures.insert(capture, at: 0)
            saveMetadata()

            LocalCaptureStore.ioQueue.async { [weak self] in
                guard let thumbnail = Self.generateThumbnail(
                    from: videoPath,
                    isVideo: true,
                    duration: duration,
                    maxPixels: Self.thumbnailMaxPixels
                ) else { return }

                Self.writeThumbnailToDisk(at: thumbPath, image: thumbnail)

                Task { @MainActor [weak self] in
                    self?.thumbnailCache.setObject(thumbnail, forKey: id as NSString)
                }
            }
            
            #if DEBUG
            print("🎬 Saved video locally: \(id) (\(fileSize / 1024)KB, \(String(format: "%.1f", duration))s)")
            #endif
            return capture
        } catch {
            #if DEBUG
            print("❌ Failed to save video: \(error)")
            #endif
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
        wordCode: String? = nil,
        wordCodeVersion: Int? = nil,
        remoteUrl: String? = nil
    ) {
        guard let index = captures.firstIndex(where: { $0.id == id }) else { return }
        
        captures[index].status = status
        captures[index].verificationId = verificationId
        captures[index].fileHash = fileHash
        captures[index].wordCode = wordCode
        captures[index].wordCodeVersion = wordCodeVersion
        captures[index].remoteUrl = remoteUrl
        
        if status == .verified {
            captures[index].verifiedAt = Date()
        }
        
        saveMetadata()
        #if DEBUG
        print("✅ Updated capture \(id) status: \(status)")
        #endif
    }

    func updateSceneAnalysis(id: String, sceneAnalysis: SceneAnalysis) {
        guard let index = captures.firstIndex(where: { $0.id == id }) else { return }
        
        captures[index].depthCapability = sceneAnalysis.depthCapability.rawValue
        captures[index].depthVariance = sceneAnalysis.depthVariance
        captures[index].flatSurfaceRatio = sceneAnalysis.flatSurfaceRatio
        captures[index].moireScore = sceneAnalysis.moireScore
        captures[index].moireDetected = sceneAnalysis.moireDetected
        captures[index].screenDetected = sceneAnalysis.screenDetected
        captures[index].isSceneAnalysisPending = false
        saveMetadata()
    }
    
    func updateLocation(id: String, location: CaptureLocation?) {
        guard let index = captures.firstIndex(where: { $0.id == id }) else { return }
        
        captures[index].latitude = location?.latitude
        captures[index].longitude = location?.longitude
        captures[index].isLocationPending = false
        captures[index].didLocationLookupFail = (location == nil)
        saveMetadata()
    }
    
    /// Calculate SHA256 hash of a capture's file data (works for photos and videos)
    func calculateHash(for capture: LocalCapture) -> String? {
        guard let data = getFileData(for: capture) else { return nil }
        let hash = SHA256.hash(data: data)
        return hash.compactMap { String(format: "%02x", $0) }.joined()
    }
    
    // MARK: - Thumbnail Support
    
    private static let thumbnailMaxPixels = 300
    
    /// Get a small thumbnail for the grid (fast, cached)
    func getThumbnail(for capture: LocalCapture) -> UIImage? {
        let key = capture.id as NSString
        if let cached = thumbnailCache.object(forKey: key) {
            return cached
        }
        // Check disk cache
        let thumbPath = thumbnailsDirectory.appendingPathComponent("\(capture.id).jpg")
        if let data = try? Data(contentsOf: thumbPath),
           let img = Self.decodeDisplayImage(from: data),
           !Self.isLegacySquareThumbnail(img) {
            thumbnailCache.setObject(img, forKey: key)
            return img
        }
        return nil
    }
    
    /// Load thumbnail asynchronously — generates it from the full image if not cached
    func loadThumbnail(for capture: LocalCapture) async -> UIImage? {
        if let cached = getThumbnail(for: capture) { return cached }
        
        let captureId = capture.id
        let localPath = capture.localPath
        let thumbDir = thumbnailsDirectory
        let maxPx = Self.thumbnailMaxPixels
        
        return await withCheckedContinuation { continuation in
            LocalCaptureStore.ioQueue.async { [weak self] in
                let thumb = Self.generateThumbnail(
                    from: localPath,
                    isVideo: capture.isVideo,
                    duration: capture.duration,
                    maxPixels: maxPx
                )
                if let thumb {
                    let thumbPath = thumbDir.appendingPathComponent("\(captureId).jpg")
                    Self.writeThumbnailToDisk(at: thumbPath, image: thumb)
                }
                Task { @MainActor [weak self] in
                    if let thumb {
                        self?.thumbnailCache.setObject(thumb, forKey: captureId as NSString)
                    }
                    continuation.resume(returning: thumb)
                }
            }
        }
    }
    
    /// Load a full-resolution image asynchronously
    func loadFullImage(for capture: LocalCapture) async -> UIImage? {
        let key = capture.id as NSString
        if let cached = fullImageCache.object(forKey: key) { return cached }
        
        let localPath = capture.localPath
        return await withCheckedContinuation { continuation in
            LocalCaptureStore.ioQueue.async { [weak self] in
                guard let data = try? Data(contentsOf: localPath),
                      let image = UIImage(data: data) else {
                    continuation.resume(returning: nil)
                    return
                }
                Task { @MainActor [weak self] in
                    self?.fullImageCache.setObject(image, forKey: key)
                    continuation.resume(returning: image)
                }
            }
        }
    }
    
    /// Wait for any pending write to complete before allowing verification
    func waitForWriteCompletion(captureId: String) async {
        while captures.first(where: { $0.id == captureId })?.isWritePending == true {
            try? await Task.sleep(nanoseconds: 50_000_000) // 50ms
        }
    }

    /// Wait for file persistence and any deferred scene analysis to complete.
    func waitForCaptureProcessing(captureId: String) async {
        while let capture = captures.first(where: { $0.id == captureId }),
              capture.isWritePending || capture.isSceneAnalysisPending || capture.isLocationPending {
            try? await Task.sleep(nanoseconds: 50_000_000) // 50ms
        }
    }
    
    private func saveThumbnailToDisk(id: String, image: UIImage) {
        let thumbPath = thumbnailsDirectory.appendingPathComponent("\(id).jpg")
        Self.writeThumbnailToDisk(at: thumbPath, image: image)
    }
    
    private nonisolated static func writeThumbnailToDisk(at thumbPath: URL, image: UIImage) {
        let normalizedImage = image.normalizedForDisplay()
        try? normalizedImage.jpegData(compressionQuality: 0.72)?.write(to: thumbPath, options: .atomic)
    }

    private nonisolated static func generateThumbnail(
        from url: URL,
        isVideo: Bool,
        duration: TimeInterval?,
        maxPixels: Int
    ) -> UIImage? {
        if isVideo {
            return generateVideoThumbnail(from: url, duration: duration, maxPixels: maxPixels)
        }
        return generateImageThumbnail(from: url, maxPixels: maxPixels)
    }

    /// Generate a thumbnail from an image file URL using ImageIO (memory-efficient, no full decode)
    private nonisolated static func generateImageThumbnail(from url: URL, maxPixels: Int) -> UIImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return nil
        }
        return UIImage(cgImage: cgImage).normalizedForDisplay()
    }

    /// Generate a thumbnail from the middle of a video's timeline.
    private nonisolated static func generateVideoThumbnail(from url: URL, duration: TimeInterval?, maxPixels: Int) -> UIImage? {
        let asset = AVURLAsset(url: url)
        let assetDuration = CMTimeGetSeconds(asset.duration)
        let durationSeconds = duration ?? (assetDuration.isFinite ? assetDuration : 0)
        let midpoint = durationSeconds > 0 ? durationSeconds / 2 : 0

        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: maxPixels, height: maxPixels)

        let candidateTimes = [
            midpoint,
            max(0.1, min(midpoint, durationSeconds)),
            0,
        ]

        for seconds in candidateTimes {
            let time = CMTime(seconds: seconds, preferredTimescale: 600)
            if let cgImage = try? generator.copyCGImage(at: time, actualTime: nil) {
                return UIImage(cgImage: cgImage).normalizedForDisplay()
            }
        }

        return nil
    }

    private nonisolated static func decodeDisplayImage(from data: Data) -> UIImage? {
        UIImage(data: data)?.normalizedForDisplay()
    }

    private nonisolated static func isLegacySquareThumbnail(_ image: UIImage) -> Bool {
        let normalized = image.normalizedForDisplay()
        return abs(normalized.size.width - normalized.size.height) < 1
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
        
        // Location finalization is in-memory work started after capture.
        // If the app was terminated mid-flight, surface a stable unavailable
        // state instead of leaving the capture pending forever.
        for i in loaded.indices where loaded[i].isLocationPending {
            loaded[i].isLocationPending = false
            loaded[i].didLocationLookupFail = true
        }
        
        captures = loaded
        #if DEBUG
        print("📂 Loaded \(captures.count) local captures")
        #endif
    }
    
    private func saveMetadata() {
        guard let data = try? encoder.encode(captures) else { return }
        try? data.write(to: metadataPath, options: [.atomic, .completeFileProtection])
    }
    
    // MARK: - Migration
    
    /// Moves captures from the legacy unscoped `local_captures/` directory
    /// into the user-scoped `local_captures/{userId}/` directory.
    /// Runs once per user — skips if the user's directory already has metadata.
    private func migrateUnscopedCaptures(to userId: String) {
        let docs = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let legacyDir = docs.appendingPathComponent(Self.rootDirectoryName, isDirectory: true)
        let legacyMetadata = legacyDir.appendingPathComponent("metadata.json")
        let userDir = legacyDir.appendingPathComponent(userId, isDirectory: true)
        let userMetadata = userDir.appendingPathComponent("metadata.json")
        
        guard fileManager.fileExists(atPath: legacyMetadata.path),
              !fileManager.fileExists(atPath: userMetadata.path) else {
            return
        }
        
        try? fileManager.createDirectory(at: userDir, withIntermediateDirectories: true)
        
        guard let data = try? Data(contentsOf: legacyMetadata),
              let legacyCaptures = try? decoder.decode([LocalCapture].self, from: data) else {
            return
        }
        
        for capture in legacyCaptures {
            let src = legacyDir.appendingPathComponent(capture.fileName)
            let dst = userDir.appendingPathComponent(capture.fileName)
            try? fileManager.moveItem(at: src, to: dst)
        }
        
        // Move thumbnails
        let legacyThumbs = legacyDir.appendingPathComponent("thumbnails", isDirectory: true)
        let userThumbs = userDir.appendingPathComponent("thumbnails", isDirectory: true)
        if fileManager.fileExists(atPath: legacyThumbs.path) {
            try? fileManager.createDirectory(at: userThumbs, withIntermediateDirectories: true)
            if let thumbFiles = try? fileManager.contentsOfDirectory(atPath: legacyThumbs.path) {
                for file in thumbFiles {
                    let src = legacyThumbs.appendingPathComponent(file)
                    let dst = userThumbs.appendingPathComponent(file)
                    try? fileManager.moveItem(at: src, to: dst)
                }
            }
        }
        
        // Copy metadata to user directory, then remove legacy metadata
        try? fileManager.copyItem(at: legacyMetadata, to: userMetadata)
        try? fileManager.removeItem(at: legacyMetadata)
        
        #if DEBUG
        print("📂 Migrated \(legacyCaptures.count) captures to user-scoped directory")
        #endif
    }
    
    // MARK: - Format Helpers
    
    /// Check if the device supports HEIF encoding.
    static let canEncodeHEIF: Bool = {
        let types = CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []
        return types.contains("public.heic")
    }()
    
    /// Encode a UIImage as HEIF data at high quality.
    static func heifData(from image: UIImage, quality: CGFloat = 0.95) -> Data? {
        guard let cgImage = image.cgImage else { return nil }
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(
            data, "public.heic" as CFString, 1, nil
        ) else { return nil }
        let options: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: quality
        ]
        CGImageDestinationAddImage(dest, cgImage, options as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return data as Data
    }
    
    /// Detect whether photo data is HEIF or JPEG from magic bytes and return the appropriate extension.
    static func detectPhotoExtension(from data: Data) -> String {
        guard data.count >= 12 else { return "jpg" }
        // HEIF/HEIC: ftyp box at offset 4
        if data.count >= 12,
           String(data: data[4..<8], encoding: .ascii) == "ftyp" {
            let brand = String(data: data[8..<12], encoding: .ascii) ?? ""
            if ["heic", "heix", "mif1", "hevc", "hevx"].contains(brand) {
                return "heic"
            }
        }
        return "jpg"
    }
}

extension UIImage {
    var normalizedDisplaySize: CGSize {
        switch imageOrientation {
        case .left, .leftMirrored, .right, .rightMirrored:
            return CGSize(width: size.height, height: size.width)
        default:
            return size
        }
    }

    func normalizedForDisplay() -> UIImage {
        guard imageOrientation != .up else { return self }

        let format = UIGraphicsImageRendererFormat.default()
        format.scale = scale
        format.opaque = false

        let renderer = UIGraphicsImageRenderer(size: normalizedDisplaySize, format: format)
        return renderer.image { _ in
            draw(in: CGRect(origin: .zero, size: normalizedDisplaySize))
        }
    }
}

// MARK: - Models

enum MediaType: String, Codable {
    case photo
    case video
    
    var fileExtension: String {
        switch self {
        case .photo: return "heic"
        case .video: return "mov"
        }
    }
    
    var mimeType: String {
        switch self {
        case .photo: return "image/heic"
        case .video: return "video/quicktime"
        }
    }
    
    /// Determine the correct MIME type from an actual file name extension.
    /// Handles both legacy JPEG captures and new HEIF captures.
    static func mimeType(forFileName name: String) -> String {
        switch (name as NSString).pathExtension.lowercased() {
        case "heic", "heif": return "image/heic"
        case "jpg", "jpeg":  return "image/jpeg"
        case "png":          return "image/png"
        case "mov":          return "video/quicktime"
        case "mp4":          return "video/mp4"
        default:             return "application/octet-stream"
        }
    }
}

struct LocalCapture: Identifiable, Codable, Equatable {
    let id: String
    /// Relative filename within the captures directory (e.g. "ABC123.jpg").
    /// Stored as relative so the path survives sandbox UUID changes between launches.
    let fileName: String
    var fileSize: Int
    let capturedAt: Date
    var latitude: Double?
    var longitude: Double?
    var status: CaptureStatus
    let createdAt: Date
    let mediaType: MediaType
    
    // Video-specific
    var duration: TimeInterval?
    
    // Depth / anti-recapture fields (optional, nil for older captures and video)
    var depthCapability: String? = nil
    var depthVariance: Float? = nil
    var flatSurfaceRatio: Float? = nil
    var moireScore: Float? = nil
    var moireDetected: Bool? = nil
    var screenDetected: Bool? = nil
    
    // Populated after verification
    var verifiedAt: Date?
    var verificationId: String?
    var fileHash: String?
    var wordCode: String?
    var wordCodeVersion: Int?
    var remoteUrl: String?
    
    // Processing flags for background finalization
    var isWritePending: Bool = false
    var isSceneAnalysisPending: Bool = false
    var isLocationPending: Bool = false
    var didLocationLookupFail: Bool = false
    
    /// Full path reconstructed at runtime from the current user's captures directory.
    var localPath: URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        var base = docs.appendingPathComponent("local_captures", isDirectory: true)
        if let userId = LocalCaptureStore._currentUserId {
            base = base.appendingPathComponent(userId, isDirectory: true)
        }
        return base.appendingPathComponent(fileName)
    }
    
    private enum CodingKeys: String, CodingKey {
        case id, fileName, fileSize, capturedAt, latitude, longitude, status
        case createdAt, mediaType, duration
        case depthCapability, depthVariance, flatSurfaceRatio, moireScore, moireDetected, screenDetected
        case verifiedAt, verificationId, fileHash, wordCode, wordCodeVersion, remoteUrl
        case isLocationPending, didLocationLookupFail
        // Legacy key for backwards compatibility with existing metadata.json
        case localPath
    }
    
    init(
        id: String,
        fileName: String,
        fileSize: Int,
        capturedAt: Date,
        latitude: Double?,
        longitude: Double?,
        status: CaptureStatus,
        createdAt: Date,
        mediaType: MediaType = .photo,
        duration: TimeInterval? = nil,
        depthCapability: String? = nil,
        depthVariance: Float? = nil,
        flatSurfaceRatio: Float? = nil,
        moireScore: Float? = nil,
        moireDetected: Bool? = nil,
        screenDetected: Bool? = nil,
        isWritePending: Bool = false,
        isSceneAnalysisPending: Bool = false,
        isLocationPending: Bool = false,
        didLocationLookupFail: Bool = false
    ) {
        self.id = id
        self.fileName = fileName
        self.fileSize = fileSize
        self.capturedAt = capturedAt
        self.latitude = latitude
        self.longitude = longitude
        self.status = status
        self.createdAt = createdAt
        self.mediaType = mediaType
        self.duration = duration
        self.depthCapability = depthCapability
        self.depthVariance = depthVariance
        self.flatSurfaceRatio = flatSurfaceRatio
        self.moireScore = moireScore
        self.moireDetected = moireDetected
        self.screenDetected = screenDetected
        self.isWritePending = isWritePending
        self.isSceneAnalysisPending = isSceneAnalysisPending
        self.isLocationPending = isLocationPending
        self.didLocationLookupFail = didLocationLookupFail
    }
    
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        fileSize = try container.decode(Int.self, forKey: .fileSize)
        capturedAt = try container.decode(Date.self, forKey: .capturedAt)
        latitude = try container.decodeIfPresent(Double.self, forKey: .latitude)
        longitude = try container.decodeIfPresent(Double.self, forKey: .longitude)
        status = try container.decode(CaptureStatus.self, forKey: .status)
        createdAt = try container.decode(Date.self, forKey: .createdAt)
        mediaType = try container.decodeIfPresent(MediaType.self, forKey: .mediaType) ?? .photo
        duration = try container.decodeIfPresent(TimeInterval.self, forKey: .duration)
        depthCapability = try container.decodeIfPresent(String.self, forKey: .depthCapability)
        depthVariance = try container.decodeIfPresent(Float.self, forKey: .depthVariance)
        flatSurfaceRatio = try container.decodeIfPresent(Float.self, forKey: .flatSurfaceRatio)
        moireScore = try container.decodeIfPresent(Float.self, forKey: .moireScore)
        moireDetected = try container.decodeIfPresent(Bool.self, forKey: .moireDetected)
        screenDetected = try container.decodeIfPresent(Bool.self, forKey: .screenDetected)
        verifiedAt = try container.decodeIfPresent(Date.self, forKey: .verifiedAt)
        verificationId = try container.decodeIfPresent(String.self, forKey: .verificationId)
        fileHash = try container.decodeIfPresent(String.self, forKey: .fileHash)
        wordCode = try container.decodeIfPresent(String.self, forKey: .wordCode)
        wordCodeVersion = try container.decodeIfPresent(Int.self, forKey: .wordCodeVersion)
        remoteUrl = try container.decodeIfPresent(String.self, forKey: .remoteUrl)
        isLocationPending = try container.decodeIfPresent(Bool.self, forKey: .isLocationPending) ?? false
        didLocationLookupFail = try container.decodeIfPresent(Bool.self, forKey: .didLocationLookupFail) ?? false
        
        // Migration: read new key first, fall back to extracting filename from legacy absolute URL
        if let name = try container.decodeIfPresent(String.self, forKey: .fileName) {
            fileName = name
        } else if let legacyURL = try container.decodeIfPresent(URL.self, forKey: .localPath) {
            fileName = legacyURL.lastPathComponent
        } else {
            fileName = "\(id).jpg"
        }
    }
    
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(fileName, forKey: .fileName)
        try container.encode(fileSize, forKey: .fileSize)
        try container.encode(capturedAt, forKey: .capturedAt)
        try container.encodeIfPresent(latitude, forKey: .latitude)
        try container.encodeIfPresent(longitude, forKey: .longitude)
        try container.encode(status, forKey: .status)
        try container.encode(createdAt, forKey: .createdAt)
        try container.encode(mediaType, forKey: .mediaType)
        try container.encodeIfPresent(duration, forKey: .duration)
        try container.encodeIfPresent(depthCapability, forKey: .depthCapability)
        try container.encodeIfPresent(depthVariance, forKey: .depthVariance)
        try container.encodeIfPresent(flatSurfaceRatio, forKey: .flatSurfaceRatio)
        try container.encodeIfPresent(moireScore, forKey: .moireScore)
        try container.encodeIfPresent(moireDetected, forKey: .moireDetected)
        try container.encodeIfPresent(screenDetected, forKey: .screenDetected)
        try container.encodeIfPresent(verifiedAt, forKey: .verifiedAt)
        try container.encodeIfPresent(verificationId, forKey: .verificationId)
        try container.encodeIfPresent(fileHash, forKey: .fileHash)
        try container.encodeIfPresent(wordCode, forKey: .wordCode)
        try container.encodeIfPresent(wordCodeVersion, forKey: .wordCodeVersion)
        try container.encodeIfPresent(remoteUrl, forKey: .remoteUrl)
        try container.encode(isLocationPending, forKey: .isLocationPending)
        try container.encode(didLocationLookupFail, forKey: .didLocationLookupFail)
    }
    
    var isVideo: Bool { mediaType == .video }
    
    /// MIME type derived from the actual file extension, handling both legacy (.jpg) and new (.heic) captures.
    var effectiveMimeType: String { MediaType.mimeType(forFileName: fileName) }
    
    /// File extension derived from the actual file name.
    var effectiveFileExtension: String { (fileName as NSString).pathExtension.lowercased() }
    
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
    let sceneAnalysis: SceneAnalysis?
}
