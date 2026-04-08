package com.proveit.app.features.camera.data

import com.proveit.app.core.security.SignedCapture
import org.json.JSONObject

data class CaptureUploadRequestParts(
    val filePartName: String,
    val filename: String,
    val metadataJson: String,
    val attestationPayload: String
)

fun buildCaptureUploadRequestParts(signedCapture: SignedCapture): CaptureUploadRequestParts {
    return buildCaptureUploadRequestParts(signedCapture, playIntegrityToken = null)
}

fun buildCaptureUploadRequestParts(
    signedCapture: SignedCapture,
    playIntegrityToken: String?
): CaptureUploadRequestParts {
    val metadataJson = if (playIntegrityToken.isNullOrBlank()) {
        signedCapture.metadataJson
    } else {
        JSONObject(signedCapture.metadataJson)
            .put("play_integrity_token", playIntegrityToken)
            .toString()
    }

    return CaptureUploadRequestParts(
        filePartName = "file",
        filename = "${signedCapture.captureId}.${signedCapture.fileExtension}",
        metadataJson = metadataJson,
        attestationPayload = signedCapture.metadataJson,
    )
}
