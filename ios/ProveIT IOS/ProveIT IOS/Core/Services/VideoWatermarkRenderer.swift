import AVFoundation
import UIKit
import CoreImage

/// Renders a visual watermark onto video files using AVFoundation composition.
/// Exports a new video file with the watermark burned in, suitable for sharing.
final class VideoWatermarkRenderer {
    
    // MARK: - Errors
    
    enum WatermarkError: LocalizedError {
        case invalidAsset
        case noVideoTrack
        case exportFailed(String)
        case exportCancelled
        
        var errorDescription: String? {
            switch self {
            case .invalidAsset: return "Could not load video asset"
            case .noVideoTrack: return "Video has no video track"
            case .exportFailed(let reason): return "Video export failed: \(reason)"
            case .exportCancelled: return "Video export was cancelled"
            }
        }
    }
    
    // MARK: - Public API
    
    /// Create a watermarked copy of a video file
    /// - Parameters:
    ///   - sourceURL: URL of the original video file
    ///   - hash: The SHA-256 hash string for generating the word code
    /// - Returns: URL of the watermarked video file (in temp directory)
    static func watermarkVideo(sourceURL: URL, hash: String) async throws -> URL {
        let asset = AVURLAsset(url: sourceURL)
        
        // Load tracks
        let videoTracks = try await asset.loadTracks(withMediaType: .video)
        guard let videoTrack = videoTracks.first else {
            throw WatermarkError.noVideoTrack
        }
        
        let duration = try await asset.load(.duration)
        let naturalSize = try await videoTrack.load(.naturalSize)
        let preferredTransform = try await videoTrack.load(.preferredTransform)
        
        // Account for video orientation
        let videoSize = calculateVideoSize(naturalSize: naturalSize, transform: preferredTransform)
        
        // Create composition
        let composition = AVMutableComposition()
        
        // Add video track
        guard let compositionVideoTrack = composition.addMutableTrack(
            withMediaType: .video,
            preferredTrackID: kCMPersistentTrackID_Invalid
        ) else {
            throw WatermarkError.exportFailed("Could not create video track")
        }
        
        let timeRange = CMTimeRange(start: .zero, duration: duration)
        try compositionVideoTrack.insertTimeRange(timeRange, of: videoTrack, at: .zero)
        compositionVideoTrack.preferredTransform = preferredTransform
        
        // Add audio track if present
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        if let audioTrack = audioTracks.first {
            if let compositionAudioTrack = composition.addMutableTrack(
                withMediaType: .audio,
                preferredTrackID: kCMPersistentTrackID_Invalid
            ) {
                try compositionAudioTrack.insertTimeRange(timeRange, of: audioTrack, at: .zero)
            }
        }
        
        // Create watermark overlay layer
        let watermarkLayer = createWatermarkLayer(videoSize: videoSize, hash: hash)
        
        // Build video composition with overlay
        let videoComposition = AVMutableVideoComposition()
        videoComposition.renderSize = videoSize
        videoComposition.frameDuration = CMTime(value: 1, timescale: 30)
        
        // Parent layer contains the video layer and the overlay
        let parentLayer = CALayer()
        parentLayer.frame = CGRect(origin: .zero, size: videoSize)
        
        let videoLayer = CALayer()
        videoLayer.frame = CGRect(origin: .zero, size: videoSize)
        
        parentLayer.addSublayer(videoLayer)
        parentLayer.addSublayer(watermarkLayer)
        
        videoComposition.animationTool = AVVideoCompositionCoreAnimationTool(
            postProcessingAsVideoLayer: videoLayer,
            in: parentLayer
        )
        
        // Create instruction for the full duration
        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = timeRange
        
        let layerInstruction = AVMutableVideoCompositionLayerInstruction(assetTrack: compositionVideoTrack)
        layerInstruction.setTransform(preferredTransform, at: .zero)
        instruction.layerInstructions = [layerInstruction]
        
        videoComposition.instructions = [instruction]
        
        // Export
        let outputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("proveit_watermarked_\(UUID().uuidString).mp4")
        
        // Clean up any existing file at that path
        try? FileManager.default.removeItem(at: outputURL)
        
        guard let exportSession = AVAssetExportSession(
            asset: composition,
            presetName: AVAssetExportPresetHighestQuality
        ) else {
            throw WatermarkError.exportFailed("Could not create export session")
        }
        
        exportSession.videoComposition = videoComposition
        exportSession.outputURL = outputURL
        exportSession.outputFileType = .mp4
        exportSession.shouldOptimizeForNetworkUse = true
        
        await exportSession.export()
        
        switch exportSession.status {
        case .completed:
            return outputURL
        case .cancelled:
            throw WatermarkError.exportCancelled
        case .failed:
            throw WatermarkError.exportFailed(exportSession.error?.localizedDescription ?? "Unknown error")
        default:
            throw WatermarkError.exportFailed("Unexpected export status: \(exportSession.status.rawValue)")
        }
    }
    
    // MARK: - Private Helpers
    
