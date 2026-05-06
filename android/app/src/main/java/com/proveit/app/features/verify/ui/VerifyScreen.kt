package com.proveit.app.features.verify.ui

import android.content.Intent
import android.net.Uri
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.VideoView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView as AndroidTextView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.proveit.app.core.network.ReportReason
import com.proveit.app.features.verify.PublicVerification
import com.proveit.app.features.verify.ReportDialogState
import com.proveit.app.features.verify.VerifyScreenState
import com.proveit.app.features.verify.VerifyViewModel
import java.text.DecimalFormat
import java.text.SimpleDateFormat
import java.util.Locale

private data class VerifyColors(
    val background: Color,
    val card: Color,
    val field: Color,
    val border: Color,
    val cardBorder: Color,
    val accent: Color,
    val onAccent: Color,
    val text: Color,
    val muted: Color,
    val softMuted: Color,
    val hint: Color,
    val pageMuted: Color,
    val pageHint: Color,
    val detailMuted: Color,
    val detailHint: Color,
    val blue: Color,
    val warning: Color,
)

private val LocalVerifyColors = staticCompositionLocalOf {
    VerifyColors(
        background = Color(0xFF0A0A0A),
        card = Color(0xFF171717),
        field = Color(0xFF171717),
        border = Color(0xFF333333),
        cardBorder = Color(0xFF262626),
        accent = Color(0xFF2563EB),
        onAccent = Color.White,
        text = Color.White,
        muted = Color(0xFFA3A3A3),
        softMuted = Color(0xFF737373),
        hint = Color(0xFF525252),
        pageMuted = Color(0xFFA3A3A3),
        pageHint = Color(0xFF525252),
        detailMuted = Color(0xFFA3A3A3),
        detailHint = Color(0xFF737373),
        blue = Color(0xFF3B82F6),
        warning = Color(0xFFEAB308),
    )
}

@Composable
private fun verifyColors(): VerifyColors {
    val scheme = MaterialTheme.colorScheme
    val isLight = scheme.background.luminance() > 0.5f
    return VerifyColors(
        background = scheme.background,
        card = scheme.surface,
        field = scheme.surfaceVariant,
        border = scheme.outline.copy(alpha = 0.72f),
        cardBorder = scheme.outlineVariant,
        accent = scheme.primary,
        onAccent = scheme.onPrimary,
        text = scheme.onSurface,
        muted = scheme.onSurfaceVariant,
        softMuted = scheme.onSurfaceVariant.copy(alpha = 0.78f),
        hint = scheme.onSurfaceVariant.copy(alpha = 0.68f),
        pageMuted = if (isLight) scheme.onSurface else scheme.onSurfaceVariant,
        pageHint = if (isLight) scheme.onSurface else scheme.onSurfaceVariant.copy(alpha = 0.68f),
        detailMuted = if (isLight) scheme.onSurface else scheme.onSurfaceVariant.copy(alpha = 0.78f),
        detailHint = if (isLight) scheme.onSurface else scheme.onSurfaceVariant.copy(alpha = 0.68f),
        blue = Color(0xFF3B82F6),
        warning = Color(0xFFEAB308),
    )
}

@Composable
fun VerifyScreen(
    viewModel: VerifyViewModel = hiltViewModel()
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current

    CompositionLocalProvider(LocalVerifyColors provides verifyColors()) {
        when (val screen = state.screen) {
            VerifyScreenState.Lookup -> {
                VerifyLookupPage(
                    query = state.query,
                    isLoading = state.isLoading,
                    placeholder = "Enter word code, hash, or verification link...",
                    onQueryChange = viewModel::updateQuery,
                    onSubmit = viewModel::submit
                )
            }

            is VerifyScreenState.NotFound -> {
                VerifyNotFoundPage(
                    query = state.query,
                    resultQuery = screen.query,
                    isLoading = state.isLoading,
                    isError = screen.isError,
                    onQueryChange = viewModel::updateQuery,
                    onSubmit = viewModel::submit
                )
            }

            is VerifyScreenState.Detail -> {
                VerifyDetailPage(
                    verification = screen.verification,
                    onBack = viewModel::resetToLookup,
                    onOpenUrl = { url ->
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    },
                    onReport = viewModel::openReportDialog
                )
            }
        }

        if (state.reportDialog.isVisible) {
            ReportCaptureDialog(
                state = state.reportDialog,
                onDismiss = viewModel::dismissReportDialog,
                onReasonChange = viewModel::updateReportReason,
                onDetailsChange = viewModel::updateReportDetails,
                onSubmit = viewModel::submitReport
            )
        }
    }
}

