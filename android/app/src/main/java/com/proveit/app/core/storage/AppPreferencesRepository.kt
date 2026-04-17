package com.proveit.app.core.storage

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

enum class ThemePreference {
    DARK,
    LIGHT,
}

@Singleton
class AppPreferencesRepository @Inject constructor(
    @ApplicationContext context: Context
) {
    private val sharedPreferences =
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)

    private val _includeLocation =
        MutableStateFlow(sharedPreferences.getBoolean(KEY_INCLUDE_LOCATION, true))
    val includeLocation: StateFlow<Boolean> = _includeLocation.asStateFlow()

    private val _themePreference =
        MutableStateFlow(
            ThemePreference.valueOf(
                sharedPreferences.getString(KEY_THEME, ThemePreference.DARK.name)
                    ?: ThemePreference.DARK.name
            )
        )
    val themePreference: StateFlow<ThemePreference> = _themePreference.asStateFlow()

    fun setIncludeLocation(enabled: Boolean) {
        sharedPreferences.edit().putBoolean(KEY_INCLUDE_LOCATION, enabled).apply()
        _includeLocation.value = enabled
    }

    fun setThemePreference(themePreference: ThemePreference) {
        sharedPreferences.edit().putString(KEY_THEME, themePreference.name).apply()
        _themePreference.value = themePreference
    }

    companion object {
        private const val PREFERENCES_NAME = "proveit_preferences"
        private const val KEY_INCLUDE_LOCATION = "include_location"
        private const val KEY_THEME = "theme_preference"
    }
}
