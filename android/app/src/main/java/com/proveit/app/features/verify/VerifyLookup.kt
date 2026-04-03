package com.proveit.app.features.verify

import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import com.proveit.app.core.network.normalizeAppBaseUrl

internal fun buildVerifyLookupUrl(appBaseUrl: String, rawQuery: String): String? {
    val query = rawQuery.trim()
    if (query.isEmpty()) return null

    val encodedQuery = URLEncoder.encode(query, StandardCharsets.UTF_8)
        .replace("+", "%20")
    return "${normalizeAppBaseUrl(appBaseUrl)}/lookup?q=$encodedQuery"
}
