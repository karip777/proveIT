import SwiftUI
import AVFoundation

struct CameraPreviewView: UIViewRepresentable {
    let session: AVCaptureSession
    let cameraPosition: AVCaptureDevice.Position
    var onTapFocus: ((CGPoint, CGPoint) -> Void)?
    var onInterfaceOrientationChange: ((UIInterfaceOrientation) -> Void)?
    
    func makeUIView(context: Context) -> CameraPreviewUIView {
        let view = CameraPreviewUIView()
        view.setSession(session)
        view.setCameraPosition(cameraPosition)
        view.onTapFocus = onTapFocus
        view.onInterfaceOrientationChange = onInterfaceOrientationChange
        return view
    }
    
    func updateUIView(_ uiView: CameraPreviewUIView, context: Context) {
        uiView.setSession(session)
        uiView.setCameraPosition(cameraPosition)
        uiView.onTapFocus = onTapFocus
        uiView.onInterfaceOrientationChange = onInterfaceOrientationChange
    }
}

class CameraPreviewUIView: UIView {
    
    var onTapFocus: ((CGPoint, CGPoint) -> Void)?
    var onInterfaceOrientationChange: ((UIInterfaceOrientation) -> Void)?
    
    private weak var currentSession: AVCaptureSession?
    private var lastInterfaceOrientation: UIInterfaceOrientation?
    private var cameraPosition: AVCaptureDevice.Position = .back
    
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

    func setCameraPosition(_ position: AVCaptureDevice.Position) {
        guard cameraPosition != position else { return }
        cameraPosition = position
        setNeedsLayout()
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

        let interfaceOrientation = window?.windowScene?.interfaceOrientation ?? .portrait

        guard let connection = previewLayer.connection else {
            return
        }

        if connection.isVideoOrientationSupported,
           let orientation = AVCaptureVideoOrientation(interfaceOrientation: interfaceOrientation) {
            connection.videoOrientation = orientation
        }

        if connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = cameraPosition == .front
        }

        guard interfaceOrientation != lastInterfaceOrientation else { return }
        lastInterfaceOrientation = interfaceOrientation
        onInterfaceOrientationChange?(interfaceOrientation)
    }
}

extension AVCaptureVideoOrientation {
    init?(interfaceOrientation: UIInterfaceOrientation) {
        switch interfaceOrientation {
        case .portrait:
            self = .portrait
        case .landscapeLeft:
            self = .landscapeLeft
        case .landscapeRight:
            self = .landscapeRight
        case .portraitUpsideDown:
            self = .portraitUpsideDown
        default:
            return nil
        }
    }
}
