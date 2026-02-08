package com.proveit.app

import android.app.Application
import dagger.hilt.android.HiltAndroidApp

/**
 * Main application class for ProveIT.
 * Annotated with @HiltAndroidApp to enable Hilt dependency injection.
 */
@HiltAndroidApp
class ProveITApplication : Application() {
    
    override fun onCreate() {
        super.onCreate()
        // Initialize any app-wide services here
    }
}

