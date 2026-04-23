import AVFoundation
import UIKit
import SwiftUI
import Combine
import CoreMedia
import ImageIO
import AVFAudio
import UniformTypeIdentifiers

struct CaptureResult {
    let fileData: Data
    let thumbnail: UIImage
    let sceneAnalysis: SceneAnalysis?
    let resolveDeferredSceneAnalysis: ((@escaping (SceneAnalysis?) -> Void) -> Void)?
}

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

@MainActor
final class CameraManager: NSObject, ObservableObject {
    
    // MARK: - Published Properties
    
    @Published private(set) var isSessionRunning = false
    @Published private(set) var isCapturing = false
    @Published private(set) var capturedImage: UIImage?
    @Published private(set) var error: CameraError?
    @Published var flashMode: AVCaptureDevice.FlashMode = .off
    @Published var cameraPosition: AVCaptureDevice.Position = .back
    @Published var captureMode: CaptureMode = .photo {
        didSet { updateAudioMixing() }
    }
    
    @Published private(set) var isRecording = false
    @Published private(set) var recordingDuration: TimeInterval = 0
    @Published private(set) var recordedVideoURL: URL?
    
    @Published private(set) var currentZoom: CGFloat = 1.0
    @Published private(set) var minZoom: CGFloat = 1.0
    @Published private(set) var maxZoom: CGFloat = 10.0
    @Published private(set) var availableZoomFactors: [CGFloat] = [1.0, 2.0]
    
    @Published private(set) var depthCapability: DepthCapability = .none
    @Published private(set) var lastSceneAnalysis: SceneAnalysis?

