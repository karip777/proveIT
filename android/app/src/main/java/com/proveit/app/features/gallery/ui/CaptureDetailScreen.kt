package com.proveit.app.features.gallery.ui

import android.net.Uri
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.proveit.app.core.models.Capture
import com.proveit.app.core.models.VerificationStatus
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptureDetailScreen(
    viewModel: CaptureDetailViewModel = hiltViewModel(),
    onBack: () -> Unit
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current

    LaunchedEffect(state.pendingShare) {
        val payload = state.pendingShare ?: return@LaunchedEffect
        context.startActivity(com.proveit.app.core.share.createShareIntent(context, payload))
        viewModel.consumePendingShare()
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Capture") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("Back")
                    }
                }
            )
        }
    ) { padding ->
        when {
            state.isLoading -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding),
                    verticalArrangement = Arrangement.Center
                ) {
                    CircularProgressIndicator()
                }
            }
            state.capture == null -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding),
                    verticalArrangement = Arrangement.Center
                ) {
                    Text("Capture not found.")
                }
            }
            else -> {
                val capture = state.capture!!
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                ) {
                    RemoteCapturePreview(
                        fileUrl = capture.fileUrl,
                        isVideo = capture.isVideo,
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f)
                    )

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        VerificationStatusCard(capture = capture)
                        MetadataCard(capture = capture)

                        Spacer(modifier = Modifier.height(8.dp))

                        Button(
                            onClick = { viewModel.share() },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Share")
                        }

                        if (state.canDelete) {
                            OutlinedButton(
                                onClick = {
                                    viewModel.deleteCapture()
                                    onBack()
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("Delete")
                            }
                        } else {
                            Text(
                                text = "Verified and pending captures are immutable from this view.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun VerificationStatusCard(capture: Capture) {
    val statusColor = when (capture.verificationStatus) {
        VerificationStatus.LOCAL -> Color(0xFF2563EB)
        VerificationStatus.VERIFIED -> Color(0xFF16A34A)
        VerificationStatus.PENDING -> Color(0xFFF59E0B)
        VerificationStatus.FAILED -> Color(0xFFDC2626)
        VerificationStatus.EXPIRED -> Color(0xFF6B7280)
    }

    val description = when (capture.verificationStatus) {
        VerificationStatus.LOCAL -> "This capture is saved on device and has not been verified yet."
        VerificationStatus.VERIFIED -> "This capture has been cryptographically verified as authentic."
        VerificationStatus.PENDING -> "Verification is still processing."
        VerificationStatus.FAILED -> capture.failureReason ?: "This capture could not be verified."
        VerificationStatus.EXPIRED -> "Verification has expired."
    }

    Surface(
        color = statusColor.copy(alpha = 0.12f),
        shape = MaterialTheme.shapes.large
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp)
        ) {
            Text(
                text = capture.verificationStatus.displayName,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = statusColor
            )
            Text(
                text = description,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp)
            )
            capture.trust?.let { trust ->
                Text(
                    text = trust.label,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 8.dp)
                )
            }
        }
    }
}

@Composable
private fun MetadataCard(capture: Capture) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.large),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            MetadataRow("Captured", capture.formattedDate)
            MetadataRow("Device", capture.deviceName ?: "Unknown")
            MetadataRow("File Size", formatFileSize(capture.fileSize.toLong()))
            MetadataRow("Hash", "${capture.fileHash.take(16)}...")
            if (capture.hasLocation) {
                MetadataRow(
                    "Location",
                    String.format(
                        Locale.US,
                        "%.4f, %.4f",
                        capture.latitude,
                        capture.longitude
                    )
                )
            }
            Text(
                text = capture.fileHash,
                style = MaterialTheme.typography.bodySmall,
                fontFamily = FontFamily.Monospace,
                textAlign = TextAlign.Start,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        MaterialTheme.colorScheme.surface,
                        MaterialTheme.shapes.medium
                    )
                    .padding(12.dp)
            )
        }
    }
}

@Composable
private fun MetadataRow(
    label: String,
    value: String
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.End
        )
    }
}

private fun formatFileSize(bytes: Long): String {
    return when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
        else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    }
}

@Composable
private fun RemoteCapturePreview(
    fileUrl: String,
    isVideo: Boolean,
    modifier: Modifier = Modifier
) {
    if (isVideo) {
        AndroidView(
            factory = { context ->
                VideoView(context).apply {
                    setVideoURI(Uri.parse(fileUrl))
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
            model = fileUrl,
            contentDescription = "Capture",
            contentScale = ContentScale.Fit,
            modifier = modifier
        )
    }
}
