import SwiftUI

struct ScreenLayout: Equatable {
    let size: CGSize
    let safeAreaInsets: EdgeInsets

    var availableWidth: CGFloat {
        max(size.width - safeAreaInsets.leading - safeAreaInsets.trailing, 0)
    }

    var availableHeight: CGFloat {
        max(size.height - safeAreaInsets.top - safeAreaInsets.bottom, 0)
    }

    var isLandscape: Bool {
        availableWidth > availableHeight
    }

    var isCompactHeight: Bool {
        availableHeight < 460
    }

    var contentHorizontalPadding: CGFloat {
        isLandscape ? 20 : 16
    }

    var sectionSpacing: CGFloat {
        isCompactHeight ? 16 : 24
    }

    static let fallback = ScreenLayout(size: .zero, safeAreaInsets: EdgeInsets())
}

private struct ScreenLayoutKey: EnvironmentKey {
    static let defaultValue = ScreenLayout.fallback
}

extension EnvironmentValues {
    var screenLayout: ScreenLayout {
        get { self[ScreenLayoutKey.self] }
        set { self[ScreenLayoutKey.self] = newValue }
    }
}
