import Foundation

/// Application configuration and environment settings
enum AppConfiguration {
    
    // MARK: - Environment
    
    enum Environment: String {
        case development
        case staging
        case production
        
        var baseURL: String {
            switch self {
            case .development:
                // Using Cloudflare Tunnel for reliable device connectivity
                // This tunnels through to localhost:3000 on your Mac
                #if targetEnvironment(simulator)
                return "http://localhost:3000/api/v1"
                #else
                // Cloudflare Tunnel - update this URL when tunnel restarts
                return "https://knife-required-salary-bronze.trycloudflare.com/api/v1"
                #endif
            case .staging:
                return "https://staging-api.proveit.app/api/v1"
            case .production:
                return "https://api.proveit.app/api/v1"
            }
        }
    }
    
    // MARK: - Current Environment
    
    #if DEBUG
    static let current: Environment = .development
    #else
    static let current: Environment = .production
    #endif
    
    // MARK: - Supabase Configuration
    
    static let supabaseURL = "https://twwloqyceqhzwnqbauhz.supabase.co"
    static let supabaseAnonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3d2xvcXljZXFoenducWJhdWh6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNjc1NTQsImV4cCI6MjA4NDY0MzU1NH0.cfJ6fenfWCpHDBf4cOBEWwRoGTSFdWKMKehcga91gnU"
    
    // MARK: - API Configuration
    
    static var baseURL: String {
        current.baseURL
    }
    
    static let apiTimeout: TimeInterval = 30
    static let uploadTimeout: TimeInterval = 120
    
    // MARK: - App Info
    
    static var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
    }
    
    static var buildNumber: String {
        Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
    }
    
    static var bundleIdentifier: String {
        Bundle.main.bundleIdentifier ?? "com.proveit.app"
    }
    
    // MARK: - Feature Flags
    
    struct Features {
        static let videoCapture = false
        static let livelinessDetection = false
        static let locationTracking = true
        static let biometricAuth = true
    }
    
    // MARK: - Capture Settings
    
    struct Capture {
        static let maxTimestampDriftSeconds: TimeInterval = 300
        static let jpegCompressionQuality: CGFloat = 0.9
        static let maxImageDimension: CGFloat = 4096
        static let signatureAlgorithm = "HMAC-SHA256"
    }
    
    // MARK: - Storage Keys
    
    struct StorageKeys {
        static let authToken = "auth_token"
        static let refreshToken = "refresh_token"
        static let deviceId = "device_id"
        static let signingKey = "signing_key"
        static let userId = "user_id"
    }
}
