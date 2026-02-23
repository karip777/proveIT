import Foundation
import Combine
import Supabase

/// Central authentication manager using Supabase
@MainActor
final class AuthManager: ObservableObject {
    
    // MARK: - Singleton
    
    static let shared = AuthManager()
    
    // MARK: - Supabase Client
    
    let supabase: SupabaseClient
    
    // MARK: - Published Properties
    
    @Published private(set) var currentUser: User?
    @Published private(set) var session: Session?
    @Published private(set) var isAuthenticated: Bool = false
    @Published private(set) var isLoading: Bool = true
    
    var isAnonymous: Bool {
        session?.user.isAnonymous ?? false
    }
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    private let apiClient: APIClient
    private var authStateTask: Task<Void, Never>?
    
    var accessToken: String? {
        // Try session first, then fall back to keychain
        if let token = session?.accessToken {
            print("🔑 Token from session")
            return token
        }
        // Fallback: try to get from keychain
        if let savedToken = try? keychain.loadString(forKey: AppConfiguration.StorageKeys.authToken) {
            print("🔑 Token from keychain (session not ready)")
            return savedToken
        }
        print("⚠️ No token available (session: \(session != nil), isAuthenticated: \(isAuthenticated))")
        return nil
    }
    
    // MARK: - Initialization
    
    private init() {
        self.keychain = KeychainService.shared
        self.apiClient = APIClient.shared
        
        // Initialize Supabase client
        self.supabase = SupabaseClient(
            supabaseURL: URL(string: AppConfiguration.supabaseURL)!,
            supabaseKey: AppConfiguration.supabaseAnonKey
        )
        
        // Listen for auth state changes
        setupAuthStateListener()
    }
    
    // MARK: - Auth State Listener
    
    private func setupAuthStateListener() {
        authStateTask = Task {
            for await (event, session) in supabase.auth.authStateChanges {
                await handleAuthStateChange(event: event, session: session)
            }
        }
    }
    
    private func handleAuthStateChange(event: AuthChangeEvent, session: Session?) async {
        print("🔐 Auth state changed: \(event)")
        
        self.session = session
        self.isAuthenticated = session != nil
        
        if let session = session {
            // Fetch user profile from our backend
            await fetchUserProfile()
            
            // Save to keychain for APIClient
            try? keychain.save(session.accessToken, forKey: AppConfiguration.StorageKeys.authToken)
            try? keychain.save(session.user.id.uuidString, forKey: AppConfiguration.StorageKeys.userId)
            
            // Register device with backend
            await registerDevice()
        } else {
            currentUser = nil
            try? keychain.delete(forKey: AppConfiguration.StorageKeys.authToken)
            try? keychain.delete(forKey: AppConfiguration.StorageKeys.userId)
        }
        
        isLoading = false
    }
    
    // MARK: - Public Methods
    
    /// Sign up with email and password
    func signUp(email: String, password: String, displayName: String?) async throws {
        isLoading = true
        defer { isLoading = false }
        
        let response = try await supabase.auth.signUp(
            email: email,
            password: password,
            data: displayName != nil ? ["display_name": .string(displayName!)] : nil
        )
        
        if response.session != nil {
            await syncProfileWithBackend(displayName: displayName, isAnonymous: false)
        }
    }
    
    /// Sign in anonymously (no email/password required)
    func signInAnonymously() async throws {
        isLoading = true
        defer { isLoading = false }
        
        try await supabase.auth.signInAnonymously()
        await syncProfileWithBackend(displayName: nil, isAnonymous: true)
    }
    
    /// Log in with email and password
    func login(email: String, password: String) async throws {
        isLoading = true
        defer { isLoading = false }
        
        try await supabase.auth.signIn(email: email, password: password)
    }
    
    /// Upgrade anonymous account by linking email/password (keeps same userId + captures)
    func linkAndUpgrade(email: String, password: String, displayName: String?) async throws {
        guard isAnonymous else { return }
        isLoading = true
        defer { isLoading = false }
        
        try await supabase.auth.update(user: UserAttributes(
            email: email,
            password: password,
            data: displayName != nil ? ["display_name": .string(displayName!)] : nil
        ))
        
        await syncProfileWithBackend(displayName: displayName, isAnonymous: false)
    }
    