@Composable
private fun VerifyLookupPage(
    query: String,
    isLoading: Boolean,
    placeholder: String,
    onQueryChange: (String) -> Unit,
    onSubmit: () -> Unit
) {
    val colors = LocalVerifyColors.current

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 24.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(modifier = Modifier.height(24.dp))
            VerifyShield()
            Spacer(modifier = Modifier.height(28.dp))
            Text(
                text = buildAnnotatedString {
                    append("Verify any photo or\nvideo is ")
                    pushStyle(SpanStyle(color = colors.accent))
                    append("real")
                    pop()
                },
                color = colors.text,
                fontSize = 28.sp,
                lineHeight = 31.sp,
                fontWeight = FontWeight.ExtraBold,
                textAlign = TextAlign.Center
            )
            Spacer(modifier = Modifier.height(20.dp))
            Text(
                text = "ProveIT uses cryptographic verification to prove photos and videos haven't been tampered with. Verify any capture instantly.",
                color = colors.pageMuted,
                fontSize = 17.sp,
                lineHeight = 28.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(28.dp))
            VerifySearchForm(
                query = query,
                placeholder = placeholder,
                isLoading = isLoading,
                onQueryChange = onQueryChange,
                onSubmit = onSubmit
            )
            Spacer(modifier = Modifier.height(12.dp))
            Text(
                text = "Try: room-tooled-macro  |  room tooled macro  |  room,tooled,macro  |  a SHA-256 hash",
                color = colors.pageHint,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(20.dp))
            FlowRow(
                horizontalArrangement = Arrangement.Center,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                VerifyTrustLabel("HARDWARE-SIGNED")
                VerifyTrustLabel("SERVER-VERIFIED")
                VerifyTrustLabel("BLOCKCHAIN-SEALED")
            }
        }
    }
}

@Composable
private fun VerifyNotFoundPage(
    query: String,
    resultQuery: String,
    isLoading: Boolean,
    isError: Boolean,
    onQueryChange: (String) -> Unit,
    onSubmit: () -> Unit
) {
    val colors = LocalVerifyColors.current

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 24.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(modifier = Modifier.height(48.dp))
            Text(
                text = if (isError) "⚠️" else "\uD83D\uDD0E",
                fontSize = 48.sp
            )
            Spacer(modifier = Modifier.height(16.dp))
            Text(
                text = if (isError) "Something went wrong" else "No match found",
                color = colors.text,
                fontSize = 22.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = resultQuery,
                color = colors.pageMuted,
                fontSize = 13.sp,
                fontFamily = FontFamily.Monospace,
                modifier = Modifier
                    .background(colors.card, RoundedCornerShape(8.dp))
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(8.dp))
                    .padding(horizontal = 16.dp, vertical = 8.dp)
            )
            Spacer(modifier = Modifier.height(24.dp))
            Text(
                text = if (isError) {
                    "An error occurred while searching. Please try again in a moment."
                } else {
                    "We couldn't find a verified capture matching your query. Make sure you're entering a valid three-word code, SHA-256 hash, or verification link."
                },
                color = colors.pageMuted,
                fontSize = 14.sp,
                lineHeight = 22.sp,
                textAlign = TextAlign.Center
            )
            Spacer(modifier = Modifier.height(24.dp))
            VerifySearchForm(
                query = query,
                placeholder = "Try again...",
                isLoading = isLoading,
                onQueryChange = onQueryChange,
                onSubmit = onSubmit
            )
        }
    }
}

