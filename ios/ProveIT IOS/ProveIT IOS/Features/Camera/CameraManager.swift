import AVFoundation
import UIKit
import Combine
import CoreMedia

/// Camera capture mode
enum CaptureMode: String, CaseIterable {
    case photo
    case video
    
    var displayName: String {
        switch self {
        case .photo: return "PHOTO"
        case .video: return "VIDEO"
        }
    }
}

/// Manages camera capture session, photo taking, and video recording
@MainActor
final class CameraManager: NSObject, ObservableObject {
    
    // MARK: - Published Properties
    
    @Published private(set) var isSessionRunning = false
    @Published private(set) var isCapturing = false
    @Published private(set) var capturedImage: UIImage?
    @Published private(set) var error: CameraError?
    @Published var flashMode: AVCaptureDevice.FlashMode = .auto
    @Published var cameraPosition: AVCaptureDevice.Position = .back
    @Published var captureMode: CaptureMode = .photo
    
    // Video recording properties
    @Published private(set) var isRecording = false
    @Published private(set) var recordingDuration: TimeInterval = 0
    @Published private(set) var recordedVideoURL: URL?
    
    // Zoom properties
    @Published private(set) var currentZoom: CGFloat = 1.0
    @Published private(set) var minZoom: CGFloat = 1.0
    @Published private(set) var maxZoom: CGFloat = 10.0
    @Published private(set) var availableZoomFactors: [CGFloat] = [1.0, 2.0]
    
    // MARK: - Properties
    
    let captureSession = AVCaptureSession()
    private var videoDeviceInput: AVCaptureDeviceInput?
    private var audioDeviceInput: AVCaptureDeviceInput?
    private let photoOutput = AVCapturePhotoOutput()
    private let movieOutput = AVCaptureMovieFileOutput()
    private let sessionQueue = DispatchQueue(label: "com.proveit.camera.session")
    private var photoContinuation: CheckedContinuation<UIImage, Error>?
    private var videoContinuation: CheckedContinuation<(URL, TimeInterval), Error>?
    
    // Zoom state
    private var lastZoomFactor: CGFloat = 1.0
    
    // Recording timer
    private var recordingTimer: Timer?
    private var recordingStartTime: Date?
    
    // MARK: - Camera Setup
    
    func setupSession() {
        sessionQueue.async { [weak self] in
            self?.configureSession()
        }
    }
    
    private func configureSession() {
        // Clear any previous error
        Task { @MainActor in
            self.error = nil
        }
        
        captureSession.beginConfiguration()
        captureSession.sessionPreset = .photo
        
        // Remove existing inputs (for reconfiguration)
        for input in captureSession.inputs {
            captureSession.removeInput(input)
        }
        
        // Add video input
        do {
            guard let videoDevice = AVCaptureDevice.default(
                .builtInWideAngleCamera,
                for: .video,
                position: cameraPosition
            ) else {
                throw CameraError.deviceNotAvailable
            }
            
            let videoInput = try AVCaptureDeviceInput(device: videoDevice)
            
            if captureSession.canAddInput(videoInput) {
                captureSession.addInput(videoInput)
                videoDeviceInput = videoInput
            } else {
                throw CameraError.cannotAddInput
            }
        } catch {
            Task { @MainActor in
                self.error = error as? CameraError ?? .setupFailed
            }
            captureSession.commitConfiguration()
            return
        }
        
        // Add photo output (only if not already added)
        if !captureSession.outputs.contains(photoOutput) {
            if captureSession.canAddOutput(photoOutput) {
                captureSession.addOutput(photoOutput)
                photoOutput.isHighResolutionCaptureEnabled = true
                photoOutput.maxPhotoQualityPrioritization = .quality
            }
        }
        
        // Add audio input for video recording
        if audioDeviceInput == nil {
            if let audioDevice = AVCaptureDevice.default(for: .audio) {
                do {
                    let audioInput = try AVCaptureDeviceInput(device: audioDevice)
                    if captureSession.canAddInput(audioInput) {
                        captureSession.addInput(audioInput)
                        audioDeviceInput = audioInput
                    }
                } catch {
                    print("⚠️ Could not add audio input: \(error)")
                }
            }
        }
        
        // Add movie output for video recording
        if !captureSession.outputs.contains(movieOutput) {
            if captureSession.canAddOutput(movieOutput) {
                captureSession.addOutput(movieOutput)
                
                // Configure for high quality
                if let connection = movieOutput.connection(with: .video) {
                    if connection.isVideoStabilizationSupported {
                        connection.preferredVideoStabilizationMode = .auto
                    }
                }
            }
        }
        
        captureSession.commitConfiguration()
        
        // Update zoom capabilities after configuration
        if let device = self.videoDeviceInput?.device {
            Task { @MainActor in
                self.updateZoomCapabilities(for: device)
            }
        }
    }
    
