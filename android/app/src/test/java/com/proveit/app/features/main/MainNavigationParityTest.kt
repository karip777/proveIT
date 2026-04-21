package com.proveit.app.features.main

import com.proveit.app.ui.navigation.Screen
import org.junit.Assert.assertEquals
import org.junit.Test

class MainNavigationParityTest {
    @Test
    fun `main tabs keep the shared mobile order and labels`() {
        assertEquals(
            listOf(
                MainTabDefinition(Screen.Camera.route, "Capture"),
                MainTabDefinition(Screen.Gallery.route, "Gallery"),
                MainTabDefinition(Screen.Verify.route, "Verify"),
                MainTabDefinition(Screen.Profile.route, "Profile"),
            ),
            mainTabDefinitions,
        )
    }
}
