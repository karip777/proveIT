package com.proveit.app.core.network

internal fun normalizeApiBaseUrl(rawUrl: String): String {
    return if (rawUrl.endsWith("/")) rawUrl else "$rawUrl/"
}

internal fun normalizeAppBaseUrl(rawUrl: String): String {
    return rawUrl.trimEnd('/')
}

internal fun deriveAppBaseUrl(apiBaseUrl: String): String {
    val normalizedApiBaseUrl = normalizeApiBaseUrl(apiBaseUrl)
    return normalizedApiBaseUrl
        .removeSuffix("/")
        .removeSuffix("/api/v1")
        .replace("://10.0.2.2", "://localhost")
}
