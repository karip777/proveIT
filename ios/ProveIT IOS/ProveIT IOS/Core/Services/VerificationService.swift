import Foundation
import UIKit
import Combine

/// Service that handles the "Verify & Share" flow
/// Only called when user explicitly chooses to verify a capture (photo or video)
@MainActor
final class VerificationService: ObservableObject {
    
    // MARK: - Singleton
    
    static let shared = VerificationService()
    
    // MARK: - Published State
    
    @Published private(set) var isVerifying = false
    @Published private(set) var currentVerificationId: String?
    
    // MARK: - Properties
    
    private let apiClient = APIClient.shared
    private let captureStore = LocalCaptureStore.shared
    private let signingService = CaptureSigningService.shared
    private let deviceService = DeviceService.shared
    private var didRetryFreshAppAttestEnrollment = false
    private var didRetryFreshUploadAssertion = false
    
    // MARK: - Initialization
    
    private init() {}
    
    // MARK: - Public Methods
    
    /// Verify and upload a local capture (photo or video)
    /// This is the main entry point for the "Verify & Share" action
    func verifyCapture(_ capture: LocalCapture, showAttribution: Bool = false) async throws -> VerifyShareResult {
        guard capture.status == .local else {
            throw VerificationError.alreadyVerified
        }
        
        // Wait for any pending file write to complete before reading
        await captureStore.waitForWriteCompletion(captureId: capture.id)
        
        // Load file data (works for both photos and videos)
        guard let fileData = captureStore.getFileData(for: capture) else {
            throw VerificationError.fileNotFound
        }
        
        isVerifying = true
        currentVerificationId = capture.id
        
        defer {
            isVerifying = false
            currentVerificationId = nil
            didRetryFreshAppAttestEnrollment = false
            didRetryFreshUploadAssertion = false
        }
        
        // 1. Update local status to verifying
        captureStore.updateCaptureStatus(id: capture.id, status: .verifying)
        
        do {
            let deviceInfo = try await ensureDeviceEnrollment()

            // 2. Calculate hash locally
            let localHash = captureStore.calculateHash(for: capture)
            
            // 3. Sign the capture (ECDSA P-256 over metadata)
            var location: CaptureLocation?
            if let lat = capture.latitude, let lng = capture.longitude {
                location = CaptureLocation(latitude: lat, longitude: lng)
            }
            var sceneAnalysis: SceneAnalysis?
            if let cap = capture.depthCapability,
               let depthCap = DepthCapability(rawValue: cap) {
                sceneAnalysis = SceneAnalysis(
                    depthCapability: depthCap,
                    depthVariance: capture.depthVariance ?? 0,
                    depthEntropy: 0,
                    flatSurfaceRatio: capture.flatSurfaceRatio ?? 0,
                    moireScore: capture.moireScore ?? 0,
                    moireDetected: capture.moireDetected ?? false,
                    screenDetected: capture.screenDetected ?? false,
                    confidence: 0
                )
            } else if capture.moireScore != nil {
                sceneAnalysis = SceneAnalysis(
                    depthCapability: .none,
                    depthVariance: 0, depthEntropy: 0, flatSurfaceRatio: 0,
                    moireScore: capture.moireScore ?? 0,
                    moireDetected: capture.moireDetected ?? false,
                    screenDetected: capture.screenDetected ?? false,
                    confidence: 0
                )
            }
            
            let signedCapture = try signingService.signCapture(
                imageData: fileData,
                captureId: capture.id,
                timestamp: capture.capturedAt,
                location: location,
                sceneAnalysis: sceneAnalysis
            )
            
            // 4. Encode the signed metadata JSON (exact bytes the signature was computed over)
            let metaEncoder = JSONEncoder()
            metaEncoder.dateEncodingStrategy = .iso8601
            metaEncoder.outputFormatting = .sortedKeys
            let signedMetadataData = try metaEncoder.encode(signedCapture.metadata)
            let signedMetadataString = String(data: signedMetadataData, encoding: .utf8) ?? ""
            
            // 5. Build upload metadata (includes signature for server verification)
            var metadata: [String: Any] = [
                "captured_at": ISO8601DateFormatter().string(from: capture.capturedAt),
                "client_hash": localHash ?? "",
                "media_type": capture.mediaType.rawValue,
                "device_id": deviceInfo.deviceId,
                "signature": signedCapture.signature,
                "signature_algorithm": signedCapture.signatureAlgorithm,
                "signed_metadata": signedMetadataString
            ]
            metadata["show_attribution"] = showAttribution
            if let lat = capture.latitude { metadata["latitude"] = lat }
            if let lng = capture.longitude { metadata["longitude"] = lng }
            if let duration = capture.duration { metadata["duration"] = duration }
            if let dc = capture.depthCapability { metadata["depth_capability"] = dc }
            if let dv = capture.depthVariance { metadata["depth_variance"] = dv }
            if let fsr = capture.flatSurfaceRatio { metadata["flat_surface_ratio"] = fsr }
            if let ms = capture.moireScore { metadata["moire_score"] = ms }
            if let md = capture.moireDetected { metadata["moire_detected"] = md }
            if let sd = capture.screenDetected { metadata["screen_detected"] = sd }
            
            // 5b. Generate required App Attest assertion for this upload
            let metadataForAssertion = try JSONSerialization.data(withJSONObject: metadata, options: .sortedKeys)
            let attestationPayload = String(data: metadataForAssertion, encoding: .utf8) ?? ""
            let assertionData = try await generateRequiredUploadAssertion(metadata: metadataForAssertion)
            metadata["app_attest_assertion"] = assertionData.base64EncodedString()
            
            var fields: [String: String] = [:]
            if let metadataJSON = try? JSONSerialization.data(withJSONObject: metadata),
               let metadataString = String(data: metadataJSON, encoding: .utf8) {
                fields["metadata"] = metadataString
                #if DEBUG
                print("📤 Upload metadata: depth=\(capture.depthCapability ?? "nil"), screen=\(String(describing: capture.screenDetected)), moire=\(String(describing: capture.moireScore))")
                #endif
            }
            fields["attestation_payload"] = attestationPayload
            
            // 4. Upload to server (use correct filename and MIME type from actual file)
            let fileName = capture.fileName
            let mimeType = capture.effectiveMimeType
            
            #if DEBUG
            print("📤 Uploading \(capture.mediaType.rawValue) for verification (\(fileData.count / 1024 / 1024)MB)...")
            #endif
            let response = try await apiClient.upload(
                .uploadCapture,
                fileData: fileData,
                fileName: fileName,
                mimeType: mimeType,
                additionalFields: fields,
                responseType: VerificationResponse.self,
                onProgress: nil
            )
            
            #if DEBUG
            print("✅ Verification complete: \(response.capture.id)")
            if let warning = response.c2pa?.warning {
                print("⚠️ C2PA: \(warning)")
            }
            #endif

            guard response.capture.verificationStatus == .verified else {
                throw VerificationError.fromServer(reason: response.failureReason)
            }
            
            // 5. Update local capture with verification info
            captureStore.updateCaptureStatus(
                id: capture.id,
                status: .verified,
                verificationId: response.capture.id,
                fileHash: response.capture.fileHash,
                remoteUrl: response.capture.fileUrl
            )
            
            // 6. Return result
            return VerifyShareResult(
                captureId: capture.id,
                verificationId: response.capture.id,
                fileHash: response.capture.fileHash,
                fileUrl: response.capture.fileUrl,
                verifiedAt: Date(),
                c2paWarning: response.c2pa?.warning
            )
            
        } catch {
            // Revert status on failure
            captureStore.updateCaptureStatus(id: capture.id, status: .local)
            throw error
        }
    }

