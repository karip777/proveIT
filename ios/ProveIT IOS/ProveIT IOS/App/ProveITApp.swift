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
                .onOpenURL { url in
                    appState.handleIncomingURL(url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    guard let url = activity.webpageURL else { return }
                    appState.handleIncomingURL(url)
                }
        }
    }
}

// MARK: - Root View
struct RootView: View {
    @EnvironmentObject var authManager: AuthManager
    @EnvironmentObject var appState: AppState
    @State private var didAttemptDebugAnonymousSignIn = false
    @State private var isInitialSetupSplashMinimumActive = false
    @State private var initialSetupSplashMinimumTask: Task<Void, Never>?
    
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
            } else if shouldShowAuthenticatedApp {
                MainTabView()
            } else {
                WelcomeView()
            }
        }
        .animation(.easeInOut, value: authManager.isAuthenticated)
        .animation(.easeInOut, value: authManager.isSuspended)
        .animation(.easeInOut, value: authManager.pendingConfirmationEmail)
        .onChange(of: authManager.currentUser?.id, initial: true) { _, userID in
            appState.setCurrentUserID(userID)
        }
        .onChange(of: authManager.isCompletingInitialAuthenticatedSetup, initial: true) { _, isCompleting in
            if isCompleting {
                startInitialSetupSplashMinimum()
            }
        }
        .task(id: authManager.isLoading) {
            await attemptDebugAnonymousSignInIfNeeded()
            await continueAnonymouslyForPendingSpaceInviteIfNeeded()
        }
        .task(id: appState.pendingSpaceInviteToken) {
            await continueAnonymouslyForPendingSpaceInviteIfNeeded()
        }
        .onDisappear {
            initialSetupSplashMinimumTask?.cancel()
            initialSetupSplashMinimumTask = nil
        }
    }

    private var shouldShowLaunchScreen: Bool {
        authManager.isCompletingInitialAuthenticatedSetup || isInitialSetupSplashMinimumActive
    }

    private var shouldShowAuthenticatedApp: Bool {
        authManager.isAuthenticated || authManager.canShowAuthenticatedShellBeforeSessionRestore
    }

    private func startInitialSetupSplashMinimum() {
        guard !isInitialSetupSplashMinimumActive else { return }

        isInitialSetupSplashMinimumActive = true
        initialSetupSplashMinimumTask?.cancel()
        initialSetupSplashMinimumTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(800))
            isInitialSetupSplashMinimumActive = false
            initialSetupSplashMinimumTask = nil
        }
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

    private func continueAnonymouslyForPendingSpaceInviteIfNeeded() async {
        guard appState.pendingSpaceInviteToken != nil,
              !authManager.isLoading,
              !authManager.isAuthenticated else {
            return
        }

        try? await authManager.signInAnonymously()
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
