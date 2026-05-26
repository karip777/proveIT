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
                #if DEBUG && targetEnvironment(simulator)
                return "http://localhost:3000/api/v1"
                #else
                return "https://proveit-app.com/api/v1"
                #endif
            case .staging:
                return "https://proveit-app.com/api/v1"
            case .production:
                return "https://proveit-app.com/api/v1"
            }
        }
    }

    private static func configuredString(forKey key: String) -> String? {
        guard let rawValue = Bundle.main.infoDictionary?[key] as? String else {
            return nil
        }

        let value = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty, !(value.hasPrefix("$(") && value.hasSuffix(")")) else {
            return nil
        }

        return value
    }

    private static func normalizedAPIBaseURL(_ urlString: String) -> String {
        let trimmed = urlString.hasSuffix("/") ? String(urlString.dropLast()) : urlString
        guard var components = URLComponents(string: trimmed),
              components.scheme != nil,
              components.host != nil
        else {
            return trimmed
        }

        if components.path.isEmpty || components.path == "/" {
            components.path = "/api/v1"
        }

        return components.string ?? trimmed
    }
    
    // MARK: - Current Environment
    
    #if DEBUG
    static let current: Environment = .development
    #else
    static let current: Environment = .production
    #endif
    
    // MARK: - Supabase Configuration
    // Values can be overridden via Info.plist keys (populated from Secrets.xcconfig).
    // Fallback to built-in defaults if not set.
    
    static let supabaseURL: String = {
        configuredString(forKey: "SUPABASE_URL")
            ?? "https://twwloqyceqhzwnqbauhz.supabase.co"
    }()
    
    static let supabaseAnonKey: String = {
        configuredString(forKey: "SUPABASE_ANON_KEY")
            ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3d2xvcXljZXFoenducWJhdWh6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNjc1NTQsImV4cCI6MjA4NDY0MzU1NH0.cfJ6fenfWCpHDBf4cOBEWwRoGTSFdWKMKehcga91gnU"
    }()
    
    // MARK: - Trusted Domains
    
    private static let trustedHosts: Set<String> = [
        "proveit-app.com",
        "dev.proveit-app.com",
        "twwloqyceqhzwnqbauhz.supabase.co",
    ]
    
    /// Validates that a URL uses HTTPS and belongs to a known trusted domain.
    /// Returns nil for invalid or untrusted URLs.
    static func validatedURL(_ urlString: String?) -> URL? {
        guard let urlString, let url = URL(string: urlString),
              let scheme = url.scheme?.lowercased(), scheme == "https",
              let host = url.host?.lowercased(),
              trustedHosts.contains(where: { host == $0 || host.hasSuffix(".\($0)") })
        else { return nil }
        return url
    }
    
    // MARK: - API Configuration
    
    static var baseURL: String {
        #if DEBUG
        if let override = configuredString(forKey: "API_BASE_URL") {
            return normalizedAPIBaseURL(override)
        }
        #endif
        return current.baseURL
    }

    private static var defaultAppBaseURL: String {
        #if DEBUG
        return "https://dev.proveit-app.com"
        #else
        return "https://proveit-app.com"
        #endif
    }

    static var appBaseURL: String {
        let configuredBaseURL = configuredString(forKey: "APP_BASE_URL") ?? defaultAppBaseURL
        let trimmed = configuredBaseURL.hasSuffix("/") ? String(configuredBaseURL.dropLast()) : configuredBaseURL
        guard var components = URLComponents(string: trimmed),
              components.scheme != nil,
              components.host != nil
        else {
            return trimmed
        }

        if components.path.hasSuffix("/api/v1") {
            components.path = String(components.path.dropLast("/api/v1".count))
        }

        return components.string?.trimmingCharacters(in: CharacterSet(charactersIn: "/")) ?? trimmed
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
        static let signatureAlgorithm = "ECDSA-P256"
    }
    
    // MARK: - Storage Keys
    
    struct StorageKeys {
        static let authToken = "auth_token"
        static let refreshToken = "refresh_token"
        static let deviceId = "device_id"
        static let signingKey = "signing_key"
        static let userId = "user_id"
        static let initialAuthenticatedSetupComplete = "initial_authenticated_setup_complete"
    }
}