@Composable
private fun VerifyDetailPage(
    verification: PublicVerification,
    onBack: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onReport: () -> Unit
) {
    val colors = LocalVerifyColors.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp)
    ) {
        VerifyNewSearchTile(onClick = onBack)

        Spacer(modifier = Modifier.height(16.dp))

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.card, RoundedCornerShape(16.dp))
                .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
        ) {
            VerifyMedia(verification = verification)

            Column(
                modifier = Modifier.padding(20.dp)
            ) {
                VerifyStatusBadge(verification.displayVerified)
                Spacer(modifier = Modifier.height(12.dp))
                Text(
                    text = verification.wordCode,
                    color = colors.text,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = verification.subtitleText,
                    color = colors.detailMuted,
                    fontSize = 13.sp
                )

                Column(
                    modifier = Modifier
                        .padding(top = 16.dp)
                        .border(0.dp, Color.Transparent)
                ) {
                    Spacer(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(1.dp)
                            .background(colors.cardBorder)
                    )
                    Spacer(modifier = Modifier.height(16.dp))
                    verification.capturedBy?.let {
                        VerifyDetailRow("Captured by", it)
                    }
                    VerifyDetailRow("Captured", formatDate(verification.capturedAt))
                    VerifyDetailRow("Verified", formatDate(verification.uploadedAt))
                    VerifyDetailRow("Type", verification.mediaTypeLabel)
                    VerifyDetailRow("Size", formatFileSize(verification.fileSize))
                    if (verification.latitude != null && verification.longitude != null) {
                        VerifyDetailRow(
                            "Location",
                            "${DecimalFormat("0.00").format(verification.latitude)}, ${DecimalFormat("0.00").format(verification.longitude)}"
                        )
                    }
                }

                verification.mediaWarningTitle?.let { title ->
                    verification.mediaWarningNote?.let { note ->
                        Spacer(modifier = Modifier.height(16.dp))
                        VerifyWarningCard(title = title, note = note)
                    }
                }

                verification.naturalSceneDepthLabel?.let { depthLabel ->
                    Spacer(modifier = Modifier.height(8.dp))
                    VerifyBadgeRow("Scene depth", depthLabel)
                }

                Spacer(modifier = Modifier.height(12.dp))
                Text(
                    text = "SHA-256: ${verification.fileHash}",
                    color = colors.detailMuted,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(colors.background, RoundedCornerShape(8.dp))
                        .border(1.dp, colors.cardBorder, RoundedCornerShape(8.dp))
                        .padding(horizontal = 12.dp, vertical = 8.dp)
                )

                if (verification.c2pa.enabled) {
                    Spacer(modifier = Modifier.height(16.dp))
                    VerifySectionCard(
                        title = "CONTENT CREDENTIALS (C2PA)",
                        tint = colors.accent,
                        background = colors.accent.copy(alpha = 0.10f),
                        border = colors.accent.copy(alpha = 0.30f)
                    ) {
                        VerifyDetailRow("Signed by", verification.c2pa.claimGenerator ?: "ProveIT")
                        VerifyDetailRow("Certificate", verification.c2pa.certIssuer ?: "Self-signed (dev)")
                        verification.c2pa.signedAt?.let {
                            VerifyDetailRow("Signed at", formatDate(it))
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = "This ${if (verification.isVideo) "video" else "image"} contains an embedded C2PA manifest verifiable by Adobe Content Authenticity tools.",
                            color = colors.detailHint,
                            fontSize = 11.sp,
                            lineHeight = 16.sp
                        )
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))
                val txHash = verification.blockchain.txHash
                if (txHash != null) {
                    VerifySectionCard(
                        title = "ON-CHAIN PROOF (BASE L2)",
                        tint = colors.blue,
                        background = colors.blue.copy(alpha = 0.10f),
                        border = colors.blue.copy(alpha = 0.30f)
                    ) {
                        if (verification.blockchain.explorerUrl != null) {
                            VerifyLinkRow(
                                label = "Transaction",
                                value = "${txHash.take(10)}...${txHash.takeLast(8)}",
                                color = colors.blue,
                                onClick = { onOpenUrl(verification.blockchain.explorerUrl) }
                            )
                        } else {
                            VerifyDetailRow("Transaction", "${txHash.take(10)}...${txHash.takeLast(8)}")
                        }
                        verification.blockchain.blockNumber?.let {
                            VerifyDetailRow("Block", "#${DecimalFormat("#,###").format(it)}")
                        }
                        VerifyDetailRow("Network", verification.blockchain.networkLabel)
                        verification.blockchain.registeredAt?.let {
                            VerifyDetailRow("Registered", formatDate(it))
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = "This capture's SHA-256 hash is permanently recorded on the Base blockchain, providing tamper-proof proof of existence.",
                            color = colors.detailHint,
                            fontSize = 11.sp,
                            lineHeight = 16.sp
                        )
                    }
                } else if (verification.blockchain.status == "pending") {
                    VerifySectionCard(
                        title = "BLOCKCHAIN REGISTRATION PENDING",
                        tint = colors.warning,
                        background = colors.warning.copy(alpha = 0.12f),
                        border = colors.warning.copy(alpha = 0.30f)
                    ) {
                        Text(
                            text = "This capture is queued for on-chain registration. It will be recorded on the Base blockchain shortly.",
                            color = colors.detailHint,
                            fontSize = 11.sp,
                            lineHeight = 16.sp
                        )
                    }
                }

                TextButton(
                    onClick = onReport,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 16.dp),
                    contentPadding = PaddingValues(0.dp)
                ) {
                    Text(
                        text = "\uD83D\uDEA9 Report this content",
                        color = colors.detailHint,
                        fontSize = 12.sp
                    )
                }
            }
        }
    }
}