    /// Create a fresh account (new userId — old anonymous captures stay anonymous)
    func startFreshAccount(email: String, password: String, displayName: String?) async throws {
        isLoading = true
        defer { isLoading = false }
        
        // Sign out of anonymous session
        try? await supabase.auth.signOut()
        clearAuthState()
        
        // Clear local captures since they belong to the anonymous identity
        await MainActor.run {
            LocalCaptureStore.shared.clearAllCaptures()
        }
        
        // Create a brand new account
        let response = try await supabase.auth.signUp(
            email: email,
            password: password,
            data: displayName != nil ? ["display_name": .string(displayName!)] : nil
        )
        
        if response.session != nil {
            await syncProfileWithBackend(displayName: displayName, isAnonymous: false)
        }
    }
    
    /// Log out
    func logout() async {
        isLoading = true
        defer { isLoading = false }
        
        try? await supabase.auth.signOut()
        clearAuthState()
    }
    
    /// Refresh session
    func refreshSession() async throws {
        _ = try await supabase.auth.refreshSession()
    }
    
    /// Check current session on app launch
    func checkSession() async {
        isLoading = true
        defer { isLoading = false }
        
        do {
            let session = try await supabase.auth.session
            self.session = session
            self.isAuthenticated = true
            await fetchUserProfile()
            await registerDevice()
        } catch {
            print("No active session: \(error)")
            clearAuthState()
        }
    }
    
    // MARK: - Private Methods
    
    private func fetchUserProfile() async {
        guard let token = session?.accessToken else { return }
        
        do {
            // Call our backend to get/create profile
            let response = try await apiClient.request(.getProfile, responseType: UserProfileResponse.self)
            currentUser = response.user
        } catch {
            print("Failed to fetch user profile: \(error)")
            // Create a basic user from Supabase session
            if let user = session?.user {
                currentUser = User(
                    id: user.id.uuidString,
                    email: user.email ?? "",
                    displayName: user.userMetadata["display_name"]?.stringValue,
                    avatarUrl: nil,
                    createdAt: user.createdAt
                )
            }
        }
    }
    
    private func syncProfileWithBackend(displayName: String?, isAnonymous: Bool = false) async {
        do {
            _ = try await apiClient.request(
                .syncProfile(displayName: displayName, isAnonymous: isAnonymous),
                responseType: ProfileSyncResponse.self
            )
        } catch {
            print("Failed to sync profile: \(error)")
        }
    }
    
    private func registerDevice() async {
        let deviceInfo = DeviceService.shared.getDeviceInfo()
        
        do {
            let response = try await apiClient.request(
                .registerDevice(deviceInfo: deviceInfo),
                responseType: DeviceRegistrationResponse.self
            )
            print("✅ Device registered: \(response.device.id)")
        } catch {
            print("Device registration failed: \(error)")
            // Device registration failure is non-fatal - user can still use the app
            // but captures won't be linked to a registered device
        }
    }
    
    private func clearAuthState() {
        currentUser = nil
        session = nil
        isAuthenticated = false
        
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.authToken)
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.refreshToken)
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.userId)
    }
}

// MARK: - Response Types

struct EmptyResponse: Codable {}

struct DeviceRegistrationResponse: Codable {
    let device: RegisteredDevice
}

struct RegisteredDevice: Codable {
    let id: String
    let deviceId: String
    let platform: String
    let deviceName: String?
    let registeredAt: Date
}

struct UserProfileResponse: Codable {
    let user: User
    let stats: UserStats?
}

struct UserStats: Codable {
    let totalCaptures: Int
    let verifiedCaptures: Int
}

struct ProfileSyncResponse: Codable {
    let profile: ProfileData
}

struct ProfileData: Codable {
    let id: String
    let displayName: String?
    let avatarUrl: String?
    let createdAt: String
}

// MARK: - JSON Value Extension

extension AnyJSON {
    var stringValue: String? {
        if case .string(let value) = self {
            return value
        }
        return nil
    }
}
