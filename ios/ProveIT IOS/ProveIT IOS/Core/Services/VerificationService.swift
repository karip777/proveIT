import Foundation
import UIKit
import Combine
import OSLog

/// Service that handles the "Verify & Share" flow
/// Only called when user explicitly chooses to verify a capture (photo or video)
@MainActor
final class VerificationService: ObservableObject {
    
    // MARK: - Singleton
    
    static let shared = VerificationService()
    
    // MARK: - Published State
    
    @Published private(set) var isVerifying = false
    @Published private(set) var currentVerificationId: String?
    @Published private(set) var verificationHint: String?
    
    // MARK: - Properties
    
    private let apiClient = APIClient.shared
    private let captureStore = LocalCaptureStore.shared
    private let signingService = CaptureSigningService.shared
    private let deviceService = DeviceService.shared
    private var didRetryFreshAppAttestEnrollment = false
    private var didRetryFreshUploadAssertion = false
    private var verificationHintSequence: [VerificationHintStage] = []
    private var currentVerificationHintIndex = 0
    private var pendingVerificationHintIndex: Int?
    private var verificationHintShownAt = Date()
    private var verificationHintTask: Task<Void, Never>?
    private let logger = Logger(
        subsystem: Bundle.main.bundleIdentifier ?? "ltd.proveitapp.ios",
        category: "verification"
    )
    
    // MARK: - Initialization
    
    private init() {}
    
    // MARK: - Public Methods
    