    private func updateAudioMixing() {
        let mix = captureMode == .photo
        sessionQueue.async {
            do {
                let audioSession = AVAudioSession.sharedInstance()

                if self.captureMode == .video && self.audioDeviceInput != nil {
                    var opts: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetooth]
                    if mix { opts.insert(.mixWithOthers) }
                    try audioSession.setCategory(.playAndRecord, options: opts)
                    try audioSession.setActive(true, options: [])
                } else {
                    try audioSession.setActive(false, options: [.notifyOthersOnDeactivation])
                }
            } catch {
                #if DEBUG
                print("Audio mixing toggle error: \(error)")
                #endif
            }
        }
    }
    
    func clearSceneAnalysis() {
        lastSceneAnalysis = nil
    }
    
    func setSceneAnalysis(_ analysis: SceneAnalysis?) {
        lastSceneAnalysis = analysis
    }

    /// The device zoom factor that corresponds to the wide-angle lens ("1x" in user terms).
    /// On multi-lens phones this is the first switch-over factor; on single-lens it's 1.0.
    private(set) var wideAngleZoomFactor: CGFloat = 1.0
    
    // Focus & exposure state for UI
    @Published private(set) var focusPoint: CGPoint?
    @Published private(set) var focusViewPoint: CGPoint?
    @Published private(set) var exposureOffset: Float = 0
    
    // MARK: - Properties
    
    let captureSession = AVCaptureSession()
    private var videoDeviceInput: AVCaptureDeviceInput?
    private var audioDeviceInput: AVCaptureDeviceInput?
    private let photoOutput = AVCapturePhotoOutput()
    private let movieOutput = AVCaptureMovieFileOutput()
    private let sessionQueue = DispatchQueue(label: "com.proveit.camera.session")
    private var photoContinuation: CheckedContinuation<CaptureResult, Error>?
    private var videoContinuation: CheckedContinuation<(URL, TimeInterval), Error>?
    
    private var lastZoomFactor: CGFloat = 1.0
    
    private var recordingTimer: Timer?
    private var recordingStartTime: Date?
    
    private var focusDismissTask: Task<Void, Never>?
    
    // MARK: - Camera Setup
    
    func setupSession() {
        sessionQueue.async { [weak self] in
            self?.configureSession()
        }
    }

    func updateCaptureOrientation(_ interfaceOrientation: UIInterfaceOrientation) {
        sessionQueue.async { [weak self] in
            self?.applyCaptureOrientation(interfaceOrientation)
        }
    }

    func prepareForVideoCapture() async {
        await withCheckedContinuation { continuation in
            sessionQueue.async { [weak self] in
                self?.configureAudioInputIfNeeded()
                continuation.resume()
            }
        }
    }
    
    private func configureSession() {
        Task { @MainActor in self.error = nil }
        
        captureSession.automaticallyConfiguresApplicationAudioSession = false
        
        captureSession.beginConfiguration()
        captureSession.sessionPreset = .photo
        
        for input in captureSession.inputs {
            captureSession.removeInput(input)
        }
        audioDeviceInput = nil
        
        do {
            let videoDevice = try selectBestCamera(for: cameraPosition)
            let videoInput = try AVCaptureDeviceInput(device: videoDevice)
            
            guard captureSession.canAddInput(videoInput) else {
                throw CameraError.cannotAddInput
            }
            captureSession.addInput(videoInput)
            videoDeviceInput = videoInput
            
            configureDeviceForCapture(videoDevice)
            applyInitialZoom(to: videoDevice)
        } catch {
            Task { @MainActor in
                self.error = error as? CameraError ?? .setupFailed
            }
            captureSession.commitConfiguration()
            return
        }
        
        // Photo output
        if !captureSession.outputs.contains(photoOutput) {
            if captureSession.canAddOutput(photoOutput) {
                captureSession.addOutput(photoOutput)
                photoOutput.maxPhotoQualityPrioritization = .balanced
                
                if let device = videoDeviceInput?.device {
                    let maxDimensions = device.activeFormat.supportedMaxPhotoDimensions
                        .max(by: { $0.width * $0.height < $1.width * $1.height })
                    if let maxDim = maxDimensions {
                        photoOutput.maxPhotoDimensions = maxDim
                    }
                }
                
                if #available(iOS 17.0, *) {
                    if photoOutput.isResponsiveCaptureSupported {
                        photoOutput.isResponsiveCaptureEnabled = true
                    }
                    if photoOutput.isFastCapturePrioritizationSupported {
                        photoOutput.isFastCapturePrioritizationEnabled = true
                    }
                }
            }
        }
        
        // Enable depth after all inputs/outputs are wired so format negotiation is complete
        if photoOutput.isDepthDataDeliverySupported {
            photoOutput.isDepthDataDeliveryEnabled = true
            #if DEBUG
            print("📐 Depth delivery enabled on photo output")
            #endif
        } else {
            photoOutput.isDepthDataDeliveryEnabled = false
            #if DEBUG
            print("📐 Depth delivery NOT supported for current config")
            #endif
        }
        
        if let device = videoDeviceInput?.device {
            let capability = DepthAnalyzer.detectCapability(for: device)
            Task { @MainActor in self.depthCapability = capability }
        }
        
        // Movie output
        if !captureSession.outputs.contains(movieOutput) {
            if captureSession.canAddOutput(movieOutput) {
                captureSession.addOutput(movieOutput)
                if let connection = movieOutput.connection(with: .video) {
                    if connection.isVideoStabilizationSupported {
                        connection.preferredVideoStabilizationMode = .cinematicExtended
                    }
                    if movieOutput.availableVideoCodecTypes.contains(.hevc) {
                        movieOutput.setOutputSettings(
                            [AVVideoCodecKey: AVVideoCodecType.hevc],
                            for: connection
                        )
                    }
                }
            }
        }
        
        captureSession.commitConfiguration()
        
        if let device = self.videoDeviceInput?.device {
            Task { @MainActor in
                self.updateZoomCapabilities(for: device)
            }
        }

        applyCaptureOrientation(.portrait)
    }

    private func configureAudioInputIfNeeded() {
        guard audioDeviceInput == nil else {
            updateAudioMixing()
            return
        }

        guard let audioDevice = AVCaptureDevice.default(for: .audio) else {
            return
        }

        do {
            let audioInput = try AVCaptureDeviceInput(device: audioDevice)
            captureSession.beginConfiguration()

            if captureSession.canAddInput(audioInput) {
                captureSession.addInput(audioInput)
                audioDeviceInput = audioInput
            }

            captureSession.commitConfiguration()
            updateAudioMixing()
        } catch {
            captureSession.commitConfiguration()
            #if DEBUG
            print("Audio input configuration error: \(error)")
            #endif
        }
    }
    
    // MARK: - Device Selection
    
    /// Selects the best multi-lens camera for seamless zoom, falling back to wide-angle
    private func selectBestCamera(for position: AVCaptureDevice.Position) throws -> AVCaptureDevice {
        if position == .back {
            // Prefer triple > dual wide > dual > wide for back camera
            let preferredTypes: [AVCaptureDevice.DeviceType] = [
                .builtInTripleCamera,
                .builtInDualWideCamera,
                .builtInDualCamera,
                .builtInWideAngleCamera
            ]
            for type in preferredTypes {
                if let device = AVCaptureDevice.default(type, for: .video, position: position) {
                    return device
                }
            }
        }
        
        if let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position) {
            return device
        }
        
        throw CameraError.deviceNotAvailable
    }
    
    // MARK: - Device Configuration
    
    /// Configures the device for optimal autofocus, exposure, and stabilization
    private func configureDeviceForCapture(_ device: AVCaptureDevice) {
        do {
            try device.lockForConfiguration()
            
            if device.isFocusModeSupported(.continuousAutoFocus) {
                device.focusMode = .continuousAutoFocus
            }
            
            if device.isExposureModeSupported(.continuousAutoExposure) {
                device.exposureMode = .continuousAutoExposure
            }
            
            if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
                device.whiteBalanceMode = .continuousAutoWhiteBalance
            }
            
            if device.isLowLightBoostSupported {
                device.automaticallyEnablesLowLightBoostWhenAvailable = true
            }
            
            device.isSubjectAreaChangeMonitoringEnabled = true
            
            device.unlockForConfiguration()
        } catch {
            #if DEBUG
            print("Device configuration error: \(error)")
            #endif
        }
        
        NotificationCenter.default.addObserver(
            forName: .AVCaptureDeviceSubjectAreaDidChange,
            object: device,
            queue: .main
        ) { [weak self] _ in
            self?.resetFocusAndExposure()
        }
    }

    private func applyCaptureOrientation(_ interfaceOrientation: UIInterfaceOrientation) {
        guard let orientation = AVCaptureVideoOrientation(interfaceOrientation: interfaceOrientation) else {
            return
        }

        if let photoConnection = photoOutput.connection(with: .video),
           photoConnection.isVideoOrientationSupported {
            photoConnection.videoOrientation = orientation
        }

        if let movieConnection = movieOutput.connection(with: .video),
           movieConnection.isVideoOrientationSupported {
            movieConnection.videoOrientation = orientation
        }
    }
    
    // MARK: - Focus & Exposure
    
    /// Tap-to-focus at a normalized device point (0-1 coordinate space)
    /// - Parameters:
    ///   - devicePoint: AVFoundation device coordinate for camera focus
    ///   - viewPoint: Normalized view coordinate (0-1) for UI indicator positioning
    func focus(at devicePoint: CGPoint, viewPoint: CGPoint? = nil) {
        focusPoint = devicePoint
        focusViewPoint = viewPoint
        focusDismissTask?.cancel()
        
        sessionQueue.async { [weak self] in
            guard let device = self?.videoDeviceInput?.device else { return }
            do {
                try device.lockForConfiguration()
                
                if device.isFocusPointOfInterestSupported {
                    device.focusPointOfInterest = devicePoint
                    device.focusMode = .autoFocus
                }
                
                if device.isExposurePointOfInterestSupported {
                    device.exposurePointOfInterest = devicePoint
                    device.exposureMode = .autoExpose
                }
                
                device.unlockForConfiguration()
            } catch {
                #if DEBUG
                print("Focus error: \(error)")
                #endif
            }
        }
        
        exposureOffset = 0
        
        focusDismissTask = Task { @MainActor in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.3)) {
                self.focusPoint = nil
                self.focusViewPoint = nil
            }
            self.resetFocusAndExposure()
        }
    }
    
    /// Adjust exposure compensation (-3 to +3 EV)
    func adjustExposure(by offset: Float) {
        let clamped = max(-3.0, min(offset, 3.0))
        exposureOffset = clamped
        
        // Keep the focus indicator visible while adjusting exposure
        focusDismissTask?.cancel()
        
        sessionQueue.async { [weak self] in
            guard let device = self?.videoDeviceInput?.device else { return }
            do {
                try device.lockForConfiguration()
                device.setExposureTargetBias(clamped)
                device.unlockForConfiguration()
            } catch {
                #if DEBUG
                print("Exposure error: \(error)")
                #endif
            }
        }
    }
    
    /// Called when exposure drag ends — restart the auto-dismiss timer
    func finishExposureAdjustment() {
        focusDismissTask?.cancel()
        focusDismissTask = Task { @MainActor in
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.3)) {
                self.focusPoint = nil
                self.focusViewPoint = nil
            }
        }
    }
    
    /// Revert to continuous autofocus and auto-exposure
    private func resetFocusAndExposure() {
        sessionQueue.async { [weak self] in
            guard let device = self?.videoDeviceInput?.device else { return }
            do {
                try device.lockForConfiguration()
                
                if device.isFocusModeSupported(.continuousAutoFocus) {
                    device.focusMode = .continuousAutoFocus
                }
                if device.isExposureModeSupported(.continuousAutoExposure) {
                    device.exposureMode = .continuousAutoExposure
                }
                
                device.unlockForConfiguration()
                
                Task { @MainActor in
                    self?.exposureOffset = 0
                }
            } catch {
                #if DEBUG
                print("Reset focus error: \(error)")
                #endif
            }
        }
    }
    
    // MARK: - Zoom
    
    private func updateZoomCapabilities(for device: AVCaptureDevice) {
        minZoom = device.minAvailableVideoZoomFactor
        maxZoom = min(device.maxAvailableVideoZoomFactor, 15.0)
        
        let isFrontCamera = device.position == .front
        
        // Front camera: use widest view, no zoom presets (matches native Camera app).
        // Pinch-to-zoom still works.
        if isFrontCamera {
            wideAngleZoomFactor = minZoom
            availableZoomFactors = []
            currentZoom = minZoom
            lastZoomFactor = minZoom
            return
        }
        
        let switchOverFactors = device.virtualDeviceSwitchOverVideoZoomFactors.map { CGFloat(truncating: $0) }
        
        // On triple/dual-wide cameras, device zoom 1.0 = ultra-wide.
        // The first switch-over is where the wide-angle lens begins, which users call "1x".
        let hasUltraWide = device.deviceType == .builtInTripleCamera
                        || device.deviceType == .builtInDualWideCamera
        
        if hasUltraWide, let firstSwitch = switchOverFactors.first {
            wideAngleZoomFactor = firstSwitch
        } else {
            wideAngleZoomFactor = 1.0
        }
        
        var presets: [CGFloat] = []
        
        // Ultra-wide preset (device min zoom → user "0.5x")
        if hasUltraWide {
            presets.append(minZoom)
        }
        
        // Wide-angle preset (user "1x")
        presets.append(wideAngleZoomFactor)
        
        // Telephoto switch-over points
        let telephotoFactors = switchOverFactors.filter { $0 > wideAngleZoomFactor && $0 <= maxZoom }
        
        // If the gap between wide and the first telephoto is large (> 2x user),
        // insert a "2x" digital zoom preset — matching the native Camera app behavior.
        if let firstTelephoto = telephotoFactors.first {
            let telephotoUserZoom = firstTelephoto / wideAngleZoomFactor
            if telephotoUserZoom > 2.5 {
                let twoXDevice = wideAngleZoomFactor * 2.0
                presets.append(twoXDevice)
            }
            presets.append(firstTelephoto)
        }
        
        // Single-lens fallback: add a 2x digital zoom
        if presets.count < 2 && maxZoom >= wideAngleZoomFactor * 2.0 {
            presets.append(wideAngleZoomFactor * 2.0)
        }
        
        presets.sort()
        availableZoomFactors = presets
        currentZoom = wideAngleZoomFactor
        lastZoomFactor = wideAngleZoomFactor
    }
    
    /// Sets device zoom to the wide-angle lens during session configuration (called on sessionQueue)
    private func applyInitialZoom(to device: AVCaptureDevice) {
        // Front camera: use widest field of view (matches native Camera app)
        if device.position == .front {
            let initialZoom = device.minAvailableVideoZoomFactor
            do {
                try device.lockForConfiguration()
                device.videoZoomFactor = initialZoom
                device.unlockForConfiguration()
            } catch {
                #if DEBUG
                print("Initial zoom error: \(error)")
                #endif
            }
            return
        }
        
        let hasUltraWide = device.deviceType == .builtInTripleCamera
                        || device.deviceType == .builtInDualWideCamera
        let switchOvers = device.virtualDeviceSwitchOverVideoZoomFactors.map { CGFloat(truncating: $0) }
        
        let initialZoom: CGFloat
        if hasUltraWide, let firstSwitch = switchOvers.first {
            initialZoom = firstSwitch
        } else {
            initialZoom = 1.0
        }
        
        do {
            try device.lockForConfiguration()
            device.videoZoomFactor = initialZoom
            device.unlockForConfiguration()
        } catch {
            #if DEBUG
            print("Initial zoom error: \(error)")
            #endif
        }
    }
    
    func setZoom(_ factor: CGFloat, animated: Bool = true) {
        guard let device = videoDeviceInput?.device else { return }
        let clampedFactor = max(minZoom, min(factor, maxZoom))
        
        sessionQueue.async { [weak self] in
            do {
                try device.lockForConfiguration()
                if animated {
                    device.ramp(toVideoZoomFactor: clampedFactor, withRate: 6.0)
                } else {
                    device.videoZoomFactor = clampedFactor
                }
                device.unlockForConfiguration()
                
                Task { @MainActor in
                    self?.currentZoom = clampedFactor
                    self?.lastZoomFactor = clampedFactor
                }
            } catch {
                #if DEBUG
                print("Zoom error: \(error)")
                #endif
            }
        }
    }
    
    func handlePinchZoom(scale: CGFloat) {
        let newZoom = lastZoomFactor * scale
        setZoom(newZoom, animated: false)
    }
    
    func finishPinchZoom() {
        lastZoomFactor = currentZoom
    }
    
    // MARK: - Session Control
    
    func startSession() {
        sessionQueue.async { [weak self] in
            guard let self = self, !self.captureSession.isRunning else { return }
            self.captureSession.startRunning()
            Task { @MainActor in
                self.isSessionRunning = true
                self.error = nil
            }
        }
    }
    
    func stopSession() {
        sessionQueue.async { [weak self] in
            guard let self = self, self.captureSession.isRunning else { return }
            self.captureSession.stopRunning()
            Task { @MainActor in
                self.isSessionRunning = false
            }
        }
    }
    
    // MARK: - Camera Switching
    
    func switchCamera() {
        let newPosition: AVCaptureDevice.Position = cameraPosition == .back ? .front : .back
        
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            
            self.captureSession.beginConfiguration()
            
            if let currentInput = self.videoDeviceInput {
                self.captureSession.removeInput(currentInput)
            }
            
            do {
                let newDevice = try self.selectBestCamera(for: newPosition)
                let newInput = try AVCaptureDeviceInput(device: newDevice)
                
                if self.captureSession.canAddInput(newInput) {
                    self.captureSession.addInput(newInput)
                    self.videoDeviceInput = newInput
                    self.configureDeviceForCapture(newDevice)
                    self.applyInitialZoom(to: newDevice)
                    
                    let newCapability = DepthAnalyzer.detectCapability(for: newDevice)
                    
                    if self.photoOutput.isDepthDataDeliverySupported {
                        self.photoOutput.isDepthDataDeliveryEnabled = true
                    }
                    
                    Task { @MainActor in
                        self.cameraPosition = newPosition
                        self.depthCapability = newCapability
                        self.updateZoomCapabilities(for: newDevice)
                        self.exposureOffset = 0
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
    
    func capturePhoto() async throws -> CaptureResult {
        return try await withCheckedThrowingContinuation { continuation in
            self.isCapturing = true
            self.photoContinuation = continuation
            
            sessionQueue.async { [weak self] in
                guard let self = self else {
                    Task { @MainActor in
                        self?.isCapturing = false
                    }
                    continuation.resume(throwing: CameraError.captureFailed)
                    return
                }
                
                let codec: AVVideoCodecType = self.photoOutput.availablePhotoCodecTypes.contains(.hevc)
                    ? .hevc : .jpeg
                let settings = AVCapturePhotoSettings(format: [
                    AVVideoCodecKey: codec
                ])
                
                if self.videoDeviceInput?.device.hasFlash == true {
                    settings.flashMode = self.flashMode
                    if self.flashMode != .off {
                        settings.isAutoRedEyeReductionEnabled = true
                    }
                }
                
                settings.maxPhotoDimensions = self.photoOutput.maxPhotoDimensions
                settings.photoQualityPrioritization = .balanced
                
                if self.photoOutput.isDepthDataDeliverySupported
                    && self.photoOutput.isDepthDataDeliveryEnabled {
                    settings.isDepthDataDeliveryEnabled = true
                }
                
                self.photoOutput.capturePhoto(with: settings, delegate: self)
            }
        }
    }
    
    // MARK: - Video Recording
    
    static let maxRecordingDuration: TimeInterval = 30
    
    func startRecording() {
        guard !isRecording else { return }
        
        sessionQueue.async { [weak self] in
            guard let self = self else { return }

            guard self.audioDeviceInput != nil else {
                Task { @MainActor in
                    self.error = .microphonePermissionDenied
                }
                return
            }

            self.updateAudioMixing()
            
            self.movieOutput.maxRecordedFileSize = 50 * 1024 * 1024
            self.movieOutput.maxRecordedDuration = CMTime(
                seconds: CameraManager.maxRecordingDuration,
                preferredTimescale: 600
            )
            
            let tempDir = FileManager.default.temporaryDirectory
            let fileName = "ProveIT_\(UUID().uuidString).mov"
            let outputURL = tempDir.appendingPathComponent(fileName)
            try? FileManager.default.removeItem(at: outputURL)
            
            if let device = self.videoDeviceInput?.device, device.hasTorch {
                do {
                    try device.lockForConfiguration()
                    device.torchMode = self.flashMode == .on ? .on : .off
                    device.unlockForConfiguration()
                } catch {
                    #if DEBUG
                    print("Could not configure torch: \(error)")
                    #endif
                }
            }
            
            self.movieOutput.startRecording(to: outputURL, recordingDelegate: self)
            
            Task { @MainActor in
                self.isRecording = true
                self.recordingDuration = 0
                self.recordingStartTime = Date()
                self.startRecordingTimer()
            }
        }
    }
    
    func stopRecording() async throws -> (URL, TimeInterval) {
        guard isRecording else { throw CameraError.notRecording }
        
        return try await withCheckedThrowingContinuation { continuation in
            self.videoContinuation = continuation
            sessionQueue.async { [weak self] in
                self?.movieOutput.stopRecording()
            }
        }
    }
    
    func cancelRecording() {
        guard isRecording else { return }
        sessionQueue.async { [weak self] in
            self?.movieOutput.stopRecording()
        }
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
    
    private static let processingQueue = DispatchQueue(
        label: "com.proveit.camera.processing",
        qos: .userInitiated
    )
    
    /// Create a small thumbnail using ImageIO (much faster than decoding full image)
    private static func createThumbnail(from data: Data, maxPixels: Int = 600) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
            kCGImageSourceCreateThumbnailWithTransform: true
        ]
        
        guard let cgThumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: cgThumb).normalizedForDisplay()
    }
    
    /// Mirror photo data horizontally for front camera captures so the saved photo
    /// matches what the user saw in the preview. Preserves the original format
    /// (HEIF or JPEG) and metadata via CGImageDestination.
    private static func mirrorImageHorizontally(_ data: Data) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }

        let sourceProperties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let uti = CGImageSourceGetType(source) ?? (UTType.jpeg.identifier as CFString)

        let mirrored = UIImage(cgImage: cgImage, scale: 1.0, orientation: .upMirrored)

        let output = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(output, uti, 1, nil),
              let finalCG = mirrored.cgImage else { return nil }

        var properties: [CFString: Any] = sourceProperties ?? [:]
        properties[kCGImageDestinationLossyCompressionQuality] = 0.95

        CGImageDestinationAddImage(dest, finalCG, properties as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return output as Data
    }
    
    nonisolated func photoOutput(
        _ output: AVCapturePhotoOutput,
        didFinishProcessingPhoto photo: AVCapturePhoto,
        error: Error?
    ) {
        if error != nil {
            Task { @MainActor in
                self.isCapturing = false
                self.photoContinuation?.resume(throwing: CameraError.captureFailed)
                self.photoContinuation = nil
            }
            return
        }
        
        guard var fileData = photo.fileDataRepresentation() else {
            Task { @MainActor in
                self.isCapturing = false
                self.photoContinuation?.resume(throwing: CameraError.captureFailed)
                self.photoContinuation = nil
            }
            return
        }
        
        let depthData = photo.depthData
        
        #if DEBUG
        if let dd = depthData {
            let map = dd.depthDataMap
            let w = CVPixelBufferGetWidth(map)
            let h = CVPixelBufferGetHeight(map)
            print("📐 Depth data received: \(w)×\(h), type=\(dd.depthDataType), accuracy=\(dd.depthDataAccuracy.rawValue)")
        } else {
            print("📐 Depth data: nil (not delivered by camera)")
        }
        #endif
        
        Task { @MainActor [weak self] in
            let isFront = self?.cameraPosition == .front
            let capability = self?.depthCapability ?? .none
            
            CameraManager.processingQueue.async {
                if isFront, let mirrored = CameraManager.mirrorImageHorizontally(fileData) {
                    fileData = mirrored
                }
                
                let thumbnail = CameraManager.createThumbnail(from: fileData)
                    ?? UIImage(systemName: "photo")!
                
                var initialSceneAnalysis: SceneAnalysis?
                if let depthData = depthData {
                    initialSceneAnalysis = DepthAnalyzer.shared.analyze(
                        depthData: depthData,
                        capability: capability
                    )
                }
                
                let result = CaptureResult(
                    fileData: fileData,
                    thumbnail: thumbnail,
                    sceneAnalysis: initialSceneAnalysis,
                    resolveDeferredSceneAnalysis: { completion in
                        CameraManager.processingQueue.async {
                            let moireResult: MoireResult
                            if let cgThumb = thumbnail.cgImage {
                                moireResult = MoireAnalyzer.shared.analyze(cgImage: cgThumb)
                            } else {
                                moireResult = MoireAnalyzer.shared.analyze(imageData: fileData)
                            }
                            
                            let finalSceneAnalysis = initialSceneAnalysis?.withMoire(moireResult)
                                ?? SceneAnalysis.moireOnly(moireResult)
                            
                            #if DEBUG
                            print("📐 Moiré: score=\(moireResult.moireScore), detected=\(moireResult.moireDetected), patches=\(moireResult.patchesAnalyzed)")
                            print("📐 Scene: depth_var=\(finalSceneAnalysis.depthVariance), flat=\(finalSceneAnalysis.flatSurfaceRatio), moire=\(finalSceneAnalysis.moireScore), moireFlag=\(finalSceneAnalysis.moireDetected), screen=\(finalSceneAnalysis.screenDetected)")
                            #endif
                            
                            completion(finalSceneAnalysis)
                        }
                    }
                )
                
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.capturedImage = thumbnail
                    self.lastSceneAnalysis = initialSceneAnalysis
                    self.isCapturing = false
                    self.photoContinuation?.resume(returning: result)
                    self.photoContinuation = nil
                }
            }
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
            
            if let device = self.videoDeviceInput?.device, device.hasTorch {
                do {
                    try device.lockForConfiguration()
                    device.torchMode = .off
                    device.unlockForConfiguration()
                } catch {
                    #if DEBUG
                    print("Could not turn off torch: \(error)")
                    #endif
                }
            }
            
            if let error = error {
                #if DEBUG
                print("Recording error: \(error)")
                #endif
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
