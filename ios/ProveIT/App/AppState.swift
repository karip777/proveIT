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
    
    enum Tab: Int, CaseIterable {
        case gallery = 0
        case camera = 1
        case profile = 2
        
        var title: String {
            switch self {
            case .gallery: return "Gallery"
            case .camera: return "Capture"
            case .profile: return "Profile"
            }
        }
        
        var icon: String {
            switch self {
            case .gallery: return "photo.on.rectangle"
            case .camera: return "camera.fill"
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
    
    func completeOnboarding() {
        isOnboardingComplete = true
        UserDefaults.standard.set(true, forKey: "isOnboardingComplete")
    }
    
    private func setupAppearance() {
        // Configure global appearance
    }
}

