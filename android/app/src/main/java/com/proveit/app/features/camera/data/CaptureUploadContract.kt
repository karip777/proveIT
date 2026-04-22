package com.proveit.app.features.camera.data

import com.google.gson.JsonParser
import com.proveit.app.core.security.SignedCapture

data class CaptureUploadRequestParts(
    val filePartName: String,
    val filename: String,
    val metadataJson: String,
    val attestationPayload: String
)

fun buildCaptureUploadRequestParts(
    signedCapture: SignedCapture,
    showAttribution: Boolean? = null
): CaptureUploadRequestParts {
    return buildCaptureUploadRequestParts(
        signedCapture = signedCapture,
        playIntegrityToken = null,
        showAttribution = showAttribution
    )
}

fun buildCaptureUploadRequestParts(
    signedCapture: SignedCapture,
    playIntegrityToken: String?,
    showAttribution: Boolean? = null
): CaptureUploadRequestParts {
    val metadata = JsonParser.parseString(signedCapture.metadataJson).asJsonObject

    if (!playIntegrityToken.isNullOrBlank()) {
        metadata.addProperty("play_integrity_token", playIntegrityToken)
    }
    if (showAttribution != null) {
        metadata.addProperty("show_attribution", showAttribution)
    }

    val metadataJson = metadata.toString()

    return CaptureUploadRequestParts(
        filePartName = "file",
        filename = "${signedCapture.captureId}.${signedCapture.fileExtension}",
        metadataJson = metadataJson,
        attestationPayload = signedCapture.metadataJson,
    )
}