    // MARK: - Zoom
    
    /// Update zoom capabilities based on the current camera device
    private func updateZoomCapabilities(for device: AVCaptureDevice) {
        minZoom = device.minAvailableVideoZoomFactor
        maxZoom = min(device.maxAvailableVideoZoomFactor, 10.0) // Cap at 10x for usability
        
        // Build available preset zoom factors based on device capabilities
        var presets: [CGFloat] = []
        
        // Check for ultra-wide (0.5x equivalent)
        if minZoom < 1.0 {
            presets.append(minZoom)
        }
        
        // Standard 1x
        presets.append(1.0)
        
        // 2x if available
        if maxZoom >= 2.0 {
            presets.append(2.0)
        }
        
        // 3x if available (telephoto)
        if maxZoom >= 3.0 {
            presets.append(3.0)
        }
        
        availableZoomFactors = presets
        
        // Reset zoom to 1x when switching cameras
        setZoom(1.0)
    }
    
    /// Set zoom level with smooth animation
    func setZoom(_ factor: CGFloat, animated: Bool = true) {
        guard let device = videoDeviceInput?.device else { return }
        
        let clampedFactor = max(minZoom, min(factor, maxZoom))
        
        sessionQueue.async { [weak self] in
            do {
                try device.lockForConfiguration()
                
                if animated {
                    device.ramp(toVideoZoomFactor: clampedFactor, withRate: 4.0)
                } else {
                    device.videoZoomFactor = clampedFactor
                }
                
                device.unlockForConfiguration()
                
                Task { @MainActor in
                    self?.currentZoom = clampedFactor
                    self?.lastZoomFactor = clampedFactor
                }
            } catch {
                print("Zoom error: \(error)")
            }
        }
    }
    
    /// Handle pinch gesture zoom
    func handlePinchZoom(scale: CGFloat) {
        let newZoom = lastZoomFactor * scale
        setZoom(newZoom, animated: false)
    }
    
    /// Called when pinch gesture ends
    func finishPinchZoom() {
        lastZoomFactor = currentZoom
    }
    
    // MARK: - Session Control
    
