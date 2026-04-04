package com.proveit.app.features.verify

import com.proveit.app.BuildConfig
import com.proveit.app.core.network.fallbackAppBaseUrlOrNull
import com.proveit.app.core.network.normalizeAppBaseUrl
import dagger.hilt.android.scopes.ViewModelScoped
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URLEncoder
import javax.inject.Inject

@ViewModelScoped
class WebsiteLookupClient @Inject constructor(
    private val okHttpClient: OkHttpClient
) {
    suspend fun lookupVerificationId(query: String): WebsiteLookupResult = withContext(Dispatchers.IO) {
        val trimmedQuery = query.trim()
        if (trimmedQuery.isEmpty()) {
            return@withContext WebsiteLookupResult.NotFound
        }

        val candidateBaseUrls = buildList {
            add(normalizeAppBaseUrl(BuildConfig.APP_BASE_URL))
            fallbackAppBaseUrlOrNull(BuildConfig.APP_BASE_URL)?.toString()?.let(::add)
        }.distinct()

        var lastError: Throwable? = null

        for (baseUrl in candidateBaseUrls) {
            when (val result = lookupOnBaseUrl(baseUrl = baseUrl, query = trimmedQuery)) {
                is WebsiteLookupResult.Found -> return@withContext result
                WebsiteLookupResult.NotFound -> return@withContext WebsiteLookupResult.NotFound
                is WebsiteLookupResult.Error -> lastError = result.throwable
            }
        }

        WebsiteLookupResult.Error(lastError)
    }

    private fun lookupOnBaseUrl(baseUrl: String, query: String): WebsiteLookupResult {
        val request = Request.Builder()
            .url("$baseUrl/lookup?q=${URLEncoder.encode(query, "UTF-8")}")
            .get()
            .header("Accept", "text/html")
            .build()

        return try {
            okHttpClient.newBuilder()
                .followRedirects(false)
                .followSslRedirects(false)
                .build()
                .newCall(request)
                .execute()
                .use { response ->
                    when {
                        response.code in 300..399 -> {
                            val verificationId = extractVerificationIdFromLookupLocation(response.header("Location"))
                            if (verificationId != null) {
                                WebsiteLookupResult.Found(verificationId)
                            } else {
                                WebsiteLookupResult.Error(
                                    IllegalStateException("Lookup redirect missing verification id")
                                )
                            }
                        }
                        response.isSuccessful -> WebsiteLookupResult.NotFound
                        else -> WebsiteLookupResult.Error(
                            IllegalStateException("Website lookup failed with HTTP ${response.code}")
                        )
                    }
                }
        } catch (error: Exception) {
            WebsiteLookupResult.Error(error)
        }
    }
}

sealed interface WebsiteLookupResult {
    data class Found(val verificationId: String) : WebsiteLookupResult
    data object NotFound : WebsiteLookupResult
    data class Error(val throwable: Throwable?) : WebsiteLookupResult
}

internal fun extractVerificationIdFromLookupLocation(location: String?): String? {
    if (location.isNullOrBlank()) return null

    val match = Regex(
        pattern = """(?:^|/+)verify/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:$|[/?#])""",
        option = RegexOption.IGNORE_CASE
    ).find(location)

    return match?.groupValues?.getOrNull(1)
}
