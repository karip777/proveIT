package com.proveit.app.features.verify.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.proveit.app.BuildConfig
import com.proveit.app.features.verify.buildVerifyLookupUrl

private val VerifyBackground = Color(0xFF0A0A0A)
private val VerifyCard = Color(0xFF171717)
private val VerifyBorder = Color(0xFF333333)
private val VerifyAccent = Color(0xFF22C55E)
private val VerifyMuted = Color(0xFFA3A3A3)
private val VerifyHint = Color(0xFF525252)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VerifyScreen(
    onOpenLookup: (Intent) -> Unit = {}
) {
    var query by rememberSaveable { mutableStateOf("") }
    fun submit() {
        val lookupUrl = buildVerifyLookupUrl(
            appBaseUrl = BuildConfig.APP_BASE_URL,
            rawQuery = query
        ) ?: return

        onOpenLookup(
            Intent(Intent.ACTION_VIEW, Uri.parse(lookupUrl)).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(VerifyBackground)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .safeDrawingPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(modifier = Modifier.height(24.dp))

            Box(
                modifier = Modifier
                    .size(72.dp)
                    .background(
                        brush = Brush.linearGradient(
                            colors = listOf(Color(0xFF22C55E), Color(0xFF16A34A))
                        ),
                        shape = RoundedCornerShape(18.dp)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "\uD83D\uDEE1",
                    fontSize = 34.sp
                )
            }

            Spacer(modifier = Modifier.height(28.dp))

            Text(
                text = buildAnnotatedString {
                    append("Verify any photo or\nvideo is ")
                    pushStyle(SpanStyle(color = VerifyAccent))
                    append("real")
                    pop()
                },
                color = Color.White,
                fontSize = 28.sp,
                lineHeight = 31.sp,
                fontWeight = FontWeight.ExtraBold,
                textAlign = TextAlign.Center
            )

            Spacer(modifier = Modifier.height(20.dp))

            Text(
                text = "ProveIT uses cryptographic verification to prove photos and videos haven't been tampered with. Verify any capture instantly.",
                color = VerifyMuted,
                fontSize = 17.sp,
                lineHeight = 28.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )

            Spacer(modifier = Modifier.height(28.dp))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(
                        width = 1.dp,
                        color = VerifyBorder,
                        shape = RoundedCornerShape(12.dp)
                    )
                    .background(VerifyCard, RoundedCornerShape(12.dp))
            ) {
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = androidx.compose.ui.text.TextStyle(
                        color = Color.White,
                        fontSize = 15.sp
                    ),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { submit() }),
                    modifier = Modifier
                        .weight(1f)
                        .padding(horizontal = 18.dp, vertical = 15.dp),
                    decorationBox = { innerTextField ->
                        if (query.isBlank()) {
                            Text(
                                text = "Enter word code, hash, or verification link...",
                                color = VerifyHint,
                                fontSize = 15.sp
                            )
                        }
                        innerTextField()
                    }
                )

                Box(
                    modifier = Modifier
                        .background(
                            color = VerifyAccent,
                            shape = RoundedCornerShape(topEnd = 12.dp, bottomEnd = 12.dp)
                        )
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onClick = { submit() }
                        )
                        .padding(horizontal = 24.dp, vertical = 15.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Verify",
                        color = Color(0xFF041305),
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            Text(
                text = "Try: room-tooled-macro  |  room tooled macro  |  room,tooled,macro  |  a SHA-256 hash",
                color = VerifyHint,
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
private fun VerifyTrustLabel(label: String) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.padding(horizontal = 10.dp)
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .background(VerifyAccent, CircleShape)
        )
        Text(
            text = label,
            color = VerifyHint,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 1.sp
        )
    }
}

@Preview
@Composable
private fun VerifyScreenPreview() {
    VerifyScreen()
}
