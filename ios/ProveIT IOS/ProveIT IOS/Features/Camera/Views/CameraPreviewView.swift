import SwiftUI
import AVFoundation

struct CameraPreviewView: UIViewRepresentable {
    let session: AVCaptureSession
    var onTapFocus: ((CGPoint, CGPoint) -> Void)?
    
    func makeUIView(context: Context) -> CameraPreviewUIView {
        let view = CameraPreviewUIView()
        view.setSession(session)
        view.onTapFocus = onTapFocus
        return view
    }
    
    func updateUIView(_ uiView: CameraPreviewUIView, context: Context) {
        uiView.setSession(session)
        uiView.onTapFocus = onTapFocus
    }
}

class CameraPreviewUIView: UIView {
    
    var onTapFocus: ((CGPoint, CGPoint) -> Void)?
    
    private weak var currentSession: AVCaptureSession?
    
    private var previewLayer: AVCaptureVideoPreviewLayer {
        layer as! AVCaptureVideoPreviewLayer
    }
    
    override class var layerClass: AnyClass {
        AVCaptureVideoPreviewLayer.self
    }
    
    override init(frame: CGRect) {
        super.init(frame: frame)
        setup()
    }
    
    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setup()
    }
    
    func setSession(_ session: AVCaptureSession) {
        guard currentSession !== session else { return }
        currentSession = session
        previewLayer.session = session
    }
    
    private func setup() {
        previewLayer.videoGravity = .resizeAspectFill
        backgroundColor = .black
        
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
        addGestureRecognizer(tap)
    }
    
    @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
        let location = gesture.location(in: self)
        let devicePoint = previewLayer.captureDevicePointConverted(fromLayerPoint: location)
        let normalizedViewPoint = CGPoint(
            x: location.x / bounds.width,
            y: location.y / bounds.height
        )
        onTapFocus?(devicePoint, normalizedViewPoint)
    }
    
    override func layoutSubviews() {
        super.layoutSubviews()
        previewLayer.frame = bounds
        
        guard let connection = previewLayer.connection,
              connection.isVideoOrientationSupported else { return }
        
        let orientation: AVCaptureVideoOrientation
        if let scene = window?.windowScene {
            switch scene.interfaceOrientation {
            case .portrait: orientation = .portrait
            case .landscapeLeft: orientation = .landscapeLeft
            case .landscapeRight: orientation = .landscapeRight
            case .portraitUpsideDown: orientation = .portraitUpsideDown
            @unknown default: orientation = .portrait
            }
        } else {
            orientation = .portrait
        }
        connection.videoOrientation = orientation
    }
}
