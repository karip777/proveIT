import SwiftUI
import Combine

/// Global application state management
@MainActor
final class AppState: ObservableObject {
    
    // MARK: - Published Properties
    
    @Published var colorScheme: ColorScheme? = nil
    @Published var isOnboardingComplete: Bool
    @Published var selectedTab: Tab = .camera
    @Published var showingError: Bool = false
    @Published var errorMessage: String = ""
    
    // MARK: - Types
    
    enum Tab: Int, CaseIterable, Identifiable {
        case camera = 0
        case gallery = 1
        case verify = 2
        case profile = 3
        
        var id: Int { rawValue }
        
        var title: String {
            switch self {
            case .camera: return "Capture"
            case .gallery: return "My Captures"
            case .verify: return "Verify"
            case .profile: return "Profile"
            }
        }
        
        var icon: String {
            switch self {
            case .camera: return "camera.fill"
            case .gallery: return "photo.on.rectangle"
            case .verify: return "checkmark.rectangle.fill"
            case .profile: return "person.fill"
            }
        }
    }
    
    // MARK: - Initialization
    
    init() {
        self.isOnboardingComplete = UserDefaults.standard.bool(forKey: "isOnboardingComplete")
        setupAppearance()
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
        UserDefaults.standard.set(true, forKey: "isOnboardingComplete")
    }
    
    func navigateToCamera() {
        selectedTab = .camera
    }
    
    func navigateToGallery() {
        selectedTab = .gallery
    }
    
    private func setupAppearance() {
        // Configure global appearance if needed
    }
}
