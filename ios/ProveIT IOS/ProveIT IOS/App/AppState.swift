import SwiftUI
import Combine

/// Global application state management
@MainActor
final class AppState: ObservableObject {
    
    // MARK: - Published Properties
    
    @Published var colorScheme: ColorScheme? = nil
    @Published var isOnboardingComplete: Bool
    @Published var selectedTab: Tab = .camera
    @Published private(set) var isSpacesActivated: Bool
    @Published private(set) var hasSpaceInviteAccess: Bool
    @Published private(set) var pendingSpaceInviteToken: String?
    @Published private(set) var pendingSpaceInvite: SpaceInvitePayload?
    @Published var showingError: Bool = false
    @Published var errorMessage: String = ""

    private let userDefaults: UserDefaults
    private var currentUserID: String?
    private var pendingSpaceInviteAttemptedTokenThisSession: String?
    private static let onboardingKey = "isOnboardingComplete"
    private static let legacySpacesActivatedKey = "proveit.spacesActivated"
    private static let legacySpaceInviteAccessKey = "proveit.spaceInviteAccess"
    private static let spacesActivatedKeyPrefix = "proveit.spacesActivated."
    private static let spaceInviteAccessKeyPrefix = "proveit.spaceInviteAccess."
    private static let pendingSpaceInviteKey = "proveit.pendingSpaceInvite"
    
    // MARK: - Types
    
    enum Tab: Int, CaseIterable, Identifiable {
        case camera = 0
        case gallery = 1
        case verify = 2
        case profile = 3
        case spaces = 4
        
        var id: Int { rawValue }
        
        var title: String {
            switch self {
            case .camera: return "Capture"
            case .gallery: return "My Captures"
            case .verify: return "Verify"
            case .profile: return "Profile"
            case .spaces: return "Spaces"
            }
        }
        
        var icon: String {
            switch self {
            case .camera: return "camera.fill"
            case .gallery: return "photo.on.rectangle"
            case .verify: return "checkmark.rectangle.fill"
            case .profile: return "person.fill"
            case .spaces: return "folder.fill"
            }
        }
    }
    
    // MARK: - Initialization
    
    init(userDefaults: UserDefaults = .standard) {
        self.userDefaults = userDefaults
        let storedUserID = try? KeychainService.shared.loadString(forKey: AppConfiguration.StorageKeys.userId)
        Self.migrateLegacySpacesFlagsIfNeeded(from: userDefaults, to: storedUserID)
        self.currentUserID = storedUserID
        self.isOnboardingComplete = userDefaults.bool(forKey: Self.onboardingKey)
        self.isSpacesActivated = Self.isSpacesActivated(in: userDefaults, for: storedUserID)
        self.hasSpaceInviteAccess = Self.hasSpaceInviteAccess(in: userDefaults, for: storedUserID)
        if let pendingInvite = Self.loadPendingSpaceInvite(from: userDefaults) {
            self.pendingSpaceInvite = pendingInvite
            self.pendingSpaceInviteToken = pendingInvite.token
            self.hasSpaceInviteAccess = true
            Self.setSpaceInviteAccess(true, in: userDefaults, for: storedUserID)
            self.selectedTab = .spaces
        }
        setupAppearance()
        #if DEBUG
        applyDebugLaunchArguments()
        #endif
    }
    
    // MARK: - Methods
    
    func showError(_ message: String) {
        errorMessage = message
        showingError = true
    }
    
    func clearError() {
        errorMessage = ""
        showingError = false
    }
    
    func completeOnboarding() {
        isOnboardingComplete = true
        userDefaults.set(true, forKey: Self.onboardingKey)
    }
    
    func navigateToCamera() {
        selectedTab = .camera
    }
    
    func navigateToGallery() {
        selectedTab = .gallery
    }

    var canShowSpacesTab: Bool {
        isSpacesActivated || hasSpaceInviteAccess || pendingSpaceInviteToken != nil
    }

    func setCurrentUserID(_ userID: String?) {
        guard currentUserID != userID else { return }

        currentUserID = userID
        isSpacesActivated = Self.isSpacesActivated(in: userDefaults, for: userID)
        hasSpaceInviteAccess = Self.hasSpaceInviteAccess(in: userDefaults, for: userID)

        if pendingSpaceInviteToken != nil {
            hasSpaceInviteAccess = true
            Self.setSpaceInviteAccess(true, in: userDefaults, for: userID)
        }

        if selectedTab == .spaces && !canShowSpacesTab {
            selectedTab = .camera
        }
    }

    func activateSpaces() {
        guard let currentUserID else { return }
        isSpacesActivated = true
        hasSpaceInviteAccess = true
        Self.setSpacesActivated(true, in: userDefaults, for: currentUserID)
        Self.setSpaceInviteAccess(true, in: userDefaults, for: currentUserID)
        selectedTab = .spaces
    }

