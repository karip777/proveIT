import SwiftUI

@main
struct ProveITApp: App {
    @StateObject private var appState = AppState()
    @StateObject private var authManager = AuthManager.shared
    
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
    @State private var didAttemptDebugAnonymousSignIn = false
    @State private var hasMetMinimumSplashDuration = false
    @State private var didStartMinimumSplashTimer = false
    
    var body: some View {
        Group {
            if shouldShowLaunchScreen {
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
        .task {
            await ensureMinimumSplashDuration()
        }
        .task(id: authManager.isLoading) {
            await attemptDebugAnonymousSignInIfNeeded()
        }
    }

    private var shouldShowLaunchScreen: Bool {
        authManager.isLoading || (!authManager.isAuthenticated && !hasMetMinimumSplashDuration)
    }
    
    private func ensureMinimumSplashDuration() async {
        guard !didStartMinimumSplashTimer else { return }
        didStartMinimumSplashTimer = true
        
        try? await Task.sleep(for: .milliseconds(800))
        hasMetMinimumSplashDuration = true
    }

    private func attemptDebugAnonymousSignInIfNeeded() async {
        #if DEBUG
        guard !didAttemptDebugAnonymousSignIn,
              !authManager.isLoading,
              !authManager.isAuthenticated,
              ProcessInfo.processInfo.arguments.contains("-proveitAutoAnonymousSignIn") else {
            return
        }

        didAttemptDebugAnonymousSignIn = true
        try? await authManager.signInAnonymously()
        #endif
    }
}

// MARK: - Launch Screen
struct LaunchScreen: View {
    var body: some View {
        ZStack {
            Theme.Colors.brandYellow
                .ignoresSafeArea()
            
            VStack(spacing: 16) {
                Image("ProveITLogo")
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 100, height: 100)
                    .foregroundColor(.black)
                
                Text("ProveIT")
                    .font(.system(size: 36, weight: .bold, design: .rounded))
                    .foregroundColor(.black)
                
                ProgressView()
                    .tint(.black)
                    .padding(.top, 32)
            }
        }
    }
}
