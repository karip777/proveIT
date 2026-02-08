import AVFoundation
import UIKit
import Combine

/// Manages camera capture session and photo taking
@MainActor
final class CameraManager: NSObject, ObservableObject {
    
    // MARK: - Published Properties
    
    @Published private(set) var isSessionRunning = false
    @Published private(set) var isCapturing = false
    @Published private(set) var capturedImage: UIImage?
    @Published private(set) var error: CameraError?
    @Published var flashMode: AVCaptureDevice.FlashMode = .auto
    @Published var cameraPosition: AVCaptureDevice.Position = .back
    
    // MARK: - Properties
    
    let captureSession = AVCaptureSession()
    private var videoDeviceInput: AVCaptureDeviceInput?
    private let photoOutput = AVCapturePhotoOutput()
    private let sessionQueue = DispatchQueue(label: "com.proveit.camera.session")
    private var photoContinuation: CheckedContinuation<UIImage, Error>?
    
    // MARK: - Camera Setup
    
    func setupSession() {
        sessionQueue.async { [weak self] in
            self?.configureSession()
        }
    }
    
    private func configureSession() {
        captureSession.beginConfiguration()
        captureSession.sessionPreset = .photo
        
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
        
        // Add photo output
        if captureSession.canAddOutput(photoOutput) {
            captureSession.addOutput(photoOutput)
            photoOutput.isHighResolutionCaptureEnabled = true
            photoOutput.maxPhotoQualityPrioritization = .quality
        }
        
        captureSession.commitConfiguration()
    }
    
    // MARK: - Session Control
    
    func startSession() {
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            
            if !self.captureSession.isRunning {
                self.captureSession.startRunning()
                
                Task { @MainActor in
                    self.isSessionRunning = true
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
        isCapturing = true
        
        defer {
            Task { @MainActor in
                self.isCapturing = false
            }
        }
        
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
    
    // MARK: - Permissions
    
    static func checkPermissions() -> AVAuthorizationStatus {
        AVCaptureDevice.authorizationStatus(for: .video)
    }
    
    static func requestPermissions() async -> Bool {
        await AVCaptureDevice.requestAccess(for: .video)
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

// MARK: - Camera Errors

enum CameraError: LocalizedError {
    case permissionDenied
    case deviceNotAvailable
    case cannotAddInput
    case cannotAddOutput
    case setupFailed
    case captureFailed
    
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
        }
    }
}

