package com.proveit.app.features.verify

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.network.ApiService
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class VerifyViewModel @Inject constructor(
    private val apiService: ApiService
) : ViewModel() {

    private val _state = MutableStateFlow(VerifyUiState())
    val state: StateFlow<VerifyUiState> = _state.asStateFlow()

    fun updateQuery(query: String) {
        _state.update { it.copy(query = query) }
    }

    fun resetToLookup() {
        _state.update { it.copy(screen = VerifyScreenState.Lookup) }
    }

    fun submit() {
        val trimmedQuery = _state.value.query.trim()
        if (trimmedQuery.isEmpty()) return

        viewModelScope.launch {
            _state.update {
                it.copy(
                    query = trimmedQuery,
                    isLoading = true
                )
            }

            val nextScreen = try {
                val lookupResponse = apiService.lookupVerification(trimmedQuery)
                when {
                    lookupResponse.isSuccessful -> {
                        val matchId = lookupResponse.body()?.match?.id
                        if (matchId.isNullOrEmpty()) {
                            VerifyScreenState.NotFound(trimmedQuery, isError = true)
                        } else {
                            val detailResponse = apiService.getPublicVerification(matchId)
                            if (detailResponse.isSuccessful) {
                                detailResponse.body()?.let { VerifyScreenState.Detail(it) }
                                    ?: VerifyScreenState.NotFound(trimmedQuery, isError = true)
                            } else {
                                VerifyScreenState.NotFound(trimmedQuery, isError = detailResponse.code() != 404)
                            }
                        }
                    }
                    lookupResponse.code() == 404 -> VerifyScreenState.NotFound(trimmedQuery, isError = false)
                    else -> VerifyScreenState.NotFound(trimmedQuery, isError = true)
                }
            } catch (_: Exception) {
                VerifyScreenState.NotFound(trimmedQuery, isError = true)
            }

            _state.update {
                it.copy(
                    isLoading = false,
                    screen = nextScreen
                )
            }
        }
    }
}

data class VerifyUiState(
    val query: String = "",
    val isLoading: Boolean = false,
    val screen: VerifyScreenState = VerifyScreenState.Lookup
)

sealed interface VerifyScreenState {
    data object Lookup : VerifyScreenState
    data class NotFound(val query: String, val isError: Boolean) : VerifyScreenState
    data class Detail(val verification: PublicVerification) : VerifyScreenState
}