@Composable
private fun VerifyNewSearchTile(onClick: () -> Unit) {
    Button(onClick = onClick) {
        Icon(
            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
            contentDescription = null,
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text("New search")
    }
}

@Composable
private fun ReportCaptureDialog(
    state: ReportDialogState,
    onDismiss: () -> Unit,
    onReasonChange: (ReportReason) -> Unit,
    onDetailsChange: (String) -> Unit,
    onSubmit: () -> Unit
) {
    val colors = LocalVerifyColors.current

    AlertDialog(
        onDismissRequest = {
            if (!state.isSubmitting) {
                onDismiss()
            }
        },
        title = {
            Text(if (state.isSubmitted) "Report Submitted" else "Report Capture")
        },
        text = {
            if (state.isSubmitted) {
                Text("Thank you. We'll review this report and take appropriate action.")
            } else {
                Column(
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    ReportReason.entries.forEach { reason ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .selectable(
                                    selected = state.reason == reason,
                                    onClick = { onReasonChange(reason) }
                                ),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = reason.displayName,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                text = if (state.reason == reason) "Selected" else "",
                                color = colors.accent,
                                fontSize = 12.sp
                            )
                        }
                    }

                    TextField(
                        value = state.details,
                        onValueChange = onDetailsChange,
                        minLines = 3,
                        maxLines = 5,
                        label = { Text("Details (optional)") },
                        placeholder = { Text("Describe the issue...") }
                    )

                    state.error?.let {
                        Text(
                            text = it,
                            color = Color(0xFFEF4444),
                            fontSize = 13.sp
                        )
                    }
                }
            }
        },
        confirmButton = {
            if (state.isSubmitted) {
                TextButton(onClick = onDismiss) {
                    Text("Done")
                }
            } else {
                OutlinedButton(
                    onClick = onSubmit,
                    enabled = !state.isSubmitting
                ) {
                    if (state.isSubmitting) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp
                        )
                    } else {
                        Text("Submit Report")
                    }
                }
            }
        },
        dismissButton = {
            if (!state.isSubmitted) {
                TextButton(
                    onClick = onDismiss,
                    enabled = !state.isSubmitting
                ) {
                    Text("Cancel")
                }
            }
        }
    )
}

@Composable
private fun VerifyShield() {
    val colors = LocalVerifyColors.current

    Box(
        modifier = Modifier
            .size(72.dp)
            .background(
                brush = Brush.linearGradient(
                    colors = listOf(colors.accent, colors.accent.copy(alpha = 0.78f))
                ),
                shape = RoundedCornerShape(18.dp)
            ),
        contentAlignment = Alignment.Center
    ) {
        Text(text = "\uD83D\uDEE1", fontSize = 34.sp)
    }
}

