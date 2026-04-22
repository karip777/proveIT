package com.proveit.app.features.gallery

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.data.UserProfileRepository
import com.proveit.app.core.models.Capture
import com.proveit.app.core.models.CaptureQuotaSummary
import com.proveit.app.core.models.VerificationStatus
import com.proveit.app.features.camera.data.CaptureRepository
import com.proveit.app.features.camera.data.DraftCapture
import com.proveit.app.features.camera.data.DraftCaptureStatus
import com.proveit.app.features.camera.data.DraftCaptureStore
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Date
import javax.inject.Inject

/**
 * ViewModel for gallery screen.
 */
@HiltViewModel
class GalleryViewModel @Inject constructor(
    private val captureRepository: CaptureRepository,
    private val userProfileRepository: UserProfileRepository,
    private val draftCaptureStore: DraftCaptureStore,
) : ViewModel() {
    
    private val _galleryState = MutableStateFlow(GalleryState())
    val galleryState: StateFlow<GalleryState> = _galleryState.asStateFlow()

    private var currentPage = 1
    private val pageSize = 30
    private var remoteCaptures: List<Capture> = emptyList()

    init {
        viewModelScope.launch {
            draftCaptureStore.drafts.collectLatest { drafts ->
                _galleryState.update {
                    it.copy(captures = buildGalleryItems(remoteCaptures, drafts))
                }
            }
        }
    }
    
    fun loadCaptures() {
        if (_galleryState.value.isLoading) return
        
        viewModelScope.launch {
            _galleryState.update { it.copy(isLoading = true) }
            
            currentPage = 1
            val capturesResult = async { captureRepository.getCaptures(currentPage, pageSize) }
            val profileResult = async { userProfileRepository.getProfile() }
            val localDrafts = draftCaptureStore.getAllDrafts()
            
            capturesResult.await().fold(
                onSuccess = { captures ->
                    remoteCaptures = captures.sortedByDescending { c -> c.capturedAt }
                    _galleryState.update {
                        it.copy(
                            isLoading = false,
                            captures = buildGalleryItems(remoteCaptures, localDrafts),
                            hasMore = captures.size >= pageSize
                        )
                    }
                },
                onFailure = { error ->
                    _galleryState.update {
                        it.copy(
                            isLoading = false,
                            error = error.message
                        )
                    }
                }
            )

            profileResult.await().onSuccess { response ->
                _galleryState.update {
                    it.copy(quota = response.stats.quota)
                }
            }
        }
    }
    
    fun loadMore() {
        if (_galleryState.value.isLoading || !_galleryState.value.hasMore) return
        
        viewModelScope.launch {
            _galleryState.update { it.copy(isLoading = true) }
            
            currentPage++
            val result = captureRepository.getCaptures(currentPage, pageSize)
            
            result.fold(
                onSuccess = { newCaptures ->
                    remoteCaptures = (remoteCaptures + newCaptures)
                        .distinctBy { it.id }
                        .sortedByDescending { it.capturedAt }
                    _galleryState.update { state ->
                        state.copy(
                            isLoading = false,
                            captures = buildGalleryItems(remoteCaptures, draftCaptureStore.getAllDrafts()),
                            hasMore = newCaptures.size >= pageSize
                        )
                    }
                },
                onFailure = {
                    currentPage--
                    _galleryState.update { it.copy(isLoading = false) }
                }
            )
        }
    }
    
    fun refresh() {
        viewModelScope.launch {
            currentPage = 1
            val capturesResult = async { captureRepository.getCaptures(currentPage, pageSize) }
            val profileResult = async { userProfileRepository.getProfile() }
            val localDrafts = draftCaptureStore.getAllDrafts()
            
            capturesResult.await().fold(
                onSuccess = { captures ->
                    remoteCaptures = captures.sortedByDescending { it.capturedAt }
                    _galleryState.update {
                        it.copy(
                            captures = buildGalleryItems(remoteCaptures, localDrafts),
                            hasMore = captures.size >= pageSize
                        )
                    }
                },
                onFailure = { }
            )

            profileResult.await().onSuccess { response ->
                _galleryState.update {
                    it.copy(quota = response.stats.quota)
                }
            }
        }
    }
}

/**
 * Gallery UI state.
 */
data class GalleryState(
    val isLoading: Boolean = false,
    val captures: List<GalleryCaptureItem> = emptyList(),
    val hasMore: Boolean = true,
    val error: String? = null,
    val quota: CaptureQuotaSummary? = null,
)

data class GalleryCaptureItem(
    val id: String,
    val displaySourceId: String,
    val previewPath: String,
    val mimeType: String,
    val capturedAt: Date,
    val verificationStatus: VerificationStatus,
    val isLocal: Boolean,
)

private fun buildGalleryItems(
    remoteCaptures: List<Capture>,
    localDrafts: List<DraftCapture>,
): List<GalleryCaptureItem> {
    val localVerificationIds = localDrafts.mapNotNull { it.verificationId }.toSet()
    val localItems = localDrafts.map { draft ->
        GalleryCaptureItem(
            id = draft.id,
            displaySourceId = "local:${draft.id}",
            previewPath = draft.filePath,
            mimeType = draft.mimeType,
            capturedAt = Date(draft.capturedAtMillis),
            verificationStatus = when (draft.status) {
                DraftCaptureStatus.LOCAL -> VerificationStatus.LOCAL
                DraftCaptureStatus.VERIFYING -> VerificationStatus.PENDING
                DraftCaptureStatus.VERIFIED -> VerificationStatus.VERIFIED
                DraftCaptureStatus.FAILED -> VerificationStatus.FAILED
            },
            isLocal = true,
        )
    }

    val remoteItems = remoteCaptures
        .filterNot { capture -> capture.id in localVerificationIds }
        .map { capture ->
        GalleryCaptureItem(
            id = capture.id,
            displaySourceId = "remote:${capture.id}",
            previewPath = capture.fileUrl,
            mimeType = capture.mimeType,
            capturedAt = capture.capturedAt,
            verificationStatus = capture.verificationStatus,
            isLocal = false,
        )
    }

    return (localItems + remoteItems).sortedByDescending { it.capturedAt }
}
