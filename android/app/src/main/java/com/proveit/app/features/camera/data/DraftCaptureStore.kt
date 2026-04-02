package com.proveit.app.features.camera.data

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

data class DraftCapture(
    val id: String,
    val filePath: String,
    val mimeType: String,
    val capturedAtMillis: Long
)

interface DraftCaptureManager {
    fun reset()
}

@Singleton
class DraftCaptureStore @Inject constructor(
    @ApplicationContext private val context: Context
) : DraftCaptureManager {
    private var currentDraft: DraftCapture? = null

    fun saveDraft(sourceFile: File, mimeType: String, capturedAtMillis: Long): DraftCapture {
        clearCurrent(deleteFile = true)

        val draftsDir = File(context.cacheDir, "capture_drafts").apply {
            mkdirs()
        }
        val targetFile = File(draftsDir, "${UUID.randomUUID()}.${sourceFile.extension.ifBlank { "jpg" }}")
        sourceFile.copyTo(targetFile, overwrite = true)
        if (sourceFile.absolutePath != targetFile.absolutePath) {
            sourceFile.delete()
        }

        return DraftCapture(
            id = UUID.randomUUID().toString(),
            filePath = targetFile.absolutePath,
            mimeType = mimeType,
            capturedAtMillis = capturedAtMillis
        ).also { currentDraft = it }
    }

    fun getDraft(draftId: String): DraftCapture? {
        val draft = currentDraft ?: return null
        if (draft.id != draftId) return null
        if (!File(draft.filePath).exists()) {
            currentDraft = null
            return null
        }
        return draft
    }

    fun clearCurrent(deleteFile: Boolean) {
        val draft = currentDraft
        if (deleteFile && draft != null) {
            File(draft.filePath).delete()
        }
        currentDraft = null
    }

    override fun reset() {
        clearCurrent(deleteFile = true)
        File(context.cacheDir, "capture_drafts").deleteRecursively()
    }
}
