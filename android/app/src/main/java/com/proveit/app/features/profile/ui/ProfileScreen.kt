package com.proveit.app.features.profile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Help
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.proveit.app.core.models.CaptureQuotaSummary
import com.proveit.app.core.models.MediaQuotaSnapshot
import com.proveit.app.BuildConfig
import com.proveit.app.core.storage.ThemePreference
import com.proveit.app.features.auth.AuthViewModel
import com.proveit.app.features.profile.ProfileViewModel
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileScreen(
    authViewModel: AuthViewModel = hiltViewModel(),
    profileViewModel: ProfileViewModel = hiltViewModel(),
    onLogout: () -> Unit
) {
    val authState by authViewModel.authState.collectAsState()
    val profileState by profileViewModel.state.collectAsState()
    val uriHandler = LocalUriHandler.current
    val coroutineScope = rememberCoroutineScope()
    var showLogoutDialog by remember { mutableStateOf(false) }
    var showResetDialog by remember { mutableStateOf(false) }
    var showDeleteDialog by remember { mutableStateOf(false) }
    var showUpgradeDialog by remember { mutableStateOf(false) }
    var isDeletingAccount by remember { mutableStateOf(false) }
    var deleteError by remember { mutableStateOf<String?>(null) }
    var attributionDefault by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        profileViewModel.loadStats()
    }

    LaunchedEffect(authState.user?.id) {
        val value = authState.user?.attributionDefault ?: false
        attributionDefault = value
        profileViewModel.syncAttributionDefault(value)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Profile") }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(bottom = 120.dp)
        ) {
            // Profile header
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                // Avatar
                Box(
                    modifier = Modifier
                        .size(80.dp)
                        .background(
                            MaterialTheme.colorScheme.primary,
                            CircleShape
                        ),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = authState.user?.initials ?: "?",
                        style = MaterialTheme.typography.headlineMedium,
                        color = MaterialTheme.colorScheme.onPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                
                Spacer(modifier = Modifier.height(16.dp))
                
                Text(
                    text = authState.user?.displayNameOrEmail ?: "User",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold
                )
                
                Text(
                    text = authState.user?.email ?: "",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            
            ProfileUsageCard(
                verifiedCaptures = profileState.verifiedCaptures,
                quota = profileState.quota,
                isLoading = profileState.isLoading,
            )

            if (authState.user?.isAnonymous == true) {
                PromoCard(
                    title = "Link captures to your account",
                    body = "Create an account to link your captures to your identity and show your name on verification pages.",
                    buttonLabel = "Create Account",
                    onClick = { showUpgradeDialog = true }
                )
            }

            SectionCard(title = "Statistics") {
                LabeledValueRow(
                    label = "Verified",
                    value = if (profileState.isLoadingStats) "Loading..." else (profileState.stats?.verifiedCaptures?.toString() ?: "0")
                )
                LabeledValueRow(
                    label = "Member Since",
                    value = authState.user?.createdAt?.let(::formatMemberSince) ?: "Unknown"
                )
            }

            SectionCard(title = "Privacy") {
                ToggleRow(
                    title = "Include Location",
                    subtitle = "When enabled, captures can include GPS coordinates for verification.",
                    checked = profileState.includeLocation,
                    onCheckedChange = profileViewModel::setIncludeLocation
                )
                if (authState.user?.isAnonymous != true) {
                    HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                    ToggleRow(
                        title = "Show Name on Verified Captures",
                        subtitle = "Display your name on public verification pages by default.",
                        checked = attributionDefault,
                        enabled = !profileState.isSavingAttribution,
                        onCheckedChange = { enabled ->
                            attributionDefault = enabled
                            profileViewModel.setAttributionDefault(enabled)
                        }
                    )
                    profileState.attributionError?.let {
                        Text(
                            text = it,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.padding(top = 8.dp)
                        )
                    }
                }
            }

            SectionCard(title = "Appearance") {
                ThemePreferenceRow(
                    title = "Dark",
                    icon = { Icon(Icons.Default.DarkMode, contentDescription = null) },
                    selected = profileState.themePreference == ThemePreference.DARK,
                    onClick = { profileViewModel.setThemePreference(ThemePreference.DARK) }
                )
                Spacer(modifier = Modifier.height(8.dp))
                ThemePreferenceRow(
                    title = "Light",
                    icon = { Icon(Icons.Default.LightMode, contentDescription = null) },
                    selected = profileState.themePreference == ThemePreference.LIGHT,
                    onClick = { profileViewModel.setThemePreference(ThemePreference.LIGHT) }
                )
            }

            SectionCard(title = "About") {
                ActionRow(
                    title = "Version",
                    subtitle = BuildConfig.VERSION_NAME,
                    icon = { Icon(Icons.Default.Info, contentDescription = null) },
                    onClick = {}
                )
                HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                ActionRow(
                    title = "Privacy Policy",
                    icon = { Icon(Icons.Default.Description, contentDescription = null) },
                    onClick = { uriHandler.openUri("https://proveit-app.com/privacy") }
                )
                HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                ActionRow(
                    title = "Terms of Service",
                    icon = { Icon(Icons.Default.Lock, contentDescription = null) },
                    onClick = { uriHandler.openUri("https://proveit-app.com/terms") }
                )
            }

            SectionCard(title = "Help & Support") {
                FAQRow(
                    question = "How does verification work?",
                    answer = "ProveIT signs captures on-device, verifies them server-side, and publishes a public verification page for the capture."
                )
                HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                FAQRow(
                    question = "Why can't I upload from gallery?",
                    answer = "Only in-app captures are supported so the app can preserve the proof chain from creation to verification."
                )
                HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                ActionRow(
                    title = "Help & Support",
                    icon = { Icon(Icons.Default.Email, contentDescription = null) },
                    onClick = { uriHandler.openUri("https://proveit-app.com/support") }
                )
            }

            SectionCard(title = "Account") {
                ActionRow(
                    title = "Reset App",
                    icon = { Icon(Icons.Default.RestartAlt, contentDescription = null) },
                    destructive = true,
                    onClick = { showResetDialog = true }
                )
                HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                ActionRow(
                    title = "Log Out",
                    icon = { Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null) },
                    destructive = true,
                    onClick = { showLogoutDialog = true }
                )
                if (authState.user?.isAnonymous != true) {
                    HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                    ActionRow(
                        title = if (isDeletingAccount) "Deleting..." else "Delete Account",
                        icon = { Icon(Icons.Default.Delete, contentDescription = null) },
                        destructive = true,
                        onClick = { showDeleteDialog = true }
                    )
                    deleteError?.let {
                        Text(
                            text = it,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.padding(top = 8.dp)
                        )
                    }
                }
            }
        }
    }

    if (showLogoutDialog) {
        ConfirmDialog(
            title = "Log Out",
            body = "Are you sure you want to log out?",
            confirmLabel = "Log Out",
            onDismiss = { showLogoutDialog = false },
            onConfirm = {
                showLogoutDialog = false
                authViewModel.logout()
                onLogout()
            }
        )
    }

    if (showResetDialog) {
        ConfirmDialog(
            title = "Reset App",
            body = "Clear your current session and local device state so you can test from a fresh start?",
            confirmLabel = "Reset App",
            onDismiss = { showResetDialog = false },
            onConfirm = {
                showResetDialog = false
                authViewModel.resetApp()
                onLogout()
            }
        )
    }

    if (showDeleteDialog) {
        DeleteAccountDialog(
            isDeleting = isDeletingAccount,
            onDismiss = { showDeleteDialog = false },
            onConfirm = { password ->
                showDeleteDialog = false
                coroutineScope.launch {
                    isDeletingAccount = true
                    deleteError = profileViewModel.deleteAccount(password)
                        .exceptionOrNull()
                        ?.message
                    if (deleteError == null) {
                        authViewModel.logout()
                        onLogout()
                    }
                    isDeletingAccount = false
                }
            }
        )
    }

    if (showUpgradeDialog) {
        AnonymousUpgradeDialog(
            isLoading = authState.isLoading,
            error = authState.error,
            onDismiss = {
                showUpgradeDialog = false
                authViewModel.clearError()
            },
            onLinkCaptures = { email, password, displayName ->
                authViewModel.linkAnonymousAccount(email, password, displayName)
            },
            onStartFresh = { email, password, displayName ->
                authViewModel.startFreshAccount(email, password, displayName)
            }
        )

        LaunchedEffect(authState.user?.isAnonymous, authState.isLoading) {
            if (!authState.isLoading && authState.user?.isAnonymous == false) {
                showUpgradeDialog = false
                authViewModel.clearError()
            }
        }
    }
}

