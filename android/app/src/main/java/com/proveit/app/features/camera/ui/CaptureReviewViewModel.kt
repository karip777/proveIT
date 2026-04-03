package com.proveit.app.features.camera.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.models.VerificationStatus
import com.proveit.app.core.security.CaptureSigningService
import com.proveit.app.core.share.SharePayload
import com.proveit.app.core.share.buildVerifyUrl
import com.proveit.app.features.camera.data.CaptureRepository
import com.proveit.app.features.camera.data.DraftCapture
import com.proveit.app.features.camera.data.DraftCaptureStore
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import javax.inject.Inject

@HiltViewModel
class CaptureReviewViewModel @Inject constructor(
    private val draftCaptureStore: DraftCaptureStore,
    private val captureSigningService: CaptureSigningService,
    private val captureRepository: CaptureRepository
) : ViewModel() {
    private val _state = MutableStateFlow(CaptureReviewState())
    val state: StateFlow<CaptureReviewState> = _state.asStateFlow()

    fun loadDraft(draftId: String) {
        _state.update {
            it.copy(
                isLoading = false,
                draft = draftCaptureStore.getDraft(draftId),
                error = null
            )
        }
    }

    fun verifyAndPrepareShare() {
        val draft = _state.value.draft ?: return

        viewModelScope.launch {
            _state.update { it.copy(isVerifying = true, error = null) }

            try {
                val fileBytes = withContext(Dispatchers.IO) {
                    File(draft.filePath).readBytes()
                }
                val signedCapture = captureSigningService.signCapture(
                    fileData = fileBytes,
                    captureId = UUID.randomUUID().toString(),
                    timestamp = draft.capturedAtMillis,
                    latitude = null,
                    longitude = null,
                    mimeType = draft.mimeType,
                )

                val result = captureRepository.uploadCapture(signedCapture)
                result.fold(
                    onSuccess = { response ->
                        if (response.capture.verificationStatus != VerificationStatus.VERIFIED) {
                            _state.update {
                                it.copy(
                                    isVerifying = false,
                                    error = "Verification did not complete successfully."
                                )
                            }
                            return@fold
                        }

                        draftCaptureStore.clearCurrent(deleteFile = false)
                        _state.update {
                            it.copy(
                                isVerifying = false,
                                pendingShare = SharePayload(
                                    verifyUrl = buildVerifyUrl(response.capture.id),
                                    filePath = draft.filePath,
                                    mimeType = draft.mimeType
                                )
                            )
                        }
                    },
                    onFailure = { error ->
                        _state.update {
                            it.copy(
                                isVerifying = false,
                                error = error.message ?: "Verification failed"
                            )
                        }
                    }
                )
            } catch (error: Exception) {
                _state.update {
                    it.copy(
                        isVerifying = false,
                        error = error.message ?: "Verification failed"
                    )
                }
            }
        }
    }

    fun deleteDraft() {
        draftCaptureStore.clearCurrent(deleteFile = true)
        _state.update { it.copy(draft = null, error = null, pendingShare = null) }
    }

    fun consumePendingShare() {
        _state.update { it.copy(pendingShare = null) }
    }
}

data class CaptureReviewState(
    val isLoading: Boolean = true,
    val draft: DraftCapture? = null,
    val isVerifying: Boolean = false,
    val error: String? = null,
    val pendingShare: SharePayload? = null
)
