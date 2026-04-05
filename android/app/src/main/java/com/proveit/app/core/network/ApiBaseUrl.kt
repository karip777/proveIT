package com.proveit.app.core.network

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

internal const val productionApiBaseUrl = "https://proveit-app.com/api/v1/"
internal const val productionAppBaseUrl = "https://proveit-app.com"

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

internal fun isQuickTunnelApiBaseUrl(rawUrl: String): Boolean {
    return try {
        normalizeApiBaseUrl(rawUrl).toHttpUrl().host.endsWith(".trycloudflare.com")
    } catch (_: IllegalArgumentException) {
        false
    }
}

internal fun isQuickTunnelBaseUrl(rawUrl: String): Boolean {
    return try {
        val normalizedUrl = if (rawUrl.contains("://")) rawUrl else normalizeApiBaseUrl(rawUrl)
        normalizedUrl.toHttpUrl().host.endsWith(".trycloudflare.com")
    } catch (_: IllegalArgumentException) {
        false
    }
}

internal fun fallbackApiBaseUrlOrNull(rawUrl: String): HttpUrl? {
    return if (isQuickTunnelApiBaseUrl(rawUrl)) {
        productionApiBaseUrl.toHttpUrl()
    } else {
        null
    }
}

internal fun fallbackAppBaseUrlOrNull(rawUrl: String): HttpUrl? {
    return if (isQuickTunnelBaseUrl(rawUrl)) {
        productionAppBaseUrl.toHttpUrl()
    } else {
        null
    }
}

internal fun deriveHealthUrl(rawUrl: String): HttpUrl? {
    return try {
        normalizeApiBaseUrl(rawUrl)
            .toHttpUrl()
            .newBuilder()
            .encodedPath("/health")
            .query(null)
            .build()
    } catch (_: IllegalArgumentException) {
        null
    }
}