    /// Verify and upload a local capture (photo or video)
    /// This is the main entry point for the "Verify & Share" action
    func verifyCapture(_ capture: LocalCapture, showAttribution: Bool = false) async throws -> VerifyShareResult {
        guard capture.status == .local else {
            throw VerificationError.alreadyVerified
        }
        
        // Wait for file persistence and any deferred scene analysis so the
        // faster capture UI does not upload incomplete verification metadata.
        await captureStore.waitForCaptureProcessing(captureId: capture.id)
        
        // Load file data (works for both photos and videos)
        guard let fileData = captureStore.getFileData(for: capture) else {
            throw VerificationError.fileNotFound
        }
        
        isVerifying = true
        currentVerificationId = capture.id
        beginVerificationHints()
        
        defer {
            isVerifying = false
            currentVerificationId = nil
            didRetryFreshAppAttestEnrollment = false
            didRetryFreshUploadAssertion = false
            finishVerificationHints()
        }
        
        // 1. Update local status to verifying
        captureStore.updateCaptureStatus(id: capture.id, status: .verifying)
        
        do {
            logger.info(
                "verify_start captureId=\(capture.id, privacy: .public) mediaType=\(capture.mediaType.rawValue, privacy: .public) fileSize=\(capture.fileSize, privacy: .public) bundleId=\(AppConfiguration.bundleIdentifier, privacy: .public) appVersion=\(AppConfiguration.appVersion, privacy: .public) build=\(AppConfiguration.buildNumber, privacy: .public)"
            )
            requestVerificationHint(.authenticatingDevice)
            let deviceInfo = try await ensureDeviceEnrollment()
            logger.info(
                "verify_device_ready captureId=\(capture.id, privacy: .public) deviceId=\(deviceInfo.deviceId, privacy: .public) attestKeyPresent=\(AppAttestService.shared.keyId != nil, privacy: .public) localIsAttested=\(AppAttestService.shared.isAttested, privacy: .public)"
            )

            // 2. Calculate hash locally
            let localHash = captureStore.calculateHash(for: capture)
            
            // 3. Sign the capture (ECDSA P-256 over metadata)
            requestVerificationHint(.signingCapture)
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
            logger.info(
                "verify_assertion_ready captureId=\(capture.id, privacy: .public) payloadBytes=\(metadataForAssertion.count, privacy: .public) assertionBytes=\(assertionData.count, privacy: .public)"
            )
            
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
            let additionalFieldKeys = fields.keys.sorted().joined(separator: ",")
            logger.info(
                "verify_upload_start captureId=\(capture.id, privacy: .public) fileName=\(fileName, privacy: .public) mimeType=\(mimeType, privacy: .public) additionalFields=\(additionalFieldKeys, privacy: .public)"
            )
            requestVerificationHint(.uploadingSecurely)
            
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
            let failureReason = response.failureReason ?? "none"
            logger.info(
                "verify_upload_response captureId=\(capture.id, privacy: .public) verificationId=\(response.capture.id, privacy: .public) status=\(response.capture.verificationStatus.rawValue, privacy: .public) failureReason=\(failureReason, privacy: .public)"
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
                wordCode: response.capture.wordCode,
                wordCodeVersion: response.capture.wordCodeVersion,
                remoteUrl: response.capture.fileUrl
            )
            AuthManager.shared.recordVerifiedCapture(
                mediaType: capture.mediaType,
                duration: capture.duration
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
            
        } catch let apiError as APIError {
            if case .conflict(_, let response) = apiError, let quota = response?.quota {
                await AuthManager.shared.refreshUserProfile(force: true)
                captureStore.updateCaptureStatus(id: capture.id, status: .local)
                throw VerificationError.uploadFailed(formatQuotaLimitMessage(from: quota))
            }

            logger.error(
                "verify_failed captureId=\(capture.id, privacy: .public) error=\(String(describing: apiError), privacy: .public)"
            )
            captureStore.updateCaptureStatus(id: capture.id, status: .local)
            throw apiError
        } catch {
            logger.error(
                "verify_failed captureId=\(capture.id, privacy: .public) error=\(String(describing: error), privacy: .public)"
            )
            // Revert status on failure
            captureStore.updateCaptureStatus(id: capture.id, status: .local)
            throw error
        }
    }

    private func ensureDeviceEnrollment() async throws -> DeviceInfo {
        logger.info(
            "device_enrollment_start supported=\(AppAttestService.shared.isSupported, privacy: .public) keyPresent=\(AppAttestService.shared.keyId != nil, privacy: .public) localIsAttested=\(AppAttestService.shared.isAttested, privacy: .public)"
        )
        do {
            return try await performDeviceEnrollment()
        } catch VerificationError.deviceAttestationFailed {
            guard !didRetryFreshAppAttestEnrollment else {
                logger.error("device_enrollment_retry_exhausted")
                throw VerificationError.deviceAttestationFailed
            }

            didRetryFreshAppAttestEnrollment = true
            logger.error("device_enrollment_retry_resetting_local_state")
            AppAttestService.shared.reset()

            return try await performDeviceEnrollment()
        }
    }

    private func performDeviceEnrollment() async throws -> DeviceInfo {
        guard #available(iOS 14.0, *) else {
            logger.error("device_enrollment_unavailable_ios_version")
            throw VerificationError.deviceAttestationFailed
        }

        guard AppAttestService.shared.isSupported else {
            logger.error("device_enrollment_not_supported")
            throw VerificationError.deviceAttestationFailed
        }

        _ = try await deviceService.setupAppAttest()
        let deviceInfo = deviceService.getDeviceInfo()
        logger.info(
            "device_registration_start deviceId=\(deviceInfo.deviceId, privacy: .public) bundleId=\(AppConfiguration.bundleIdentifier, privacy: .public) appVersion=\(deviceInfo.appVersion, privacy: .public) build=\(deviceInfo.buildNumber, privacy: .public) keyIdPresent=\(deviceInfo.attestKeyId != nil, privacy: .public)"
        )

        let response: DeviceRegistrationResponse
        do {
            response = try await apiClient.request(
                .registerDevice(deviceInfo: deviceInfo),
                responseType: DeviceRegistrationResponse.self
            )
            logger.info(
                "device_registration_response deviceId=\(deviceInfo.deviceId, privacy: .public) challengePresent=\(response.attestChallenge != nil, privacy: .public)"
            )
        } catch {
            logger.error(
                "device_registration_failed deviceId=\(deviceInfo.deviceId, privacy: .public) error=\(String(describing: error), privacy: .public)"
            )
            throw VerificationError.deviceRegistrationFailed
        }

        if let challenge = response.attestChallenge {
            do {
                logger.info(
                    "device_attestation_start deviceId=\(deviceInfo.deviceId, privacy: .public) challengeLength=\(challenge.count, privacy: .public)"
                )
                let attestation = try await deviceService.performAttestation(challenge: challenge)
                _ = try await apiClient.request(
                    .submitAttestation(
                        deviceId: deviceInfo.deviceId,
                        attestation: attestation.base64EncodedString(),
                        keyId: AppAttestService.shared.keyId ?? ""
                    ),
                    responseType: AttestationResponse.self
                )
                logger.info(
                    "device_attestation_success deviceId=\(deviceInfo.deviceId, privacy: .public) attestationBytes=\(attestation.count, privacy: .public)"
                )
            } catch {
                logger.error(
                    "device_attestation_failed deviceId=\(deviceInfo.deviceId, privacy: .public) error=\(String(describing: error), privacy: .public)"
                )
                throw VerificationError.deviceAttestationFailed
            }
        }

        guard AppAttestService.shared.isAttested else {
            logger.error("device_enrollment_missing_local_attested_marker deviceId=\(deviceInfo.deviceId, privacy: .public)")
            throw VerificationError.deviceAttestationFailed
        }

        logger.info(
            "device_enrollment_complete deviceId=\(deviceInfo.deviceId, privacy: .public) keyIdPresent=\(AppAttestService.shared.keyId != nil, privacy: .public) localIsAttested=\(AppAttestService.shared.isAttested, privacy: .public)"
        )
        return deviceInfo
    }