    func startSession() {
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            
            if !self.captureSession.isRunning {
                self.captureSession.startRunning()
                
                Task { @MainActor in
                    self.isSessionRunning = true
                    // Clear error on successful start
                    if self.captureSession.isRunning {
                        self.error = nil
                    }
                }
            }
        }
    }
    
    func stopSession() {
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            
            if self.captureSession.isRunning {
                self.captureSession.stopRunning()
                
                Task { @MainActor in
                    self.isSessionRunning = false
                }
            }
        }
    }
    
    // MARK: - Camera Switching
    
    func switchCamera() {
        let newPosition: AVCaptureDevice.Position = cameraPosition == .back ? .front : .back
        
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            
            self.captureSession.beginConfiguration()
            
            // Remove current input
            if let currentInput = self.videoDeviceInput {
                self.captureSession.removeInput(currentInput)
            }
            
            // Add new input
            guard let newDevice = AVCaptureDevice.default(
                .builtInWideAngleCamera,
                for: .video,
                position: newPosition
            ) else {
                self.captureSession.commitConfiguration()
                return
            }
            
            do {
                let newInput = try AVCaptureDeviceInput(device: newDevice)
                
                if self.captureSession.canAddInput(newInput) {
                    self.captureSession.addInput(newInput)
                    self.videoDeviceInput = newInput
                    
                    Task { @MainActor in
                        self.cameraPosition = newPosition
                        self.updateZoomCapabilities(for: newDevice)
                    }
                }
            } catch {
                Task { @MainActor in
                    self.error = .cannotAddInput
                }
            }
            
            self.captureSession.commitConfiguration()
        }
    }
    
    // MARK: - Photo Capture
    
    func capturePhoto() async throws -> UIImage {
        // Note: isCapturing is managed by the delegate callback, not here
        // This avoids race conditions with defer + Task
        
        return try await withCheckedThrowingContinuation { continuation in
            self.photoContinuation = continuation
            
            sessionQueue.async { [weak self] in
                guard let self = self else {
                    continuation.resume(throwing: CameraError.captureFailed)
                    return
                }
                
                var settings = AVCapturePhotoSettings()
                
                // Configure format
                if self.photoOutput.availablePhotoCodecTypes.contains(.hevc) {
                    settings = AVCapturePhotoSettings(format: [
                        AVVideoCodecKey: AVVideoCodecType.hevc
                    ])
                }
                
                // Configure flash
                if self.videoDeviceInput?.device.hasFlash == true {
                    settings.flashMode = self.flashMode
                }
                
                // High quality
                settings.isHighResolutionPhotoEnabled = true
                
                self.photoOutput.capturePhoto(with: settings, delegate: self)
            }
        }
    }
    
    // MARK: - Video Recording
    
    /// Maximum recording duration in seconds (~25-30s of 1080p HEVC fits within 50MB)
    static let maxRecordingDuration: TimeInterval = 25
    
    /// Start video recording
    func startRecording() {
        guard !isRecording else { return }
        
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            
            // Set max file size to stay under 50MB upload limit
            self.movieOutput.maxRecordedFileSize = 50 * 1024 * 1024
            
            // Set max duration as a safety net
            self.movieOutput.maxRecordedDuration = CMTime(
                seconds: CameraManager.maxRecordingDuration,
                preferredTimescale: 600
            )
            
            // Create temp file URL
            let tempDir = FileManager.default.temporaryDirectory
            let fileName = "ProveIT_\(UUID().uuidString).mov"
            let outputURL = tempDir.appendingPathComponent(fileName)
            
            // Remove existing file if any
            try? FileManager.default.removeItem(at: outputURL)
            
            // Configure torch for video if flash is on
            if let device = self.videoDeviceInput?.device, device.hasTorch {
                do {
                    try device.lockForConfiguration()
                    device.torchMode = self.flashMode == .on ? .on : .off
                    device.unlockForConfiguration()
                } catch {
                    print("Could not configure torch: \(error)")
                }
            }
            
            // Start recording
            self.movieOutput.startRecording(to: outputURL, recordingDelegate: self)
            
            Task { @MainActor in
                self.isRecording = true
                self.recordingDuration = 0
                self.recordingStartTime = Date()
                self.startRecordingTimer()
            }
        }
    }
    
    /// Stop video recording
    func stopRecording() async throws -> (URL, TimeInterval) {
        guard isRecording else {
            throw CameraError.notRecording
        }
        
        return try await withCheckedThrowingContinuation { continuation in
            self.videoContinuation = continuation
            
            sessionQueue.async { [weak self] in
                self?.movieOutput.stopRecording()
            }
        }
    }
    
    /// Cancel recording without saving
    func cancelRecording() {
        guard isRecording else { return }
        
        sessionQueue.async { [weak self] in
            self?.movieOutput.stopRecording()
        }
        
        // Clear continuation to discard result
        videoContinuation = nil
        isRecording = false
        stopRecordingTimer()
    }
    
    private func startRecordingTimer() {
        recordingTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self = self, let startTime = self.recordingStartTime else { return }
                self.recordingDuration = Date().timeIntervalSince(startTime)
            }
        }
    }
    
    private func stopRecordingTimer() {
        recordingTimer?.invalidate()
        recordingTimer = nil
        recordingStartTime = nil
    }
    
    // MARK: - Permissions
    
    static func checkPermissions() -> AVAuthorizationStatus {
        AVCaptureDevice.authorizationStatus(for: .video)
    }
    
    static func requestPermissions() async -> Bool {
        await AVCaptureDevice.requestAccess(for: .video)
    }
    
    static func checkMicrophonePermission() -> AVAuthorizationStatus {
        AVCaptureDevice.authorizationStatus(for: .audio)
    }
    
    static func requestMicrophonePermission() async -> Bool {
        await AVCaptureDevice.requestAccess(for: .audio)
    }
}

