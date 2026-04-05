package com.proveit.app.core.network

import com.proveit.app.BuildConfig
import com.proveit.app.core.storage.TokenStorage
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

/**
 * Hilt module providing network dependencies.
 */
@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {
    
    @Provides
    @Singleton
    fun provideAuthInterceptor(tokenStorage: TokenStorage): Interceptor {
        return Interceptor { chain ->
            val request = chain.request()
            val token = tokenStorage.getAccessToken()
            
            val newRequest = if (token != null) {
                request.newBuilder()
                    .addHeader("Authorization", "Bearer $token")
                    .addHeader("User-Agent", "ProveIT-Android/${BuildConfig.VERSION_NAME}")
                    .build()
            } else {
                request.newBuilder()
                    .addHeader("User-Agent", "ProveIT-Android/${BuildConfig.VERSION_NAME}")
                    .build()
            }
            
            chain.proceed(newRequest)
        }
    }
    
    @Provides
    @Singleton
    fun provideLoggingInterceptor(): HttpLoggingInterceptor {
        return HttpLoggingInterceptor().apply {
            level = if (BuildConfig.DEBUG) {
                HttpLoggingInterceptor.Level.BODY
            } else {
                HttpLoggingInterceptor.Level.NONE
            }
        }
    }
    
    @Provides
    @Singleton
    fun provideOkHttpClient(
        authInterceptor: Interceptor,
        loggingInterceptor: HttpLoggingInterceptor
    ): OkHttpClient {
        return OkHttpClient.Builder().apply {
            val fallbackBaseUrl = fallbackApiBaseUrlOrNull(BuildConfig.API_BASE_URL)
            val primaryHealthUrl = deriveHealthUrl(BuildConfig.API_BASE_URL)
            if (fallbackBaseUrl != null && primaryHealthUrl != null) {
                addInterceptor(
                    DebugTunnelFallbackInterceptor(
                        primaryHealthUrl = primaryHealthUrl,
                        fallbackBaseUrl = fallbackBaseUrl,
                    )
                )
            }
        }
            .addInterceptor(authInterceptor)
            .addInterceptor(loggingInterceptor)
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(120, TimeUnit.SECONDS) // Longer for uploads
            .build()
    }
    
    @Provides
    @Singleton
    fun provideRetrofit(okHttpClient: OkHttpClient): Retrofit {
        return Retrofit.Builder()
            .baseUrl(normalizeApiBaseUrl(BuildConfig.API_BASE_URL))
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }
    
    @Provides
    @Singleton
    fun provideApiService(retrofit: Retrofit): ApiService {
        return retrofit.create(ApiService::class.java)
    }
}

private class DebugTunnelFallbackInterceptor(
    private val primaryHealthUrl: HttpUrl,
    private val fallbackBaseUrl: HttpUrl
) : Interceptor {
    @Volatile
    private var shouldUseFallback = false

    @Volatile
    private var didCheckPrimaryHealth = false

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val requestToExecute = if (shouldRouteToFallback()) {
            request.withBaseUrl(fallbackBaseUrl)
        } else {
            request
        }

        val response = chain.proceed(requestToExecute)
        return if (!shouldFallback(response)) {
            response
        } else {
            shouldUseFallback = true
            response.close()
            chain.proceed(request.withBaseUrl(fallbackBaseUrl))
        }
    }

    @Synchronized
    private fun shouldRouteToFallback(): Boolean {
        if (didCheckPrimaryHealth) {
            return shouldUseFallback
        }

        shouldUseFallback = !isPrimaryHealthy()
        didCheckPrimaryHealth = true
        return shouldUseFallback
    }

    private fun shouldFallback(response: Response): Boolean {
        return response.code == 530 &&
            response.request.url.host.endsWith(".trycloudflare.com")
    }

    private fun isPrimaryHealthy(): Boolean {
        val probeClient = OkHttpClient.Builder()
            .connectTimeout(2, TimeUnit.SECONDS)
            .readTimeout(2, TimeUnit.SECONDS)
            .writeTimeout(2, TimeUnit.SECONDS)
            .build()

        val probeRequest = Request.Builder()
            .url(primaryHealthUrl)
            .get()
            .header("User-Agent", "ProveIT-Android/${BuildConfig.VERSION_NAME}")
            .build()

        return try {
            probeClient.newCall(probeRequest).execute().use { response ->
                response.isSuccessful
            }
        } catch (_: Exception) {
            false
        }
    }
}

private fun Request.withBaseUrl(baseUrl: HttpUrl): Request {
    val rewrittenUrl = url.newBuilder()
        .scheme(baseUrl.scheme)
        .host(baseUrl.host)
        .port(baseUrl.port)
        .build()

    return newBuilder()
        .url(rewrittenUrl)
        .build()
}
