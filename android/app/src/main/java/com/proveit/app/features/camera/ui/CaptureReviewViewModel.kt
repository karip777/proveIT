package com.proveit.app.features.camera.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import android.os.SystemClock
import com.proveit.app.core.models.VerificationStatus
import com.proveit.app.core.security.CaptureSigningService
import com.proveit.app.core.share.SharePayload
import com.proveit.app.core.share.buildVerifyUrl
import com.proveit.app.features.auth.data.AuthRepository
import com.proveit.app.features.camera.data.DraftCaptureStatus
import com.proveit.app.features.camera.data.CaptureRepository
import com.proveit.app.features.camera.data.DraftCapture
import com.proveit.app.features.camera.data.DraftCaptureStore
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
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
    private val captureRepository: CaptureRepository,
    private val authRepository: AuthRepository
) : ViewModel() {
    private val _state = MutableStateFlow(CaptureReviewState())
    val state: StateFlow<CaptureReviewState> = _state.asStateFlow()
    private val verificationHintSequence = VerificationHintStage.entries.toList()
    private var currentVerificationHintIndex = 0
    private var pendingVerificationHintIndex: Int? = null
    private var verificationHintShownAtMillis = 0L
    private var verificationHintJob: Job? = null

    fun loadDraft(draftId: String) {
        _state.update {
            it.copy(
                isLoading = false,
                draft = draftCaptureStore.getDraft(draftId),
                error = null
            )
        }

        viewModelScope.launch {
            authRepository.checkAuthState().onSuccess { user ->
                _state.update {
                    it.copy(
                        canShowAttribution = !user.isAnonymous,
                        showAttribution = !user.isAnonymous && user.attributionDefault
                    )
                }
            }
        }
    }

    fun setShowAttribution(showAttribution: Boolean) {
        _state.update { it.copy(showAttribution = showAttribution) }
    }

    fun verifyAndPrepareShare() {
        val draft = _state.value.draft ?: return
        if (draft.status == DraftCaptureStatus.VERIFIED && draft.verificationId != null) {
            _state.update {
                it.copy(
                    pendingShare = SharePayload(
                        verifyUrl = buildVerifyUrl(draft.verificationId),
                        filePath = draft.filePath,
                        mimeType = draft.mimeType,
                    )
                )
            }
            return
        }
        val showAttribution = _state.value.showAttribution.takeIf { _state.value.canShowAttribution }

        viewModelScope.launch {
            _state.update { it.copy(isVerifying = true, error = null) }
            beginVerificationHints()
            draftCaptureStore.markVerificationStarted(draft.id)
            reloadDraft(draft.id)

            try {
                val fileBytes = withContext(Dispatchers.IO) {
                    File(draft.filePath).readBytes()
                }
                requestVerificationHint(VerificationHintStage.SigningCapture)
                val signedCapture = captureSigningService.signCapture(
                    fileData = fileBytes,
                    captureId = UUID.randomUUID().toString(),
                    timestamp = draft.capturedAtMillis,
                    latitude = draft.latitude,
                    longitude = draft.longitude,
                    mimeType = draft.mimeType,
                )

                requestVerificationHint(VerificationHintStage.UploadingSecurely)
                val result = captureRepository.uploadCapture(
                    signedCapture = signedCapture,
                    showAttribution = showAttribution,
                )
                result.fold(
                    onSuccess = { response ->
                        if (response.capture.verificationStatus != VerificationStatus.VERIFIED) {
                            val message = buildVerificationFailureMessage(
                                response.failureReason ?: response.verificationResult.failureReason
                            )
                            draftCaptureStore.markVerificationFailed(draft.id, message)
                            reloadDraft(draft.id)
                            _state.update {
                                it.copy(
                                    isVerifying = false,
                                    error = message
                                )
                            }
                            return@fold
                        }

                        draftCaptureStore.markVerified(draft.id, response)
                        reloadDraft(draft.id)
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
                        val message = error.message ?: "Verification failed"
                        draftCaptureStore.markVerificationFailed(draft.id, message)
                        reloadDraft(draft.id)
                        _state.update {
                            it.copy(
                                isVerifying = false,
                                error = message
                            )
                        }
                    }
                )
            } catch (error: Exception) {
                val message = error.message ?: "Verification failed"
                draftCaptureStore.markVerificationFailed(draft.id, message)
                reloadDraft(draft.id)
                _state.update {
                    it.copy(
                        isVerifying = false,
                        error = message
                    )
                }
            } finally {
                finishVerificationHints()
            }
        }
    }

    fun deleteDraft() {
        val draftId = _state.value.draft?.id ?: return
        draftCaptureStore.deleteDraft(draftId, deleteFile = true)
        _state.update { it.copy(draft = null, error = null, pendingShare = null) }
    }

    fun consumePendingShare() {
        _state.update { it.copy(pendingShare = null) }
    }

    private fun beginVerificationHints() {
        currentVerificationHintIndex = 0
        pendingVerificationHintIndex = null
        setVerificationHint(0)
    }

    private fun finishVerificationHints() {
        verificationHintJob?.cancel()
        verificationHintJob = null
        pendingVerificationHintIndex = null
        _state.update { it.copy(verificationHint = null) }
    }

    private fun requestVerificationHint(stage: VerificationHintStage) {
        val targetIndex = verificationHintSequence.indexOf(stage)
        if (targetIndex < 0) return

        pendingVerificationHintIndex = maxOf(
            pendingVerificationHintIndex ?: currentVerificationHintIndex,
            targetIndex
        )
        scheduleRequestedVerificationHintAdvance()
    }

    private fun setVerificationHint(index: Int) {
        val stage = verificationHintSequence.getOrNull(index) ?: return
        currentVerificationHintIndex = index
        verificationHintShownAtMillis = SystemClock.elapsedRealtime()
        _state.update { it.copy(verificationHint = stage.label) }
        if (stage.allowsAutomaticAdvance) {
            scheduleAutomaticVerificationHintAdvance()
        } else {
            verificationHintJob?.cancel()
            verificationHintJob = null
        }
    }

    private fun scheduleRequestedVerificationHintAdvance() {
        verificationHintJob?.cancel()

        val elapsed = SystemClock.elapsedRealtime() - verificationHintShownAtMillis
        val remainingDelayMs = (MINIMUM_HINT_DISPLAY_MS - elapsed).coerceAtLeast(0L)

        verificationHintJob = viewModelScope.launch {
            if (remainingDelayMs > 0) {
                delay(remainingDelayMs)
            }

            val targetIndex = pendingVerificationHintIndex
            pendingVerificationHintIndex = null

            if (targetIndex != null && targetIndex > currentVerificationHintIndex) {
                setVerificationHint(targetIndex)
            } else {
                scheduleAutomaticVerificationHintAdvance()
            }
        }
    }

    private fun scheduleAutomaticVerificationHintAdvance() {
        verificationHintJob?.cancel()

        val scheduledIndex = currentVerificationHintIndex
        verificationHintJob = viewModelScope.launch {
            delay(MAXIMUM_HINT_DISPLAY_MS)

            if (pendingVerificationHintIndex != null || currentVerificationHintIndex != scheduledIndex) {
                return@launch
            }

            val nextIndex = (scheduledIndex + 1).coerceAtMost(verificationHintSequence.lastIndex)
            if (nextIndex != scheduledIndex) {
                setVerificationHint(nextIndex)
            }
        }
    }

    private fun reloadDraft(draftId: String) {
        _state.update { it.copy(draft = draftCaptureStore.getDraft(draftId)) }
    }

    private enum class VerificationHintStage(
        val label: String,
        val allowsAutomaticAdvance: Boolean,
    ) {
        PreparingCapture("Preparing capture", false),
        SigningCapture("Signing capture", false),
        UploadingSecurely("Uploading securely", true),
        RunningVerificationChecks("Running verification checks", true),
        SigningProvenance("Signing provenance", true),
        FinalizingProofRecord("Finalizing proof record", true),
    }

    private companion object {
        const val MINIMUM_HINT_DISPLAY_MS = 1_600L
        const val MAXIMUM_HINT_DISPLAY_MS = 4_500L
    }
}

private fun buildVerificationFailureMessage(failureReason: String?): String {
    val detail = when (failureReason) {
        "capture_integrity_failed" -> "Capture integrity check failed."
        "device_registration_failed" -> "Device registration failed."
        "device_signature_failed" -> "Device signature failed."
        "device_attestation_failed" -> "Device attestation failed."
        else -> "Verification failed."
    }
    return "Verification unsuccessful. $detail"
}

data class CaptureReviewState(
    val isLoading: Boolean = true,
    val draft: DraftCapture? = null,
    val isVerifying: Boolean = false,
    val verificationHint: String? = null,
    val error: String? = null,
    val pendingShare: SharePayload? = null,
    val canShowAttribution: Boolean = false,
    val showAttribution: Boolean = false,
)
