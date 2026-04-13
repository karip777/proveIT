import UIKit

/// Renders a visual watermark onto photos.
/// Shows: shield icon, three-word code, and proveit-app.com
enum WatermarkRenderer {
    
    // MARK: - Configuration
    
    struct Style {
        var position: WatermarkPosition = .bottomRight
        var fontSize: CGFloat = 0.028 // Relative to image width
        var padding: CGFloat = 0.02   // Relative to image width
        var backgroundColor: UIColor = UIColor.black.withAlphaComponent(0.55)
        var textColor: UIColor = .white
        var cornerRadius: CGFloat = 8
    }
    
    enum WatermarkPosition {
        case topLeft, topRight, bottomLeft, bottomRight
    }
    
    // MARK: - Public API
    
    /// Render a watermark onto an image using its verification hash
    static func watermark(
        image: UIImage,
        hash: String,
        style: Style = Style()
    ) -> UIImage {
        let wordCode = HashWordMapper.threeWordCode(from: hash)
        return renderWatermark(on: image, wordCode: wordCode, style: style)
    }
    
    // MARK: - Rendering
    
    private static func renderWatermark(
        on image: UIImage,
        wordCode: String,
        style: Style
    ) -> UIImage {
        let imageSize = image.size
        let scale = image.scale
        
        // Calculate dimensions relative to image size
        let baseFontSize = imageSize.width * style.fontSize
        let padding = imageSize.width * style.padding
        let badgePadH: CGFloat = baseFontSize * 0.6
        let badgePadV: CGFloat = baseFontSize * 0.45
        let lineGap: CGFloat = baseFontSize * 0.15
        let iconSize: CGFloat = baseFontSize * 2.0
        let iconSpace: CGFloat = baseFontSize * 2.4
        
        // Fonts
        let wordFont = UIFont.systemFont(ofSize: baseFontSize, weight: .bold)
        let urlFont = UIFont.systemFont(ofSize: baseFontSize * 0.75, weight: .semibold)
        
        // Text attributes
        let wordAttrs: [NSAttributedString.Key: Any] = [
            .font: wordFont,
            .foregroundColor: style.textColor
        ]
        let urlAttrs: [NSAttributedString.Key: Any] = [
            .font: urlFont,
            .foregroundColor: UIColor.white
        ]
        
        // Measure text
        let wordText = wordCode as NSString
        let wordSize = wordText.size(withAttributes: wordAttrs)
        
        let urlText: NSString = "proveit-app.com"
        let urlSize = urlText.size(withAttributes: urlAttrs)
        
        // Calculate badge size
        let textWidth = max(wordSize.width, urlSize.width)
        let badgeWidth = textWidth + iconSpace + badgePadH * 2
        let badgeHeight = badgePadV * 2 + wordSize.height + lineGap + urlSize.height
        
        // Calculate badge position
        let badgeOrigin: CGPoint
        switch style.position {
        case .topLeft:
            badgeOrigin = CGPoint(x: padding, y: padding)
        case .topRight:
            badgeOrigin = CGPoint(x: imageSize.width - badgeWidth - padding, y: padding)
        case .bottomLeft:
            badgeOrigin = CGPoint(x: padding, y: imageSize.height - badgeHeight - padding)
        case .bottomRight:
            badgeOrigin = CGPoint(x: imageSize.width - badgeWidth - padding, y: imageSize.height - badgeHeight - padding)
        }
        
        // Render
        let renderer = UIGraphicsImageRenderer(size: imageSize, format: {
            let format = UIGraphicsImageRendererFormat()
            format.scale = scale
            return format
        }())
        
        return renderer.image { context in
            // Draw original image
            image.draw(at: .zero)
            
            let ctx = context.cgContext
            
            // Draw badge background with rounded corners
            let badgeRect = CGRect(origin: badgeOrigin, size: CGSize(width: badgeWidth, height: badgeHeight))
            let scaledRadius = style.cornerRadius * (imageSize.width / 400)
            let badgePath = UIBezierPath(roundedRect: badgeRect, cornerRadius: scaledRadius)
            
            ctx.saveGState()
            style.backgroundColor.setFill()
            badgePath.fill()
            ctx.restoreGState()
            
            // Draw app icon (vertically centered in badge, with rounded corners)
            let iconRect = CGRect(
                x: badgeOrigin.x + badgePadH,
                y: badgeOrigin.y + (badgeHeight - iconSize) / 2,
                width: iconSize,
                height: iconSize
            )
            if let appIcon = UIImage(named: "AppIconImage") {
                let iconCornerRadius = iconSize * 0.22
                ctx.saveGState()
                let iconPath = UIBezierPath(roundedRect: iconRect, cornerRadius: iconCornerRadius)
                iconPath.addClip()
                appIcon.draw(in: iconRect)
                ctx.restoreGState()
            } else {
                drawShieldIcon(in: iconRect, context: ctx)
            }
            
            // Draw word code
            let textX = badgeOrigin.x + badgePadH + iconSpace
            var textY = badgeOrigin.y + badgePadV
            
            wordText.draw(at: CGPoint(x: textX, y: textY), withAttributes: wordAttrs)
            textY += wordSize.height + lineGap
            
            // Draw website URL
            urlText.draw(at: CGPoint(x: textX, y: textY), withAttributes: urlAttrs)
        }
    }
    
    // MARK: - Shield Icon
    
    static func drawShieldIcon(in rect: CGRect, context: CGContext) {
        context.saveGState()
        
        let cx = rect.midX
        let top = rect.minY
        let bottom = rect.maxY
        let left = rect.minX
        let right = rect.maxX
        let width = rect.width
        
        // Shield shape
        let shieldPath = UIBezierPath()
        shieldPath.move(to: CGPoint(x: cx, y: top))
        shieldPath.addLine(to: CGPoint(x: right, y: top + width * 0.2))
        shieldPath.addLine(to: CGPoint(x: right, y: top + width * 0.55))
        shieldPath.addQuadCurve(to: CGPoint(x: cx, y: bottom), controlPoint: CGPoint(x: right, y: bottom - width * 0.1))
        shieldPath.addQuadCurve(to: CGPoint(x: left, y: top + width * 0.55), controlPoint: CGPoint(x: left, y: bottom - width * 0.1))
        shieldPath.addLine(to: CGPoint(x: left, y: top + width * 0.2))
        shieldPath.close()
        
        UIColor(red: 0.969, green: 0.729, blue: 0.141, alpha: 1.0).setFill()
        shieldPath.fill()
        
        // Checkmark
        let checkPath = UIBezierPath()
        let checkScale = width * 0.18
        let checkCX = cx
        let checkCY = rect.midY + width * 0.05
        
        checkPath.move(to: CGPoint(x: checkCX - checkScale * 1.2, y: checkCY))
        checkPath.addLine(to: CGPoint(x: checkCX - checkScale * 0.3, y: checkCY + checkScale))
        checkPath.addLine(to: CGPoint(x: checkCX + checkScale * 1.2, y: checkCY - checkScale * 0.8))
        
        UIColor.black.setStroke()
        checkPath.lineWidth = width * 0.1
        checkPath.lineCapStyle = .round
        checkPath.lineJoinStyle = .round
        checkPath.stroke()
        
        context.restoreGState()
    }
    
    /// Render a shield icon as a UIImage (used by VideoWatermarkRenderer)
    static func renderShieldImage(size: CGSize) -> UIImage {
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { context in
            drawShieldIcon(in: CGRect(origin: .zero, size: size), context: context.cgContext)
        }
    }
}
