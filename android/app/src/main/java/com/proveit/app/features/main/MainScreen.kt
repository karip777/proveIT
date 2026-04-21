package com.proveit.app.features.main

import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Camera
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material.icons.outlined.Camera
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.proveit.app.features.camera.ui.CameraScreen
import com.proveit.app.features.camera.ui.CaptureReviewScreen
import com.proveit.app.features.gallery.ui.CaptureDetailScreen
import com.proveit.app.features.gallery.ui.GalleryScreen
import com.proveit.app.features.profile.ui.ProfileScreen
import com.proveit.app.features.verify.ui.VerifyScreen
import com.proveit.app.ui.navigation.Screen

/**
 * Main screen with bottom navigation.
 */
@Composable
fun MainScreen(
    onLogout: () -> Unit
) {
    val navController = rememberNavController()
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentDestination = navBackStackEntry?.destination
    val showBottomBar = currentDestination?.route != Screen.CaptureDetail.route &&
        currentDestination?.route != Screen.CaptureReview.route
    
    val tabs = mainTabDefinitions.map(::bottomNavItemFor)
    
    Scaffold(
        bottomBar = {
            if (showBottomBar) {
                NavigationBar {
                    tabs.forEach { item ->
                        val selected = currentDestination?.hierarchy?.any {
                            it.route == item.route
                        } == true

                        NavigationBarItem(
                            icon = {
                                Icon(
                                    imageVector = if (selected) item.selectedIcon else item.unselectedIcon,
                                    contentDescription = item.label
                                )
                            },
                            label = { Text(item.label) },
                            selected = selected,
                            onClick = {
                                if (selected) {
                                    return@NavigationBarItem
                                }

                                navController.navigate(item.route) {
                                    popUpTo(navController.graph.startDestinationId)
                                    launchSingleTop = true
                                }
                            }
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = Screen.Camera.route,
            modifier = Modifier.padding(innerPadding)
        ) {
            composable(Screen.Gallery.route) {
                GalleryScreen(
                    onOpenCamera = {
                        navController.navigate(Screen.Camera.route) {
                            launchSingleTop = true
                        }
                    },
                    onCaptureClick = { capture ->
                        if (capture.isLocal) {
                            navController.navigate(Screen.CaptureReview.createRoute(capture.id))
                        } else {
                            navController.navigate(Screen.CaptureDetail.createRoute(capture.id))
                        }
                    }
                )
            }
            
            composable(Screen.Camera.route) {
                CameraScreen(
                    onCaptureReady = { draftId ->
                        navController.navigate(Screen.CaptureReview.createRoute(draftId))
                    }
                )
            }

            composable(Screen.CaptureReview.route) { backStackEntry ->
                val draftId = backStackEntry.arguments?.getString("draftId") ?: return@composable
                CaptureReviewScreen(
                    draftId = draftId,
                    onDone = {
                        navController.navigate(Screen.Gallery.route) {
                            popUpTo(Screen.Camera.route) { inclusive = false }
                        }
                    },
                    onDelete = { navController.popBackStack() }
                )
            }

            composable(Screen.CaptureDetail.route) {
                CaptureDetailScreen(
                    onBack = { navController.popBackStack() }
                )
            }

            composable(Screen.Verify.route) {
                VerifyScreen()
            }
            
            composable(Screen.Profile.route) {
                ProfileScreen(onLogout = onLogout)
            }
        }
    }
}

private data class BottomNavItem(
    val route: String,
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector
)

internal data class MainTabDefinition(
    val route: String,
    val label: String,
)

internal val mainTabDefinitions = listOf(
    MainTabDefinition(
        route = Screen.Camera.route,
        label = "Capture",
    ),
    MainTabDefinition(
        route = Screen.Gallery.route,
        label = "Gallery",
    ),
    MainTabDefinition(
        route = Screen.Verify.route,
        label = "Verify",
    ),
    MainTabDefinition(
        route = Screen.Profile.route,
        label = "Profile",
    ),
)

private fun bottomNavItemFor(definition: MainTabDefinition): BottomNavItem {
    return when (definition.route) {
        Screen.Camera.route -> BottomNavItem(
            route = definition.route,
            label = definition.label,
            selectedIcon = Icons.Filled.Camera,
            unselectedIcon = Icons.Outlined.Camera,
        )
        Screen.Gallery.route -> BottomNavItem(
            route = definition.route,
            label = definition.label,
            selectedIcon = Icons.Filled.PhotoLibrary,
            unselectedIcon = Icons.Outlined.PhotoLibrary,
        )
        Screen.Verify.route -> BottomNavItem(
            route = definition.route,
            label = definition.label,
            selectedIcon = Icons.Filled.VerifiedUser,
            unselectedIcon = Icons.Outlined.VerifiedUser,
        )
        Screen.Profile.route -> BottomNavItem(
            route = definition.route,
            label = definition.label,
            selectedIcon = Icons.Filled.Person,
            unselectedIcon = Icons.Outlined.Person,
        )
        else -> error("Unknown main tab route: ${definition.route}")
    }
}