    private func ensureDeviceEnrollment() async throws -> DeviceInfo {
        do {
            return try await performDeviceEnrollment()
        } catch VerificationError.deviceAttestationFailed {
            guard !didRetryFreshAppAttestEnrollment else {
                throw VerificationError.deviceAttestationFailed
            }

            didRetryFreshAppAttestEnrollment = true
            AppAttestService.shared.reset()

            return try await performDeviceEnrollment()
        }
    }

    private func performDeviceEnrollment() async throws -> DeviceInfo {
        guard #available(iOS 14.0, *) else {
            throw VerificationError.deviceAttestationFailed
        }

        guard AppAttestService.shared.isSupported else {
            throw VerificationError.deviceAttestationFailed
        }

        _ = try await deviceService.setupAppAttest()
        let deviceInfo = deviceService.getDeviceInfo()

        let response: DeviceRegistrationResponse
        do {
            response = try await apiClient.request(
                .registerDevice(deviceInfo: deviceInfo),
                responseType: DeviceRegistrationResponse.self
            )
        } catch {
            throw VerificationError.deviceRegistrationFailed
        }

        if let challenge = response.attestChallenge {
            do {
                let attestation = try await deviceService.performAttestation(challenge: challenge)
                _ = try await apiClient.request(
                    .submitAttestation(
                        deviceId: deviceInfo.deviceId,
                        attestation: attestation.base64EncodedString(),
                        keyId: AppAttestService.shared.keyId ?? ""
                    ),
                    responseType: AttestationResponse.self
                )
            } catch {
                throw VerificationError.deviceAttestationFailed
            }
        }

        guard AppAttestService.shared.isAttested else {
            throw VerificationError.deviceAttestationFailed
        }