@Composable
private fun VerifySearchForm(
    query: String,
    placeholder: String,
    isLoading: Boolean,
    onQueryChange: (String) -> Unit,
    onSubmit: () -> Unit
) {
    val colors = LocalVerifyColors.current
    val onQueryChangeState = rememberUpdatedState(onQueryChange)
    val onSubmitState = rememberUpdatedState(onSubmit)
    val density = androidx.compose.ui.platform.LocalDensity.current
    val fieldHeightPx = with(density) { 56.dp.roundToPx() }
    val cornerRadiusPx = with(density) { 12.dp.toPx() }
    val strokeWidthPx = with(density) { 1.dp.roundToPx() }
    val horizontalPaddingPx = with(density) { 16.dp.roundToPx() }
    val verticalPaddingPx = with(density) { 15.dp.roundToPx() }
    val buttonHorizontalPaddingPx = with(density) { 24.dp.roundToPx() }
    val progressSizePx = with(density) { 18.dp.roundToPx() }

    AndroidView(
        modifier = Modifier.fillMaxWidth(),
        factory = { context ->
            val backgroundDrawable = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = cornerRadiusPx
                setColor(colors.field.toArgb())
                setStroke(strokeWidthPx, colors.border.toArgb())
            }
            val buttonDrawable = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadii = floatArrayOf(
                    0f, 0f,
                    cornerRadiusPx, cornerRadiusPx,
                    cornerRadiusPx, cornerRadiusPx,
                    0f, 0f
                )
                setColor(colors.accent.toArgb())
            }

            val editText = EditText(context).apply {
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                setTextColor(colors.text.toArgb())
                setHintTextColor(colors.pageHint.toArgb())
                setPadding(horizontalPaddingPx, verticalPaddingPx, horizontalPaddingPx, verticalPaddingPx)
                setSingleLine(true)
                imeOptions = EditorInfo.IME_ACTION_SEARCH
                textSize = 15f
                minHeight = fieldHeightPx
                gravity = Gravity.CENTER_VERTICAL
                setOnEditorActionListener { _, actionId, _ ->
                    if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                        onSubmitState.value()
                        true
                    } else {
                        false
                    }
                }
                addTextChangedListener(object : TextWatcher {
                    override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                    override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                    override fun afterTextChanged(s: Editable?) {
                        val updatedText = s?.toString().orEmpty()
                        if (updatedText != query) {
                            onQueryChangeState.value(updatedText)
                        }
                    }
                })
            }

            val buttonText = AndroidTextView(context).apply {
                text = "Verify"
                setTextColor(colors.onAccent.toArgb())
                textSize = 15f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                gravity = Gravity.CENTER
            }

            val progressBar = ProgressBar(context).apply {
                isIndeterminate = true
                visibility = android.view.View.GONE
            }

            val buttonContainer = FrameLayout(context).apply {
                background = buttonDrawable
                setPadding(buttonHorizontalPaddingPx, verticalPaddingPx, buttonHorizontalPaddingPx, verticalPaddingPx)
                minimumHeight = fieldHeightPx
                isClickable = true
                isFocusable = true
                setOnClickListener { onSubmitState.value() }
                addView(
                    buttonText,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.WRAP_CONTENT,
                        FrameLayout.LayoutParams.WRAP_CONTENT,
                        Gravity.CENTER
                    )
                )
                addView(
                    progressBar,
                    FrameLayout.LayoutParams(progressSizePx, progressSizePx, Gravity.CENTER)
                )
            }

            LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = backgroundDrawable
                addView(
                    editText,
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                )
                addView(
                    buttonContainer,
                    LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.MATCH_PARENT
                    )
                )
                tag = VerifySearchFormHolder(
                    editText = editText,
                    button = buttonContainer,
                    buttonText = buttonText,
                    progressBar = progressBar
                )
            }
        },
        update = { view ->
            val holder = view.tag as VerifySearchFormHolder
            val backgroundDrawable = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = cornerRadiusPx
                setColor(colors.field.toArgb())
                setStroke(strokeWidthPx, colors.border.toArgb())
            }
            val buttonDrawable = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadii = floatArrayOf(
                    0f, 0f,
                    cornerRadiusPx, cornerRadiusPx,
                    cornerRadiusPx, cornerRadiusPx,
                    0f, 0f
                )
                setColor(colors.accent.toArgb())
            }
            view.background = backgroundDrawable
            holder.button.background = buttonDrawable
            holder.editText.setTextColor(colors.text.toArgb())
            holder.editText.setHintTextColor(colors.pageHint.toArgb())
            holder.buttonText.setTextColor(colors.onAccent.toArgb())
            if (holder.editText.text?.toString() != query) {
                holder.editText.setText(query)
                holder.editText.setSelection(query.length)
            }
            holder.editText.hint = placeholder
            holder.editText.isEnabled = !isLoading
            holder.button.isEnabled = !isLoading
            holder.button.alpha = if (isLoading) 0.85f else 1f
            holder.buttonText.visibility = if (isLoading) android.view.View.GONE else android.view.View.VISIBLE
            holder.progressBar.visibility = if (isLoading) android.view.View.VISIBLE else android.view.View.GONE
        }
    )
}

