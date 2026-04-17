package com.proveit.app.features.gallery.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.PlayCircleFilled
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Sort
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshContainer
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.proveit.app.core.models.Capture
import com.proveit.app.core.models.VerificationStatus
import com.proveit.app.features.gallery.GalleryViewModel

/**
 * Gallery screen showing user's captures.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GalleryScreen(
    viewModel: GalleryViewModel = hiltViewModel(),
    onOpenCamera: () -> Unit,
    onCaptureClick: (String) -> Unit
) {
    val galleryState by viewModel.galleryState.collectAsState()
    val pullRefreshState = rememberPullToRefreshState()
    var newestFirst by rememberSaveable { mutableStateOf(true) }
    val captures = remember(galleryState.captures, newestFirst) {
        if (newestFirst) {
            galleryState.captures.sortedByDescending { it.capturedAt }
        } else {
            galleryState.captures.sortedBy { it.capturedAt }
        }
    }
    val totalSizeBytes = remember(captures) { captures.sumOf { it.fileSize.toLong() } }

    LaunchedEffect(Unit) {
        viewModel.loadCaptures()
    }
    
    // Handle refresh
    if (pullRefreshState.isRefreshing) {
        LaunchedEffect(true) {
            viewModel.refresh()
            pullRefreshState.endRefresh()
        }
    }
    
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("My Captures")
                        galleryState.quota?.let { quota ->
                            Text(
                                text = "${quota.photos.remaining} photos left · ${quota.videos.remaining} videos left",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            )
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .nestedScroll(pullRefreshState.nestedScrollConnection)
        ) {
            when {
                galleryState.isLoading && galleryState.captures.isEmpty() -> {
                    LoadingContent()
                }
                captures.isEmpty() -> {
                    EmptyContent(onOpenCamera = onOpenCamera)
                }
                else -> {
                    CapturesGrid(
                        captures = captures,
                        onCaptureClick = onCaptureClick,
                        onLoadMore = { viewModel.loadMore() },
                        hasMore = galleryState.hasMore
                    )
                }
            }
            
            PullToRefreshContainer(
                state = pullRefreshState,
                modifier = Modifier.align(Alignment.TopCenter)
            )
        }
    }
}

@Composable
private fun LoadingContent() {
    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.Center
    ) {
        CircularProgressIndicator()
    }
}

@Composable
private fun EmptyContent(
    onOpenCamera: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            text = "No Captures Yet",
            style = MaterialTheme.typography.headlineSmall
        )
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Start capturing verified moments with the camera.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(16.dp))
        Button(onClick = onOpenCamera) {
            Icon(
                imageVector = Icons.Default.PhotoCamera,
                contentDescription = null
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text("Open Camera")
        }
    }
}

@Composable
private fun CapturesGrid(
    captures: List<Capture>,
    onCaptureClick: (String) -> Unit,
    onLoadMore: () -> Unit,
    hasMore: Boolean
) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(3),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        items(captures, key = { it.id }) { capture ->
            CaptureGridItem(
                capture = capture,
                onClick = { onCaptureClick(capture.id) }
            )
        }
        
        if (hasMore) {
            item {
                LaunchedEffect(Unit) {
                    onLoadMore()
                }
                Box(
                    modifier = Modifier
                        .aspectRatio(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(modifier = Modifier.size(24.dp))
                }
            }
        }
    }
}

private fun formatFileSize(bytes: Long): String {
    return when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> String.format("%.1f KB", bytes / 1024.0)
        bytes < 1024 * 1024 * 1024 -> String.format("%.1f MB", bytes / (1024.0 * 1024.0))
        else -> String.format("%.1f GB", bytes / (1024.0 * 1024.0 * 1024.0))
    }
}

@Composable
private fun CaptureGridItem(
    capture: Capture,
    onClick: () -> Unit
) {
    val interactionSource = remember { MutableInteractionSource() }

    Box(
        modifier = Modifier
            .aspectRatio(1f)
            .fillMaxWidth()
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                onClick = onClick
            )
    ) {
        if (capture.isVideo) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Default.PlayCircleFilled,
                    contentDescription = "Video capture",
                    tint = Color.White,
                    modifier = Modifier.size(42.dp)
                )
            }
        } else {
            AsyncImage(
                model = capture.fileUrl,
                contentDescription = "Capture",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
        
        // Verification badge
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(6.dp)
                .size(20.dp)
                .background(
                    Color.Black.copy(alpha = 0.5f),
                    CircleShape
                ),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = when (capture.verificationStatus) {
                    VerificationStatus.VERIFIED -> Icons.Default.CheckCircle
                    VerificationStatus.PENDING -> Icons.Default.Schedule
                    VerificationStatus.FAILED -> Icons.Default.Error
                    VerificationStatus.EXPIRED -> Icons.Default.Error
                },
                contentDescription = capture.verificationStatus.displayName,
                tint = when (capture.verificationStatus) {
                    VerificationStatus.VERIFIED -> Color.Green
                    VerificationStatus.PENDING -> Color.Yellow
                    VerificationStatus.FAILED -> Color.Red
                    VerificationStatus.EXPIRED -> Color.Gray
                },
                modifier = Modifier.size(14.dp)
            )
        }
    }
}