// MARK: - AVCapturePhotoCaptureDelegate

extension CameraManager: AVCapturePhotoCaptureDelegate {
    
    nonisolated func photoOutput(
        _ output: AVCapturePhotoOutput,
        didFinishProcessingPhoto photo: AVCapturePhoto,
        error: Error?
    ) {
        Task { @MainActor in
            if let error = error {
                self.photoContinuation?.resume(throwing: CameraError.captureFailed)
                self.photoContinuation = nil
                return
            }
            
            guard let imageData = photo.fileDataRepresentation(),
                  let image = UIImage(data: imageData) else {
                self.photoContinuation?.resume(throwing: CameraError.captureFailed)
                self.photoContinuation = nil
                return
            }
            
            // Mirror image for front camera
            let finalImage: UIImage
            if self.cameraPosition == .front {
                finalImage = UIImage(
                    cgImage: image.cgImage!,
                    scale: image.scale,
                    orientation: .leftMirrored
                )
            } else {
                finalImage = image
            }
            
            self.capturedImage = finalImage
            self.photoContinuation?.resume(returning: finalImage)
            self.photoContinuation = nil
        }
    }
}

// MARK: - AVCaptureFileOutputRecordingDelegate

extension CameraManager: AVCaptureFileOutputRecordingDelegate {
    
    nonisolated func fileOutput(
        _ output: AVCaptureFileOutput,
        didFinishRecordingTo outputFileURL: URL,
        from connections: [AVCaptureConnection],
        error: Error?
    ) {
        Task { @MainActor in
            self.stopRecordingTimer()
            self.isRecording = false
            
            // Turn off torch
            if let device = self.videoDeviceInput?.device, device.hasTorch {
                do {
                    try device.lockForConfiguration()
                    device.torchMode = .off
                    device.unlockForConfiguration()
                } catch {
                    print("Could not turn off torch: \(error)")
                }
            }
            
            if let error = error {
                print("Recording error: \(error)")
                self.videoContinuation?.resume(throwing: CameraError.recordingFailed)
                self.videoContinuation = nil
                return
            }
            
            let duration = self.recordingDuration
            self.recordedVideoURL = outputFileURL
            self.videoContinuation?.resume(returning: (outputFileURL, duration))
            self.videoContinuation = nil
        }
    }
}

// MARK: - Camera Errors

enum CameraError: LocalizedError {
    case permissionDenied
    case deviceNotAvailable
    case cannotAddInput
    case cannotAddOutput
    case setupFailed
    case captureFailed
    case notRecording
    case recordingFailed
    case microphonePermissionDenied
    
    var errorDescription: String? {
        switch self {
        case .permissionDenied:
            return "Camera access denied. Please enable in Settings."
        case .deviceNotAvailable:
            return "Camera device not available"
        case .cannotAddInput:
            return "Cannot configure camera input"
        case .cannotAddOutput:
            return "Cannot configure camera output"
        case .setupFailed:
            return "Camera setup failed"
        case .captureFailed:
            return "Failed to capture photo"
        case .notRecording:
            return "Not currently recording"
        case .recordingFailed:
            return "Video recording failed"
        case .microphonePermissionDenied:
            return "Microphone access denied. Please enable in Settings."
        }
    }
}