    /// Calculate the actual displayed video size accounting for rotation
    private static func calculateVideoSize(naturalSize: CGSize, transform: CGAffineTransform) -> CGSize {
        let rect = CGRect(origin: .zero, size: naturalSize).applying(transform)
        return CGSize(width: abs(rect.width), height: abs(rect.height))
    }
    
    /// Create the watermark CALayer to overlay on the video.
    /// Shows: shield icon + three-word code + proveit-app.com
    private static func createWatermarkLayer(videoSize: CGSize, hash: String) -> CALayer {
        let wordCode = HashWordMapper.threeWordCode(from: hash)
        let urlString = "proveit-app.com"
        
        // Scale factors relative to video size
        let baseFontSize = videoSize.width * 0.028
        let padding = videoSize.width * 0.02
        let badgePadH = baseFontSize * 0.6
        let badgePadV = baseFontSize * 0.45
        let lineGap = baseFontSize * 0.15
        let iconSize = baseFontSize * 2.0
        let iconSpace = baseFontSize * 2.4
        
        // Fonts
        let wordFont = UIFont.systemFont(ofSize: baseFontSize, weight: .bold)
        let urlFont = UIFont.systemFont(ofSize: baseFontSize * 0.75, weight: .semibold)
        
        // Measure text
        let wordSize = (wordCode as NSString).size(withAttributes: [.font: wordFont])
        let urlSize = (urlString as NSString).size(withAttributes: [.font: urlFont])
        
        let textWidth = max(wordSize.width, urlSize.width)
        let badgeWidth = textWidth + iconSpace + badgePadH * 2
        let badgeHeight = badgePadV * 2 + wordSize.height + lineGap + urlSize.height
        
        // Badge position (bottom-right, Core Animation coordinate system = origin at bottom-left)
        let badgeX = videoSize.width - badgeWidth - padding
        let badgeY = padding
        
        // Badge background layer
        let badgeLayer = CALayer()
        badgeLayer.frame = CGRect(x: badgeX, y: badgeY, width: badgeWidth, height: badgeHeight)
        badgeLayer.backgroundColor = UIColor.black.withAlphaComponent(0.55).cgColor
        badgeLayer.cornerRadius = 8 * (videoSize.width / 400)
        badgeLayer.masksToBounds = true
        
        // App icon layer (vertically centered in badge, with rounded corners)
        let iconImage: UIImage = UIImage(named: "AppIconImage")
            ?? WatermarkRenderer.renderShieldImage(size: CGSize(width: iconSize, height: iconSize))
        let iconLayer = CALayer()
        iconLayer.frame = CGRect(
            x: badgePadH,
            y: (badgeHeight - iconSize) / 2,
            width: iconSize,
            height: iconSize
        )
        iconLayer.contents = iconImage.cgImage
        iconLayer.contentsGravity = .resizeAspect
        iconLayer.cornerRadius = iconSize * 0.22
        iconLayer.masksToBounds = true
        badgeLayer.addSublayer(iconLayer)
        
        // Text layers (CA coordinates: y increases upward)
        let textX = badgePadH + iconSpace
        var textY = badgeHeight - badgePadV
        
        // Word code text
        textY -= wordSize.height
        let wordLayer = createTextLayer(
            text: wordCode,
            font: wordFont,
            color: .white,
            frame: CGRect(x: textX, y: textY, width: textWidth, height: wordSize.height)
        )
        badgeLayer.addSublayer(wordLayer)
        
        // URL text
        textY -= lineGap + urlSize.height
        let urlLayer = createTextLayer(
            text: urlString,
            font: urlFont,
            color: .white,
            frame: CGRect(x: textX, y: textY, width: textWidth, height: urlSize.height)
        )
        badgeLayer.addSublayer(urlLayer)
        
        // Container layer spanning full video
        let overlayLayer = CALayer()
        overlayLayer.frame = CGRect(origin: .zero, size: videoSize)
        overlayLayer.addSublayer(badgeLayer)
        
        return overlayLayer
    }
    
    /// Create a CATextLayer with proper configuration
    private static func createTextLayer(text: String, font: UIFont, color: UIColor, frame: CGRect) -> CATextLayer {
        let layer = CATextLayer()
        layer.string = text
        layer.font = font
        layer.fontSize = font.pointSize
        layer.foregroundColor = color.cgColor
        layer.frame = frame
        layer.alignmentMode = .left
        layer.isWrapped = false
        layer.truncationMode = .end
        layer.contentsScale = UIScreen.main.scale
        layer.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
        return layer
    }
    
    /// Clean up temporary watermarked video files
    static func cleanupTemporaryFiles() {
        let tempDir = FileManager.default.temporaryDirectory
        guard let files = try? FileManager.default.contentsOfDirectory(
            at: tempDir,
            includingPropertiesForKeys: nil
        ) else { return }
        
        for file in files where file.lastPathComponent.hasPrefix("proveit_watermarked_") {
            try? FileManager.default.removeItem(at: file)
        }
    }
}
