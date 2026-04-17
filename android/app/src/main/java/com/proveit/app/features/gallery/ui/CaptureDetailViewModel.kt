package com.proveit.app.features.gallery.ui

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.models.Capture
import com.proveit.app.core.models.VerificationStatus
import com.proveit.app.core.share.SharePayload
import com.proveit.app.core.share.buildVerifyUrl
import com.proveit.app.features.camera.data.CaptureRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class CaptureDetailViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val captureRepository: CaptureRepository
) : ViewModel() {
    private val captureId: String = checkNotNull(savedStateHandle["captureId"])

    private val _state = MutableStateFlow(CaptureDetailState())
    val state: StateFlow<CaptureDetailState> = _state.asStateFlow()

    init {
        loadCapture()
    }

    private fun loadCapture() {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val result = captureRepository.getCapture(captureId)
            result.fold(
                onSuccess = { capture ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            capture = capture,
                            canDelete = capture.verificationStatus != VerificationStatus.VERIFIED &&
                                capture.verificationStatus != VerificationStatus.PENDING
                        )
                    }
                },
                onFailure = { error ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            error = error.message ?: "Failed to load capture"
                        )
                    }
                }
            )
        }
    }

    fun share() {
        val capture = _state.value.capture ?: return
        _state.update {
            it.copy(
                pendingShare = SharePayload(
                    verifyUrl = buildVerifyUrl(capture.id)
                )
            )
        }
    }

    fun consumePendingShare() {
        _state.update { it.copy(pendingShare = null) }
    }

    fun deleteCapture() {
        val capture = _state.value.capture ?: return
        if (!_state.value.canDelete) return
        viewModelScope.launch {
            captureRepository.deleteCapture(capture.id)
        }
    }
}

data class CaptureDetailState(
    val isLoading: Boolean = true,
    val capture: Capture? = null,
    val canDelete: Boolean = false,
    val error: String? = null,
    val pendingShare: SharePayload? = null
)
