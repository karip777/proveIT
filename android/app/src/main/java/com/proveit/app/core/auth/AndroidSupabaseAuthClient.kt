package com.proveit.app.core.auth

import com.proveit.app.BuildConfig
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.createSupabaseClient
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AndroidSupabaseAuthClient @Inject constructor() : SupabaseAuthClient {
    private val client = createSupabaseClient(
        supabaseUrl = BuildConfig.SUPABASE_URL,
        supabaseKey = BuildConfig.SUPABASE_ANON_KEY,
    ) {
        install(Auth)
    }

    override suspend fun signUp(
        email: String,
        password: String,
        displayName: String?,
    ): SupabaseSessionData {
        client.auth.signUpWith(Email) {
            this.email = email
            this.password = password
            if (!displayName.isNullOrBlank()) {
                data = buildJsonObject {
                    put("display_name", displayName)
                }
            }
        }

        val session = client.auth.currentSessionOrNull()
            ?: throw IllegalStateException("Supabase sign up requires email confirmation before a session is available")

        return session.toSessionData()
    }

    override suspend fun signIn(email: String, password: String): SupabaseSessionData {
        client.auth.signInWith(Email) {
            this.email = email
            this.password = password
        }

        val session = client.auth.currentSessionOrNull()
            ?: throw IllegalStateException("Supabase did not return a session")

        return session.toSessionData()
    }

    override suspend fun signInAnonymously(): SupabaseSessionData {
        client.auth.signInAnonymously()

        val session = client.auth.currentSessionOrNull()
            ?: throw IllegalStateException("Supabase did not return an anonymous session")

        return session.toSessionData()
    }

    override suspend fun updateAnonymousUser(
        email: String,
        password: String,
        displayName: String?,
    ): SupabaseSessionData {
        client.auth.updateUser {
            this.email = email
            this.password = password
            if (!displayName.isNullOrBlank()) {
                data = buildJsonObject {
                    put("display_name", displayName)
                }
            }
        }

        val session = client.auth.currentSessionOrNull()
            ?: throw IllegalStateException("Supabase did not keep the anonymous session alive")

        return session.toSessionData()
    }

    override suspend fun refreshSession(refreshToken: String): SupabaseSessionData {
        val session = client.auth.refreshSession(refreshToken = refreshToken)
        return session.toSessionData()
    }

    override suspend fun signOut() {
        client.auth.signOut()
    }
}

private fun io.github.jan.supabase.auth.user.UserSession.toSessionData(): SupabaseSessionData {
    val userId = user?.id
        ?: throw IllegalStateException("Supabase session is missing the authenticated user")

    return SupabaseSessionData(
        accessToken = accessToken,
        refreshToken = refreshToken,
        userId = userId,
    )
}
