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
import java.io.IOException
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
            if (fallbackBaseUrl != null) {
                addInterceptor(
                    DebugTunnelFallbackInterceptor(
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
    private val fallbackBaseUrl: HttpUrl
) : Interceptor {
    @Volatile
    private var fallbackUntilEpochMs = 0L

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val usingFallback = shouldRouteToFallback()
        val requestToExecute = if (usingFallback) {
            request.withBaseUrl(fallbackBaseUrl)
        } else {
            request
        }

        return try {
            val response = chain.proceed(requestToExecute)
            if (!usingFallback && shouldFallback(response)) {
                activateFallback()
                response.close()
                chain.proceed(request.withBaseUrl(fallbackBaseUrl))
            } else {
                response
            }
        } catch (error: IOException) {
            if (usingFallback) {
                throw error
            }

            activateFallback()
            chain.proceed(request.withBaseUrl(fallbackBaseUrl))
        }
    }

    private fun shouldRouteToFallback(): Boolean {
        return fallbackUntilEpochMs > System.currentTimeMillis()
    }

    private fun shouldFallback(response: Response): Boolean {
        return response.code == 530 &&
            response.request.url.host.endsWith(".trycloudflare.com")
    }

    private fun activateFallback() {
        fallbackUntilEpochMs = System.currentTimeMillis() + FALLBACK_WINDOW_MS
    }

    private companion object {
        const val FALLBACK_WINDOW_MS = 60_000L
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