@Composable
private fun VerifyTrustLabel(label: String) {
    val colors = LocalVerifyColors.current

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.padding(horizontal = 10.dp)
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .background(colors.accent, CircleShape)
        )
        Text(
            text = label,
            color = colors.pageHint,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 1.sp
        )
    }
}

@Composable
private fun VerifyMedia(verification: PublicVerification) {
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .background(Color.Black)
    ) {
        val mediaWidthDp = maxWidth
        if (!verification.mediaAvailable) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(320.dp)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = "Media unavailable in local development",
                    color = Color.White,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center
                )
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Verification metadata loaded, but the storage object was not found for this local environment.",
                    color = Color.White.copy(alpha = 0.72f),
                    fontSize = 12.sp,
                    textAlign = TextAlign.Center
                )
            }
        } else if (verification.isVideo) {
            AndroidView(
                factory = { context ->
                    VideoView(context).apply {
                        setVideoURI(Uri.parse(verification.fileUrl))
                        setOnPreparedListener { player ->
                            player.isLooping = true
                            start()
                        }
                    }
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(320.dp)
            )
        } else {
            AsyncImage(
                model = verification.fileUrl,
                contentDescription = "Verified capture",
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(320.dp)
            )
        }

        if (verification.displayVerified) {
            VerifyProofWatermark(
                wordCode = verification.wordCode,
                mediaWidthDp = mediaWidthDp,
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding((mediaWidthDp * 0.02f).coerceAtLeast(8.dp))
            )
        }
    }
}

private data class VerifySearchFormHolder(
    val editText: EditText,
    val button: FrameLayout,
    val buttonText: AndroidTextView,
    val progressBar: ProgressBar
)

@Composable
private fun VerifyStatusBadge(verified: Boolean) {
    val colors = LocalVerifyColors.current
    val tint = if (verified) colors.accent else MaterialTheme.colorScheme.error
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier
            .background(tint.copy(alpha = 0.12f), CircleShape)
            .border(1.dp, tint.copy(alpha = 0.25f), CircleShape)
            .padding(horizontal = 14.dp, vertical = 6.dp)
    ) {
        Text(text = if (verified) "✓" else "✗", color = tint, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(
            text = if (verified) "Verified" else "Not Verified",
            color = tint,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold
        )
    }
}

@Composable
private fun VerifyDetailRow(label: String, value: String) {
    val colors = LocalVerifyColors.current

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(text = label, color = colors.detailMuted, fontSize = 13.sp)
        Text(
            text = value,
            color = colors.text,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            textAlign = TextAlign.End
        )
    }
}

@Composable
private fun VerifyBadgeRow(label: String, badgeText: String) {
    val colors = LocalVerifyColors.current

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top
    ) {
        Text(text = label, color = colors.detailMuted, fontSize = 13.sp)
        Text(
            text = "✅ $badgeText",
            color = colors.detailMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier
                .background(colors.cardBorder, RoundedCornerShape(6.dp))
                .padding(horizontal = 8.dp, vertical = 3.dp)
        )
    }
}

@Composable
private fun VerifyWarningCard(title: String, note: String) {
    val colors = LocalVerifyColors.current

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.warning.copy(alpha = 0.12f), RoundedCornerShape(10.dp))
            .border(1.dp, colors.warning.copy(alpha = 0.31f), RoundedCornerShape(10.dp))
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(text = "⚠", fontSize = 18.sp)
        Column {
            Text(
                text = title,
                color = colors.warning,
                fontSize = 13.sp,
                lineHeight = 18.sp
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = note,
                color = colors.detailMuted,
                fontSize = 11.sp,
                lineHeight = 16.sp
            )
        }
    }
}

