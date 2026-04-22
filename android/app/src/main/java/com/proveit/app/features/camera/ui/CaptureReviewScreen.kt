package com.proveit.app.features.camera.ui

import android.net.Uri
import android.widget.VideoView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.proveit.app.features.camera.data.DraftCapture
import com.proveit.app.features.camera.data.DraftCaptureStatus
import java.io.File
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptureReviewScreen(
    draftId: String,
    viewModel: CaptureReviewViewModel = hiltViewModel(),
    onDone: () -> Unit,
    onDelete: () -> Unit
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current

    LaunchedEffect(draftId) {
        viewModel.loadDraft(draftId)
    }

    LaunchedEffect(state.pendingShare) {
        val payload = state.pendingShare ?: return@LaunchedEffect
        context.startActivity(com.proveit.app.core.share.createShareIntent(context, payload))
        viewModel.consumePendingShare()
        onDone()
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Review Capture") },
                navigationIcon = {
                    TextButton(onClick = onDelete) {
                        Text("Cancel")
                    }
                }
            )
        }
    ) { padding ->
        when {
            state.isLoading -> {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator()
                }
            }
            state.draft == null -> {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Draft capture not found.")
                }
            }
            else -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                ) {
                    DraftMediaPreview(
                        filePath = state.draft!!.filePath,
                        mimeType = state.draft!!.mimeType,
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f)
                    )

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        DraftStatusCard(state.draft!!)
                        DraftLocationRow(state.draft!!)

                        state.error?.let { error ->
                            Snackbar {
                                Text(error)
                            }
                        }

                        if (state.canShowAttribution) {
                            AttributionToggleRow(
                                checked = state.showAttribution,
                                enabled = !state.isVerifying,
                                onCheckedChange = viewModel::setShowAttribution
                            )
                        }

                        Button(
                            onClick = { viewModel.verifyAndPrepareShare() },
                            enabled = !state.isVerifying && state.draft!!.status != DraftCaptureStatus.VERIFYING,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            if (state.isVerifying || state.draft!!.status == DraftCaptureStatus.VERIFYING) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.Center,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    CircularProgressIndicator(
                                        modifier = Modifier.height(20.dp),
                                        strokeWidth = 2.dp,
                                        color = MaterialTheme.colorScheme.onPrimary
                                    )
                                    Spacer(modifier = Modifier.width(12.dp))
                                    Text("Verifying...")
                                }
                            } else {
                                Text(
                                    when (state.draft!!.status) {
                                        DraftCaptureStatus.VERIFIED -> "Share Proof"
                                        DraftCaptureStatus.LOCAL,
                                        DraftCaptureStatus.FAILED -> "Verify & Share"
                                        DraftCaptureStatus.VERIFYING -> "Verifying..."
                                    }
                                )
                            }
                        }

                        state.verificationHint?.takeIf { state.isVerifying }?.let { hint ->
                            Text(
                                text = hint,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }

                        OutlinedButton(
                            onClick = {
                                viewModel.deleteDraft()
                                onDelete()
                            },
                            enabled = !state.isVerifying && state.draft!!.status != DraftCaptureStatus.VERIFIED,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                if (state.draft!!.status == DraftCaptureStatus.VERIFIED) {
                                    "Verified captures are locked"
                                } else {
                                    "Delete"
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DraftStatusCard(draft: DraftCapture) {
    val (title, description) = when (draft.status) {
        DraftCaptureStatus.LOCAL -> "Saved Locally" to "This capture is stored on device and has not been verified yet."
        DraftCaptureStatus.VERIFYING -> "Verifying" to "Verification is in progress."
        DraftCaptureStatus.VERIFIED -> "Verified" to "This capture has been cryptographically verified and is ready to share."
        DraftCaptureStatus.FAILED -> "Verification Failed" to (draft.failureReason ?: "This capture could not be verified.")
    }

    Surface(
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium
            )
            Text(
                text = description,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun DraftLocationRow(draft: DraftCapture) {
    val text = when {
        draft.latitude != null && draft.longitude != null ->
            String.format(Locale.US, "Location: %.4f, %.4f", draft.latitude, draft.longitude)
        draft.isLocationPending ->
            "Location metadata is still loading."
        draft.didLocationLookupFail ->
            "Location unavailable for this capture."
        else ->
            "Location not included."
    }

    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
}

@Composable
private fun AttributionToggleRow(
    checked: Boolean,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(
            modifier = Modifier.weight(1f)
        ) {
            Text(
                text = "Show my name on verification page",
                style = MaterialTheme.typography.bodyMedium
            )
            Text(
                text = "You can hide attribution for this capture before sharing it.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            enabled = enabled
        )
    }
}

@Composable
private fun DraftMediaPreview(
    filePath: String,
    mimeType: String,
    modifier: Modifier = Modifier
) {
    if (mimeType.startsWith("video/")) {
        AndroidView(
            factory = { context ->
                VideoView(context).apply {
                    setVideoURI(Uri.fromFile(File(filePath)))
                    setOnPreparedListener { player ->
                        player.isLooping = true
                        start()
                    }
                }
            },
            modifier = modifier
        )
    } else {
        AsyncImage(
            model = File(filePath),
            contentDescription = "Captured media",
            contentScale = ContentScale.Fit,
            modifier = modifier
        )
    }
}
