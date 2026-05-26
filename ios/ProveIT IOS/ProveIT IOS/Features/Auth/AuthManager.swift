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
    @Published private(set) var userStats: UserStats?
    @Published private(set) var session: Session?
    @Published private(set) var isAuthenticated: Bool = false
    @Published private(set) var isAnonymous: Bool = true
    @Published private(set) var isCompletingInitialAuthenticatedSetup: Bool = false
    
    /// `true` only during the initial session restore on app launch.
    /// Never set to `true` by individual auth actions — doing so would swap
    /// auth flows back to their parent views and dismiss any presented sheets.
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
    private var postAuthTask: Task<Void, Never>?
    private var profileRefreshTask: Task<Void, Never>?
    private var profileRefreshToken = UUID()
    private var foregroundObserver: NSObjectProtocol?
    private var pendingUsername: String?
    private var previouslyAnonymous = true
    private var hasStoredAuthSession = false
    private var hasCompletedInitialAuthenticatedSetup = false
    
    /// Temporarily held credentials so we can auto-sign-in after email
    /// confirmation completes. Cleared immediately on successful sign-in
    /// or when the user dismisses the confirmation screen.
    private var pendingCredentials: (email: String, password: String)?
    
    /// Prevents overlapping post-confirmation checks from racing.
    private var isCheckingConfirmation = false

    private static let emailConfirmationRedirectURL = URL(string: "https://proveit-app.com/auth/confirmed")!
    
    var accessToken: String? {
        if let token = session?.accessToken { return token }
        if let saved = try? keychain.loadString(forKey: AppConfiguration.StorageKeys.authToken) {
            return saved
        }
        return nil
    }

    var canShowAuthenticatedShellBeforeSessionRestore: Bool {
        hasStoredAuthSession && hasCompletedInitialAuthenticatedSetup
    }
    
    // MARK: - Initialization
    
    private init() {
        let keychain = KeychainService.shared
        let apiClient = APIClient.shared
        let storedUserId = try? keychain.loadString(forKey: AppConfiguration.StorageKeys.userId)
        let restoredStoredSession = keychain.exists(forKey: AppConfiguration.StorageKeys.authToken) && storedUserId != nil
        let storedSetupComplete = UserDefaults.standard.bool(
            forKey: AppConfiguration.StorageKeys.initialAuthenticatedSetupComplete
        )

        self.keychain = keychain
        self.apiClient = apiClient
        self.hasStoredAuthSession = restoredStoredSession
        self.hasCompletedInitialAuthenticatedSetup = storedSetupComplete || restoredStoredSession

        self.supabase = SupabaseClient(
            supabaseURL: URL(string: AppConfiguration.supabaseURL)!,
            supabaseKey: AppConfiguration.supabaseAnonKey
        )

        if restoredStoredSession && !storedSetupComplete {
            UserDefaults.standard.set(true, forKey: AppConfiguration.StorageKeys.initialAuthenticatedSetupComplete)
        }
        if let storedUserId {
            LocalCaptureStore.shared.switchUser(storedUserId)
            LocalSpaceStore.shared.setUserID(storedUserId)
        }
        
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
            hasStoredAuthSession = true
            if !hasCompletedInitialAuthenticatedSetup {
                isCompletingInitialAuthenticatedSetup = true
            }
            
            LocalCaptureStore.shared.switchUser(session.user.id.uuidString)
            LocalSpaceStore.shared.setUserID(session.user.id.uuidString)
            
            let isAnon = session.user.isAnonymous
            let upgradedFromAnonymous = previouslyAnonymous && !isAnon
            previouslyAnonymous = isAnon
            self.isAnonymous = isAnon
            currentUser = fallbackUser(from: session.user)
            
            if !isAnon {
                pendingConfirmationEmail = nil
                pendingCredentials = nil
            }
            
            schedulePostAuthWork(
                for: event,
                session: session,
                isAnonymous: isAnon,
                upgradedFromAnonymous: upgradedFromAnonymous
            )
        } else {
            postAuthTask?.cancel()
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
            data: displayName != nil ? ["display_name": .string(displayName!)] : nil,
            redirectTo: Self.emailConfirmationRedirectURL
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
            ), redirectTo: Self.emailConfirmationRedirectURL)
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
                data: displayName != nil ? ["display_name": .string(displayName!)] : nil,
                redirectTo: Self.emailConfirmationRedirectURL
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

    /// Delete the current account and immediately clear all local auth state.
    func deleteAccount(password: String) async throws {
        _ = try await apiClient.request(
            .deleteAccount(password: password),
            responseType: EmptyResponse.self
        )

        pendingCredentials = nil
        pendingConfirmationEmail = nil
        LocalCaptureStore.shared.clearAllCaptures()
        clearAuthState()
    }
    
    /// Change email for the currently authenticated user.
    /// Calls the backend first to enforce the 30-day cooldown, then Supabase
    /// sends a confirmation link to the new email.
    func changeEmail(newEmail: String) async throws {
        _ = try await apiClient.request(.emailChanged, responseType: GenericOKResponse.self)
        try await supabase.auth.update(
            user: UserAttributes(email: newEmail),
            redirectTo: Self.emailConfirmationRedirectURL
        )
    }
    
    /// Resend the email confirmation link.
    func resendConfirmationEmail(email emailOverride: String? = nil) async throws {
        guard let email = emailOverride ?? session?.user.email ?? pendingConfirmationEmail else { return }
        try await supabase.auth.resend(
            email: email,
            type: .signup,
            emailRedirectTo: Self.emailConfirmationRedirectURL
        )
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
                await refreshUserProfile(force: true)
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
            try? keychain.save(session.accessToken, forKey: AppConfiguration.StorageKeys.authToken)
            try? keychain.save(session.user.id.uuidString, forKey: AppConfiguration.StorageKeys.userId)
            hasStoredAuthSession = true
            if !hasCompletedInitialAuthenticatedSetup {
                isCompletingInitialAuthenticatedSetup = true
            }
            LocalCaptureStore.shared.switchUser(session.user.id.uuidString)
            LocalSpaceStore.shared.setUserID(session.user.id.uuidString)
            await refreshUserProfile(force: true)
            await registerDevice()
            markInitialAuthenticatedSetupCompleteIfNeeded()
        } catch {
            clearAuthState()
        }
        isLoading = false
    }
    
    // MARK: - Private Methods
    
    func refreshUserProfile(force: Bool = false) async {
        guard session?.accessToken != nil else { return }

        if !force, let profileRefreshTask {
            await profileRefreshTask.value
            return
        }

        let refreshToken = UUID()
        profileRefreshToken = refreshToken

        let task = Task { @MainActor [weak self] in
            guard let self else { return }

            do {
                let response = try await self.apiClient.request(.getProfile, responseType: UserProfileResponse.self)
                self.currentUser = response.user
                self.userStats = response.stats
            } catch {
                if let user = self.session?.user {
                    self.currentUser = self.fallbackUser(from: user)
                }
            }
        }

        profileRefreshTask = task
        await task.value
        if profileRefreshToken == refreshToken {
            profileRefreshTask = nil
        }
    }

    private func schedulePostAuthWork(
        for event: AuthChangeEvent,
        session: Session,
        isAnonymous: Bool,
        upgradedFromAnonymous: Bool
    ) {
        let displayName = session.user.userMetadata["display_name"]?.stringValue
        
        switch event {
        case .signedIn, .initialSession, .userUpdated:
            postAuthTask?.cancel()
            postAuthTask = nil
            let shouldCompleteInitialSetup = !hasCompletedInitialAuthenticatedSetup
            postAuthTask = Task { @MainActor [weak self] in
                guard let self else { return }
                defer {
                    if shouldCompleteInitialSetup && !Task.isCancelled {
                        self.markInitialAuthenticatedSetupCompleteIfNeeded()
                    }
                }

                async let profileRefresh: Void = self.refreshUserProfile(force: true)
                async let deviceRegistration: Void = self.registerDevice()

                if self.shouldSyncProfileWithBackend(
                    event: event,
                    displayName: displayName,
                    isAnonymous: isAnonymous,
                    upgradedFromAnonymous: upgradedFromAnonymous
                ) {
                    let syncedProfile = await self.syncProfileWithBackend(
                        displayName: displayName,
                        isAnonymous: isAnonymous
                    )
                    guard !Task.isCancelled else { return }
                    self.applyProfileSync(syncedProfile)
                }

                _ = await profileRefresh
                guard !Task.isCancelled else { return }
                _ = await deviceRegistration
            }
        case .tokenRefreshed where upgradedFromAnonymous:
            postAuthTask?.cancel()
            postAuthTask = nil
            postAuthTask = Task { @MainActor [weak self] in
                guard let self else { return }
                let syncedProfile = await self.syncProfileWithBackend(displayName: displayName, isAnonymous: false)
                guard !Task.isCancelled else { return }
                self.applyProfileSync(syncedProfile)
                await self.refreshUserProfile(force: true)
            }
        default:
            break
        }
    }

    func recordVerifiedCapture(mediaType: MediaType, duration: TimeInterval? = nil) {
        guard var stats = userStats, var quota = stats.quota else { return }

        stats.totalCaptures += 1
        stats.verifiedCaptures += 1

        switch mediaType {
        case .photo:
            quota.photos.used += 1
            quota.photos.remaining = max(0, quota.photos.limit - quota.photos.used)
            if quota.photos.nextResetAt == nil {
                quota.photos.nextResetAt = Date().addingTimeInterval(TimeInterval(quota.windowDays * 24 * 60 * 60))
            }
        case .video:
            quota.videos.used += 1
            quota.videos.remaining = max(0, quota.videos.limit - quota.videos.used)
            let durationSeconds = Int(duration?.rounded() ?? 0)
            quota.videos.usedDurationSeconds += durationSeconds
            quota.videos.remainingDurationSeconds = max(
                0,
                quota.videoDurationLimitSeconds - quota.videos.usedDurationSeconds
            )
            quota.remainingVideoDurationSeconds = quota.videos.remainingDurationSeconds
            if quota.videos.nextResetAt == nil {
                quota.videos.nextResetAt = Date().addingTimeInterval(TimeInterval(quota.windowDays * 24 * 60 * 60))
            }
        }

        quota.nextQuotaRefreshAt = [quota.photos.nextResetAt, quota.videos.nextResetAt]
            .compactMap { $0 }
            .min()
        stats.quota = quota
        userStats = stats
    }

    private func fallbackUser(from user: Supabase.User) -> User {
        User(
            id: user.id.uuidString,
            email: user.email ?? "",
            displayName: user.userMetadata["display_name"]?.stringValue,
            avatarUrl: nil,
            createdAt: user.createdAt
        )
    }
    
    private func shouldSyncProfileWithBackend(
        event: AuthChangeEvent,
        displayName: String?,
        isAnonymous: Bool,
        upgradedFromAnonymous: Bool
    ) -> Bool {
        if upgradedFromAnonymous || pendingUsername != nil {
            return true
        }

        if isAnonymous {
            return false
        }

        switch event {
        case .signedIn:
            return displayName != nil
        case .userUpdated:
            return true
        default:
            return false
        }
    }

    private func syncProfileWithBackend(displayName: String?, isAnonymous: Bool) async -> ProfileData? {
        let username = pendingUsername
        pendingUsername = nil
        do {
            let response = try await apiClient.request(
                .syncProfile(displayName: displayName, isAnonymous: isAnonymous, username: username),
                responseType: ProfileSyncResponse.self
            )
            return response.profile
        } catch {
            // Best-effort; registerDevice() also creates a profile as a fallback.
            return nil
        }
    }

    private func applyProfileSync(_ profile: ProfileData?) {
        guard let profile else { return }

        if let existingUser = currentUser {
            currentUser = User(
                id: existingUser.id,
                email: existingUser.email,
                username: profile.username ?? existingUser.username,
                displayName: profile.displayName ?? existingUser.displayName,
                avatarUrl: profile.avatarUrl ?? existingUser.avatarUrl,
                attributionDefault: existingUser.attributionDefault,
                usernameChangedAt: existingUser.usernameChangedAt,
                displayNameChangedAt: existingUser.displayNameChangedAt,
                emailChangedAt: existingUser.emailChangedAt,
                createdAt: existingUser.createdAt,
                updatedAt: existingUser.updatedAt
            )
            return
        }

        currentUser = User(
            id: profile.id,
            email: "",
            username: profile.username,
            displayName: profile.displayName,
            avatarUrl: profile.avatarUrl,
            attributionDefault: true,
            createdAt: profile.createdAt,
            updatedAt: nil
        )
    }
    
    private func registerDevice() async {
        let deviceService = DeviceService.shared

        let deviceInfo = deviceService.getDeviceInfo()
        
        do {
            _ = try await apiClient.request(
                .registerDevice(deviceInfo: deviceInfo),
                responseType: DeviceRegistrationResponse.self
            )
        } catch {
            #if DEBUG
            print("Device registration failed (non-fatal): \(error.localizedDescription)")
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
        postAuthTask?.cancel()
        profileRefreshTask?.cancel()
        postAuthTask = nil
        profileRefreshTask = nil
        currentUser = nil
        userStats = nil
        session = nil
        isAuthenticated = false
        isAnonymous = true
        isSuspended = false
        suspensionReason = nil
        previouslyAnonymous = true
        hasStoredAuthSession = false
        hasCompletedInitialAuthenticatedSetup = false
        isCompletingInitialAuthenticatedSetup = false
        // Keep pendingConfirmationEmail — it survives sign-out so the
        // confirmation screen persists after startFreshAccount.
        
        // Deactivate user-scoped local storage
        LocalCaptureStore.shared.switchUser(nil)
        LocalSpaceStore.shared.setUserID(nil)
        
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.authToken)
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.refreshToken)
        try? keychain.delete(forKey: AppConfiguration.StorageKeys.userId)
        UserDefaults.standard.removeObject(forKey: AppConfiguration.StorageKeys.initialAuthenticatedSetupComplete)
    }

    private func markInitialAuthenticatedSetupCompleteIfNeeded() {
        guard !hasCompletedInitialAuthenticatedSetup || isCompletingInitialAuthenticatedSetup else { return }

        UserDefaults.standard.set(true, forKey: AppConfiguration.StorageKeys.initialAuthenticatedSetupComplete)
        hasCompletedInitialAuthenticatedSetup = true
        isCompletingInitialAuthenticatedSetup = false
    }
}

