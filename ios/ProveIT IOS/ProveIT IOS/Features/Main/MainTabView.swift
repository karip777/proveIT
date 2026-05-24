import SwiftUI

/// Main tab view after authentication
struct MainTabView: View {
    @EnvironmentObject var appState: AppState
    @EnvironmentObject var authManager: AuthManager
    
    var body: some View {
        GeometryReader { proxy in
            let screenLayout = ScreenLayout(
                size: proxy.size,
                safeAreaInsets: proxy.safeAreaInsets
            )

            TabView(selection: $appState.selectedTab) {
                CameraView()
                    .tabItem {
                        Label(
                            AppState.Tab.camera.title,
                            systemImage: AppState.Tab.camera.icon
                        )
                    }
                    .tag(AppState.Tab.camera)
                
                GalleryView()
                    .tabItem {
                        Label(
                            AppState.Tab.gallery.title,
                            systemImage: AppState.Tab.gallery.icon
                        )
                    }
                    .tag(AppState.Tab.gallery)

                VerifyView()
                    .tabItem {
                        Label(
                            AppState.Tab.verify.title,
                            systemImage: AppState.Tab.verify.icon
                        )
                    }
                    .tag(AppState.Tab.verify)
                
                ProfileView()
                    .tabItem {
                        Label(
                            AppState.Tab.profile.title,
                            systemImage: AppState.Tab.profile.icon
                        )
                    }
                    .tag(AppState.Tab.profile)

                if appState.isSpacesActivated || appState.hasSpaceInviteAccess || appState.pendingSpaceInviteToken != nil {
                    SpacesView()
                        .tabItem {
                            Label(
                                AppState.Tab.spaces.title,
                                systemImage: AppState.Tab.spaces.icon
                            )
                        }
                        .tag(AppState.Tab.spaces)
                }
            }
            .environment(\.screenLayout, screenLayout)
            .toolbar(.visible, for: .tabBar)
        }
        .alert("Error", isPresented: $appState.showingError) {
            Button("OK") {
                appState.clearError()
            }
        } message: {
            Text(appState.errorMessage)
        }
    }
}

#Preview {
    MainTabView()
        .environmentObject(AppState())
        .environmentObject(AuthManager.shared)
}
