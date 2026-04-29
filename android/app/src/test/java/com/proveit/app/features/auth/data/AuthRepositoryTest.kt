package com.proveit.app.features.auth.data

import com.proveit.app.core.auth.SupabaseAuthClient
import com.proveit.app.core.auth.SupabaseSessionData
import com.proveit.app.core.models.CaptureResponse
import com.proveit.app.core.models.CapturesResponse
import com.proveit.app.core.models.CaptureUploadResponse
import com.proveit.app.core.models.DeviceInfo
import com.proveit.app.core.models.User
import com.proveit.app.core.models.UserEnvelope
import com.proveit.app.core.models.UserProfileResponse
import com.proveit.app.core.models.UserStats
import com.proveit.app.core.network.ApiService
import com.proveit.app.core.network.DeviceRegistrationResponse
import com.proveit.app.core.network.DeleteAccountRequest
import com.proveit.app.core.network.RegisteredDevice
import com.proveit.app.core.network.ReportRequest
import com.proveit.app.core.network.ReportResponse
import com.proveit.app.core.network.SyncProfileRequest
import com.proveit.app.core.network.SyncProfileResponse
import com.proveit.app.core.network.SyncedProfile
import com.proveit.app.core.network.UpdateProfileRequest
import com.proveit.app.core.network.UsernameAvailabilityResponse
import com.proveit.app.core.security.DeviceAttestationService
import com.proveit.app.core.security.SigningKeyProvider
import com.proveit.app.core.storage.TokenStore
import com.proveit.app.features.camera.data.DraftCaptureManager
import com.proveit.app.features.verify.PublicVerification
import com.proveit.app.features.verify.VerificationLookupResponse
import kotlinx.coroutines.runBlocking
import okhttp3.MultipartBody
import okhttp3.RequestBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Response
import java.util.Date

class AuthRepositoryTest {
    @Test
    fun `sign up stores Supabase tokens then syncs profile and registers device`() = runBlocking {
        val tokenStore = FakeTokenStore()
        val apiService = FakeApiService()
        val repository = AuthRepository(
            apiService = apiService,
            tokenStorage = tokenStore,
            supabaseAuthClient = FakeSupabaseAuthClient(
                SupabaseSessionData(
                    accessToken = "access-1",
                    refreshToken = "refresh-1",
                    userId = "user-1",
                )
            ),
            deviceAttestationService = FakeDeviceAttestationService(),
            signingKeyProvider = FakeSigningKeyProvider("public-key-1"),
            draftCaptureStore = FakeDraftCaptureManager(),
        )

        val result = repository.signUp("user@example.com", "hunter2", "Test User")

        assertTrue(result.isSuccess)
        assertEquals("access-1", tokenStore.storedAccessToken)
        assertEquals("refresh-1", tokenStore.storedRefreshToken)
        assertEquals("user-1", tokenStore.storedUserId)
        assertEquals("Test User", apiService.lastSyncProfileRequest?.displayName)
        assertEquals("user-1", result.getOrNull()?.id)
    }

    @Test
    fun `check auth state returns backend user from users me envelope`() = runBlocking {
        val tokenStore = FakeTokenStore(
            accessToken = "access-1",
            refreshToken = "refresh-1",
            userId = "user-1",
        )
        val apiService = FakeApiService()
        val repository = AuthRepository(
            apiService = apiService,
            tokenStorage = tokenStore,
            supabaseAuthClient = FakeSupabaseAuthClient(
                SupabaseSessionData("access-1", "refresh-1", "user-1")
            ),
            deviceAttestationService = FakeDeviceAttestationService(),
            signingKeyProvider = FakeSigningKeyProvider(null),
            draftCaptureStore = FakeDraftCaptureManager(),
        )

        val result = repository.checkAuthState()

        assertTrue(result.isSuccess)
        assertEquals("user-1", result.getOrNull()?.id)
        assertEquals("test_user", result.getOrNull()?.username)
    }

