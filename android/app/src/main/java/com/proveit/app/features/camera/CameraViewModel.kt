package com.proveit.app.features.camera

import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Looper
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
import dagger.hilt.android.qualifiers.ApplicationContext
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
    @ApplicationContext context: Context,
    private val draftCaptureStore: DraftCaptureStore,
) : ViewModel() {
    private val _cameraState = MutableStateFlow(CameraState())
    val cameraState: StateFlow<CameraState> = _cameraState.asStateFlow()

    private val cameraExecutor = Executors.newSingleThreadExecutor()
    private var activeRecording: Recording? = null
    private var autoStopJob: Job? = null
    private val sharedPreferences: SharedPreferences =
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    private val appContext = context
    private val locationManager: LocationManager =
        context.getSystemService(LocationManager::class.java)
    @Volatile
    private var cachedLocation: CaptureCoordinates? = null

    fun shouldRequestLocationPermission(): Boolean {
        return includeLocationEnabled() &&
            !hasLocationPermission()
    }

    fun prefetchLocationIfNeeded() {
        if (!includeLocationEnabled()) return
        viewModelScope.launch {
            if (hasLocationPermission() && peekCachedLocation() == null) {
                getCurrentLocation()
            }
        }
    }

    fun setIncludeLocationEnabled(enabled: Boolean) {
        sharedPreferences.edit().putBoolean(KEY_INCLUDE_LOCATION, enabled).apply()
    }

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
                val locationSnapshot = buildLocationSnapshot()
                val draft = withContext(Dispatchers.IO) {
                    draftCaptureStore.saveDraft(
                        sourceFile = photoFile,
                        mimeType = "image/jpeg",
                        capturedAtMillis = timestamp,
                        latitude = locationSnapshot.latitude,
                        longitude = locationSnapshot.longitude,
                        isLocationPending = locationSnapshot.isPending,
                    )
                }
                if (locationSnapshot.isPending) {
                    resolveLocationForDraft(draft.id)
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
                                val locationSnapshot = buildLocationSnapshot()
                                val draft = withContext(Dispatchers.IO) {
                                    draftCaptureStore.saveDraft(
                                        sourceFile = videoFile,
                                        mimeType = "video/mp4",
                                        capturedAtMillis = System.currentTimeMillis(),
                                        latitude = locationSnapshot.latitude,
                                        longitude = locationSnapshot.longitude,
                                        isLocationPending = locationSnapshot.isPending,
                                    )
                                }
                                if (locationSnapshot.isPending) {
                                    resolveLocationForDraft(draft.id)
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

    private suspend fun buildLocationSnapshot(): PendingLocationSnapshot {
        if (!includeLocationEnabled()) {
            return PendingLocationSnapshot()
        }

        if (!hasLocationPermission()) {
            return PendingLocationSnapshot()
        }

        val cachedLocation = peekCachedLocation()
        return if (cachedLocation != null) {
            PendingLocationSnapshot(
                latitude = cachedLocation.latitude,
                longitude = cachedLocation.longitude,
                isPending = false,
            )
        } else {
            PendingLocationSnapshot(isPending = true)
        }
    }

    private fun resolveLocationForDraft(draftId: String) {
        viewModelScope.launch(Dispatchers.IO) {
            val location = getCurrentLocation()
            draftCaptureStore.updateLocation(
                draftId = draftId,
                latitude = location?.latitude,
                longitude = location?.longitude,
                didLookupFail = location == null,
            )
        }
    }

    override fun onCleared() {
        super.onCleared()
        activeRecording?.close()
        activeRecording = null
        autoStopJob?.cancel()
        autoStopJob = null
        cameraExecutor.shutdown()
    }

    private fun includeLocationEnabled(): Boolean {
        return sharedPreferences.getBoolean(KEY_INCLUDE_LOCATION, true)
    }

    private fun hasLocationPermission(): Boolean {
        val fineGranted = ContextCompat.checkSelfPermission(
            appContext,
            android.Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarseGranted = ContextCompat.checkSelfPermission(
            appContext,
            android.Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fineGranted || coarseGranted
    }

    private fun peekCachedLocation(): CaptureCoordinates? {
        return cachedLocation ?: readLastKnownLocation()
    }

    @android.annotation.SuppressLint("MissingPermission")
    private suspend fun getCurrentLocation(): CaptureCoordinates? {
        if (!hasLocationPermission()) return null

        return kotlinx.coroutines.withTimeoutOrNull(10_000L) {
            when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> requestCurrentLocationApi30()
                else -> requestSingleUpdateLegacy()
            }
        } ?: readLastKnownLocation()
    }

    @android.annotation.SuppressLint("MissingPermission")
    @android.annotation.TargetApi(Build.VERSION_CODES.R)
    private suspend fun requestCurrentLocationApi30(): CaptureCoordinates? {
        val provider = bestProvider() ?: return readLastKnownLocation()
        return kotlinx.coroutines.suspendCancellableCoroutine { continuation ->
            locationManager.getCurrentLocation(
                provider,
                null,
                ContextCompat.getMainExecutor(appContext)
            ) { location ->
                val coordinates = location?.toCaptureCoordinates()
                if (coordinates != null) {
                    cachedLocation = coordinates
                }
                if (continuation.isActive) {
                    continuation.resume(coordinates)
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    @android.annotation.SuppressLint("MissingPermission")
    private suspend fun requestSingleUpdateLegacy(): CaptureCoordinates? {
        val provider = bestProvider() ?: return readLastKnownLocation()
        return kotlinx.coroutines.suspendCancellableCoroutine { continuation ->
            val listener = object : LocationListener {
                override fun onLocationChanged(location: Location) {
                    locationManager.removeUpdates(this)
                    val coordinates = location.toCaptureCoordinates()
                    cachedLocation = coordinates
                    if (continuation.isActive) {
                        continuation.resume(coordinates)
                    }
                }

                override fun onProviderDisabled(provider: String) = Unit
                override fun onProviderEnabled(provider: String) = Unit
            }

            continuation.invokeOnCancellation {
                locationManager.removeUpdates(listener)
            }

            locationManager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
        }
    }

    @android.annotation.SuppressLint("MissingPermission")
    private fun readLastKnownLocation(): CaptureCoordinates? {
        if (!hasLocationPermission()) return null
        val location = sequenceOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER,
        ).mapNotNull { provider ->
            runCatching { locationManager.getLastKnownLocation(provider) }.getOrNull()
        }.maxByOrNull { it.time } ?: return null

        return location.toCaptureCoordinates().also { cachedLocation = it }
    }

    private fun bestProvider(): String? {
        return when {
            locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER) ->
                LocationManager.GPS_PROVIDER
            locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ->
                LocationManager.NETWORK_PROVIDER
            locationManager.isProviderEnabled(LocationManager.PASSIVE_PROVIDER) ->
                LocationManager.PASSIVE_PROVIDER
            else -> null
        }
    }

    private fun Location.toCaptureCoordinates(): CaptureCoordinates {
        return CaptureCoordinates(latitude = latitude, longitude = longitude)
    }

    companion object {
        private const val MAX_RECORDING_DURATION_MILLIS = 30_000L
        private const val PREFERENCES_NAME = "proveit_preferences"
        private const val KEY_INCLUDE_LOCATION = "include_location"
    }
}

private data class PendingLocationSnapshot(
    val latitude: Double? = null,
    val longitude: Double? = null,
    val isPending: Boolean = false,
)

private data class CaptureCoordinates(
    val latitude: Double,
    val longitude: Double,
)
