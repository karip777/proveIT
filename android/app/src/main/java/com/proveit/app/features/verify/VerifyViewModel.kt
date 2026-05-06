package com.proveit.app.features.verify

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.network.ApiService
import com.proveit.app.core.network.ReportReason
import com.proveit.app.core.network.ReportRequest
import com.proveit.app.core.network.ReportTargetType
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
        _state.update { it.copy(query = "", screen = VerifyScreenState.Lookup) }
    }

    fun openReportDialog() {
        val verification = (_state.value.screen as? VerifyScreenState.Detail)?.verification ?: return
        _state.update {
            it.copy(
                reportDialog = ReportDialogState(
                    isVisible = true,
                    targetId = verification.id
                )
            )
        }
    }

    fun dismissReportDialog() {
        _state.update { it.copy(reportDialog = ReportDialogState()) }
    }

    fun updateReportReason(reason: ReportReason) {
        _state.update {
            it.copy(reportDialog = it.reportDialog.copy(reason = reason))
        }
    }

    fun updateReportDetails(details: String) {
        _state.update {
            it.copy(reportDialog = it.reportDialog.copy(details = details))
        }
    }

    fun submitReport() {
        val dialog = _state.value.reportDialog
        if (!dialog.isVisible || dialog.targetId.isBlank() || dialog.isSubmitting) return

        viewModelScope.launch {
            _state.update {
                it.copy(reportDialog = it.reportDialog.copy(isSubmitting = true, error = null))
            }

            val response = try {
                apiService.reportContent(
                    ReportRequest(
                        targetType = ReportTargetType.CAPTURE,
                        targetId = dialog.targetId,
                        reason = dialog.reason,
                        details = dialog.details.trim().ifBlank { null }
                    )
                )
            } catch (_: Exception) {
                null
            }

            _state.update {
                it.copy(
                    reportDialog = when {
                        response?.isSuccessful == true -> {
                            it.reportDialog.copy(isSubmitting = false, isSubmitted = true, error = null)
                        }
                        else -> {
                            it.reportDialog.copy(
                                isSubmitting = false,
                                error = "We couldn't submit your report. Please try again."
                            )
                        }
                    }
                )
            }
        }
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
    val screen: VerifyScreenState = VerifyScreenState.Lookup,
    val reportDialog: ReportDialogState = ReportDialogState()
)

data class ReportDialogState(
    val isVisible: Boolean = false,
    val targetId: String = "",
    val reason: ReportReason = ReportReason.INAPPROPRIATE,
    val details: String = "",
    val isSubmitting: Boolean = false,
    val isSubmitted: Boolean = false,
    val error: String? = null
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
