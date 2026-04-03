package com.proveit.app.features.camera.ui

import android.net.Uri
import android.widget.VideoView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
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
import java.io.File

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
                        state.error?.let { error ->
                            Snackbar {
                                Text(error)
                            }
                        }

                        Button(
                            onClick = { viewModel.verifyAndPrepareShare() },
                            enabled = !state.isVerifying,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            if (state.isVerifying) {
                                CircularProgressIndicator(
                                    modifier = Modifier.height(20.dp),
                                    strokeWidth = 2.dp,
                                    color = MaterialTheme.colorScheme.onPrimary
                                )
                            } else {
                                Text("Verify & Share")
                            }
                        }

                        OutlinedButton(
                            onClick = {
                                viewModel.deleteDraft()
                                onDelete()
                            },
                            enabled = !state.isVerifying,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Delete")
                        }
                    }
                }
            }
        }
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
