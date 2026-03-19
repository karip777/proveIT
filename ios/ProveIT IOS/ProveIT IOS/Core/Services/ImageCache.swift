import UIKit
import SwiftUI

/// Thread-safe image cache using NSCache for memory management
final class ImageCache: @unchecked Sendable {
    
    // MARK: - Singleton
    
    static let shared = ImageCache()
    
    // MARK: - Properties
    
    private let cache: NSCache<NSString, UIImage>
    private let fileManager: FileManager
    private let cacheDirectory: URL?
    
    // MARK: - Configuration
    
    private enum Config {
        static let memoryCountLimit = 100 // Max number of images in memory
        static let memoryCostLimit = 50 * 1024 * 1024 // 50 MB
        static let diskCacheDirectoryName = "ImageCache"
    }
    
    // MARK: - Initialization
    
    private init() {
        self.cache = NSCache<NSString, UIImage>()
        self.cache.countLimit = Config.memoryCountLimit
        self.cache.totalCostLimit = Config.memoryCostLimit
        
        self.fileManager = FileManager.default
        
        // Set up disk cache directory
        if let cacheDir = fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first {
            self.cacheDirectory = cacheDir.appendingPathComponent(Config.diskCacheDirectoryName)
            createCacheDirectoryIfNeeded()
        } else {
            self.cacheDirectory = nil
        }
        
        // Listen for memory warnings
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(clearMemoryCache),
            name: UIApplication.didReceiveMemoryWarningNotification,
            object: nil
        )
    }
    
    deinit {
        NotificationCenter.default.removeObserver(self)
    }
    
    // MARK: - Public Methods
    
    /// Retrieves an image from cache (memory first, then disk)
    func image(for url: URL) -> UIImage? {
        let key = cacheKey(for: url)
        
        // Check memory cache first
        if let cachedImage = cache.object(forKey: key as NSString) {
            return cachedImage
        }
        
        // Check disk cache
        if let diskImage = loadFromDisk(key: key) {
            // Store in memory cache for faster subsequent access
            cache.setObject(diskImage, forKey: key as NSString, cost: imageCost(diskImage))
            return diskImage
        }
        
        return nil
    }
    
    /// Stores an image in both memory and disk cache
    func setImage(_ image: UIImage, for url: URL) {
        let key = cacheKey(for: url)
        
        // Store in memory cache
        cache.setObject(image, forKey: key as NSString, cost: imageCost(image))
        
        // Store on disk asynchronously
        Task.detached(priority: .background) { [weak self] in
            self?.saveToDisk(image: image, key: key)
        }
    }
    
    /// Removes an image from both caches
    func removeImage(for url: URL) {
        let key = cacheKey(for: url)
        cache.removeObject(forKey: key as NSString)
        removeFromDisk(key: key)
    }
    
    /// Clears the entire memory cache
    @objc func clearMemoryCache() {
        cache.removeAllObjects()
    }
    
    /// Clears the entire disk cache
    func clearDiskCache() {
        guard let cacheDirectory = cacheDirectory else { return }
        
        try? fileManager.removeItem(at: cacheDirectory)
        createCacheDirectoryIfNeeded()
    }
    
    /// Clears all caches
    func clearAll() {
        clearMemoryCache()
        clearDiskCache()
    }
    
    // MARK: - Private Methods
    
    private func cacheKey(for url: URL) -> String {
        // Use URL's absolute string hash as the key for consistency
        return url.absoluteString.data(using: .utf8)?.base64EncodedString() ?? url.lastPathComponent
    }
    
    private func imageCost(_ image: UIImage) -> Int {
        // Estimate memory cost based on image dimensions
        guard let cgImage = image.cgImage else { return 0 }
        return cgImage.bytesPerRow * cgImage.height
    }
    
    private func createCacheDirectoryIfNeeded() {
        guard let cacheDirectory = cacheDirectory else { return }
        
        if !fileManager.fileExists(atPath: cacheDirectory.path) {
            try? fileManager.createDirectory(
                at: cacheDirectory,
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
            )
        }
    }
    
    private func diskPath(for key: String) -> URL? {
        // Sanitize key for file system
        let sanitizedKey = key
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
        return cacheDirectory?.appendingPathComponent(sanitizedKey)
    }
    
    private func loadFromDisk(key: String) -> UIImage? {
        guard let path = diskPath(for: key),
              fileManager.fileExists(atPath: path.path),
              let data = try? Data(contentsOf: path),
              let image = UIImage(data: data) else {
            return nil
        }
        return image
    }
    
    private func saveToDisk(image: UIImage, key: String) {
        guard let path = diskPath(for: key),
              let data = image.jpegData(compressionQuality: 0.9) else {
            return
        }
        
        try? data.write(to: path, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    
    private func removeFromDisk(key: String) {
        guard let path = diskPath(for: key) else { return }
        try? fileManager.removeItem(at: path)
    }
}

// MARK: - CachedAsyncImage

/// A SwiftUI view that loads and caches images efficiently
struct CachedAsyncImage<Content: View, Placeholder: View>: View {
    
    let url: URL?
    let scale: CGFloat
    @ViewBuilder let content: (Image) -> Content
    @ViewBuilder let placeholder: () -> Placeholder
    
    @State private var loadedImage: UIImage?
    @State private var isLoading = false
    @State private var loadFailed = false
    
    init(
        url: URL?,
        scale: CGFloat = 1.0,
        @ViewBuilder content: @escaping (Image) -> Content,
        @ViewBuilder placeholder: @escaping () -> Placeholder
    ) {
        self.url = url
        self.scale = scale
        self.content = content
        self.placeholder = placeholder
    }
    
    var body: some View {
        Group {
            if let image = loadedImage {
                content(Image(uiImage: image))
            } else if loadFailed {
                placeholder()
            } else {
                placeholder()
                    .onAppear {
                        loadImage()
                    }
            }
        }
    }
    
    private func loadImage() {
        guard let url = url, !isLoading else { return }
        
        // Check cache first
        if let cachedImage = ImageCache.shared.image(for: url) {
            loadedImage = cachedImage
            return
        }
        
        isLoading = true
        
        Task {
            do {
                let (data, response) = try await PinnedSession.shared.data(from: url)
                
                guard let httpResponse = response as? HTTPURLResponse,
                      (200...299).contains(httpResponse.statusCode),
                      let image = UIImage(data: data) else {
                    await MainActor.run {
                        loadFailed = true
                        isLoading = false
                    }
                    return
                }
                
                // Cache the image
                ImageCache.shared.setImage(image, for: url)
                
                await MainActor.run {
                    loadedImage = image
                    isLoading = false
                }
            } catch {
                await MainActor.run {
                    loadFailed = true
                    isLoading = false
                }
            }
        }
    }
}

// MARK: - Convenience Initializer

extension CachedAsyncImage where Placeholder == ProgressView<EmptyView, EmptyView> {
    
    init(
        url: URL?,
        scale: CGFloat = 1.0,
        @ViewBuilder content: @escaping (Image) -> Content
    ) {
        self.init(url: url, scale: scale, content: content) {
            ProgressView()
        }
    }
}

extension CachedAsyncImage where Content == Image, Placeholder == ProgressView<EmptyView, EmptyView> {
    
    init(url: URL?, scale: CGFloat = 1.0) {
        self.init(url: url, scale: scale) { image in
            image
        } placeholder: {
            ProgressView()
        }
    }
}
