import AVFoundation
import Accelerate

enum DepthCapability: String, Codable {
    case lidar
    case stereo
    case none
}

struct SceneAnalysis: Codable {
    let depthCapability: DepthCapability
    let depthVariance: Float
    let depthEntropy: Float
    let flatSurfaceRatio: Float
    let moireScore: Float
    let moireDetected: Bool
    let screenDetected: Bool
    let confidence: Float
    
    /// Merge depth-only analysis with a moiré result.
    /// When depth shows a real 3D scene (high variance), moiré alone can't override.
    /// Both signals must agree, or depth must independently detect a screen.
    func withMoire(_ moire: MoireResult) -> SceneAnalysis {
        let depthSaysScreen = screenDetected
        let depthSaysReal = depthVariance > 0.10
        
        // If depth confirms a real 3D scene, moiré alone is a false positive
        let combinedScreen: Bool
        if depthSaysScreen {
            combinedScreen = true
        } else if depthSaysReal {
            combinedScreen = false
        } else {
            combinedScreen = moire.moireDetected
        }
        
        return SceneAnalysis(
            depthCapability: depthCapability,
            depthVariance: depthVariance,
            depthEntropy: depthEntropy,
            flatSurfaceRatio: flatSurfaceRatio,
            moireScore: moire.moireScore,
            moireDetected: moire.moireDetected,
            screenDetected: combinedScreen,
            confidence: confidence
        )
    }
    
    /// Create from moiré-only analysis (no depth data available)
    static func moireOnly(_ moire: MoireResult) -> SceneAnalysis {
        SceneAnalysis(
            depthCapability: .none,
            depthVariance: 0, depthEntropy: 0, flatSurfaceRatio: 0,
            moireScore: moire.moireScore,
            moireDetected: moire.moireDetected,
            screenDetected: moire.moireDetected,
            confidence: moire.moireDetected ? 0.5 : 0
        )
    }
}

final class DepthAnalyzer {
    
    static let shared = DepthAnalyzer()
    
    private let analysisQueue = DispatchQueue(label: "com.proveit.depth.analysis", qos: .userInitiated)
    
    private init() {}
    
    // MARK: - Device Capability
    
    static func detectCapability(for device: AVCaptureDevice) -> DepthCapability {
        let hasLiDAR = device.deviceType == .builtInLiDARDepthCamera
            || AVCaptureDevice.default(.builtInLiDARDepthCamera, for: .video, position: device.position) != nil
        
        if hasLiDAR { return .lidar }
        
        let isDualOrTriple = device.deviceType == .builtInTripleCamera
            || device.deviceType == .builtInDualWideCamera
            || device.deviceType == .builtInDualCamera
        
        if isDualOrTriple { return .stereo }
        
        return .none
    }
    
    // MARK: - Depth Analysis
    
    func analyze(depthData: AVDepthData, capability: DepthCapability) -> SceneAnalysis {
        let converted = depthData.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
        let depthMap = converted.depthDataMap
        
        CVPixelBufferLockBaseAddress(depthMap, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(depthMap, .readOnly) }
        
        let width = CVPixelBufferGetWidth(depthMap)
        let height = CVPixelBufferGetHeight(depthMap)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(depthMap)
        
        guard let baseAddress = CVPixelBufferGetBaseAddress(depthMap) else {
            return SceneAnalysis(
                depthCapability: capability,
                depthVariance: 0, depthEntropy: 0, flatSurfaceRatio: 0,
                moireScore: 0, moireDetected: false,
                screenDetected: false, confidence: 0
            )
        }
        
        let floatBuffer = baseAddress.assumingMemoryBound(to: Float.self)
        let strideFloats = bytesPerRow / MemoryLayout<Float>.size
        
        var validDepths: [Float] = []
        validDepths.reserveCapacity(width * height)
        
        for y in 0..<height {
            for x in 0..<width {
                let value = floatBuffer[y * strideFloats + x]
                if value.isFinite && value > 0 {
                    validDepths.append(value)
                }
            }
        }
        
        guard validDepths.count > 100 else {
            return SceneAnalysis(
                depthCapability: capability,
                depthVariance: 0, depthEntropy: 0, flatSurfaceRatio: 0,
                moireScore: 0, moireDetected: false,
                screenDetected: false, confidence: 0
            )
        }
        
        let variance = computeVariance(validDepths)
        let entropy = computeEntropy(validDepths, binCount: 64)
        let flatRatio = computeFlatSurfaceRatio(validDepths, bandWidth: 0.15)
        
        // Screen detection uses only variance and flat ratio.
        // Entropy is unreliable because fixed-bin-count histograms over
        // a narrow depth range inflate entropy due to sensor noise.
        let screenDetected = flatRatio > 0.60 && variance < 0.05
        
        let normalizedVariance = min(variance / 10.0, 1.0)
        let confidence: Float
        if capability == .lidar {
            confidence = min(1.0, flatRatio * 0.6 + (1.0 - normalizedVariance) * 0.4)
        } else {
            confidence = min(1.0, flatRatio * 0.5 + (1.0 - normalizedVariance) * 0.3) * 0.7
        }
        
        return SceneAnalysis(
            depthCapability: capability,
            depthVariance: variance,
            depthEntropy: entropy,
            flatSurfaceRatio: flatRatio,
            moireScore: 0,
            moireDetected: false,
            screenDetected: screenDetected,
            confidence: confidence
        )
    }
    
    // MARK: - Statistical Helpers
    
    private func computeVariance(_ values: [Float]) -> Float {
        let count = Float(values.count)
        var mean: Float = 0
        vDSP_meanv(values, 1, &mean, vDSP_Length(values.count))
        
        var sumSquaredDiff: Float = 0
        var shifted = values.map { $0 - mean }
        vDSP_dotpr(&shifted, 1, &shifted, 1, &sumSquaredDiff, vDSP_Length(values.count))
        
        return sumSquaredDiff / count
    }
    
    private func computeEntropy(_ values: [Float], binCount: Int) -> Float {
        guard let minVal = values.min(), let maxVal = values.max(), maxVal > minVal else {
            return 0
        }
        
        let range = maxVal - minVal
        var histogram = [Int](repeating: 0, count: binCount)
        
        for v in values {
            let bin = min(Int(Float(binCount) * (v - minVal) / range), binCount - 1)
            histogram[bin] += 1
        }
        
        let total = Float(values.count)
        var entropy: Float = 0
        
        for count in histogram where count > 0 {
            let p = Float(count) / total
            entropy -= p * log2(p)
        }
        
        return entropy
    }
    
    /// Fraction of pixels whose depth falls within a narrow band around the mode
    private func computeFlatSurfaceRatio(_ values: [Float], bandWidth: Float) -> Float {
        guard let minVal = values.min(), let maxVal = values.max(), maxVal > minVal else {
            return 1.0
        }
        
        let binCount = 128
        let range = maxVal - minVal
        var histogram = [Int](repeating: 0, count: binCount)
        
        for v in values {
            let bin = min(Int(Float(binCount) * (v - minVal) / range), binCount - 1)
            histogram[bin] += 1
        }
        
        guard let modeBin = histogram.indices.max(by: { histogram[$0] < histogram[$1] }) else {
            return 0
        }
        
        let modeDepth = minVal + (Float(modeBin) + 0.5) * range / Float(binCount)
        let inBand = values.filter { abs($0 - modeDepth) <= bandWidth }.count
        
        return Float(inBand) / Float(values.count)
    }
}