    private func generateRequiredUploadAssertion(metadata: Data) async throws -> Data {
        guard #available(iOS 14.0, *) else {
            logger.error("upload_assertion_unavailable_ios_version")
            throw VerificationError.deviceAttestationFailed
        }

        do {
            logger.info(
                "upload_assertion_start keyPresent=\(AppAttestService.shared.keyId != nil, privacy: .public) localIsAttested=\(AppAttestService.shared.isAttested, privacy: .public) metadataBytes=\(metadata.count, privacy: .public)"
            )
            return try await deviceService.generateUploadAssertion(metadata: metadata)
        } catch {
            guard !didRetryFreshUploadAssertion else {
                logger.error(
                    "upload_assertion_retry_exhausted error=\(String(describing: error), privacy: .public)"
                )
                throw VerificationError.deviceAttestationFailed
            }

            didRetryFreshUploadAssertion = true
            logger.error(
                "upload_assertion_failed_resetting_local_state error=\(String(describing: error), privacy: .public)"
            )
            AppAttestService.shared.reset()
            _ = try await ensureDeviceEnrollment()

            do {
                let assertion = try await deviceService.generateUploadAssertion(metadata: metadata)
                logger.info("upload_assertion_retry_success assertionBytes=\(assertion.count, privacy: .public)")
                return assertion
            } catch {
                logger.error(
                    "upload_assertion_retry_failed error=\(String(describing: error), privacy: .public)"
                )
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
              let wordCode = capture.wordCode else { return nil }

        let verifyURL = getShareableLink(for: capture)
        let shareTitle = "\(wordCode) — Verified by ProveIT"

        if capture.isVideo {
            guard let videoURL = captureStore.getVideoURL(for: capture) else { return nil }
            do {
                let watermarkedURL = try await VideoWatermarkRenderer.watermarkVideo(
                    sourceURL: videoURL,
                    wordCode: wordCode
                )
                return ShareContent(title: shareTitle, text: "Verified by ProveIT", url: verifyURL, videoURL: watermarkedURL)
            } catch {
                #if DEBUG
                print("Video watermarking failed: \(error.localizedDescription). Sharing original.")
                #endif
                return ShareContent(title: shareTitle, text: "Verified by ProveIT", url: verifyURL, videoURL: videoURL)
            }
        } else {
            guard let originalImage = captureStore.getImage(for: capture) else { return nil }
            let watermarkedImage = WatermarkRenderer.watermark(image: originalImage, wordCode: wordCode)
            return ShareContent(title: shareTitle, text: "Verified by ProveIT", url: verifyURL, image: watermarkedImage)
        }
    }
    
    /// Get the three-word code for a verified capture
    func getWordCode(for capture: LocalCapture) -> String? {
        capture.wordCode
    }

    private func formatQuotaLimitMessage(from quota: QuotaErrorResponse) -> String {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short

        let hours = quota.retryAfterSeconds / 3_600
        let minutes = (quota.retryAfterSeconds % 3_600) / 60
        let relativeDelay: String
        if quota.retryAfterSeconds >= 86_400 {
            let days = quota.retryAfterSeconds / 86_400
            let remainingHours = (quota.retryAfterSeconds % 86_400) / 3_600
            relativeDelay = remainingHours > 0 ? "\(days)d \(remainingHours)h" : "\(days)d"
        } else if hours > 0 {
            relativeDelay = minutes > 0 ? "\(hours)h \(minutes)m" : "\(hours)h"
        } else {
            relativeDelay = "\(max(1, minutes))m"
        }

        if quota.limitKind == "duration",
           let usedDurationSeconds = quota.usedDurationSeconds,
           let durationLimitSeconds = quota.durationLimitSeconds {
            return "You've already used \(usedDurationSeconds)s of \(durationLimitSeconds)s of verified video time in the last \(quota.windowDays) days. You can verify again on \(formatter.string(from: quota.nextResetAt)) (in \(relativeDelay))."
        }

        return "You've already verified \(quota.limit) \(quota.mediaType)\(quota.limit == 1 ? "" : "s") in the last \(quota.windowDays) days. You can verify again on \(formatter.string(from: quota.nextResetAt)) (in \(relativeDelay))."
    }

    private func beginVerificationHints() {
        verificationHintSequence = VerificationHintStage.allCases
        currentVerificationHintIndex = 0
        pendingVerificationHintIndex = nil
        setVerificationHint(at: 0)
    }

    private func finishVerificationHints() {
        verificationHintTask?.cancel()
        verificationHintTask = nil
        verificationHintSequence = []
        pendingVerificationHintIndex = nil
        verificationHint = nil
    }

    private func requestVerificationHint(_ stage: VerificationHintStage) {
        guard let targetIndex = verificationHintSequence.firstIndex(of: stage) else { return }
        pendingVerificationHintIndex = max(pendingVerificationHintIndex ?? currentVerificationHintIndex, targetIndex)
        scheduleVerificationHintAdvance()
    }

    private func setVerificationHint(at index: Int) {
        guard verificationHintSequence.indices.contains(index) else { return }
        currentVerificationHintIndex = index
        verificationHint = verificationHintSequence[index].message
        verificationHintShownAt = Date()
        if verificationHintSequence[index].allowsAutomaticAdvance {
            scheduleAutomaticVerificationHintAdvance()
        } else {
            verificationHintTask?.cancel()
            verificationHintTask = nil
        }
    }

    private func scheduleVerificationHintAdvance() {
        verificationHintTask?.cancel()

        let elapsed = Date().timeIntervalSince(verificationHintShownAt)
        let remainingDelay = max(0, VerificationHintTiming.minimumDisplaySeconds - elapsed)

        verificationHintTask = Task { [weak self] in
            if remainingDelay > 0 {
                try? await Task.sleep(nanoseconds: Self.nanoseconds(for: remainingDelay))
            }

            await MainActor.run {
                guard let self else { return }
                let targetIndex = self.pendingVerificationHintIndex
                self.pendingVerificationHintIndex = nil

                if let targetIndex, targetIndex > self.currentVerificationHintIndex {
                    self.setVerificationHint(at: targetIndex)
                } else {
                    self.scheduleAutomaticVerificationHintAdvance()
                }
            }
        }
    }

    private func scheduleAutomaticVerificationHintAdvance() {
        verificationHintTask?.cancel()

        let scheduledIndex = currentVerificationHintIndex
        verificationHintTask = Task { [weak self] in
            try? await Task.sleep(
                nanoseconds: Self.nanoseconds(for: VerificationHintTiming.maximumDisplaySeconds)
            )

            await MainActor.run {
                guard let self else { return }
                guard self.pendingVerificationHintIndex == nil else { return }
                guard self.currentVerificationHintIndex == scheduledIndex else { return }

                let nextIndex = min(
                    scheduledIndex + 1,
                    self.verificationHintSequence.count - 1
                )
                guard nextIndex != scheduledIndex else { return }

                self.setVerificationHint(at: nextIndex)
            }
        }
    }

    private static func nanoseconds(for seconds: TimeInterval) -> UInt64 {
        UInt64(max(0, seconds) * 1_000_000_000)
    }
}

private enum VerificationHintStage: CaseIterable {
    case preparingCapture
    case authenticatingDevice
    case signingCapture
    case uploadingSecurely
    case runningVerificationChecks
    case signingProvenance
    case finalizingProofRecord

