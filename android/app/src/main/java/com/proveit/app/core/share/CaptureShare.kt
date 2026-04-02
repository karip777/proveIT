package com.proveit.app.core.share

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.proveit.app.BuildConfig
import com.proveit.app.core.network.normalizeAppBaseUrl
import java.io.File

data class SharePayload(
    val verifyUrl: String,
    val filePath: String? = null,
    val mimeType: String? = null
)

fun buildVerifyUrl(captureId: String): String {
    val appBaseUrl = normalizeAppBaseUrl(BuildConfig.APP_BASE_URL)
    return "$appBaseUrl/verify/$captureId"
}

fun createShareIntent(context: Context, payload: SharePayload): Intent {
    val shareMessage = "Verify this capture: ${payload.verifyUrl}"
    val intent = Intent(Intent.ACTION_SEND).apply {
        putExtra(Intent.EXTRA_TEXT, shareMessage)
    }

    if (!payload.filePath.isNullOrBlank() && !payload.mimeType.isNullOrBlank()) {
        val uri = FileProvider.getUriForFile(
            context,
            "${BuildConfig.APPLICATION_ID}.fileprovider",
            File(payload.filePath)
        )
        intent.type = payload.mimeType
        intent.putExtra(Intent.EXTRA_STREAM, uri)
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    } else {
        intent.type = "text/plain"
    }

    return Intent.createChooser(intent, "Share capture")
}