    @Test
    fun `get started signs in anonymously and syncs anonymous profile`() = runBlocking {
        val tokenStore = FakeTokenStore()
        val apiService = FakeApiService()
        val repository = AuthRepository(
            apiService = apiService,
            tokenStorage = tokenStore,
            supabaseAuthClient = FakeSupabaseAuthClient(
                SupabaseSessionData(
                    accessToken = "access-anon",
                    refreshToken = "refresh-anon",
                    userId = "anon-user-1",
                )
            ),
            deviceAttestationService = FakeDeviceAttestationService(),
            signingKeyProvider = FakeSigningKeyProvider("public-key-1"),
            draftCaptureStore = FakeDraftCaptureManager(),
        )

        val result = repository.signInAnonymously()

        assertTrue(result.isSuccess)
        assertEquals("access-anon", tokenStore.storedAccessToken)
        assertEquals("refresh-anon", tokenStore.storedRefreshToken)
        assertEquals("anon-user-1", tokenStore.storedUserId)
        assertEquals(true, apiService.lastSyncProfileRequest?.isAnonymous)
        assertEquals(null, apiService.lastSyncProfileRequest?.displayName)
    }

    @Test
    fun `reset app clears tokens device id and signing state`() = runBlocking {
        val tokenStore = FakeTokenStore(
            accessToken = "access-1",
            refreshToken = "refresh-1",
            userId = "user-1",
            deviceId = "device-1",
        )
        val signingKeyProvider = FakeSigningKeyProvider("public-key-1")
        val draftCaptureManager = FakeDraftCaptureManager()
        val repository = AuthRepository(
            apiService = FakeApiService(),
            tokenStorage = tokenStore,
            supabaseAuthClient = FakeSupabaseAuthClient(
                SupabaseSessionData("access-1", "refresh-1", "user-1")
            ),
            deviceAttestationService = FakeDeviceAttestationService(),
            signingKeyProvider = signingKeyProvider,
            draftCaptureStore = draftCaptureManager,
        )

        repository.resetApp()

        assertEquals(null, tokenStore.storedAccessToken)
        assertEquals(null, tokenStore.storedRefreshToken)
        assertEquals(null, tokenStore.storedUserId)
        assertEquals(null, tokenStore.getDeviceId())
        assertTrue(signingKeyProvider.didReset)
        assertTrue(draftCaptureManager.didReset)
    }
}

private class FakeSupabaseAuthClient(
    private val session: SupabaseSessionData
) : SupabaseAuthClient {
    override suspend fun signUp(email: String, password: String, displayName: String?) = session
    override suspend fun signIn(email: String, password: String) = session
    override suspend fun signInAnonymously() = session
    override suspend fun updateAnonymousUser(email: String, password: String, displayName: String?) = session
    override suspend fun refreshSession(refreshToken: String) = session
    override suspend fun signOut() = Unit
}

private class FakeSigningKeyProvider(
    private val publicKey: String?
) : SigningKeyProvider {
    var didReset = false
    override fun getPublicKey(): String? = publicKey
    override fun resetSigningKey() {
        didReset = true
    }
}

private class FakeDeviceAttestationService : DeviceAttestationService {
    override suspend fun getRegistrationIntegrityToken(deviceId: String, publicKey: String): String {
        return "registration-token"
    }

    override suspend fun getUploadIntegrityToken(metadataJson: String): String {
        return "upload-token"
    }
}