    func openSpaceInvite(token: String) {
        openSpaceInvite(SpaceInvitePayload(token: token))
    }

    func openSpaceInvite(_ invite: SpaceInvitePayload) {
        hasSpaceInviteAccess = true
        Self.setSpaceInviteAccess(true, in: userDefaults, for: currentUserID)
        pendingSpaceInviteAttemptedTokenThisSession = nil
        pendingSpaceInvite = invite
        pendingSpaceInviteToken = invite.token
        persistPendingSpaceInvite(invite)
        selectedTab = .spaces
    }

    func claimPendingSpaceInviteAttempt(token: String) -> Bool {
        guard pendingSpaceInviteToken == token,
              pendingSpaceInviteAttemptedTokenThisSession != token else {
            return false
        }

        pendingSpaceInviteAttemptedTokenThisSession = token
        return true
    }

    func clearPendingSpaceInvite(token: String) {
        guard pendingSpaceInviteToken == token else { return }
        pendingSpaceInvite = nil
        pendingSpaceInviteToken = nil
        pendingSpaceInviteAttemptedTokenThisSession = nil
        userDefaults.removeObject(forKey: Self.pendingSpaceInviteKey)
    }

    func handleIncomingURL(_ url: URL) {
        guard let invite = SpaceInviteLinkParser.invite(from: url) else { return }
        openSpaceInvite(invite)
    }
    
    private func setupAppearance() {
        // Configure global appearance if needed
    }

    private func persistPendingSpaceInvite(_ invite: SpaceInvitePayload) {
        guard let data = try? JSONEncoder().encode(invite) else { return }
        userDefaults.set(data, forKey: Self.pendingSpaceInviteKey)
    }

    private static func loadPendingSpaceInvite(from userDefaults: UserDefaults) -> SpaceInvitePayload? {
        guard let data = userDefaults.data(forKey: pendingSpaceInviteKey) else { return nil }
        return try? JSONDecoder().decode(SpaceInvitePayload.self, from: data)
    }

    private static func isSpacesActivated(in userDefaults: UserDefaults, for userID: String?) -> Bool {
        guard let userID else { return false }
        return userDefaults.bool(forKey: spacesActivatedKey(for: userID))
    }

    private static func hasSpaceInviteAccess(in userDefaults: UserDefaults, for userID: String?) -> Bool {
        guard let userID else { return false }
        return userDefaults.bool(forKey: spaceInviteAccessKey(for: userID))
    }

    private static func setSpacesActivated(_ isActivated: Bool, in userDefaults: UserDefaults, for userID: String) {
        userDefaults.set(isActivated, forKey: spacesActivatedKey(for: userID))
    }

    private static func setSpaceInviteAccess(_ hasAccess: Bool, in userDefaults: UserDefaults, for userID: String?) {
        guard let userID else { return }
        userDefaults.set(hasAccess, forKey: spaceInviteAccessKey(for: userID))
    }

    private static func spacesActivatedKey(for userID: String) -> String {
        spacesActivatedKeyPrefix + userID
    }

    private static func spaceInviteAccessKey(for userID: String) -> String {
        spaceInviteAccessKeyPrefix + userID
    }

    private static func migrateLegacySpacesFlagsIfNeeded(from userDefaults: UserDefaults, to userID: String?) {
        let legacySpacesActivated = userDefaults.bool(forKey: legacySpacesActivatedKey)
        let legacySpaceInviteAccess = userDefaults.bool(forKey: legacySpaceInviteAccessKey)

        if let userID {
            if legacySpacesActivated {
                setSpacesActivated(true, in: userDefaults, for: userID)
            }
            if legacySpaceInviteAccess {
                setSpaceInviteAccess(true, in: userDefaults, for: userID)
            }
        }

        userDefaults.removeObject(forKey: legacySpacesActivatedKey)
        userDefaults.removeObject(forKey: legacySpaceInviteAccessKey)
    }

    #if DEBUG
    private func applyDebugLaunchArguments() {
        let arguments = ProcessInfo.processInfo.arguments

        if let flagIndex = arguments.firstIndex(of: "-proveitInitialTab"),
           let rawTab = arguments[safe: flagIndex + 1],
           let tab = Tab(debugName: rawTab) {
            selectedTab = tab
        }
    }
    #endif
}

#if DEBUG
private extension AppState.Tab {
    init?(debugName: String) {
        switch debugName.lowercased() {
        case "camera":
            self = .camera
        case "gallery":
            self = .gallery
        case "verify":
            self = .verify
        case "profile":
            self = .profile
        case "spaces":
            self = .spaces
        default:
            return nil
        }
    }
}

private extension Array {
    subscript(safe index: Index) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
#endif