@Composable
private fun ProfileUsageCard(
    verifiedCaptures: Int,
    quota: CaptureQuotaSummary?,
    isLoading: Boolean,
) {
    ElevatedCard(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "Usage",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold
            )

            if (isLoading && quota == null) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp))
            } else {
                UsageRow("Verified", verifiedCaptures.toString())
                quota?.let {
                    UsageRow("Remaining photos", "${it.photos.remaining} / ${it.photos.limit}")
                    UsageRow("Remaining videos", "${it.videos.remaining} / ${it.videos.limit}")
                    UsageRow("Quota window", "Rolling ${it.windowDays} days")
                    UsageRow(
                        "Remaining video recording time",
                        formatRemainingVideoTime(it.videos.remaining, it.maxVideoDurationSeconds)
                    )
                    quotaResetText(it.photos)?.let { text -> UsageRow("Next photo slot", text) }
                    quotaResetText(it.videos)?.let { text -> UsageRow("Next video slot", text) }
                }
            }
        }
    }
}

@Composable
private fun UsageRow(label: String, value: String) {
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
            fontWeight = FontWeight.Medium
        )
    }
}

private fun quotaResetText(snapshot: MediaQuotaSnapshot): String? {
    if (snapshot.used <= 0 || snapshot.nextResetAt == null) return null
    return SimpleDateFormat("MMM d, h:mm a", Locale.getDefault()).format(snapshot.nextResetAt)
}