@Composable
private fun VerifyProofWatermark(wordCode: String, mediaWidthDp: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier) {
    val baseFontSp = (mediaWidthDp.value * 0.028f).coerceAtLeast(9f)
    val badgePadHDp = mediaWidthDp * 0.0168f
    val badgePadVDp = mediaWidthDp * 0.0126f
    val lineGapDp = mediaWidthDp * 0.0042f
    val iconSizeDp = mediaWidthDp * 0.056f
    val iconSpaceDp = mediaWidthDp * 0.0672f
    val badgeRadiusDp = (mediaWidthDp.value / 50f).coerceAtLeast(8f).dp
    val proofCode = wordCode.replace('·', '.')

    Row(
        modifier = modifier
            .background(Color(0x8C000000), RoundedCornerShape(badgeRadiusDp))
            .padding(horizontal = badgePadHDp, vertical = badgePadVDp),
        horizontalArrangement = Arrangement.spacedBy((iconSpaceDp - iconSizeDp).coerceAtLeast(3.dp)),
        verticalAlignment = Alignment.CenterVertically
    ) {
        VerifyProofIcon(
            modifier = Modifier
                .size(iconSizeDp)
        )

        Column {
            Text(
                text = proofCode,
                color = Color.White,
                fontSize = baseFontSp.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(modifier = Modifier.height(lineGapDp))
            Text(
                text = "proveit-app.com",
                color = Color.White.copy(alpha = 0.72f),
                fontSize = (baseFontSp * 0.75f).sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

@Composable
private fun VerifyProofIcon(modifier: Modifier = Modifier) {
    val colors = LocalVerifyColors.current

    androidx.compose.foundation.Canvas(modifier = modifier) {
        drawRoundRect(
            color = colors.accent,
            cornerRadius = CornerRadius(size.minDimension * 0.22f, size.minDimension * 0.22f)
        )

        val stroke = size.minDimension * 0.11f
        val black = Color(0xFF050505)
        val pad = size.minDimension * 0.17f
        val left = pad
        val top = size.minDimension * 0.34f
        val right = size.width - pad
        val bottom = size.height - pad
        val radius = size.minDimension * 0.12f

        repeat(2) { index ->
            val y = size.minDimension * (0.12f + index * 0.11f)
            drawLine(
                color = black,
                start = Offset(size.minDimension * 0.34f, y),
                end = Offset(size.width - size.minDimension * 0.14f, y),
                strokeWidth = stroke,
                cap = androidx.compose.ui.graphics.StrokeCap.Round
            )
        }

        drawRoundRect(
            color = black,
            topLeft = Offset(left, top),
            size = androidx.compose.ui.geometry.Size(right - left, bottom - top),
            cornerRadius = CornerRadius(radius, radius),
            style = androidx.compose.ui.graphics.drawscope.Stroke(width = stroke)
        )

        val checkPath = Path().apply {
            val checkScale = size.minDimension * 0.16f
            val cx = size.width * 0.53f
            val cy = size.height * 0.58f
            moveTo(cx - checkScale * 1.2f, cy)
            lineTo(cx - checkScale * 0.3f, cy + checkScale)
            lineTo(cx + checkScale * 1.2f, cy - checkScale * 0.85f)
        }
        drawPath(
            path = checkPath,
            color = black,
            style = androidx.compose.ui.graphics.drawscope.Stroke(
                width = stroke,
                cap = androidx.compose.ui.graphics.StrokeCap.Round,
                join = androidx.compose.ui.graphics.StrokeJoin.Round
            )
        )
    }
}

@Composable
private fun VerifyLinkRow(
    label: String,
    value: String,
    color: Color,
    onClick: () -> Unit
) {
    val colors = LocalVerifyColors.current
    val linkInteractionSource = remember { MutableInteractionSource() }

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(text = label, color = colors.detailMuted, fontSize = 13.sp)
        Text(
            text = value,
            color = color,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            fontFamily = FontFamily.Monospace,
            textAlign = TextAlign.End,
            modifier = Modifier.clickable(
                interactionSource = linkInteractionSource,
                indication = null,
                onClick = onClick
            )
        )
    }
}

@Composable
private fun VerifySectionCard(
    title: String,
    tint: Color,
    background: Color,
    border: Color,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(background, RoundedCornerShape(10.dp))
            .border(1.dp, border, RoundedCornerShape(10.dp))
            .padding(14.dp)
    ) {
        Text(
            text = title,
            color = tint,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.5.sp
        )
        Spacer(modifier = Modifier.height(10.dp))
        content()
    }
}

private fun formatDate(date: java.util.Date): String {
    val formatter = SimpleDateFormat("MMMM d, yyyy 'at' h:mm a z", Locale.US)
    return formatter.format(date)
}

private fun formatFileSize(bytes: Int): String {
    return when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
        else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    }
}

@Preview
@Composable
private fun VerifyScreenPreview() {
    VerifyLookupPage(
        query = "",
        isLoading = false,
        placeholder = "Enter word code, hash, or verification link...",
        onQueryChange = {},
        onSubmit = {}
    )
}
