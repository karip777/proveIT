import SwiftUI

/// Main tab view after authentication
struct MainTabView: View {
    @EnvironmentObject var appState: AppState
    @EnvironmentObject var authManager: AuthManager
    
    var body: some View {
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
            
            ProfileView()
                .tabItem {
                    Label(
                        AppState.Tab.profile.title,
                        systemImage: AppState.Tab.profile.icon
                    )
                }
                .tag(AppState.Tab.profile)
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

