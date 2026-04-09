import UIKit
import Accelerate
import ImageIO
import AVFoundation

struct MoireResult: Codable {
    let moireScore: Float
    let moireDetected: Bool
    let patchesAnalyzed: Int
}

final class MoireAnalyzer {
    
    static let shared = MoireAnalyzer()
    
    private static let patchSize = 256
    private static let moireThreshold: Float = 0.40
    
    private let log2n: vDSP_Length
    private let fftSetup: FFTSetup
    
    private init() {
        let n = MoireAnalyzer.patchSize
        log2n = vDSP_Length(log2(Double(n)))
        fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2))!
    }
    
    deinit {
        vDSP_destroy_fftsetup(fftSetup)
    }
    
    // MARK: - Public API
    
    /// Analyze a video for moiré by extracting a frame near the start.
    /// Uses the raw CGImage directly to avoid JPEG block artifacts that cause false positives.
    func analyzeVideo(at url: URL) -> MoireResult {
        let asset = AVAsset(url: url)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1024, height: 1024)
        
        let time = CMTime(seconds: 0.5, preferredTimescale: 600)
        guard let cgImage = try? generator.copyCGImage(at: time, actualTime: nil) else {
            return MoireResult(moireScore: 0, moireDetected: false, patchesAnalyzed: 0)
        }
        
        return analyze(cgImage: cgImage)
    }
    
    func analyze(imageData: Data) -> MoireResult {
        guard let grayscale = extractGrayscale(from: imageData) else {
            return MoireResult(moireScore: 0, moireDetected: false, patchesAnalyzed: 0)
        }
        return analyzeGrayscale(grayscale)
    }
    
    func analyze(cgImage: CGImage) -> MoireResult {
        guard let grayscale = extractGrayscale(from: cgImage) else {
            return MoireResult(moireScore: 0, moireDetected: false, patchesAnalyzed: 0)
        }
        return analyzeGrayscale(grayscale)
    }
    
    private func analyzeGrayscale(_ grayscale: (width: Int, height: Int, pixels: [Float])) -> MoireResult {
        let (width, height, pixels) = grayscale
        let n = MoireAnalyzer.patchSize
        
        guard width >= n && height >= n else {
            return MoireResult(moireScore: 0, moireDetected: false, patchesAnalyzed: 0)
        }
        
        let patches = extractPatchOffsets(imageWidth: width, imageHeight: height, patchSize: n)
        
        guard !patches.isEmpty else {
            return MoireResult(moireScore: 0, moireDetected: false, patchesAnalyzed: 0)
        }
        
        var scores: [Float] = []
        let hannWindow = makeHannWindow(size: n)
        
        for (px, py) in patches {
            var patch = extractPatch(from: pixels, imageWidth: width, x: px, y: py, size: n)
            applyWindow2D(&patch, window: hannWindow, size: n)
            let score = computeMoireScore(patch: patch, size: n)
            scores.append(score)
        }
        
        let avgScore = scores.reduce(0, +) / Float(scores.count)
        let maxScore = scores.max() ?? 0
        let finalScore = avgScore * 0.4 + maxScore * 0.6
        
        return MoireResult(
            moireScore: finalScore,
            moireDetected: finalScore > MoireAnalyzer.moireThreshold,
            patchesAnalyzed: patches.count
        )
    }
    
    // MARK: - FFT Analysis
    
    private func computeMoireScore(patch: [Float], size n: Int) -> Float {
        let halfN = n / 2
        var avgMagnitude = [Float](repeating: 0, count: halfN)
        
        // Row-wise 1D real FFTs
        for row in 0..<n {
            let rowMag = realFFTMagnitude(Array(patch[row * n ..< (row + 1) * n]))
            vDSP_vadd(avgMagnitude, 1, rowMag, 1, &avgMagnitude, 1, vDSP_Length(halfN))
        }
        
        // Column-wise 1D real FFTs
        for col in 0..<n {
            var column = [Float](repeating: 0, count: n)
            for row in 0..<n { column[row] = patch[row * n + col] }
            let colMag = realFFTMagnitude(column)
            vDSP_vadd(avgMagnitude, 1, colMag, 1, &avgMagnitude, 1, vDSP_Length(halfN))
        }
        
        // Normalize by total number of 1D transforms (rows + columns)
        var divisor = Float(2 * n)
        vDSP_vsdiv(avgMagnitude, 1, &divisor, &avgMagnitude, 1, vDSP_Length(halfN))
        
        // Skip DC and very low frequencies (bins 0..4)
        let skipBins = 5
        guard halfN > skipBins else { return 0 }
        
        // Zero out bins that correspond to JPEG/H.264 8x8 and 16x16 block artifacts.
        // For a 256-sample FFT: bin k represents frequency k/256 cycles/pixel.
        // 8-pixel blocks -> period 8 -> bin 32; 16-pixel blocks -> bin 16.
        // Suppress these and their immediate neighbors to avoid codec false positives.
        let artifactBins: Set<Int> = [15, 16, 17, 31, 32, 33]
        for bin in artifactBins where bin < halfN {
            avgMagnitude[bin] = 0
        }
        
        let analysisData = Array(avgMagnitude[skipBins..<halfN])
        let analysisCount = vDSP_Length(analysisData.count)
        
        var mean: Float = 0
        vDSP_meanv(analysisData, 1, &mean, analysisCount)
        guard mean > 0 else { return 0 }
        
        let peakThreshold = mean * 5.0
        var peakEnergy: Float = 0
        var totalEnergy: Float = 0
        var peakCount = 0
        
        for val in analysisData {
            totalEnergy += val
            if val > peakThreshold {
                peakEnergy += val
                peakCount += 1
            }
        }
        
        guard totalEnergy > 0 else { return 0 }
        
        let peakRatio = peakEnergy / totalEnergy
        let peakDensity = Float(peakCount) / Float(analysisData.count)
        
        // True moiré produces a small number of strong, narrow peaks.
        // Broadband energy (many peaks) indicates natural texture, not a screen.
        if peakDensity > 0.2 {
            return min(peakRatio * 0.2, 1.0)
        }
        return min(peakRatio, 1.0)
    }
    
    /// Compute magnitude spectrum of a real-valued signal using vDSP_fft_zrip.
    /// Returns N/2 magnitude values (DC excluded from useful analysis but present at index 0).
    private func realFFTMagnitude(_ signal: [Float]) -> [Float] {
        let n = signal.count
        let halfN = n / 2
        
        // Pack real signal into split complex: real[i] = signal[2i], imag[i] = signal[2i+1]
        var real = [Float](repeating: 0, count: halfN)
        var imag = [Float](repeating: 0, count: halfN)
        for i in 0..<halfN {
            real[i] = signal[2 * i]
            imag[i] = signal[2 * i + 1]
        }
        
        // Perform in-place real FFT using safe pointer access
        real.withUnsafeMutableBufferPointer { rBuf in
            imag.withUnsafeMutableBufferPointer { iBuf in
                var split = DSPSplitComplex(realp: rBuf.baseAddress!, imagp: iBuf.baseAddress!)
                vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(kFFTDirection_Forward))
            }
        }
        
        // Compute magnitudes for bins 0..<halfN
        // After zrip: real[0] = DC, imag[0] = Nyquist, bins 1..halfN-1 are complex pairs
        var magnitudes = [Float](repeating: 0, count: halfN)
        magnitudes[0] = abs(real[0])  // DC magnitude
        for i in 1..<halfN {
            magnitudes[i] = sqrt(real[i] * real[i] + imag[i] * imag[i])
        }
        
        return magnitudes
    }
    
    // MARK: - Image Processing Helpers
    
    private func extractGrayscale(from data: Data) -> (width: Int, height: Int, pixels: [Float])? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            return nil
        }
        return extractGrayscale(from: cgImage)
    }
    
    private func extractGrayscale(from cgImage: CGImage) -> (width: Int, height: Int, pixels: [Float])? {
        let width = cgImage.width
        let height = cgImage.height
        
        let maxDim = 1024
        let scale = min(1.0, Double(maxDim) / Double(max(width, height)))
        let scaledW = Int(Double(width) * scale)
        let scaledH = Int(Double(height) * scale)
        
        guard scaledW > 0 && scaledH > 0 else { return nil }
        
        let colorSpace = CGColorSpaceCreateDeviceGray()
        guard let context = CGContext(
            data: nil,
            width: scaledW,
            height: scaledH,
            bitsPerComponent: 8,
            bytesPerRow: scaledW,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.none.rawValue
        ) else { return nil }
        
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: scaledW, height: scaledH))
        
        guard let pixelData = context.data else { return nil }
        
        let bytes = pixelData.bindMemory(to: UInt8.self, capacity: scaledW * scaledH)
        var floats = [Float](repeating: 0, count: scaledW * scaledH)
        
        vDSP_vfltu8(bytes, 1, &floats, 1, vDSP_Length(scaledW * scaledH))
        var divisor: Float = 255.0
        vDSP_vsdiv(floats, 1, &divisor, &floats, 1, vDSP_Length(scaledW * scaledH))
        
        return (scaledW, scaledH, floats)
    }
    
    private func extractPatchOffsets(imageWidth w: Int, imageHeight h: Int, patchSize n: Int) -> [(Int, Int)] {
        var offsets: [(Int, Int)] = []
        
        offsets.append((w / 2 - n / 2, h / 2 - n / 2))
        
        let qx = w / 4
        let qy = h / 4
        for (dx, dy) in [(qx, qy), (w - qx - n, qy), (qx, h - qy - n), (w - qx - n, h - qy - n)] {
            if dx >= 0 && dy >= 0 && dx + n <= w && dy + n <= h {
                offsets.append((dx, dy))
            }
        }
        
        return offsets
    }
    
    private func extractPatch(from pixels: [Float], imageWidth: Int, x: Int, y: Int, size n: Int) -> [Float] {
        var patch = [Float](repeating: 0, count: n * n)
        for row in 0..<n {
            let srcOffset = (y + row) * imageWidth + x
            let dstOffset = row * n
            patch.replaceSubrange(dstOffset..<(dstOffset + n), with: pixels[srcOffset..<(srcOffset + n)])
        }
        return patch
    }
    
    private func makeHannWindow(size n: Int) -> [Float] {
        var window = [Float](repeating: 0, count: n)
        vDSP_hann_window(&window, vDSP_Length(n), Int32(vDSP_HANN_NORM))
        return window
    }
    
    private func applyWindow2D(_ patch: inout [Float], window: [Float], size n: Int) {
        for row in 0..<n {
            let offset = row * n
            var rowSlice = Array(patch[offset..<(offset + n)])
            vDSP_vmul(rowSlice, 1, window, 1, &rowSlice, 1, vDSP_Length(n))
            for i in 0..<n { patch[offset + i] = rowSlice[i] }
        }
        for col in 0..<n {
            var column = [Float](repeating: 0, count: n)
            for row in 0..<n { column[row] = patch[row * n + col] }
            vDSP_vmul(column, 1, window, 1, &column, 1, vDSP_Length(n))
            for row in 0..<n { patch[row * n + col] = column[row] }
        }
    }
}
