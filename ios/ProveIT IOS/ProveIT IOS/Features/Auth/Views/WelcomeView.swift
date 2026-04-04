import SwiftUI
import Supabase

/// First-launch screen — choose anonymous or sign in
struct WelcomeView: View {
    @EnvironmentObject var authManager: AuthManager
    @State private var showAuthFlow = false
    @State private var isLoadingAnonymous = false
    @State private var errorMessage: String?
    
    var body: some View {
        ZStack {
            Theme.Colors.brandYellow
                .ignoresSafeArea()
            
            VStack(spacing: 0) {
                Spacer()
                
                // Logo + tagline
                VStack(spacing: 16) {
                    Image("ProveITLogo")
                        .renderingMode(.template)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 90, height: 90)
                        .foregroundColor(.black)
                    
                    Text("ProveIT")
                        .font(.system(size: 40, weight: .bold, design: .rounded))
                        .foregroundColor(.black)
                    
                    Text("Authentic captures, verified.")
                        .font(.title3)
                        .foregroundColor(.black.opacity(0.6))
                }
                
                Spacer()
                
                // Feature highlights
                VStack(alignment: .leading, spacing: 20) {
                    featureRow(
                        icon: "camera.fill",
                        title: "Capture moments",
                        subtitle: "Take photos with cryptographic proof of authenticity"
                    )
                    featureRow(
                        icon: "checkmark.seal.fill",
                        title: "Verify instantly",
                        subtitle: "Each capture gets a unique 3-word verification code"
                    )
                    featureRow(
                        icon: "square.and.arrow.up",
                        title: "Share proof",
                        subtitle: "Anyone can verify your photos are unaltered"
                    )
                }
                .padding(.horizontal, 32)
                
                Spacer()
                
                // Error
                if let error = errorMessage {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .padding(.horizontal)
                }
                
                // Buttons
                VStack(spacing: 12) {
                    // Primary: Get Started (anonymous)
                    Button {
                        continueAnonymously()
                    } label: {
                        HStack {
                            if isLoadingAnonymous {
                                ProgressView()
                                    .tint(.white)
                            } else {
                                Text("Get Started")
                                    .fontWeight(.semibold)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding()
                        .background(Color.black)
                        .foregroundColor(.white)
                        .cornerRadius(14)
                    }
                    .disabled(isLoadingAnonymous)
                    
                    // Secondary: Sign In / Create Account
                    Button {
                        showAuthFlow = true
                    } label: {
                        Text("Sign In or Create Account")
                            .fontWeight(.medium)
                            .frame(maxWidth: .infinity)
                            .padding()
                            .background(Color.black.opacity(0.1))
                            .foregroundColor(.black)
                            .cornerRadius(14)
                    }
                    .disabled(isLoadingAnonymous)
                    
                    Text("You can create an account later at any time.")
                        .font(.caption)
                        .foregroundColor(.black.opacity(0.5))
                        .padding(.top, 4)
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 40)
            }
        }
        .sheet(isPresented: $showAuthFlow) {
            AuthenticationFlow()
        }
    }
    
    // MARK: - Feature Row
    
    private func featureRow(icon: String, title: String, subtitle: String) -> some View {
        HStack(spacing: 16) {
            Image(systemName: icon)
                .font(.title2)
                .foregroundColor(.black)
                .frame(width: 40)
            
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(.black)
                Text(subtitle)
                    .font(.caption)
                    .foregroundColor(.black.opacity(0.6))
            }
        }
    }
    
    // MARK: - Actions
    
    private func continueAnonymously() {
        isLoadingAnonymous = true
        errorMessage = nil
        
        Task {
            do {
                try await authManager.signInAnonymously()
            } catch let error as AuthError {
                errorMessage = error.friendlyMessage
            } catch {
                errorMessage = "Could not get started: \(error.localizedDescription)"
            }
            isLoadingAnonymous = false
        }
    }
}

#Preview {
    WelcomeView()
        .environmentObject(AuthManager.shared)
}
