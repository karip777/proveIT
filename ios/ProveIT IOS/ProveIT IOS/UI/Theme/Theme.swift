import SwiftUI

/// App theme and styling constants
enum Theme {
    
    // MARK: - Colors
    
    enum Colors {
        static let primary = Color.accentColor
        static let brandYellow = Color(red: 0.969, green: 0.729, blue: 0.141)
        static let onPrimary = Color.black
        static let secondary = Color.secondary
        static let background = Color(.systemBackground)
        static let secondaryBackground = Color(.secondarySystemBackground)
        static let tertiaryBackground = Color(.tertiarySystemBackground)
        
        // Status colors
        static let verified = Color.green
        static let pending = Color.orange
        static let failed = Color.red
        static let expired = Color.gray
        
        // Semantic colors
        static let success = Color.green
        static let warning = Color.orange
        static let error = Color.red
        static let info = Color.accentColor
        
        // Feed specific
        static let cardBackground = Color(.secondarySystemBackground)
        static let divider = Color(.separator)
        static let textPrimary = Color(.label)
        static let textSecondary = Color(.secondaryLabel)
        static let textTertiary = Color(.tertiaryLabel)
    }
    
    // MARK: - Typography
    
    enum Typography {
        static let largeTitle = Font.largeTitle.weight(.bold)
        static let title = Font.title.weight(.semibold)
        static let title2 = Font.title2.weight(.semibold)
        static let title3 = Font.title3.weight(.medium)
        static let headline = Font.headline
        static let body = Font.body
        static let callout = Font.callout
        static let subheadline = Font.subheadline
        static let footnote = Font.footnote
        static let caption = Font.caption
        static let caption2 = Font.caption2
    }
    
    // MARK: - Spacing
    
    enum Spacing {
        static let xxxs: CGFloat = 2
        static let xxs: CGFloat = 4
        static let xs: CGFloat = 8
        static let sm: CGFloat = 12
        static let md: CGFloat = 16
        static let lg: CGFloat = 24
        static let xl: CGFloat = 32
        static let xxl: CGFloat = 48
        static let xxxl: CGFloat = 64
    }
    
    // MARK: - Corner Radius
    
    enum CornerRadius {
        static let xs: CGFloat = 4
        static let sm: CGFloat = 8
        static let md: CGFloat = 12
        static let lg: CGFloat = 16
        static let xl: CGFloat = 24
        static let full: CGFloat = 9999
    }
    
    // MARK: - Shadows
    
    enum Shadows {
        static let sm = Shadow(color: .black.opacity(0.1), radius: 2, x: 0, y: 1)
        static let md = Shadow(color: .black.opacity(0.1), radius: 4, x: 0, y: 2)
        static let lg = Shadow(color: .black.opacity(0.1), radius: 8, x: 0, y: 4)
        static let xl = Shadow(color: .black.opacity(0.15), radius: 16, x: 0, y: 8)
    }
    
    struct Shadow {
        let color: Color
        let radius: CGFloat
        let x: CGFloat
        let y: CGFloat
    }
    
    // MARK: - Animation
    
    enum Animation {
        static let fast = SwiftUI.Animation.easeInOut(duration: 0.15)
        static let normal = SwiftUI.Animation.easeInOut(duration: 0.25)
        static let slow = SwiftUI.Animation.easeInOut(duration: 0.35)
        static let spring = SwiftUI.Animation.spring(response: 0.3, dampingFraction: 0.7)
    }
    
    // MARK: - Icon Sizes
    
    enum IconSize {
        static let xs: CGFloat = 12
        static let sm: CGFloat = 16
        static let md: CGFloat = 20
        static let lg: CGFloat = 24
        static let xl: CGFloat = 32
        static let xxl: CGFloat = 48
    }
}

// MARK: - View Modifiers

extension View {
    
    /// Standard card style with padding and background
    func cardStyle() -> some View {
        self
            .padding(Theme.Spacing.md)
            .background(Theme.Colors.secondaryBackground)
            .cornerRadius(Theme.CornerRadius.md)
    }
    
    /// Primary button style (filled)
    func primaryButtonStyle() -> some View {
        self
            .fontWeight(.semibold)
            .frame(maxWidth: .infinity)
            .padding()
            .background(Theme.Colors.primary)
            .foregroundColor(Theme.Colors.onPrimary)
            .cornerRadius(Theme.CornerRadius.md)
    }
    
    /// Secondary button style (subtle background)
    func secondaryButtonStyle() -> some View {
        self
            .fontWeight(.medium)
            .frame(maxWidth: .infinity)
            .padding()
            .background(Theme.Colors.secondaryBackground)
            .cornerRadius(Theme.CornerRadius.md)
    }
    
    /// Circular icon button style
    func iconButtonStyle(size: CGFloat = 44) -> some View {
        self
            .frame(width: size, height: size)
            .background(.ultraThinMaterial, in: Circle())
    }
    
