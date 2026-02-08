package com.proveit.app.features.camera

import android.content.Context
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.security.CaptureSigningService
import com.proveit.app.features.camera.data.CaptureRepository
import com.proveit.app.features.camera.ui.CameraState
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
import java.util.concurrent.Executors
import javax.inject.Inject
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

/**
 * ViewModel for camera capture functionality.
 */
@HiltViewModel
class CameraViewModel @Inject constructor(
    private val captureSigningService: CaptureSigningService,
    private val captureRepository: CaptureRepository
) : ViewModel() {
    
    private val _cameraState = MutableStateFlow(CameraState())
    val cameraState: StateFlow<CameraState> = _cameraState.asStateFlow()
    
    private val cameraExecutor = Executors.newSingleThreadExecutor()
    
    fun capturePhoto(
        context: Context,
        imageCapture: ImageCapture,
        flashEnabled: Boolean
    ) {
        viewModelScope.launch {
            _cameraState.update { it.copy(isCapturing = true, error = null) }
            
            try {
                // Set flash mode
                imageCapture.flashMode = if (flashEnabled) {
                    ImageCapture.FLASH_MODE_ON
                } else {
                    ImageCapture.FLASH_MODE_AUTO
                }
                
                // Capture the photo
                val photoFile = File(
                    context.cacheDir,
                    "capture_${UUID.randomUUID()}.jpg"
                )
                
                val outputOptions = ImageCapture.OutputFileOptions.Builder(photoFile).build()
                
                val savedUri = suspendCoroutine { continuation ->
                    imageCapture.takePicture(
                        outputOptions,
                        cameraExecutor,
                        object : ImageCapture.OnImageSavedCallback {
                            override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                                continuation.resume(output.savedUri ?: photoFile.toURI())
                            }
                            
                            override fun onError(exception: ImageCaptureException) {
                                continuation.resumeWithException(exception)
                            }
                        }
                    )
                }
                
                _cameraState.update { it.copy(isCapturing = false, isUploading = true) }
                
                // Read file and sign
                val imageData = withContext(Dispatchers.IO) {
                    photoFile.readBytes()
                }
                
                val captureId = UUID.randomUUID().toString()
                val timestamp = System.currentTimeMillis()
                
                // TODO: Get actual location
                val latitude: Double? = null
                val longitude: Double? = null
                
                val signedCapture = captureSigningService.signCapture(
                    imageData = imageData,
                    captureId = captureId,
                    timestamp = timestamp,
                    latitude = latitude,
                    longitude = longitude
                )
                
                // Upload
                val result = captureRepository.uploadCapture(signedCapture)
                
                result.fold(
                    onSuccess = {
                        _cameraState.update {
                            it.copy(
                                isUploading = false,
                                captureComplete = true
                            )
                        }
                    },
                    onFailure = { error ->
                        _cameraState.update {
                            it.copy(
                                isUploading = false,
                                error = error.message ?: "Upload failed"
                            )
                        }
                    }
                )
                
                // Cleanup temp file
                withContext(Dispatchers.IO) {
                    photoFile.delete()
                }
                
            } catch (e: Exception) {
                _cameraState.update {
                    it.copy(
                        isCapturing = false,
                        isUploading = false,
                        error = e.message ?: "Capture failed"
                    )
                }
            }
        }
    }
    
    fun resetCaptureState() {
        _cameraState.update {
            CameraState()
        }
    }
    
    fun clearError() {
        _cameraState.update { it.copy(error = null) }
    }
    
    override fun onCleared() {
        super.onCleared()
        cameraExecutor.shutdown()
    }
}

