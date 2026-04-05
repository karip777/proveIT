package com.proveit.app.ui.navigation

/**
 * Sealed class representing all screens in the app.
 */
sealed class Screen(val route: String) {
    data object Splash : Screen("splash")
    data object Auth : Screen("auth")
    data object Main : Screen("main")
    
    // Main tabs
    data object Gallery : Screen("gallery")
    data object Camera : Screen("camera")
    data object Verify : Screen("verify")
    data object Profile : Screen("profile")
    
    // Detail screens
    data object CaptureDetail : Screen("capture/{captureId}") {
        fun createRoute(captureId: String) = "capture/$captureId"
    }
    
    data object CaptureReview : Screen("capture_review/{draftId}") {
        fun createRoute(draftId: String) = "capture_review/$draftId"
    }
}
