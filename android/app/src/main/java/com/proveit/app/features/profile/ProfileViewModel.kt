package com.proveit.app.features.profile

import android.content.Context
import android.content.SharedPreferences
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.qualifiers.ApplicationContext
import com.proveit.app.core.data.UserProfileRepository
import com.proveit.app.core.models.CaptureQuotaSummary
import com.proveit.app.core.models.UserStats
import com.proveit.app.core.storage.ThemePreference
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ProfileViewModel @Inject constructor(
    @ApplicationContext context: Context,
    private val userProfileRepository: UserProfileRepository,
) : ViewModel() {
    private val sharedPreferences: SharedPreferences =
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    private val _state = MutableStateFlow(
        ProfileState(
            includeLocation = sharedPreferences.getBoolean(KEY_INCLUDE_LOCATION, true),
            themePreference = readThemePreference(),
        )
    )
    val state: StateFlow<ProfileState> = _state.asStateFlow()

    init {
        loadProfile()
    }

    fun loadProfile() {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, isLoadingStats = true) }

            userProfileRepository.getProfile().fold(
                onSuccess = { response ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            isLoadingStats = false,
                            verifiedCaptures = response.stats.verifiedCaptures,
                            quota = response.stats.quota,
                            stats = response.stats,
                            error = null,
                        )
                    }
                },
                onFailure = { error ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            isLoadingStats = false,
                            error = error.message,
                        )
                    }
                }
            )
        }
    }

    fun loadStats() {
        loadProfile()
    }

    fun syncAttributionDefault(enabled: Boolean) {
        _state.update { it.copy(attributionDefault = enabled) }
    }

    fun setIncludeLocation(enabled: Boolean) {
        sharedPreferences.edit().putBoolean(KEY_INCLUDE_LOCATION, enabled).apply()
        _state.update { it.copy(includeLocation = enabled) }
    }

    fun setThemePreference(themePreference: ThemePreference) {
        sharedPreferences.edit().putString(KEY_THEME, themePreference.name).apply()
        _state.update { it.copy(themePreference = themePreference) }
    }

    fun setAttributionDefault(enabled: Boolean) {
        viewModelScope.launch {
            _state.update { it.copy(isSavingAttribution = true, attributionError = null) }
            userProfileRepository.updateAttributionDefault(enabled).fold(
                onSuccess = {
                    _state.update {
                        it.copy(
                            isSavingAttribution = false,
                            attributionDefault = enabled,
                            attributionError = null,
                        )
                    }
                },
                onFailure = { error ->
                    _state.update {
                        it.copy(
                            isSavingAttribution = false,
                            attributionError = error.message ?: "Failed to update attribution default",
                        )
                    }
                }
            )
        }
    }

    suspend fun deleteAccount(password: String): Result<Unit> {
        return userProfileRepository.deleteAccount(password)
    }

    private fun readThemePreference(): ThemePreference {
        return runCatching {
            ThemePreference.valueOf(sharedPreferences.getString(KEY_THEME, ThemePreference.DARK.name)!!)
        }.getOrDefault(ThemePreference.DARK)
    }

    companion object {
        private const val PREFERENCES_NAME = "proveit_preferences"
        private const val KEY_INCLUDE_LOCATION = "include_location"
        private const val KEY_THEME = "theme_preference"
    }
}

data class ProfileState(
    val isLoading: Boolean = true,
    val isLoadingStats: Boolean = true,
    val verifiedCaptures: Int = 0,
    val quota: CaptureQuotaSummary? = null,
    val stats: UserStats? = null,
    val error: String? = null,
    val includeLocation: Boolean = true,
    val themePreference: ThemePreference = ThemePreference.DARK,
    val isSavingAttribution: Boolean = false,
    val attributionDefault: Boolean = false,
    val attributionError: String? = null,
)