private fun formatRemainingVideoTime(remainingVideos: Int, maxVideoDurationSeconds: Int): String {
    val totalSeconds = remainingVideos * maxVideoDurationSeconds
    val minutes = totalSeconds / 60
    val seconds = totalSeconds % 60

    return when {
        totalSeconds <= 0 -> "0s"
        minutes == 0 -> "${seconds}s"
        seconds == 0 -> "${minutes}m"
        else -> "${minutes}m ${seconds}s"
    }
}

@Composable
private fun SettingsSection(
    title: String,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(bottom = 12.dp)
        )
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), content = content)
        }
    }
}

@Composable
private fun PromoCard(
    title: String,
    body: String,
    buttonLabel: String,
    onClick: () -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
    ) {
        Column(
            modifier = Modifier.padding(16.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Default.Link, contentDescription = null)
                Spacer(modifier = Modifier.size(10.dp))
                Text(title, style = MaterialTheme.typography.titleMedium)
            }
            Text(
                text = body,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 8.dp)
            )
            Button(
                onClick = onClick,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp)
            ) {
                Text(buttonLabel)
            }
        }
    }
}

@Composable
private fun AnonymousUpgradeDialog(
    isLoading: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onLinkCaptures: (String, String, String?) -> Unit,
    onStartFresh: (String, String, String?) -> Unit,
) {
    var displayName by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var confirmPassword by rememberSaveable { mutableStateOf("") }
    var passwordVisible by rememberSaveable { mutableStateOf(false) }

    val isValid = email.contains("@") && password.length >= 8 && password == confirmPassword

    AlertDialog(
        onDismissRequest = {
            if (!isLoading) onDismiss()
        },
        title = { Text("Create Account") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "Choose whether to link your existing local captures to this account or start fresh and clear them.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedTextField(
                    value = displayName,
                    onValueChange = { displayName = it },
                    enabled = !isLoading,
                    label = { Text("Display Name (optional)") },
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    enabled = !isLoading,
                    label = { Text("Email") },
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    enabled = !isLoading,
                    label = { Text("Password") },
                    singleLine = true,
                    visualTransformation = if (passwordVisible) {
                        VisualTransformation.None
                    } else {
                        PasswordVisualTransformation()
                    },
                    trailingIcon = {
                        PasswordVisibilityIconButton(
                            isVisible = passwordVisible,
                            onToggle = { passwordVisible = !passwordVisible }
                        )
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = confirmPassword,
                    onValueChange = { confirmPassword = it },
                    enabled = !isLoading,
                    label = { Text("Confirm Password") },
                    singleLine = true,
                    visualTransformation = if (passwordVisible) {
                        VisualTransformation.None
                    } else {
                        PasswordVisualTransformation()
                    },
                    trailingIcon = {
                        PasswordVisibilityIconButton(
                            isVisible = passwordVisible,
                            onToggle = { passwordVisible = !passwordVisible }
                        )
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    modifier = Modifier.fillMaxWidth()
                )
                if (!error.isNullOrBlank()) {
                    Text(
                        text = error,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }
            }
        },
        confirmButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(
                    onClick = { onStartFresh(email.trim(), password, displayName.trim().ifBlank { null }) },
                    enabled = isValid && !isLoading
                ) {
                    Text("Start Fresh")
                }
                Button(
                    onClick = { onLinkCaptures(email.trim(), password, displayName.trim().ifBlank { null }) },
                    enabled = isValid && !isLoading
                ) {
                    if (isLoading) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    } else {
                        Text("Link Captures")
                    }
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isLoading) {
                Text("Cancel")
            }
        }
    )
}

