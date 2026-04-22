package com.proveit.app

import android.os.Bundle
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.proveit.app.core.storage.ThemePreference
import com.proveit.app.ui.ProveITApp
import com.proveit.app.ui.theme.ProveITTheme
import dagger.hilt.android.AndroidEntryPoint

/**
 * Main activity that hosts the Compose UI.
 */
@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        setContent {
            val sharedPreferences = remember {
                getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
            }
            var themePreference by remember {
                mutableStateOf(readThemePreference(sharedPreferences))
            }

            DisposableEffect(sharedPreferences) {
                val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
                    if (key == KEY_THEME) {
                        themePreference = readThemePreference(sharedPreferences)
                    }
                }
                sharedPreferences.registerOnSharedPreferenceChangeListener(listener)
                onDispose {
                    sharedPreferences.unregisterOnSharedPreferenceChangeListener(listener)
                }
            }

            ProveITTheme(
                darkTheme = themePreference != ThemePreference.LIGHT
            ) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    ProveITApp()
                }
            }
        }
    }

    private fun readThemePreference(sharedPreferences: android.content.SharedPreferences): ThemePreference {
        return runCatching {
            ThemePreference.valueOf(sharedPreferences.getString(KEY_THEME, ThemePreference.DARK.name)!!)
        }.getOrDefault(ThemePreference.DARK)
    }

    companion object {
        private const val PREFERENCES_NAME = "proveit_preferences"
        private const val KEY_THEME = "theme_preference"
    }
}
