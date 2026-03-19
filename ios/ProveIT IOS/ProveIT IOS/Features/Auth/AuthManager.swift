import Foundation
import Combine
import Supabase
import UIKit

/// Central authentication manager using Supabase.
///
/// Public auth methods (`signUp`, `login`, `signInAnonymously`, etc.) are thin
/// wrappers around the Supabase SDK. All post-authentication work — persisting
/// tokens, syncing the backend profile, registering the device — is driven by
/// the `authStateChanges` listener so the session token is always available.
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
    @Published private(set) var isAnonymous: Bool = true
    
    /// `true` only during the initial session restore on app launch.
    /// Never set to `true` by individual auth actions — doing so would swap
    /// `RootView` to `LaunchScreen` and dismiss any presented sheets.
    @Published private(set) var isLoading: Bool = true
    
    /// Set when the backend returns a 403 ACCOUNT_SUSPENDED response.
    @Published private(set) var isSuspended: Bool = false
    @Published private(set) var suspensionReason: String?
    
    /// Set after a signup that requires email confirmation. Persists across
    /// view transitions so RootView can show the confirmation screen even
    /// when the auth state changes (e.g. startFreshAccount signs out first).
    @Published var pendingConfirmationEmail: String?
    
    // MARK: - Properties
    
    private let keychain: KeychainService
    private let apiClient: APIClient
    private var authStateTask: Task<Void, Never>?
    private var foregroundObserver: NSObjectProtocol?
    private var pendingUsername: String?
    private var previouslyAnonymous = true
    
    /// Temporarily held credentials so we can auto-sign-in after email
    /// confirmation completes. Cleared immediately on successful sign-in
    /// or when the user dismisses the confirmation screen.
    private var pendingCredentials: (email: String, password: String)?
    
    /// Prevents overlapping post-confirmation checks from racing.
    private var isCheckingConfirmation = false
    
    var accessToken: String? {
        if let token = session?.accessToken { return token }
        if let saved = try? keychain.loadString(forKey: AppConfiguration.StorageKeys.authToken) {
            return saved
        }
        return nil
    }
    
    // MARK: - Initialization
    
    private init() {
        self.keychain = KeychainService.shared
        self.apiClient = APIClient.shared
        
        self.supabase = SupabaseClient(
            supabaseURL: URL(string: AppConfiguration.supabaseURL)!,
            supabaseKey: AppConfiguration.supabaseAnonKey
        )
        
        setupAuthStateListener()
        setupForegroundRefresh()
    }
    
    // MARK: - Auth State Listener
    
    private func setupAuthStateListener() {
        authStateTask = Task {
            for await (event, session) in supabase.auth.authStateChanges {
                await handleAuthStateChange(event: event, session: session)
            }
        }
    }
    
    /// Refresh the session whenever the app returns to the foreground.
    /// This picks up out-of-band changes like email confirmation done in Safari.
    private func setupForegroundRefresh() {
        foregroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                
                if self.pendingConfirmationEmail != nil {
                    await self.attemptPostConfirmationSignIn()
                } else if self.isAuthenticated {
                    try? await self.supabase.auth.refreshSession()
                }
            }
        }
    }

    private func handleAuthStateChange(event: AuthChangeEvent, session: Session?) async {
        self.session = session
        self.isAuthenticated = session != nil
        
        if let session = session {
            try? keychain.save(session.accessToken, forKey: AppConfiguration.StorageKeys.authToken)
            try? keychain.save(session.user.id.uuidString, forKey: AppConfiguration.StorageKeys.userId)
            
            LocalCaptureStore.shared.switchUser(session.user.id.uuidString)
            
            let isAnon = session.user.isAnonymous
            let upgradedFromAnonymous = previouslyAnonymous && !isAnon
            previouslyAnonymous = isAnon
            self.isAnonymous = isAnon
            
            if !isAnon {
                pendingConfirmationEmail = nil
                pendingCredentials = nil
            }
            
            switch event {
            case .signedIn, .initialSession, .userUpdated:
                let displayName = session.user.userMetadata["display_name"]?.stringValue
                await syncProfileWithBackend(displayName: displayName, isAnonymous: isAnon)
                await fetchUserProfile()
                await registerDevice()
            case .tokenRefreshed where upgradedFromAnonymous:
                let displayName = session.user.userMetadata["display_name"]?.stringValue
                await syncProfileWithBackend(displayName: displayName, isAnonymous: false)
                await fetchUserProfile()
            default:
                break
            }
        } else {
            clearAuthState()
        }
        
        isLoading = false
    }
    
    // MARK: - Public Auth Methods
    //
    // These intentionally do NOT touch `isLoading`. Each caller manages its
    // own loading/spinner state (e.g. `LoginViewModel.isLoading`).
    // The `handleAuthStateChange` listener drives all post-auth side effects.
    
    /// Sign up with email and password.
    /// Returns `true` when Supabase requires email confirmation (no session returned).
    @discardableResult
    func signUp(email: String, password: String, displayName: String?, username: String?) async throws -> Bool {
        pendingUsername = username
        let response = try await supabase.auth.signUp(
            email: email,
            password: password,
            data: displayName != nil ? ["display_name": .string(displayName!)] : nil
        )
        let needsConfirmation = response.session == nil
        if needsConfirmation {
            pendingConfirmationEmail = email
            pendingCredentials = (email: email, password: password)
        }
        return needsConfirmation
    }
    
    /// Sign in anonymously (no email/password required).
    func signInAnonymously() async throws {
        try await supabase.auth.signInAnonymously()
    }
    
    /// Log in with email and password.
    func login(email: String, password: String) async throws {
        try await supabase.auth.signIn(email: email, password: password)
    }
    
    /// Upgrade anonymous account by linking email/password (keeps same userId + captures).
    /// Returns `true` when Supabase requires email confirmation before the upgrade completes.
    @discardableResult
    func linkAndUpgrade(email: String, password: String, displayName: String?, username: String?) async throws -> Bool {
        guard isAnonymous else { return false }
        pendingUsername = username
        pendingConfirmationEmail = email
        pendingCredentials = (email: email, password: password)
        
        do {
            let user = try await supabase.auth.update(user: UserAttributes(
                email: email,
                password: password,
                data: displayName != nil ? ["display_name": .string(displayName!)] : nil
            ))
            // Anonymous users already have emailConfirmedAt set from creation,
            // so that field is unreliable. Instead check whether the email was
            // actually applied and the user is no longer anonymous.
            let emailApplied = user.email?.lowercased() == email.lowercased()
            if emailApplied && !user.isAnonymous {
                pendingConfirmationEmail = nil
                pendingCredentials = nil
            }
            return pendingConfirmationEmail != nil
        } catch {
            pendingConfirmationEmail = nil
            pendingCredentials = nil
            throw error
        }
    }
    
    /// Create a fresh account (new userId — old anonymous captures stay anonymous).
    /// Returns `true` when Supabase requires email confirmation.
    @discardableResult
    func startFreshAccount(email: String, password: String, displayName: String?, username: String?) async throws -> Bool {
        pendingUsername = username
        pendingConfirmationEmail = email
        pendingCredentials = (email: email, password: password)
        
        try? await supabase.auth.signOut()
        clearAuthState()
        LocalCaptureStore.shared.clearAllCaptures()
        
        do {
            let response = try await supabase.auth.signUp(
                email: email,
                password: password,
                data: displayName != nil ? ["display_name": .string(displayName!)] : nil
            )
            if response.session != nil {
                pendingConfirmationEmail = nil
                pendingCredentials = nil
            }
            return response.session == nil
        } catch {
            pendingConfirmationEmail = nil
            pendingCredentials = nil
            throw error
        }
    }
    
    /// Send a password reset email via Supabase.
    func resetPassword(email: String) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask {
                try await self.supabase.auth.resetPasswordForEmail(
                    email,
                    redirectTo: URL(string: "https://proveit-app.com/auth/password-reset")
                )
            }
            group.addTask {
                try await Task.sleep(nanoseconds: 15_000_000_000)
                throw URLError(.timedOut)
            }
            // Whichever finishes first wins; cancel the other.
            try await group.next()
            group.cancelAll()
        }
    }
    
    /// Change password for the currently authenticated user.
    /// Routes through the backend which verifies the current password before updating.
    func changePassword(currentPassword: String, newPassword: String) async throws {
        _ = try await apiClient.request(
            .changePassword(currentPassword: currentPassword, newPassword: newPassword),
            responseType: GenericOKResponse.self
        )
    }
    
    /// Change email for the currently authenticated user.
    /// Calls the backend first to enforce the 30-day cooldown, then Supabase
    /// sends a confirmation link to the new email.
    func changeEmail(newEmail: String) async throws {
        _ = try await apiClient.request(.emailChanged, responseType: GenericOKResponse.self)
        try await supabase.auth.update(user: UserAttributes(email: newEmail))
    }
    
    /// Resend the email confirmation link.
    func resendConfirmationEmail() async throws {
        guard let email = session?.user.email ?? pendingConfirmationEmail else { return }
        try await supabase.auth.resend(email: email, type: .signup)
    }
    
    /// Whether the current user's email is confirmed.
    var isEmailConfirmed: Bool {
        session?.user.emailConfirmedAt != nil
    }
    
    /// Log out and clear all local auth state.
    func logout() async {
        pendingCredentials = nil
        try? await supabase.auth.signOut()
        clearAuthState()
    }
    
    /// Force-refresh the current session.
    func refreshSession() async throws {
        _ = try await supabase.auth.refreshSession()
    }
    
    /// Called when the app returns to foreground while the email confirmation
    /// screen is displayed. Two strategies depending on the upgrade path:
    ///
    /// **linkAndUpgrade (has existing session):**
    ///   Refreshes the existing session so the same user ID is preserved.
    ///   Then checks if the user's email was applied — if so, forces the
    ///   anonymous→authenticated transition even if the SDK's `isAnonymous`
    ///   flag hasn't updated yet.
    ///
    /// **startFreshAccount / signUp (no session):**
    ///   Attempts `signIn(email, password)` with temporarily stored
    ///   credentials. Succeeds silently once the email is confirmed;
    ///   fails silently if not yet confirmed.
    func attemptPostConfirmationSignIn() async {
        guard !isCheckingConfirmation else { return }
        isCheckingConfirmation = true
        defer { isCheckingConfirmation = false }
        
        if isAuthenticated {
            // ── linkAndUpgrade path: preserve the existing session ──
            try? await supabase.auth.refreshSession()
            
            // After refresh, check if the upgrade actually completed.
            // The SDK's isAnonymous flag can lag behind the server, so we
            // check whether the pending email was applied to the user.
            if isAnonymous,
               let pending = pendingConfirmationEmail?.lowercased(),
               let userEmail = session?.user.email?.lowercased(),
               userEmail == pending {
                // Email was applied → user is no longer anonymous.
                isAnonymous = false
                pendingConfirmationEmail = nil
                pendingCredentials = nil
                let displayName = session?.user.userMetadata["display_name"]?.stringValue
                await syncProfileWithBackend(displayName: displayName, isAnonymous: false)
                await fetchUserProfile()
            }
        } else if let creds = pendingCredentials {
            // ── startFreshAccount / signUp path: no session exists ──
            do {
                try await supabase.auth.signIn(email: creds.email, password: creds.password)
                pendingCredentials = nil
            } catch {
                // Email not yet confirmed — keep waiting.
            }
        }
    }
    
    /// Clear stored pending credentials (called when user dismisses the
    /// confirmation screen or navigates away).
    func clearPendingCredentials() {
        pendingCredentials = nil
    }
    
    /// Explicitly check for an existing session (e.g. manual refresh).
    /// Normally unnecessary — the auth state listener handles session restore.
    func checkSession() async {
        do {
            let session = try await supabase.auth.session
            self.session = session
            self.isAuthenticated = true
            await fetchUserProfile()
            await registerDevice()
        } catch {
            clearAuthState()
        }
        isLoading = false
    }
    
    // MARK: - Private Methods
    
    private func fetchUserProfile() async {
        guard session?.accessToken != nil else { return }
        
        do {
            let response = try await apiClient.request(.getProfile, responseType: UserProfileResponse.self)
            currentUser = response.user
        } catch {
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
    
    private func syncProfileWithBackend(displayName: String?, isAnonymous: Bool) async {
        let username = pendingUsername
        pendingUsername = nil
        do {
            _ = try await apiClient.request(
                .syncProfile(displayName: displayName, isAnonymous: isAnonymous, username: username),
                responseType: ProfileSyncResponse.self
            )
        } catch {
            // Best-effort; registerDevice() also creates a profile as a fallback.
        }
    }
    
    private func registerDevice() async {
        let deviceService = DeviceService.shared
        
        // Set up App Attest key if supported (generates Secure Enclave key)
        if #available(iOS 14.0, *), AppAttestService.shared.isSupported {
            do {
                _ = try await deviceService.setupAppAttest()
            } catch {
                #if DEBUG
                print("App Attest setup skipped: \(error.localizedDescription)")
                #endif
            }
        }
        
        let deviceInfo = deviceService.getDeviceInfo()
        
        do {
            let response = try await apiClient.request(
                .registerDevice(deviceInfo: deviceInfo),
                responseType: DeviceRegistrationResponse.self
            )
            
            // If the server returns an attestation challenge, complete attestation
            if #available(iOS 14.0, *),
               let challenge = response.attestChallenge,
               AppAttestService.shared.isSupported,
               !AppAttestService.shared.isAttested {
                await completeAttestation(challenge: challenge, deviceId: deviceInfo.deviceId)
            }
        } catch {
            #if DEBUG
            print("Device registration failed (non-fatal): \(error.localizedDescription)")
            #endif
        }
    }
    
    @available(iOS 14.0, *)
    private func completeAttestation(challenge: String, deviceId: String) async {
        do {
            let attestation = try await DeviceService.shared.performAttestation(challenge: challenge)
            _ = try await apiClient.request(
                .submitAttestation(
                    deviceId: deviceId,
                    attestation: attestation.base64EncodedString(),
                    keyId: AppAttestService.shared.keyId ?? ""
                ),
                responseType: AttestationResponse.self
            )
        } catch {
            #if DEBUG
            print("Attestation failed (non-fatal): \(error.localizedDescription)")
            #endif
        }
    }
    
    /// Called by APIClient when a 403 ACCOUNT_SUSPENDED response is received.
    func handleSuspension(reason: String?) {
        guard !isSuspended else { return }
        isSuspended = true
        suspensionReason = reason
    }
    
    /// Update a single field on the in-memory user without a full profile refetch.
    func updateCurrentUser(_ mutate: (inout User) -> Void) {
        guard var user = currentUser else { return }
        mutate(&user)
        currentUser = user
    }
    
    private func clearAuthState() {
        currentUser = nil
        session = nil
        isAuthenticated = false
        isAnonymous = true
        isSuspended = false
        suspensionReason = nil
        previouslyAnonymous = true
        // Keep pendingConfirmationEmail — it survives sign-out so the
        // confirmation screen persists after startFreshAccount.
        
        // Deactivate user-scoped local storage
        LocalCaptureStore.shared.switchUser(nil)
        
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.authToken)
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.refreshToken)
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.userId)
    }
}

// MARK: - Response Types

struct EmptyResponse: Codable {}
struct GenericOKResponse: Codable { let ok: Bool? }
struct UsernameCheckResponse: Codable { let available: Bool; let reason: String? }

struct DeviceRegistrationResponse: Codable {
    let device: RegisteredDevice
    let attestChallenge: String?
}

struct RegisteredDevice: Codable {
    let id: String
    let deviceId: String
    let platform: String
    let deviceName: String?
    let registeredAt: Date
}

struct AttestationResponse: Codable {
    let ok: Bool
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
