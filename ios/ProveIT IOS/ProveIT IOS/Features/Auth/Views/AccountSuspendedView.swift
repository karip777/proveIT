import SwiftUI

struct AccountSuspendedView: View {
    @EnvironmentObject var authManager: AuthManager
    let reason: String?
    
    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            
            VStack(spacing: 20) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 72))
                    .foregroundStyle(.red.opacity(0.8))
                
                Text("Account Suspended")
                    .font(.system(size: 28, weight: .bold, design: .rounded))
                
                Text("Your account has been suspended due to a violation of our community guidelines.")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16)
                
                if let reason = reason, !reason.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Reason")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Text(reason)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                    .background(Color(.systemGray6))
                    .cornerRadius(12)
                    .padding(.horizontal, 8)
                }
            }
            .padding(.horizontal, 32)
            
            Spacer()
            
            VStack(spacing: 16) {
                Text("If you believe this was a mistake, please contact us.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                
                Link(destination: URL(string: "mailto:support@proveit-app.com")!) {
                    HStack {
                        Image(systemName: "envelope.fill")
                        Text("Contact Support")
                    }
                    .fontWeight(.semibold)
                    .frame(maxWidth: .infinity)
                    .padding()
                    .background(Color.accentColor)
                    .foregroundColor(Theme.Colors.onPrimary)
                    .cornerRadius(14)
                }
                
                Button {
                    Task { await authManager.logout() }
                } label: {
                    Text("Sign Out")
                        .fontWeight(.medium)
                        .frame(maxWidth: .infinity)
                        .padding()
                        .background(Color(.systemGray6))
                        .foregroundColor(.primary)
                        .cornerRadius(14)
                }
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 40)
        }
    }
}