        return deviceInfo
    }

    private func generateRequiredUploadAssertion(metadata: Data) async throws -> Data {
        guard #available(iOS 14.0, *) else {
            throw VerificationError.deviceAttestationFailed
        }

        do {
            return try await deviceService.generateUploadAssertion(metadata: metadata)
        } catch {
            guard !didRetryFreshUploadAssertion else {
                throw VerificationError.deviceAttestationFailed
            }

            didRetryFreshUploadAssertion = true
            AppAttestService.shared.reset()
            _ = try await ensureDeviceEnrollment()

            do {
                return try await deviceService.generateUploadAssertion(metadata: metadata)
            } catch {
                throw VerificationError.deviceAttestationFailed
            }
        }
    }
    
    /// Generate a shareable verification link
    func getShareableLink(for capture: LocalCapture) -> URL? {
        guard let verificationId = capture.verificationId else { return nil }
        return URL(string: "https://proveit-app.com/verify/\(verificationId)")
    }
    
    /// Generate share content for a verified capture.
    /// For photos: returns a watermarked image + verification URL.
    /// For videos: returns a watermarked video file URL + verification URL.
    func getShareContent(for capture: LocalCapture) async -> ShareContent? {
        guard capture.status == .verified,
              let hash = capture.fileHash else { return nil }

        let verifyURL = getShareableLink(for: capture)

        if capture.isVideo {
            guard let videoURL = captureStore.getVideoURL(for: capture) else { return nil }
            do {
                let watermarkedURL = try await VideoWatermarkRenderer.watermarkVideo(
                    sourceURL: videoURL,
                    hash: hash
                )
                return ShareContent(text: "Verified by ProveIT", url: verifyURL, videoURL: watermarkedURL)
            } catch {
                #if DEBUG
                print("Video watermarking failed: \(error.localizedDescription). Sharing original.")
                #endif
                return ShareContent(text: "Verified by ProveIT", url: verifyURL, videoURL: videoURL)
            }
        } else {
            guard let originalImage = captureStore.getImage(for: capture) else { return nil }
            let watermarkedImage = WatermarkRenderer.watermark(image: originalImage, hash: hash)
            return ShareContent(text: "Verified by ProveIT", url: verifyURL, image: watermarkedImage)
        }
    }
    
    /// Get the three-word code for a verified capture
    func getWordCode(for capture: LocalCapture) -> String? {
        guard let hash = capture.fileHash else { return nil }
        return HashWordMapper.threeWordCode(from: hash)
    }
}

// MARK: - Response Models

/// Response from the server when uploading a capture
/// Note: APIClient uses .convertFromSnakeCase automatically, so no CodingKeys needed
private struct VerificationResponse: Codable {
    let capture: CaptureInfo
    let c2pa: C2PAInfo?
    let failureReason: String?

    struct CaptureInfo: Codable {
        let id: String
        let fileHash: String
        let fileUrl: String
        let verificationStatus: VerificationStatus
    }

    struct C2PAInfo: Codable {
        let enabled: Bool
        let warning: String?
    }
}

// MARK: - Result Models

struct VerifyShareResult {
    let captureId: String
    let verificationId: String
    let fileHash: String
    let fileUrl: String
    let verifiedAt: Date
    let c2paWarning: String?
}

struct ShareContent {
    let text: String?
    let url: URL?
    let image: UIImage?
    let videoURL: URL?
    
    init(text: String? = nil, url: URL? = nil, image: UIImage? = nil, videoURL: URL? = nil) {
        self.text = text
        self.url = url
        self.image = image
        self.videoURL = videoURL
    }
}

// MARK: - Errors

enum VerificationError: LocalizedError {
    case alreadyVerified
    case fileNotFound
    case fileTooLarge(Int)
    case uploadFailed(String)
    case hashMismatch
    case deviceRegistrationFailed
    case deviceSignatureFailed
    case deviceAttestationFailed

    static func fromServer(reason: String?) -> VerificationError {
        switch reason {
        case "capture_integrity_failed":
            return .hashMismatch
        case "device_registration_failed":
            return .deviceRegistrationFailed
        case "device_signature_failed":
            return .deviceSignatureFailed
        case "device_attestation_failed":
            return .deviceAttestationFailed
        default:
            return .uploadFailed("Verification unsuccessful.")
        }
    }
    
    var errorDescription: String? {
        switch self {
        case .alreadyVerified:
            return "This capture has already been verified"
        case .fileNotFound:
            return "File not found on device"
        case .fileTooLarge(let sizeMB):
            return "File is too large (\(sizeMB)MB). Maximum upload size is 50MB."
        case .uploadFailed(let message):
            return message
        case .hashMismatch:
            return "Capture integrity check failed."
        case .deviceRegistrationFailed:
            return "Device registration failed."
        case .deviceSignatureFailed:
            return "Device signature failed."
        case .deviceAttestationFailed:
            return "Device attestation failed."
        }
    }
}
