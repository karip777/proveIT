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
    private var pendingSpaceInviteAttemptedTokenThisSession: String?
    private static let onboardingKey = "isOnboardingComplete"
    private static let spacesActivatedKey = "proveit.spacesActivated"
    private static let spaceInviteAccessKey = "proveit.spaceInviteAccess"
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
        self.isOnboardingComplete = userDefaults.bool(forKey: Self.onboardingKey)
        self.isSpacesActivated = userDefaults.bool(forKey: Self.spacesActivatedKey)
        self.hasSpaceInviteAccess = userDefaults.bool(forKey: Self.spaceInviteAccessKey)
        if let pendingInvite = Self.loadPendingSpaceInvite(from: userDefaults) {
            self.pendingSpaceInvite = pendingInvite
            self.pendingSpaceInviteToken = pendingInvite.token
            self.hasSpaceInviteAccess = true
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

    func activateSpaces() {
        isSpacesActivated = true
        hasSpaceInviteAccess = true
        userDefaults.set(true, forKey: Self.spacesActivatedKey)
        userDefaults.set(true, forKey: Self.spaceInviteAccessKey)
        selectedTab = .spaces
    }

    func openSpaceInvite(token: String) {
        openSpaceInvite(SpaceInvitePayload(token: token))
    }

    func openSpaceInvite(_ invite: SpaceInvitePayload) {
        hasSpaceInviteAccess = true
        userDefaults.set(true, forKey: Self.spaceInviteAccessKey)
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
