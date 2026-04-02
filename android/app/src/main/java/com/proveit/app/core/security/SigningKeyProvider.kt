package com.proveit.app.core.security

interface SigningKeyProvider {
    fun getPublicKey(): String?
    fun resetSigningKey() {}
}
