package com.proveit.app.features.gallery

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.models.Capture
import com.proveit.app.features.camera.data.CaptureRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ViewModel for gallery screen.
 */
@HiltViewModel
class GalleryViewModel @Inject constructor(
    private val captureRepository: CaptureRepository
) : ViewModel() {
    
    private val _galleryState = MutableStateFlow(GalleryState())
    val galleryState: StateFlow<GalleryState> = _galleryState.asStateFlow()
    
    private var currentPage = 1
    private val pageSize = 30
    
    fun loadCaptures() {
        if (_galleryState.value.isLoading) return
        
        viewModelScope.launch {
            _galleryState.update { it.copy(isLoading = true) }
            
            currentPage = 1
            val result = captureRepository.getCaptures(currentPage, pageSize)
            
            result.fold(
                onSuccess = { captures ->
                    _galleryState.update {
                        it.copy(
                            isLoading = false,
                            captures = captures.sortedByDescending { c -> c.capturedAt },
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
                    _galleryState.update { state ->
                        state.copy(
                            isLoading = false,
                            captures = (state.captures + newCaptures)
                                .sortedByDescending { it.capturedAt },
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
            val result = captureRepository.getCaptures(currentPage, pageSize)
            
            result.fold(
                onSuccess = { captures ->
                    _galleryState.update {
                        it.copy(
                            captures = captures.sortedByDescending { c -> c.capturedAt },
                            hasMore = captures.size >= pageSize
                        )
                    }
                },
                onFailure = { }
            )
        }
    }
}

/**
 * Gallery UI state.
 */
data class GalleryState(
    val isLoading: Boolean = false,
    val captures: List<Capture> = emptyList(),
    val hasMore: Boolean = true,
    val error: String? = null
)

