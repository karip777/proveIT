package com.proveit.app.core.auth

import com.proveit.app.core.security.CaptureSigningService
import com.proveit.app.core.security.SigningKeyProvider
import com.proveit.app.core.storage.TokenStorage
import com.proveit.app.core.storage.TokenStore
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class AuthBindingsModule {
    @Binds
    @Singleton
    abstract fun bindSupabaseAuthClient(
        impl: AndroidSupabaseAuthClient
    ): SupabaseAuthClient

    @Binds
    @Singleton
    abstract fun bindTokenStore(
        impl: TokenStorage
    ): TokenStore

    @Binds
    @Singleton
    abstract fun bindSigningKeyProvider(
        impl: CaptureSigningService
    ): SigningKeyProvider
}