// MARK: - Response Types

struct EmptyResponse: Codable {}
struct GenericOKResponse: Codable { let ok: Bool? }
struct UsernameCheckResponse: Codable { let available: Bool; let reason: String? }

struct DeviceRegistrationResponse: Codable {
    let device: RegisteredDevice
    let deviceAttested: Bool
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
    var totalCaptures: Int
    var verifiedCaptures: Int
    var quota: CaptureQuotaSummary?
}

struct CaptureQuotaSummary: Codable {
    var windowDays: Int
    var maxVideoDurationSeconds: Int
    var videoDurationLimitSeconds: Int
    var remainingVideoDurationSeconds: Int
    var nextQuotaRefreshAt: Date?
    var photos: MediaQuotaSnapshot
    var videos: MediaQuotaSnapshot

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        windowDays = try container.decode(Int.self, forKey: .windowDays)
        maxVideoDurationSeconds = try container.decode(Int.self, forKey: .maxVideoDurationSeconds)
        nextQuotaRefreshAt = try container.decodeIfPresent(Date.self, forKey: .nextQuotaRefreshAt)
        photos = try container.decode(MediaQuotaSnapshot.self, forKey: .photos)
        videos = try container.decode(MediaQuotaSnapshot.self, forKey: .videos)
        videoDurationLimitSeconds = try container.decodeIfPresent(Int.self, forKey: .videoDurationLimitSeconds)
            ?? (videos.limit * maxVideoDurationSeconds)
        remainingVideoDurationSeconds = try container.decodeIfPresent(Int.self, forKey: .remainingVideoDurationSeconds)
            ?? max(videos.remainingDurationSeconds, videos.remaining * maxVideoDurationSeconds)
    }
}

struct MediaQuotaSnapshot: Codable {
    var limit: Int
    var used: Int
    var remaining: Int
    var usedDurationSeconds: Int
    var remainingDurationSeconds: Int
    var nextResetAt: Date?

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        limit = try container.decode(Int.self, forKey: .limit)
        used = try container.decode(Int.self, forKey: .used)
        remaining = try container.decode(Int.self, forKey: .remaining)
        usedDurationSeconds = try container.decodeIfPresent(Int.self, forKey: .usedDurationSeconds) ?? 0
        remainingDurationSeconds = try container.decodeIfPresent(Int.self, forKey: .remainingDurationSeconds) ?? 0
        nextResetAt = try container.decodeIfPresent(Date.self, forKey: .nextResetAt)
    }
}

struct ProfileSyncResponse: Codable {
    let profile: ProfileData
}

struct ProfileData: Codable {
    let id: String
    let displayName: String?
    let avatarUrl: String?
    let username: String?
    let isAnonymous: Bool?
    let createdAt: Date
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