    /// Apply theme shadow
    func themeShadow(_ shadow: Theme.Shadow) -> some View {
        self.shadow(
            color: shadow.color,
            radius: shadow.radius,
            x: shadow.x,
            y: shadow.y
        )
    }
    
    /// Shimmer loading effect
    @ViewBuilder
    func shimmer(isActive: Bool = true) -> some View {
        if isActive {
            self.modifier(ShimmerModifier())
        } else {
            self
        }
    }
    
    /// Error state border
    func errorBorder(_ hasError: Bool) -> some View {
        self.overlay(
            RoundedRectangle(cornerRadius: Theme.CornerRadius.md)
                .stroke(hasError ? Theme.Colors.error : .clear, lineWidth: 1)
        )
    }
}

// MARK: - Shimmer Effect Modifier

struct ShimmerModifier: ViewModifier {
    @State private var phase: CGFloat = 0
    
    func body(content: Content) -> some View {
        content
            .overlay(
                LinearGradient(
                    colors: [
                        .clear,
                        .white.opacity(0.4),
                        .clear
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .offset(x: phase)
                .mask(content)
            )
            .onAppear {
                withAnimation(.linear(duration: 1.5).repeatForever(autoreverses: false)) {
                    phase = 400
                }
            }
    }
}

// MARK: - Verification Status Badge

struct VerificationBadge: View {
    let status: VerificationStatus
    let size: BadgeSize
    
    enum BadgeSize {
        case small, medium, large
        
        var iconFont: Font {
            switch self {
            case .small: return .caption2
            case .medium: return .caption
            case .large: return .body
            }
        }
        
        var padding: CGFloat {
            switch self {
            case .small: return 3
            case .medium: return 4
            case .large: return 6
            }
        }
    }
    
    init(status: VerificationStatus, size: BadgeSize = .medium) {
        self.status = status
        self.size = size
    }
    
    var body: some View {
        Image(systemName: status.iconName)
            .font(size.iconFont)
            .foregroundColor(statusColor)
            .padding(size.padding)
            .background(.ultraThinMaterial, in: Circle())
    }
    
    private var statusColor: Color {
        switch status {
        case .verified: return Theme.Colors.verified
        case .pending: return Theme.Colors.pending
        case .failed: return Theme.Colors.failed
        case .expired: return Theme.Colors.expired
        }
    }
}

// MARK: - Loading Placeholder

struct LoadingPlaceholder: View {
    let aspectRatio: CGFloat
    
    init(aspectRatio: CGFloat = 1.0) {
        self.aspectRatio = aspectRatio
    }
    
    var body: some View {
        Rectangle()
            .fill(Color(.systemGray5))
            .aspectRatio(aspectRatio, contentMode: .fit)
            .shimmer()
    }
}

// MARK: - Error Placeholder

struct ErrorPlaceholder: View {
    let message: String
    let retryAction: (() -> Void)?
    
    init(message: String = "Failed to load", retryAction: (() -> Void)? = nil) {
        self.message = message
        self.retryAction = retryAction
    }
    
    var body: some View {
        VStack(spacing: Theme.Spacing.sm) {
            Image(systemName: "exclamationmark.triangle")
                .font(.title)
                .foregroundStyle(Theme.Colors.textTertiary)
            
            Text(message)
                .font(Theme.Typography.caption)
                .foregroundStyle(Theme.Colors.textSecondary)
            
            if let retryAction = retryAction {
                Button("Retry", action: retryAction)
                    .font(Theme.Typography.caption)
            }
        }
        .padding()
    }
}

// MARK: - Avatar View

struct AvatarView: View {
    let displayName: String?
    let avatarUrl: String?
    let size: CGFloat
    
    init(displayName: String?, avatarUrl: String? = nil, size: CGFloat = 40) {
        self.displayName = displayName
        self.avatarUrl = avatarUrl
        self.size = size
    }
    
    var body: some View {
        Group {
            if let url = AppConfiguration.validatedURL(avatarUrl) {
                CachedAsyncImage(url: url) { image in
                    image
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                } placeholder: {
                    initialsView
                }
            } else {
                initialsView
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }
    
    private var initialsView: some View {
        Circle()
            .fill(Theme.Colors.primary.gradient)
            .overlay {
                if displayName == nil || displayName?.isEmpty == true {
                    Image(systemName: "person.fill")
                        .font(.system(size: size * 0.4, weight: .semibold))
                        .foregroundColor(.white)
                } else {
                    Text(initials)
                        .font(.system(size: size * 0.4, weight: .semibold))
                        .foregroundColor(.white)
                }
            }
    }
    
    private var initials: String {
        guard let name = displayName, !name.isEmpty else { return "" }
        let components = name.components(separatedBy: " ")
        if components.count >= 2 {
            let first = components.first?.first ?? Character(" ")
            let last = components.last?.first ?? Character(" ")
            return "\(first)\(last)".uppercased()
        }
        return String(name.prefix(2)).uppercased()
    }
}

