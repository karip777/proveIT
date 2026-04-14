package com.proveit.app.features.profile

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.data.UserProfileRepository
import com.proveit.app.core.models.CaptureQuotaSummary
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ProfileViewModel @Inject constructor(
    private val userProfileRepository: UserProfileRepository
) : ViewModel() {
    private val _state = MutableStateFlow(ProfileState())
    val state: StateFlow<ProfileState> = _state.asStateFlow()

    init {
        loadProfile()
    }

    fun loadProfile() {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true) }

            userProfileRepository.getProfile().fold(
                onSuccess = { response ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            verifiedCaptures = response.stats.verifiedCaptures,
                            quota = response.stats.quota,
                            error = null,
                        )
                    }
                },
                onFailure = { error ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            error = error.message,
                        )
                    }
                }
            )
        }
    }
}

data class ProfileState(
    val isLoading: Boolean = true,
    val verifiedCaptures: Int = 0,
    val quota: CaptureQuotaSummary? = null,
    val error: String? = null,
)
