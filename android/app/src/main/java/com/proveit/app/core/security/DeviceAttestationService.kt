package com.proveit.app.core.security

interface DeviceAttestationService {
    suspend fun getRegistrationIntegrityToken(deviceId: String, publicKey: String): String
    suspend fun getUploadIntegrityToken(metadataJson: String): String
}