@Composable
private fun SectionCard(
    title: String,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(bottom = 8.dp)
        )
        Card(
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(16.dp)
            ) {
                content()
            }
        }
    }
}

@Composable
private fun LabeledValueRow(
    label: String,
    value: String
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun ToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    enabled: Boolean = true,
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
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(
                text = subtitle,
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
private fun ThemePreferenceRow(
    title: String,
    icon: @Composable () -> Unit,
    selected: Boolean,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        tonalElevation = if (selected) 4.dp else 0.dp,
        shape = MaterialTheme.shapes.medium
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            icon()
            Spacer(modifier = Modifier.size(12.dp))
            Text(title, modifier = Modifier.weight(1f))
            Text(
                text = if (selected) "Selected" else "Tap to use",
                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall
            )
        }
    }
}

@Composable
private fun ActionRow(
    title: String,
    subtitle: String? = null,
    destructive: Boolean = false,
    icon: @Composable () -> Unit,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            icon()
            Spacer(modifier = Modifier.size(12.dp))
            Column(
                modifier = Modifier.weight(1f)
            ) {
                Text(
                    text = title,
                    color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
                )
                subtitle?.let {
                    Text(
                        text = it,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
private fun FAQRow(
    question: String,
    answer: String
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top
    ) {
        Icon(
            imageVector = Icons.AutoMirrored.Filled.Help,
            contentDescription = null
        )
        Spacer(modifier = Modifier.size(12.dp))
        Column {
            Text(question, style = MaterialTheme.typography.bodyLarge)
            Text(
                text = answer,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp)
            )
        }
    }
}

@Composable
private fun DeleteAccountDialog(
    isDeleting: Boolean,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var password by rememberSaveable { mutableStateOf("") }
    var passwordVisible by rememberSaveable { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = {
            if (!isDeleting) onDismiss()
        },
        title = { Text("Delete Account") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Your verified captures stay public, but your attribution will be removed. This cannot be undone.")
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    enabled = !isDeleting,
                    label = { Text("Password") },
                    singleLine = true,
                    visualTransformation = if (passwordVisible) {
                        VisualTransformation.None
                    } else {
                        PasswordVisualTransformation()
                    },
                    trailingIcon = {
                        PasswordVisibilityIconButton(
                            isVisible = passwordVisible,
                            onToggle = { passwordVisible = !passwordVisible }
                        )
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onConfirm(password) },
                enabled = password.isNotBlank() && !isDeleting
            ) {
                Text("Delete Account", color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isDeleting) {
                Text("Cancel")
            }
        }
    )
}

@Composable
private fun PasswordVisibilityIconButton(
    isVisible: Boolean,
    onToggle: () -> Unit
) {
    IconButton(onClick = onToggle) {
        Icon(
            imageVector = if (isVisible) {
                Icons.Default.VisibilityOff
            } else {
                Icons.Default.Visibility
            },
            contentDescription = if (isVisible) "Hide password" else "Show password"
        )
    }
}

@Composable
private fun ConfirmDialog(
    title: String,
    body: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(body) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(confirmLabel, color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}

private fun formatMemberSince(date: java.util.Date): String {
    return SimpleDateFormat("MMM d, yyyy", Locale.getDefault()).format(date)
}
