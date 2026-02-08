import SwiftUI

/// Main tab view after authentication
struct MainTabView: View {
    @EnvironmentObject var appState: AppState
    
    var body: some View {
        TabView(selection: $appState.selectedTab) {
            GalleryView()
                .tabItem {
                    Label(
                        AppState.Tab.gallery.title,
                        systemImage: AppState.Tab.gallery.icon
                    )
                }
                .tag(AppState.Tab.gallery)
            
            CameraView()
                .tabItem {
                    Label(
                        AppState.Tab.camera.title,
                        systemImage: AppState.Tab.camera.icon
                    )
                }
                .tag(AppState.Tab.camera)
            
            ProfileView()
                .tabItem {
                    Label(
                        AppState.Tab.profile.title,
                        systemImage: AppState.Tab.profile.icon
                    )
                }
                .tag(AppState.Tab.profile)
        }
    }
}

#Preview {
    MainTabView()
        .environmentObject(AppState())
        .environmentObject(AuthManager.shared)
}