    var message: String {
        switch self {
        case .preparingCapture:
            return "Preparing capture"
        case .authenticatingDevice:
            return "Authenticating device"
        case .signingCapture:
            return "Signing capture"
        case .uploadingSecurely:
            return "Uploading securely"
        case .runningVerificationChecks:
            return "Running verification checks"
        case .signingProvenance:
            return "Signing provenance"
        case .finalizingProofRecord:
            return "Finalizing proof record"
        }
    }

    var allowsAutomaticAdvance: Bool {
        switch self {
        case .preparingCapture, .authenticatingDevice, .signingCapture:
            return false
        case .uploadingSecurely, .runningVerificationChecks, .signingProvenance, .finalizingProofRecord:
            return true
        }
    }
}

private enum VerificationHintTiming {
    static let minimumDisplaySeconds: TimeInterval = 1.6
    static let maximumDisplaySeconds: TimeInterval = 4.5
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
        let wordCode: String
        let wordCodeVersion: Int
        let fileUrl: String
        let verificationStatus: VerificationStatus
    }

    struct C2PAInfo: Codable {
        let enabled: Bool
        let warning: String?
    }

    struct VerificationCheck: Codable {
        let name: String
        let passed: Bool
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
    let title: String?
    let text: String?
    let url: URL?
    let image: UIImage?
    let videoURL: URL?
    
    init(title: String? = nil, text: String? = nil, url: URL? = nil, image: UIImage? = nil, videoURL: URL? = nil) {
        self.title = title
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
