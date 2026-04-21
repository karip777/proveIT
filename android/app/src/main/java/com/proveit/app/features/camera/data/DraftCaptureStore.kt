package com.proveit.app.features.camera.data

import android.content.Context
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.proveit.app.core.models.CaptureUploadResponse
import com.proveit.app.core.storage.TokenStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

enum class DraftCaptureStatus {
    LOCAL,
    VERIFYING,
    VERIFIED,
    FAILED,
}

data class DraftCapture(
    val id: String,
    val filePath: String,
    val mimeType: String,
    val capturedAtMillis: Long,
    val fileSize: Int,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val isLocationPending: Boolean = false,
    val didLocationLookupFail: Boolean = false,
    val status: DraftCaptureStatus = DraftCaptureStatus.LOCAL,
    val verificationId: String? = null,
    val fileHash: String? = null,
    val remoteFileUrl: String? = null,
    val failureReason: String? = null,
)

interface DraftCaptureManager {
    fun reset()
    fun clearCurrentUserCaptures()
}

@Singleton
class DraftCaptureStore @Inject constructor(
    @ApplicationContext private val context: Context,
    private val gson: Gson,
    private val tokenStore: TokenStore,
) : DraftCaptureManager {
    private val rootDir = File(context.filesDir, "local_captures")
    private val listType = object : TypeToken<List<DraftCapture>>() {}.type

    private val _drafts = MutableStateFlow<List<DraftCapture>>(emptyList())
    val drafts: StateFlow<List<DraftCapture>> = _drafts.asStateFlow()

    private var loadedUserKey: String? = null
    private var currentDraftId: String? = null

    @Synchronized
    fun saveDraft(
        sourceFile: File,
        mimeType: String,
        capturedAtMillis: Long,
        latitude: Double? = null,
        longitude: Double? = null,
        isLocationPending: Boolean = false,
        didLocationLookupFail: Boolean = false,
    ): DraftCapture {
        ensureLoaded()

        val userKey = currentUserKey()
        val mediaDir = File(userDirectory(userKey), "media").apply { mkdirs() }
        val extension = sourceFile.extension.ifBlank {
            if (mimeType.startsWith("video/")) "mp4" else "jpg"
        }
        val id = UUID.randomUUID().toString()
        val targetFile = File(mediaDir, "$id.$extension")

        sourceFile.copyTo(targetFile, overwrite = true)
        if (sourceFile.absolutePath != targetFile.absolutePath) {
            sourceFile.delete()
        }

        val draft = DraftCapture(
            id = id,
            filePath = targetFile.absolutePath,
            mimeType = mimeType,
            capturedAtMillis = capturedAtMillis,
            fileSize = targetFile.length().toInt(),
            latitude = latitude,
            longitude = longitude,
            isLocationPending = isLocationPending,
            didLocationLookupFail = didLocationLookupFail,
        )

        currentDraftId = draft.id
        replaceDrafts(listOf(draft) + _drafts.value)
        return draft
    }

    @Synchronized
    fun getDraft(draftId: String): DraftCapture? {
        ensureLoaded()
        val draft = _drafts.value.firstOrNull { it.id == draftId } ?: return null
        if (!File(draft.filePath).exists()) {
            deleteDraft(draftId, deleteFile = false)
            return null
        }
        currentDraftId = draft.id
        return draft
    }

    @Synchronized
    fun getAllDrafts(): List<DraftCapture> {
        ensureLoaded()
        return _drafts.value
    }

    @Synchronized
    fun markVerificationStarted(draftId: String) {
        updateDraft(draftId) { it.copy(status = DraftCaptureStatus.VERIFYING, failureReason = null) }
    }

    @Synchronized
    fun markVerified(draftId: String, response: CaptureUploadResponse) {
        updateDraft(draftId) {
            it.copy(
                status = DraftCaptureStatus.VERIFIED,
                verificationId = response.capture.id,
                fileHash = response.capture.fileHash,
                remoteFileUrl = response.capture.fileUrl,
                failureReason = null,
                latitude = it.latitude ?: response.capture.latitude,
                longitude = it.longitude ?: response.capture.longitude,
                isLocationPending = false,
            )
        }
    }

    @Synchronized
    fun markVerificationFailed(draftId: String, failureReason: String) {
        updateDraft(draftId) {
            it.copy(
                status = DraftCaptureStatus.FAILED,
                failureReason = failureReason,
            )
        }
    }

    @Synchronized
    fun updateLocation(
        draftId: String,
        latitude: Double?,
        longitude: Double?,
        didLookupFail: Boolean,
    ) {
        updateDraft(draftId) {
            it.copy(
                latitude = latitude,
                longitude = longitude,
                isLocationPending = false,
                didLocationLookupFail = didLookupFail,
            )
        }
    }

    @Synchronized
    fun deleteDraft(draftId: String, deleteFile: Boolean = true) {
        ensureLoaded()
        val target = _drafts.value.firstOrNull { it.id == draftId }
        if (deleteFile && target != null) {
            File(target.filePath).delete()
        }
        replaceDrafts(_drafts.value.filterNot { it.id == draftId })
        if (currentDraftId == draftId) {
            currentDraftId = _drafts.value.firstOrNull()?.id
        }
    }

    @Synchronized
    fun clearCurrent(deleteFile: Boolean) {
        val draftId = currentDraftId ?: return
        deleteDraft(draftId, deleteFile = deleteFile)
    }

    @Synchronized
    override fun clearCurrentUserCaptures() {
        ensureLoaded()
        _drafts.value.forEach { File(it.filePath).delete() }
        replaceDrafts(emptyList())
        userDirectory(currentUserKey()).deleteRecursively()
        currentDraftId = null
    }

    override fun reset() {
        loadedUserKey = null
        currentDraftId = null
        _drafts.value = emptyList()
        rootDir.deleteRecursively()
    }

    @Synchronized
    private fun ensureLoaded() {
        val userKey = currentUserKey()
        if (loadedUserKey == userKey) {
            return
        }

        val userDir = userDirectory(userKey).apply { mkdirs() }
        val metadataFile = File(userDir, "metadata.json")
        val loaded = if (metadataFile.exists()) {
            runCatching {
                gson.fromJson<List<DraftCapture>>(metadataFile.readText(), listType)
            }.getOrNull().orEmpty()
        } else {
            emptyList()
        }

        loadedUserKey = userKey
        currentDraftId = null
        replaceDrafts(
            loaded.filter { File(it.filePath).exists() }
        )
    }

    @Synchronized
    private fun updateDraft(
        draftId: String,
        transform: (DraftCapture) -> DraftCapture,
    ) {
        ensureLoaded()
        replaceDrafts(
            _drafts.value.map { draft ->
                if (draft.id == draftId) transform(draft) else draft
            }
        )
    }

    @Synchronized
    private fun replaceDrafts(newDrafts: List<DraftCapture>) {
        val normalized = newDrafts
            .distinctBy { it.id }
            .sortedByDescending { it.capturedAtMillis }
        _drafts.value = normalized
        persist()
    }

    @Synchronized
    private fun persist() {
        val userKey = loadedUserKey ?: currentUserKey()
        val userDir = userDirectory(userKey).apply { mkdirs() }
        File(userDir, "metadata.json").writeText(gson.toJson(_drafts.value))
    }

    private fun currentUserKey(): String {
        return tokenStore.getUserId() ?: "signed_out"
    }

    private fun userDirectory(userKey: String): File {
        return File(rootDir, userKey)
    }
}
