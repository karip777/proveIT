import SwiftUI

@main
struct ProveITApp: App {
    @StateObject private var appState = AppState()
    @StateObject private var authManager = AuthManager.shared

    init() {
        #if DEBUG
        print("Runtime API base URL: \(AppConfiguration.baseURL)")
        #endif
    }
    
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .environmentObject(authManager)
                .preferredColorScheme(appState.colorScheme)
        }
    }
}

// MARK: - Root View
struct RootView: View {
    @EnvironmentObject var authManager: AuthManager
    
    var body: some View {
        Group {
            if authManager.isLoading {
                LaunchScreen()
            } else if authManager.isSuspended {
                AccountSuspendedView(reason: authManager.suspensionReason)
            } else if let email = authManager.pendingConfirmationEmail,
                      !authManager.isAuthenticated || authManager.isAnonymous {
                EmailConfirmationPendingView(email: email) {
                    authManager.pendingConfirmationEmail = nil
                }
            } else if authManager.isAuthenticated {
                MainTabView()
            } else {
                WelcomeView()
            }
        }
        .animation(.easeInOut, value: authManager.isAuthenticated)
        .animation(.easeInOut, value: authManager.isSuspended)
        .animation(.easeInOut, value: authManager.pendingConfirmationEmail)
    }
}

// MARK: - Launch Screen
struct LaunchScreen: View {
    var body: some View {
        ZStack {
            Color.accentColor
                .ignoresSafeArea()
            
            VStack(spacing: 16) {
                Image(systemName: "checkmark.shield.fill")
                    .font(.system(size: 80))
                    .foregroundColor(.white)
                
                Text("ProveIT")
                    .font(.system(size: 36, weight: .bold, design: .rounded))
                    .foregroundColor(.white)
                
                ProgressView()
                    .tint(.white)
                    .padding(.top, 32)
            }
        }
    }
}
