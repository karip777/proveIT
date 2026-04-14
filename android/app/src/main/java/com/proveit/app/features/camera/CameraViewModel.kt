package com.proveit.app.features.camera

import android.content.Context
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.core.content.ContextCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.features.camera.data.DraftCaptureStore
import com.proveit.app.features.camera.ui.CameraState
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
    private val draftCaptureStore: DraftCaptureStore
) : ViewModel() {
    companion object {
        private const val MAX_RECORDING_DURATION_MILLIS = 30_000L
    }

    private val _cameraState = MutableStateFlow(CameraState())
    val cameraState: StateFlow<CameraState> = _cameraState.asStateFlow()

    private val cameraExecutor = Executors.newSingleThreadExecutor()
    private var activeRecording: Recording? = null
    private var autoStopJob: Job? = null

    fun capturePhoto(
        context: Context,
        imageCapture: ImageCapture,
        flashEnabled: Boolean
    ) {
        viewModelScope.launch {
            _cameraState.update {
                it.copy(
                    isCapturing = true,
                    isRecording = false,
                    captureComplete = false,
                    reviewDraftId = null,
                    error = null
                )
            }

            try {
                imageCapture.flashMode = if (flashEnabled) {
                    ImageCapture.FLASH_MODE_ON
                } else {
                    ImageCapture.FLASH_MODE_OFF
                }

                val photoFile = File(
                    context.cacheDir,
                    "capture_${UUID.randomUUID()}.jpg"
                )

                val outputOptions = ImageCapture.OutputFileOptions.Builder(photoFile).build()

                suspendCoroutine<Unit> { continuation ->
                    imageCapture.takePicture(
                        outputOptions,
                        cameraExecutor,
                        object : ImageCapture.OnImageSavedCallback {
                            override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                                continuation.resume(Unit)
                            }

                            override fun onError(exception: ImageCaptureException) {
                                continuation.resumeWithException(exception)
                            }
                        }
                    )
                }

                val timestamp = System.currentTimeMillis()
                val draft = withContext(Dispatchers.IO) {
                    draftCaptureStore.saveDraft(
                        sourceFile = photoFile,
                        mimeType = "image/jpeg",
                        capturedAtMillis = timestamp
                    )
                }
                _cameraState.update {
                    it.copy(
                        isCapturing = false,
                        isRecording = false,
                        captureComplete = true,
                        reviewDraftId = draft.id
                    )
                }

            } catch (e: Exception) {
                _cameraState.update {
                    it.copy(
                        isCapturing = false,
                        isRecording = false,
                        error = e.message ?: "Capture failed"
                    )
                }
            }
        }
    }

    fun startRecording(
        context: Context,
        videoCapture: VideoCapture<Recorder>
    ) {
        if (activeRecording != null) return

        _cameraState.update {
            it.copy(
                isCapturing = false,
                isRecording = false,
                captureComplete = false,
                reviewDraftId = null,
                error = null
            )
        }

        val videoFile = File(
            context.cacheDir,
            "capture_${UUID.randomUUID()}.mp4"
        )
        val outputOptions = FileOutputOptions.Builder(videoFile).build()

        activeRecording = videoCapture.output
            .prepareRecording(context, outputOptions)
            .start(ContextCompat.getMainExecutor(context)) { event ->
                when (event) {
                    is VideoRecordEvent.Start -> {
                        autoStopJob?.cancel()
                        autoStopJob = viewModelScope.launch {
                            delay(MAX_RECORDING_DURATION_MILLIS)
                            stopRecording()
                        }
                        _cameraState.update {
                            it.copy(
                                isCapturing = false,
                                isRecording = true,
                                error = null
                            )
                        }
                    }

                    is VideoRecordEvent.Finalize -> {
                        activeRecording = null
                        autoStopJob?.cancel()
                        autoStopJob = null

                        if (event.hasError()) {
                            videoFile.delete()
                            _cameraState.update {
                                it.copy(
                                    isCapturing = false,
                                    isRecording = false,
                                    error = "Video capture failed"
                                )
                            }
                            return@start
                        }

                        _cameraState.update {
                            it.copy(
                                isCapturing = true,
                                isRecording = false,
                                error = null
                            )
                        }

                        viewModelScope.launch {
                            try {
                                val draft = withContext(Dispatchers.IO) {
                                    draftCaptureStore.saveDraft(
                                        sourceFile = videoFile,
                                        mimeType = "video/mp4",
                                        capturedAtMillis = System.currentTimeMillis()
                                    )
                                }
                                _cameraState.update {
                                    it.copy(
                                        isCapturing = false,
                                        isRecording = false,
                                        captureComplete = true,
                                        reviewDraftId = draft.id
                                    )
                                }
                            } catch (error: Exception) {
                                _cameraState.update {
                                    it.copy(
                                        isCapturing = false,
                                        isRecording = false,
                                        error = error.message ?: "Video capture failed"
                                    )
                                }
                            }
                        }
                    }
                }
            }
    }

    fun stopRecording() {
        val recording = activeRecording ?: return
        autoStopJob?.cancel()
        autoStopJob = null
        _cameraState.update {
            it.copy(
                isCapturing = true,
                isRecording = false,
                error = null
            )
        }
        recording.stop()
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
        activeRecording?.close()
        activeRecording = null
        autoStopJob?.cancel()
        autoStopJob = null
        cameraExecutor.shutdown()
    }
}