private class FakeTokenStore(
    accessToken: String? = null,
    refreshToken: String? = null,
    userId: String? = null,
    private var deviceId: String? = "device-1",
) : TokenStore {
    var storedAccessToken: String? = accessToken
        private set
    var storedRefreshToken: String? = refreshToken
        private set
    var storedUserId: String? = userId
        private set

    override fun getAccessToken(): String? = storedAccessToken
    override fun saveAccessToken(token: String) { storedAccessToken = token }
    override fun getRefreshToken(): String? = storedRefreshToken
    override fun saveRefreshToken(token: String) { storedRefreshToken = token }
    override fun getUserId(): String? = storedUserId
    override fun saveUserId(userId: String) { storedUserId = userId }
    override fun getDeviceId(): String? = deviceId
    override fun saveDeviceId(deviceId: String) { this.deviceId = deviceId }
    override fun getOrCreateDeviceId(): String = deviceId ?: "device-1".also { deviceId = it }
    override fun clearAll(clearDeviceId: Boolean) {
        storedAccessToken = null
        storedRefreshToken = null
        storedUserId = null
        if (clearDeviceId) {
            deviceId = null
        }
    }
    override fun hasValidTokens(): Boolean = storedAccessToken != null && storedRefreshToken != null
}

private class FakeDraftCaptureManager : DraftCaptureManager {
    var didReset = false
    var didClearCurrentUserCaptures = false
    override fun reset() {
        didReset = true
    }
    override fun clearCurrentUserCaptures() {
        didClearCurrentUserCaptures = true
    }
}

private class FakeApiService : ApiService {
    val user = User(
        id = "user-1",
        email = "user@example.com",
        username = "test_user",
        displayName = "Test User",
        avatarUrl = null,
        isAnonymous = false,
        attributionDefault = false,
        createdAt = Date(0),
        updatedAt = Date(0),
    )
    var lastSyncProfileRequest: SyncProfileRequest? = null
    var lastRegisteredDevice: DeviceInfo? = null

    override suspend fun checkUsername(username: String): Response<UsernameAvailabilityResponse> {
        return Response.success(UsernameAvailabilityResponse(available = true, reason = null))
    }

    override suspend fun syncProfile(request: SyncProfileRequest): Response<SyncProfileResponse> {
        lastSyncProfileRequest = request
        return Response.success(
            SyncProfileResponse(
                profile = SyncedProfile(
                    id = user.id,
                    displayName = user.displayName,
                    avatarUrl = user.avatarUrl,
                    username = user.username,
                    isAnonymous = user.isAnonymous,
                )
            )
        )
    }

    override suspend fun registerDevice(deviceInfo: DeviceInfo): Response<DeviceRegistrationResponse> {
        lastRegisteredDevice = deviceInfo
        return Response.success(
            DeviceRegistrationResponse(
                device = RegisteredDevice(
                    id = "device-row-1",
                    deviceId = deviceInfo.deviceId,
                    platform = deviceInfo.platform,
                    deviceName = deviceInfo.deviceName,
                    registeredAt = "2026-04-01T00:00:00Z",
                ),
                attestChallenge = null,
            )
        )
    }

    override suspend fun getProfile(): Response<UserProfileResponse> {
        return Response.success(UserProfileResponse(user = user, stats = UserStats(1, 1)))
    }

    override suspend fun updateProfile(request: UpdateProfileRequest): Response<UserEnvelope> {
        return Response.success(UserEnvelope(user))
    }

    override suspend fun reportContent(request: ReportRequest): Response<ReportResponse> {
        return Response.success(ReportResponse(id = "report-1", status = "OPEN"))
    }

    override suspend fun deleteAccount(request: DeleteAccountRequest): Response<Unit> = Response.success(Unit)

    override suspend fun uploadCapture(
        file: MultipartBody.Part,
        metadata: RequestBody,
        attestationPayload: RequestBody?,
    ): Response<CaptureUploadResponse> {
        throw NotImplementedError()
    }

    override suspend fun getCaptures(page: Int, limit: Int): Response<CapturesResponse> {
        throw NotImplementedError()
    }

    override suspend fun getCapture(id: String): Response<CaptureResponse> {
        throw NotImplementedError()
    }

    override suspend fun lookupVerification(query: String): Response<VerificationLookupResponse> {
        throw NotImplementedError()
    }

    override suspend fun getPublicVerification(id: String): Response<PublicVerification> {
        throw NotImplementedError()
    }

    override suspend fun deleteCapture(id: String): Response<Unit> {
        throw NotImplementedError()
    }
}
