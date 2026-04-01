package com.proveit.app.features.camera.data

import com.google.gson.Gson
import com.proveit.app.core.models.CaptureMetadata
import com.proveit.app.core.security.SignedCapture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptureUploadContractTest {
    private val gson = Gson()

    @Test
    fun `builds backend-compatible multipart and metadata payload`() {
        val metadata = CaptureMetadata(
            capturedAt = "2026-04-01T12:34:56Z",
            clientHash = "abc123",
            deviceId = "device-1",
            latitude = 40.71,
            longitude = -74.0,
            signature = "signature-value",
            signatureAlgorithm = "ECDSA-P256",
            signedMetadata = """{"imageHash":"abc123"}""",
        )
        val signedCapture = SignedCapture(
            captureId = "capture-1",
            imageData = byteArrayOf(1, 2, 3),
            metadata = metadata,
            metadataJson = gson.toJson(metadata),
            signature = "signature-value",
            signatureAlgorithm = "ECDSA-P256",
            signedMetadataJson = """{"imageHash":"abc123"}""",
        )

        val requestParts = buildCaptureUploadRequestParts(signedCapture)

        assertEquals("file", requestParts.filePartName)
        assertEquals("capture-1.jpg", requestParts.filename)
        assertTrue(requestParts.metadataJson.contains("\"client_hash\":\"abc123\""))
        assertTrue(requestParts.metadataJson.contains("\"device_id\":\"device-1\""))
        assertTrue(requestParts.metadataJson.contains("\"signature\":\"signature-value\""))
        assertTrue(requestParts.metadataJson.contains("\"signature_algorithm\":\"ECDSA-P256\""))
        assertTrue(requestParts.metadataJson.contains("\"signed_metadata\":\"{\\\"imageHash\\\":\\\"abc123\\\"}\""))
        assertTrue(requestParts.metadataJson.contains("\"captured_at\":\"2026-04-01T12:34:56Z\""))
    }
}
