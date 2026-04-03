package com.proveit.app.features.camera.data

import com.proveit.app.core.security.SignedCapture

data class CaptureUploadRequestParts(
    val filePartName: String,
    val filename: String,
    val metadataJson: String
)

fun buildCaptureUploadRequestParts(signedCapture: SignedCapture): CaptureUploadRequestParts {
    return CaptureUploadRequestParts(
        filePartName = "file",
        filename = "${signedCapture.captureId}.${signedCapture.fileExtension}",
        metadataJson = signedCapture.metadataJson,
    )
}
