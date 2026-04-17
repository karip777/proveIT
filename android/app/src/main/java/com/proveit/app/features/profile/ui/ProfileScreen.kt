package com.proveit.app.features.profile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.proveit.app.core.models.CaptureQuotaSummary
import com.proveit.app.core.models.MediaQuotaSnapshot
import com.proveit.app.BuildConfig
import com.proveit.app.features.auth.AuthViewModel
import com.proveit.app.features.profile.ProfileViewModel
import java.text.SimpleDateFormat
import java.util.Locale

/**
 * Profile screen showing user info and settings.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileScreen(
    authViewModel: AuthViewModel = hiltViewModel(),
    profileViewModel: ProfileViewModel = hiltViewModel(),
    onLogout: () -> Unit
) {
    val authState by authViewModel.authState.collectAsState()
    val profileState by profileViewModel.state.collectAsState()
    var showLogoutDialog by remember { mutableStateOf(false) }
    var showResetDialog by remember { mutableStateOf(false) }
    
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

            HorizontalDivider()
            
            SettingsSection(title = "Account") {
                SettingsItem(
                    icon = Icons.Default.RestartAlt,
                    title = "Reset App",
                    titleColor = MaterialTheme.colorScheme.error,
                    onClick = { showResetDialog = true }
                )
                SettingsItem(
                    icon = Icons.AutoMirrored.Filled.Logout,
                    title = "Log Out",
                    titleColor = MaterialTheme.colorScheme.error,
                    onClick = { showLogoutDialog = true }
                )
            }

            // Settings sections
            SettingsSection(title = "Settings") {
                SettingsItem(
                    icon = Icons.Default.Notifications,
                    title = "Notifications",
                    onClick = { }
                )
                SettingsItem(
                    icon = Icons.Default.Lock,
                    title = "Privacy",
                    onClick = { }
                )
                SettingsItem(
                    icon = Icons.Default.Palette,
                    title = "Appearance",
                    onClick = { }
                )
            }
            
            SettingsSection(title = "About") {
                SettingsItem(
                    icon = Icons.Default.Info,
                    title = "Version",
                    subtitle = BuildConfig.VERSION_NAME,
                    onClick = { }
                )
                SettingsItem(
                    icon = Icons.Default.Description,
                    title = "Privacy Policy",
                    onClick = { }
                )
                SettingsItem(
                    icon = Icons.Default.Gavel,
                    title = "Terms of Service",
                    onClick = { }
                )
                SettingsItem(
                    icon = Icons.Default.Help,
                    title = "Help & Support",
                    onClick = { }
                )
            }
            
            Spacer(modifier = Modifier.height(120.dp))
        }
    }
    
    // Logout confirmation dialog
    if (showLogoutDialog) {
        AlertDialog(
            onDismissRequest = { showLogoutDialog = false },
            title = { Text("Log Out") },
            text = { Text("Are you sure you want to log out?") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showLogoutDialog = false
                        authViewModel.logout()
                        onLogout()
                    }
                ) {
                    Text("Log Out", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { showLogoutDialog = false }) {
                    Text("Cancel")
                }
            }
        )
    }

    if (showResetDialog) {
        AlertDialog(
            onDismissRequest = { showResetDialog = false },
            title = { Text("Reset App") },
            text = { Text("Clear your current session and local device state so you can test from a fresh start?") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showResetDialog = false
                        authViewModel.resetApp()
                        onLogout()
                    }
                ) {
                    Text("Reset App", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { showResetDialog = false }) {
                    Text("Cancel")
                }
            }
        )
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
    Column {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
        )
        content()
    }
}

@Composable
private fun SettingsItem(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    subtitle: String? = null,
    titleColor: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.onSurface,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
            
            Spacer(modifier = Modifier.width(16.dp))
            
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyLarge,
                    color = titleColor
                )
                if (subtitle != null) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            
            Icon(
                imageVector = Icons.Default.ChevronRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}
