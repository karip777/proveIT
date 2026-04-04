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
    private val apiService: ApiService,
    private val websiteLookupClient: WebsiteLookupClient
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

            val nextScreen = resolveNextScreen(trimmedQuery)

            _state.update {
                it.copy(
                    isLoading = false,
                    screen = nextScreen
                )
            }
        }
    }

    private suspend fun resolveNextScreen(query: String): VerifyScreenState {
        val lookupResult = resolveLookup(query)

        return when (lookupResult) {
            is LookupResolution.Found -> {
                val detailResponse = try {
                    apiService.getPublicVerification(lookupResult.verificationId)
                } catch (_: Exception) {
                    null
                }

                when {
                    detailResponse == null -> VerifyScreenState.NotFound(query, isError = true)
                    detailResponse.isSuccessful -> {
                        detailResponse.body()?.let { VerifyScreenState.Detail(it) }
                            ?: VerifyScreenState.NotFound(query, isError = true)
                    }
                    detailResponse.code() == 404 -> VerifyScreenState.NotFound(query, isError = false)
                    else -> VerifyScreenState.NotFound(query, isError = true)
                }
            }
            LookupResolution.NotFound -> VerifyScreenState.NotFound(query, isError = false)
            LookupResolution.Error -> VerifyScreenState.NotFound(query, isError = true)
        }
    }

    private suspend fun resolveLookup(query: String): LookupResolution {
        val apiLookupResult = try {
            val response = apiService.lookupVerification(query)
            when {
                response.isSuccessful -> {
                    response.body()?.match?.id?.takeIf { it.isNotBlank() }?.let(LookupResolution::Found)
                        ?: LookupResolution.Error
                }
                response.code() == 404 -> LookupResolution.NotFound
                else -> LookupResolution.Error
            }
        } catch (_: Exception) {
            LookupResolution.Error
        }

        if (apiLookupResult is LookupResolution.Found) {
            return apiLookupResult
        }

        return when (val websiteLookupResult = websiteLookupClient.lookupVerificationId(query)) {
            is WebsiteLookupResult.Found -> LookupResolution.Found(websiteLookupResult.verificationId)
            WebsiteLookupResult.NotFound -> LookupResolution.NotFound
            is WebsiteLookupResult.Error -> apiLookupResult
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

private sealed interface LookupResolution {
    data class Found(val verificationId: String) : LookupResolution
    data object NotFound : LookupResolution
    data object Error : LookupResolution
}
