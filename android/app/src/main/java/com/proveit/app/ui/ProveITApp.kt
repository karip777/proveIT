package com.proveit.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.proveit.app.features.auth.ui.AuthScreen
import com.proveit.app.features.auth.AuthViewModel
import com.proveit.app.features.main.MainScreen
import com.proveit.app.ui.navigation.Screen

/**
 * Root composable for the ProveIT app.
 * Handles authentication state and navigation.
 */
@Composable
fun ProveITApp(
    authViewModel: AuthViewModel = hiltViewModel()
) {
    val authState by authViewModel.authState.collectAsState()
    val navController = rememberNavController()
    
    val startDestination = when {
        authState.isLoading -> Screen.Splash.route
        authState.isAuthenticated -> Screen.Main.route
        else -> Screen.Auth.route
    }
    
    NavHost(
        navController = navController,
        startDestination = startDestination
    ) {
        composable(Screen.Splash.route) {
            SplashScreen()
        }
        
        composable(Screen.Auth.route) {
            AuthScreen(
                onAuthSuccess = {
                    navController.navigate(Screen.Main.route) {
                        popUpTo(Screen.Auth.route) { inclusive = true }
                    }
                }
            )
        }
        
        composable(Screen.Main.route) {
            MainScreen(
                onLogout = {
                    navController.navigate(Screen.Auth.route) {
                        popUpTo(Screen.Main.route) { inclusive = true }
                    }
                }
            )
        }
    }
}

@Composable
private fun SplashScreen() {
    // Splash screen implementation
    androidx.compose.foundation.layout.Box(
        modifier = androidx.compose.ui.Modifier.fillMaxSize(),
        contentAlignment = androidx.compose.ui.Alignment.Center
    ) {
        androidx.compose.material3.CircularProgressIndicator()
    }
}

private fun androidx.compose.ui.Modifier.fillMaxSize() = this.then(
    androidx.compose.foundation.layout.fillMaxSize()
)

